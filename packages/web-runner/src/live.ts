import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

export interface ConsoleEntry {
  ts: string;
  type: string;
  text: string;
}

/**
 * The live, headless browser behind a Web project's Studio mirror. The agent
 * and the user drive the same page: screenshots feed the mirror, clicks on the
 * mirror become page.mouse clicks.
 */
export class LiveBrowser {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private launching: Promise<Page> | null = null;
  private readonly consoleLog: ConsoleEntry[] = [];
  private recording: { path: string; startedAt: string } | null = null;
  readonly viewport = { width: 1280, height: 800 };

  /** Returns the page, launching Chromium once even under concurrent callers. */
  ensure(startUrl?: string): Promise<Page> {
    if (this.page && !this.page.isClosed()) return Promise.resolve(this.page);
    this.launching ??= this.launch(startUrl).finally(() => { this.launching = null; });
    return this.launching;
  }

  private async launch(startUrl?: string): Promise<Page> {
    this.browser = await chromium.launch({ headless: true });
    this.context = await this.browser.newContext({ viewport: this.viewport });
    const page = await this.context.newPage();
    page.on('console', (m) => this.pushConsole(m.type(), m.text()));
    page.on('pageerror', (e) => this.pushConsole('pageerror', e.message));
    page.on('requestfailed', (r) => this.pushConsole('network', `${r.method()} ${r.url()} — ${r.failure()?.errorText ?? 'failed'}`));
    this.page = page;
    // Playwright's action annotations: every click/fill is highlighted on the
    // page itself, so the mirror and recordings show what the agent did.
    await page.screencast.showActions({ duration: 900, position: 'top-right', fontSize: 18 }).catch(() => undefined);
    if (startUrl) await this.goto(startUrl).catch((e: Error) => this.pushConsole('error', e.message));
    return page;
  }

  private pushConsole(type: string, text: string): void {
    this.consoleLog.push({ ts: new Date().toISOString(), type, text: text.slice(0, 2000) });
    if (this.consoleLog.length > 500) this.consoleLog.splice(0, this.consoleLog.length - 500);
  }

  isRunning(): boolean {
    return this.page !== null && !this.page.isClosed();
  }

  url(): string {
    return this.page?.url() ?? '';
  }

  async title(): Promise<string> {
    return this.page ? this.page.title() : '';
  }

  console(limit = 100): ConsoleEntry[] {
    return this.consoleLog.slice(-limit);
  }

  async goto(url: string): Promise<void> {
    const page = await this.ensure();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  }

  async nav(action: 'back' | 'forward' | 'reload'): Promise<void> {
    const page = await this.ensure();
    if (action === 'back') await page.goBack({ waitUntil: 'domcontentloaded' });
    else if (action === 'forward') await page.goForward({ waitUntil: 'domcontentloaded' });
    else await page.reload({ waitUntil: 'domcontentloaded' });
  }

  async screenshot(format: 'png' | 'jpeg' = 'jpeg'): Promise<Buffer> {
    const page = await this.ensure();
    return page.screenshot(format === 'jpeg' ? { type: 'jpeg', quality: 70 } : { type: 'png' });
  }

  async click(x: number, y: number): Promise<void> {
    const page = await this.ensure();
    await page.mouse.click(x, y);
  }

  async scroll(dy: number): Promise<void> {
    const page = await this.ensure();
    await page.mouse.wheel(0, dy);
  }

  async type(text: string): Promise<void> {
    const page = await this.ensure();
    await page.keyboard.type(text, { delay: 10 });
  }

  async press(key: string): Promise<void> {
    const page = await this.ensure();
    await page.keyboard.press(key);
  }

  /** Accessibility (ARIA) snapshot — the agent's structured view of the page. */
  async ariaSnapshot(): Promise<string> {
    const page = await this.ensure();
    return page.locator('body').ariaSnapshot({ timeout: 10_000 });
  }

  /** Starts a WebM screen recording of the live page. */
  async startRecording(path: string): Promise<void> {
    if (this.recording) return;
    const page = await this.ensure();
    await page.screencast.start({ path, size: this.viewport });
    this.recording = { path, startedAt: new Date().toISOString() };
  }

