import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { runtimeModule, TailBuffer, toolEnv, type RuntimeEnv } from './runtime';

export type AppiumState = 'stopped' | 'starting' | 'running' | 'error';

/**
 * Owns the local Appium 2 server process. Started lazily on the first script
 * run and reused; APPIUM_HOME points at the bundled runtime so the
 * UiAutomator2 driver is found without any network install.
 */
export class AppiumServer {
  private child: ChildProcess | null = null;
  private starting: Promise<string> | null = null;
  private log = new TailBuffer(20_000);
  state: AppiumState = 'stopped';
  lastError = '';

  constructor(private readonly rt: RuntimeEnv, readonly port = 4723) {}

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  logs(): string {
    return this.log.toString();
  }

  /** Resolves with the server URL once /status responds. Idempotent. */
  ensure(): Promise<string> {
    if (this.state === 'running' && this.child) return Promise.resolve(this.url);
    this.starting ??= this.start().finally(() => { this.starting = null; });
    return this.starting;
  }

  private async start(): Promise<string> {
    // Reuse an Appium the user already runs on this port.
    if (await this.ping()) {
      this.state = 'running';
      return this.url;
    }
    this.state = 'starting';
    this.log = new TailBuffer(20_000);
    const child = spawn(this.rt.nodeBin, [
      runtimeModule(this.rt, 'appium', 'index.js'),
      '--address', '127.0.0.1',
      '--port', String(this.port),
      '--log-level', 'info',
      '--log-no-colors',
      '--session-override',
    ], {
      env: toolEnv(this.rt, { APPIUM_HOME: this.rt.runtimeDir }),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    child.stdout?.on('data', (d: Buffer) => this.log.push(d.toString('utf8')));
    child.stderr?.on('data', (d: Buffer) => this.log.push(d.toString('utf8')));
    const exited = new Promise<never>((_, reject) => {
      child.on('error', (e) => reject(e));
      child.on('exit', (code) => reject(new Error(`Appium exited with code ${code}`)));
    });
    child.on('exit', () => {
      if (this.child === child) { this.child = null; this.state = this.state === 'running' ? 'stopped' : this.state; }
    });
    try {
      await Promise.race([this.waitReady(60_000), exited]);
      this.state = 'running';
      return this.url;
    } catch (e) {
      this.state = 'error';
      this.lastError = `${(e as Error).message}\n${this.log.toString().slice(-2000)}`;
      child.kill();
      throw new Error(`Appium failed to start: ${this.lastError}`);
    }
  }

  private async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.url}/status`, { signal: AbortSignal.timeout(1500) });
      return res.ok;
    } catch {
      return false;
    }
  }

  private async waitReady(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.ping()) return;
      await new Promise((r) => setTimeout(r, 400));
    }
    throw new Error('timed out waiting for Appium /status');
  }

  stop(): void {
    this.child?.kill();
    this.child = null;
    this.state = 'stopped';
  }
}
