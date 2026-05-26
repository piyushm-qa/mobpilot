/**
 * MobPilot Web Runner — Playwright + headed Chromium.
 *
 * One runner per project. Reused across agent runs in the same project so
 * we don't relaunch the browser on every Run click.
 */
import { chromium, type Browser, type Page } from 'playwright';

export interface RunScriptResult {
  passed: boolean;
  output: string;
  durationMs: number;
}

export class WebRunner {
  private browser: Browser | null = null;
  private page: Page | null = null;

  async start(): Promise<void> {
    this.browser = await chromium.launch({ headless: false });
    // Desktop-style viewport — Web projects are tested as actual websites, not
    // pretending to be a mobile app. The mirror renders this as a flat rectangle
    // (no phone bezel) on the renderer side.
    const context = await this.browser.newContext({ viewport: { width: 1280, height: 800 } });
    this.page = await context.newPage();
  }

  async goto(url: string): Promise<void> {
    if (!this.page) throw new Error('WebRunner not started');
    await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  }

  async screenshot(): Promise<Buffer> {
    if (!this.page) throw new Error('WebRunner not started');
    return this.page.screenshot({ type: 'png' });
  }

  async back(): Promise<void> {
    if (!this.page) throw new Error('WebRunner not started');
    await this.page.goBack({ waitUntil: 'domcontentloaded' });
  }

  async forward(): Promise<void> {
    if (!this.page) throw new Error('WebRunner not started');
    await this.page.goForward({ waitUntil: 'domcontentloaded' });
  }

  async reload(): Promise<void> {
    if (!this.page) throw new Error('WebRunner not started');
    await this.page.reload({ waitUntil: 'domcontentloaded' });
  }

  /** Current URL — useful so the UI's URL bar reflects post-navigation state. */
  currentUrl(): string {
    return this.page?.url() ?? '';
  }

  /**
   * Run a free-form Playwright JS string against the live page.
   * Script has access to `page` and `log(...)`. Same trust boundary as
   * the legacy `execute_dsl`: this runs inside MobPilot's own process.
   */
  async runScript(content: string): Promise<RunScriptResult> {
    if (!this.page) throw new Error('WebRunner not started');
    const start = Date.now();
    const logs: string[] = [];
    const log = (...args: unknown[]): void => {
      logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    };
    try {
      const fn = new Function('page', 'log', `return (async () => { ${content} })();`);
      await fn(this.page, log);
      return { passed: true, output: logs.join('\n'), durationMs: Date.now() - start };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        passed: false,
        output: [...logs, `ERROR: ${message}`].join('\n'),
        durationMs: Date.now() - start,
      };
    }
  }

  async close(): Promise<void> {
    try { await this.browser?.close(); } catch { /* ignore */ }
    this.browser = null;
    this.page = null;
  }

  isRunning(): boolean {
    return this.browser !== null;
  }
}

// Per-project registry — one browser instance per project, reused.
const runners = new Map<string, WebRunner>();

export function getOrCreateWebRunner(projectId: string): WebRunner {
  let r = runners.get(projectId);
  if (!r) {
    r = new WebRunner();
    runners.set(projectId, r);
  }
  return r;
}

export async function closeWebRunner(projectId: string): Promise<void> {
  const r = runners.get(projectId);
  if (r) {
    await r.close();
    runners.delete(projectId);
  }
}