  /** Stops the recording; resolves with the finished file's path. */
  async stopRecording(): Promise<string> {
    const r = this.recording;
    if (!r) throw new Error('No recording in progress');
    this.recording = null;
    await this.page?.screencast.stop();
    return r.path;
  }

  recordingState(): { recording: boolean; startedAt?: string } {
    return { recording: !!this.recording, startedAt: this.recording?.startedAt };
  }

  /** Bounding box (viewport px) of the element a target resolves to. */
  async boundingBox(target: WebTarget): Promise<{ x: number; y: number; width: number; height: number } | null> {
    const loc = await this.locate(target);
    return (await loc.count()) ? loc.first().boundingBox({ timeout: 5_000 }).catch(() => null) : null;
  }

  private async locate(target: WebTarget) {
    const page = await this.ensure();
    let loc;
    if (target.role) loc = page.getByRole(target.role as Parameters<Page['getByRole']>[0], target.name ? { name: target.name, exact: target.exact } : undefined);
    else if (target.label) loc = page.getByLabel(target.label, { exact: target.exact });
    else if (target.placeholder) loc = page.getByPlaceholder(target.placeholder, { exact: target.exact });
    else if (target.text) loc = page.getByText(target.text, { exact: target.exact });
    else if (target.testId) loc = page.getByTestId(target.testId);
    else if (target.css) loc = page.locator(target.css);
    else throw new Error('target needs one of role, label, placeholder, text, testId, css');
    if (target.nth !== undefined) loc = loc.nth(target.nth);
    return loc;
  }

  /**
   * Performs an action on an element using a Playwright locator expressed as
   * { role, name } / { label } / { text } / { testId } / { css } — never eval'd code.
   */
  async act(target: WebTarget, action: WebAction): Promise<string> {
    let loc = await this.locate(target);
    // Like Playwright's auto-wait: give a page that is still rendering (after a click/navigation) a moment.
    await loc.first().waitFor({ state: 'attached', timeout: 5_000 }).catch(() => undefined);
    const count = await loc.count();
    if (count === 0) {
      const page = await this.ensure();
      throw new Error(`no element matches the target on ${page.url()} (waited 5 s). Call web_snapshot to see the page's roles and names; text/label/name match a case-insensitive substring unless exact is true.`);
    }
    if (count > 1 && target.nth === undefined) loc = loc.first();
    switch (action.type) {
      case 'click': await loc.click({ timeout: 10_000 }); break;
      case 'fill': await loc.fill(action.value ?? '', { timeout: 10_000 }); break;
      case 'press': await loc.press(action.value ?? 'Enter', { timeout: 10_000 }); break;
      case 'check': await loc.check({ timeout: 10_000 }); break;
      case 'uncheck': await loc.uncheck({ timeout: 10_000 }); break;
      case 'select': await loc.selectOption(action.value ?? '', { timeout: 10_000 }); break;
      case 'hover': await loc.hover({ timeout: 10_000 }); break;
      case 'text': return (await loc.innerText({ timeout: 10_000 })).slice(0, 4000);
    }
    return `${action.type} ok (${count} match${count === 1 ? '' : 'es'})`;
  }

  async close(): Promise<void> {
    if (this.recording) await this.stopRecording().catch(() => undefined);
    try { await this.browser?.close(); } catch { /* already gone */ }
    this.browser = null;
    this.context = null;
    this.page = null;
  }
}

export interface WebTarget {
  role?: string;
  name?: string;
  label?: string;
  placeholder?: string;
  text?: string;
  testId?: string;
  css?: string;
  exact?: boolean;
  nth?: number;
}

export interface WebAction {
  type: 'click' | 'fill' | 'press' | 'check' | 'uncheck' | 'select' | 'hover' | 'text';
  value?: string;
}

/** One live browser per project. */
const browsers = new Map<string, LiveBrowser>();

export function liveBrowser(projectId: string): LiveBrowser {
  let b = browsers.get(projectId);
  if (!b) { b = new LiveBrowser(); browsers.set(projectId, b); }
  return b;
}

export async function closeLiveBrowser(projectId: string): Promise<void> {
  const b = browsers.get(projectId);
  browsers.delete(projectId);
  await b?.close();
}

export async function closeAllLiveBrowsers(): Promise<void> {
  await Promise.all([...browsers.keys()].map(closeLiveBrowser));
}
