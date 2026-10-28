import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

/**
 * Where the bundled test runtime lives and how to execute Node scripts with it.
 * In the packaged app `nodeBin` is Electron itself with ELECTRON_RUN_AS_NODE=1,
 * so no system Node.js is required.
 */
export interface RuntimeEnv {
  /** Directory containing the runtime package.json + node_modules + harness/. */
  runtimeDir: string;
  nodeBin: string;
  nodeEnv?: Record<string, string>;
  androidHome?: string;
  javaHome?: string;
}

export function runtimeModule(rt: RuntimeEnv, ...parts: string[]): string {
  return join(rt.runtimeDir, 'node_modules', ...parts);
}

/** Environment for processes that talk to Android tooling. */
export function toolEnv(rt: RuntimeEnv, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...rt.nodeEnv, ...extra };
  if (rt.androidHome) {
    env['ANDROID_HOME'] = rt.androidHome;
    env['ANDROID_SDK_ROOT'] = rt.androidHome;
  }
  if (rt.javaHome) env['JAVA_HOME'] = rt.javaHome;
  return env;
}

export interface NodeProcResult {
  code: number | null;
  output: string;
  timedOut: boolean;
}

/** Keeps the LAST `max` characters — failures are reported at the end of logs. */
export class TailBuffer {
  private buf = '';
  constructor(private readonly max = 64_000) {}
  push(s: string): void {
    this.buf += s;
    if (this.buf.length > this.max * 2) this.buf = this.buf.slice(-this.max);
  }
  toString(): string {
    return this.buf.length > this.max ? `…\n${this.buf.slice(-this.max)}` : this.buf;
  }
}

/** Runs a Node script with the runtime's Node, streaming output, with a hard timeout. */
export function runNodeScript(
  rt: RuntimeEnv,
  script: string,
  args: string[],
  opts: { cwd: string; env?: Record<string, string>; timeoutMs: number; onOutput?: (chunk: string) => void; signal?: AbortSignal },
): { done: Promise<NodeProcResult>; child: ChildProcess } {
  const child = spawn(rt.nodeBin, [script, ...args], {
    cwd: opts.cwd,
    env: toolEnv(rt, opts.env),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const tail = new TailBuffer();
  const onData = (d: Buffer): void => {
    const s = d.toString('utf8');
    tail.push(s);
    opts.onOutput?.(s);
  };
  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, opts.timeoutMs);
  const onAbort = (): void => { child.kill('SIGKILL'); };
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  const done = new Promise<NodeProcResult>((resolve) => {
    child.on('error', (err) => {
      clearTimeout(timer);
      tail.push(`\n${err.message}`);
      resolve({ code: -1, output: tail.toString(), timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve({ code, output: tail.toString(), timedOut });
    });
  });
  return { done, child };
}
