import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

/** One change for an "after" preview: new text, or cleaned HTML put relative to the element. */
export interface PreviewEdit {
  selector: string;
  text?: string;
  html?: string;
  position?: 'replace' | 'before' | 'after' | 'inside-start' | 'inside-end';
}
export interface PreviewSpec { css?: string; edits?: PreviewEdit[]; scrollTo?: string }

/** What a page component is made of: the facts a reviewer needs to judge it and to draw its redesign. */
export interface ComponentFacts {
  /** Page px of the component (full page, not the viewport). */
  box: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number };
  text: string;
  headings: string[];
  actions: { text: string; href?: string }[];
  images: { alt: string; src: string; width: number; height: number }[];
  /** Fonts and colours as the browser computed them, so a concept can use the site's own style. */
  style: { fontFamily: string; color: string; background: string; headingFont?: string; headingColor?: string; headingSize?: string; bodySize: string; buttonBackground?: string; buttonColor?: string; buttonRadius?: string };
}

/** A redesign drawn as HTML/CSS, rendered to a picture with no scripts and no requests except the site's own images, fonts and styles. */
export interface ConceptSpec { html: string; css?: string; width: number; height?: number; allowOrigins: string[] }

/** Tallest picture of one component or concept: longer ones are cut at this height. */
export const MAX_SHOT_HEIGHT = 4000;

export interface ConsoleEntry {
  ts: string;
  type: string;
  text: string;
}

/**
 * Nothing on the page matches the target: a wrong or early locator, not a crash. `statusCode` makes the API
 * answer 404 with this message; as a plain Error it became "Internal error" and the agent lost the hint.
 */
export class NoMatchError extends Error {
  readonly statusCode = 404;
  constructor(message: string) {
    super(message);
    this.name = 'NoMatchError';
  }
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

  /**
   * "After the change" picture for a Product insights suggestion: applies CSS and text/HTML edits to the
   * page in this browser only, screenshots it, then reloads so the page is back to what the site serves.
   * Edited HTML is cleaned first (no scripts, frames, forms, event handlers or javascript: links), so a
   * preview can only change how the page looks. Returns the screenshot and the selectors that matched nothing.
   */
  async previewChange(spec: PreviewSpec): Promise<{ png: Buffer; unmatched: string[] }> {
    const page = await this.ensure();
    try {
      if (spec.css) await page.addStyleTag({ content: spec.css });
      const unmatched = await page.evaluate((edits: PreviewEdit[]) => {
        const g = globalThis as unknown as { document: any; DOMParser: any };
        const clean = (html: string): any => {
          const doc = new g.DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
          doc.querySelectorAll('script,iframe,object,embed,form,link,meta,base,style').forEach((n: any) => n.remove());
          doc.querySelectorAll('*').forEach((el: any) => {
            for (const a of [...el.attributes]) {
              const v = String(a.value).trim().toLowerCase();
              if (a.name.startsWith('on') || ((a.name === 'href' || a.name === 'src' || a.name === 'action') && (v.startsWith('javascript:') || v.startsWith('data:text')))) el.removeAttribute(a.name);
            }
          });
          return doc.body;
        };
        const missing: string[] = [];
        for (const e of edits) {
          let el: any = null;
          try { el = g.document.querySelector(e.selector); } catch { el = null; }
          if (!el) { missing.push(e.selector); continue; }
          if (e.text !== undefined) { el.textContent = e.text; continue; }
          if (e.html === undefined) continue;
          const nodes = [...clean(e.html).childNodes];
          const pos = e.position ?? 'replace';
          if (pos === 'replace') el.replaceWith(...nodes);
          else if (pos === 'before') el.before(...nodes);
          else if (pos === 'after') el.after(...nodes);
          else if (pos === 'inside-start') el.prepend(...nodes);
          else el.append(...nodes);
        }
        return missing;
      }, spec.edits ?? []);
      await page.waitForTimeout(300);
      if (spec.scrollTo) await page.locator(spec.scrollTo).first().scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
      const png = await page.screenshot({ type: 'png' });
      return { png, unmatched };
    } finally {
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    }
  }

  /**
   * "Now" picture of one component (header, hero, a card grid, a form…) and what it is made of. With a
   * width, the page is shown at that width for the picture (e.g. 390 for a phone) and put back after.
   */
  async captureComponent(target: WebTarget, opts: { width?: number } = {}): Promise<{ png: Buffer; facts: ComponentFacts }> {
    const page = await this.ensure();
    const restore = opts.width && opts.width !== this.viewport.width ? this.viewport : null;
    if (restore) await page.setViewportSize({ width: opts.width!, height: 900 });
    try {
      const loc = (await this.locate(target)).first();
      await loc.waitFor({ state: 'attached', timeout: 5_000 }).catch(() => undefined);
      if (!(await loc.count())) throw new NoMatchError(`no element matches the target on ${page.url()}. Call web_snapshot to find the component (e.g. css "header", "section:nth-of-type(2)", "footer").`);
      await loc.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
      await page.waitForTimeout(250);
      const facts = await loc.evaluate((el: any) => {
        const g = globalThis as any;
        const r = el.getBoundingClientRect();
        const cs = (e: any) => g.getComputedStyle(e);
        const clip = (s: string, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
        const heading = el.querySelector('h1,h2,h3,h4');
        const button = el.querySelector('a[class*="btn"],button,[class*="button"],a[role="button"]');
        const own = cs(el);
        let bg = own.backgroundColor; let p = el;
        while (p && (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent')) { p = p.parentElement; bg = p ? cs(p).backgroundColor : 'rgb(255, 255, 255)'; }
        return {
          box: { x: Math.round(r.left + g.scrollX), y: Math.round(r.top + g.scrollY), width: Math.round(r.width), height: Math.round(r.height) },
          viewport: { width: g.innerWidth, height: g.innerHeight },
          text: clip(el.innerText, 2500),
          headings: [...el.querySelectorAll('h1,h2,h3,h4')].slice(0, 20).map((h: any) => `${h.tagName.toLowerCase()}: ${clip(h.innerText, 160)}`),
          actions: [...el.querySelectorAll('a,button')].filter((a: any) => clip(a.innerText, 80)).slice(0, 30).map((a: any) => ({ text: clip(a.innerText, 80), ...(a.getAttribute('href') ? { href: clip(a.getAttribute('href'), 300) } : {}) })),
          images: [...el.querySelectorAll('img')].slice(0, 20).map((i: any) => ({ alt: clip(i.alt, 160), src: clip(i.currentSrc || i.src, 500), width: i.naturalWidth, height: i.naturalHeight })),
          style: {
            fontFamily: clip(own.fontFamily, 160), color: own.color, background: bg, bodySize: own.fontSize,
            ...(heading ? { headingFont: clip(cs(heading).fontFamily, 160), headingColor: cs(heading).color, headingSize: cs(heading).fontSize } : {}),
            ...(button ? { buttonBackground: cs(button).backgroundColor, buttonColor: cs(button).color, buttonRadius: cs(button).borderRadius } : {}),
          },
        };
      }) as ComponentFacts;
      const b = facts.box;
      const png = await page.screenshot({ type: 'png', fullPage: true, clip: { x: Math.max(0, b.x), y: Math.max(0, b.y), width: Math.max(1, b.width), height: Math.max(1, Math.min(b.height, MAX_SHOT_HEIGHT)) } });
      return { png, facts };
    } finally {
      if (restore) await page.setViewportSize(restore).catch(() => undefined);
    }
  }

  /**
   * "After the change" picture drawn by the reviewer as HTML/CSS. It is rendered in its own browser context
   * with JavaScript off, no cookies, and every request blocked except GET images, fonts and stylesheets from
   * the site's own origins (so the concept can reuse its logo, photos and fonts). Nothing on the site changes.
   */
  async renderConcept(spec: ConceptSpec): Promise<Buffer> {
    if (!this.browser) await this.ensure();
    const context = await this.browser!.newContext({ viewport: { width: spec.width, height: spec.height ?? 800 }, javaScriptEnabled: false, serviceWorkers: 'block' });
    try {
      const origins = new Set(spec.allowOrigins);
      await context.route('**/*', (route) => {
        const req = route.request();
        const url = req.url();
        let origin = '';
        try { origin = new URL(url).origin; } catch { /* not a URL */ }
        const ok = url.startsWith('data:') || (req.method() === 'GET' && origins.has(origin) && ['image', 'font', 'stylesheet', 'media'].includes(req.resourceType()));
        return ok ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      const doc = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}body{max-height:${MAX_SHOT_HEIGHT}px;overflow:hidden}</style><style>${spec.css ?? ''}</style></head><body>${spec.html}</body></html>`;
      await page.setContent(doc, { waitUntil: 'load', timeout: 20_000 }).catch(() => undefined);
      return await page.screenshot(spec.height ? { type: 'png', clip: { x: 0, y: 0, width: spec.width, height: spec.height } } : { type: 'png', fullPage: true });
    } finally {
      await context.close().catch(() => undefined);
    }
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
      throw new NoMatchError(`no element matches the target on ${page.url()} (waited 5 s). Call web_snapshot to see the page's roles and names; text/label/name match a case-insensitive substring unless exact is true.`);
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
