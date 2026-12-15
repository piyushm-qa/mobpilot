import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { CliToolError, sessionName, type JsonCliRunner } from '@mobpilot/appium-runner';
import type { LayoutScreen, WebPerfReport } from '@mobpilot/shared';
import { AgentBrowserCli, refSelector } from './agent-browser';
import { NoMatchError, PageCrashedError, WebInputError } from './errors';
import { collectLayout } from './layout-boxes';

export { NoMatchError, PageCrashedError, WebInputError } from './errors';

/** A page that crashes again this soon after being reopened is not reopened on every call (each mirror frame). */
const REOPEN_GAP_MS = 20_000;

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
  /** The project tab the line came from. */
  tab?: string;
}

/** The CDP target id of a page: how agent-browser names a tab. */
async function targetIdOf(page: Page): Promise<string | undefined> {
  const s = await page.context().newCDPSession(page).catch(() => null);
  const info = await s?.send('Target.getTargetInfo').catch(() => null);
  await s?.detach().catch(() => undefined);
  return info?.targetInfo.targetId;
}

export type WebDriverMode = 'agent-browser' | 'playwright';

/** The Chromium Playwright installed, for agent-browser to use; undefined when it isn't there. */
export function playwrightChromiumPath(): string | undefined {
  try {
    const p = chromium.executablePath();
    return existsSync(p) ? p : undefined;
  } catch {
    return undefined;
  }
}

/** Query values that look like credentials are hidden before a URL reaches the agent. */
const SECRET_PARAM = /token|key|secret|pass|auth|sig|session|code|credential/i;
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    for (const k of [...u.searchParams.keys()]) if (SECRET_PARAM.test(k)) u.searchParams.set(k, 'REDACTED');
    if (u.username || u.password) { u.username = ''; u.password = ''; }
    return u.toString().slice(0, 300);
  } catch {
    return raw.slice(0, 300);
  }
}

/**
 * The live, headless browser behind a Web project's Studio mirror. The agent and the user drive the same page.
 *
 * Two drivers. With agent-browser (the default), agent-browser launches Chrome and does what the agent asks:
 * opening pages, snapshots with refs, clicks, typing, Web Vitals and requests. Playwright attaches to that same
 * Chrome over CDP for what agent-browser has no fast or equal way to do: mirror frames and evidence screenshots
 * (one call, not a 0.8 s file round trip), the console and failed-request log as events happen, WebM recording,
 * and the Product insights pictures. With Playwright (Settings → Drivers, or when agent-browser can't run here),
 * Playwright does everything, as before.
 */
export class LiveBrowser {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private launching: Promise<Page> | null = null;
  private readonly consoleLog: ConsoleEntry[] = [];
  /** The page being recorded: a recording stays on its tab when another tab comes to the front. */
  private recording: { path: string; startedAt: string; page: Page; onEnd?: () => void } | null = null;
  /** CDP target id of `page`, so a page agent-browser opens elsewhere is followed. */
  private targetId: string | undefined;
  /**
   * The project's browser tabs, one per project URL, by key (`projectWebTabs`), with the CDP target id
   * agent-browser switches tabs by. `page` is always the page of the tab in front, so every method below acts
   * on that tab.
   */
  private readonly tabMap = new Map<string, { page: Page; targetId?: string }>();
  private activeTab: string | undefined;
  /** Pages whose events are already listened to, so a tab that comes back to the front isn't watched twice. */
  private readonly watched = new WeakSet<Page>();
  /** A separate Playwright Chrome for concept pictures, so agent-browser's Chrome never gets a stray tab. */
  private conceptBrowser: Browser | null = null;
  /** Playwright driver only: responses since the last performance reading started. */
  private responses: { method: string; url: string; status?: number; startedAt: number }[] = [];
  /** Why agent-browser is not driving this browser although it was chosen. */
  private fallback: string | undefined;
  /** Pages whose Chrome process crashed: Playwright never uses them again, so the next call reopens the page. */
  private readonly crashedPages = new WeakSet<Page>();
  private reopenedAt = 0;
  readonly viewport = { width: 1280, height: 800 };

  constructor(private ab?: AgentBrowserCli) {}

  /** Which tool drives the page, and why it is Playwright when agent-browser was chosen. */
  driver(): { driver: WebDriverMode; reason?: string } {
    return this.ab ? { driver: 'agent-browser' } : { driver: 'playwright', ...(this.fallback ? { reason: this.fallback } : {}) };
  }

  /**
   * Returns the page in front, launching Chromium once even under concurrent callers. `tab` names the first
   * project tab: the page the browser starts on is filed under it.
   */
  ensure(startUrl?: string, tab?: string): Promise<Page> {
    const page = this.page;
    const alive = page && !page.isClosed();
    if (alive && !this.crashedPages.has(page)) {
      if (tab && !this.tabMap.size) this.adopt(tab);
      return Promise.resolve(page);
    }
    // Named before the start page loads, so its first console lines belong to the tab.
    if (!alive && tab && !this.tabMap.size) this.activeTab = tab;
    this.launching ??= (alive ? this.reopen(page) : this.launch(startUrl).then((p) => {
      if (tab && !this.tabMap.size) this.adopt(tab);
      return this.page ?? p;
    })).finally(() => { this.launching = null; });
    return this.launching;
  }

  /** Files the page in front as the project tab `key`. */
  private adopt(key: string): void {
    if (!this.page) return;
    this.tabMap.set(key, { page: this.page, targetId: this.targetId });
    this.activeTab = key;
  }

  /**
   * Brings the project tab `key` to the front, opening it at `url` the first time. A tab that is already open
   * comes back as it was left: the same page, still signed in, nothing reloaded. Only the tab in front is
   * mirrored and acted on; Chrome slows the others down until they come back.
   */
  async openTab(key: string, url: string): Promise<void> {
    await this.ensure();
    if (this.activeTab === key) return;
    const ab = this.ab;
    const current = this.activeTab ? this.tabMap.get(this.activeTab) : undefined;
    // agent-browser switches tabs by target id: learn the one in front before leaving it.
    if (ab && current && !current.targetId) current.targetId = await targetIdOf(current.page);
    const tab = this.tabMap.get(key);
    if (tab && !tab.page.isClosed() && !this.crashedPages.has(tab.page)) {
      if (ab) {
        tab.targetId ??= await targetIdOf(tab.page);
        if (!tab.targetId) throw new Error('MobPilot could not find that tab in the browser. Close the browser from the Studio and open it again.');
        await ab.switchTab(tab.targetId);
      } else {
        await tab.page.bringToFront();
      }
      this.show(key, tab.page, tab.targetId);
      return;
    }
    let start = url;
    if (tab) {
      // The tab's page crashed while it was in the background: open its address again in a new tab (same
      // browser, so the cookies stay) and drop the dead one.
      const last = tab.page.url();
      if (/^https?:\/\//i.test(last)) start = last;
      this.pushConsole('error', `The page crashed (Chrome's page process stopped) on ${redactUrl(last)}. MobPilot reopened it.`, key);
      if (ab && tab.targetId) await ab.closeTab(tab.targetId).catch(() => undefined);
      else await tab.page.close().catch(() => undefined);
      this.tabMap.delete(key);
    }
    if (ab) {
      // Opened blank and listened to before the page loads, so its first console lines and failed requests are kept.
      const targetId = await ab.newTab();
      const page = targetId ? await this.pageFor(targetId, 5_000) : undefined;
      if (!page) throw new Error('The browser opened the tab, but MobPilot could not attach to it. Try again.');
      this.watch(page);
      this.show(key, page, targetId);
      await this.goto(start).catch((e: Error) => this.pushConsole('error', e.message, key));
      return;
    }
    const page = await this.context!.newPage();
    this.watch(page);
    await page.screencast.showActions({ duration: 900, position: 'top-right', fontSize: 18 }).catch(() => undefined);
    this.show(key, page, undefined);
    await page.goto(start, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch((e: Error) => this.pushConsole('error', e.message, key));
  }

  /** Makes `page` the front tab, filed under `key`. */
  private show(key: string, page: Page, targetId: string | undefined): void {
    this.tabMap.set(key, { page, targetId });
    this.activeTab = key;
    this.page = page;
    this.context = page.context();
    this.targetId = targetId;
  }

  /** The project tabs that are open, and which one is in front. */
  openTabs(): { key: string; url: string; active: boolean }[] {
    return [...this.tabMap].filter(([, t]) => !t.page.isClosed()).map(([key, t]) => ({ key, url: t.page.url(), active: key === this.activeTab }));
  }

  /** The project tab in front, once the browser has one. */
  activeTabKey(): string | undefined {
    return this.activeTab;
  }

  /**
   * Brings the page back after Chrome's page process crashed. Playwright treats a crashed page as dead for good,
   * even after Chrome gives the tab a new process, so every mirror frame, screenshot and located action failed
   * with "Target crashed" until MobPilot restarted. The page comes back at its address; what was typed in it is
   * lost. The site's cookies stay, so a signed-in user stays signed in.
   */
  private async reopen(dead: Page): Promise<Page> {
    const url = dead.url();
    const since = Date.now() - this.reopenedAt;
    if (since < REOPEN_GAP_MS) {
      throw new PageCrashedError(`The page crashed again ${Math.round(since / 1000)} s after MobPilot reopened it (${redactUrl(url)}). MobPilot reopens it once more in ${Math.ceil((REOPEN_GAP_MS - since) / 1000)} s. If it keeps crashing, the page may be using more memory than the browser has.`);
    }
    this.reopenedAt = Date.now();
    this.pushConsole('error', `The page crashed (Chrome's page process stopped) on ${redactUrl(url)}. MobPilot reopened it.`, this.tabOf(dead));
    const web = /^https?:\/\//i.test(url);
    const old = this.browser;
    if (this.ab) {
      // agent-browser's Chrome and session go on (so the cookies stay), but its tab answers no DevTools call until
      // it loads again, and Playwright's hold on it is dead. Load the address in that tab, then attach Playwright anew.
      const ab = this.ab;
      // The other tabs are found again by target id once Playwright has attached anew.
      for (const t of this.tabMap.values()) if (t.page !== dead) t.targetId ??= await targetIdOf(t.page);
      this.browser = null;
      this.context = null;
      this.page = null;
      await old?.close().catch(() => undefined);
      let target: string | undefined;
      try {
        if (web) target = await ab.goto(url);
        else await ab.nav('reload');
      } catch (e) {
        this.pushConsole('error', (e as Error).message);
        await ab.nav('reload').catch(() => undefined);
      }
      const page = await this.launch();
      if (target) await this.follow(target);
      return this.page ?? page;
    }
    let page: Page;
    if (this.context && old?.isConnected()) {
      // Playwright's own Chrome: a new tab in the same context, so the cookies stay.
      page = await this.context.newPage();
      this.watch(page);
      this.page = page;
      this.targetId = undefined;
      const key = this.tabOf(dead);
      if (key) this.tabMap.set(key, { page });
      await page.screencast.showActions({ duration: 900, position: 'top-right', fontSize: 18 }).catch(() => undefined);
      await dead.close().catch(() => undefined);
    } else {
      this.browser = null;
      this.context = null;
      this.page = null;
      page = await this.launch();
    }
    if (web) await this.goto(url).catch((e: Error) => this.pushConsole('error', e.message));
    return this.page ?? page;
  }

  private async launch(startUrl?: string): Promise<Page> {
    let page: Page | undefined;
    if (this.ab) {
      try {
        const cdpUrl = await this.ab.start(this.viewport);
        const browser = await chromium.connectOverCDP(cdpUrl);
        this.browser = browser;
        const pages = browser.contexts().flatMap((c) => c.pages());
        // Attached anew (after a crash): each project tab is the page with its target id; the one in front stays in front.
        await this.rebind(pages);
        page = (this.activeTab ? this.tabMap.get(this.activeTab)?.page : undefined)
          ?? pages.find((p) => !p.url().startsWith('chrome://'))
          ?? (await (browser.contexts()[0] ?? (await browser.newContext())).newPage());
        this.context = page.context();
      } catch (e) {
        // Only "agent-browser can't run here" falls back; any other failure is reported as it is.
        if (!(e instanceof CliToolError && e.code === 'UNAVAILABLE')) throw e;
        this.fallback = `agent-browser can't run here: ${e.message.slice(0, 200)}`;
        this.ab = undefined;
      }
    }
    if (!page) {
      this.browser = await chromium.launch({ headless: true });
      this.context = await this.browser.newContext({ viewport: this.viewport });
      page = await this.context.newPage();
    }
    const browser = this.browser!;
    // agent-browser's daemon ends after an hour idle: its Chrome goes with it, and the next call starts afresh.
    browser.on('disconnected', () => {
      if (this.browser !== browser) return;
      this.browser = null; this.context = null; this.page = null;
      this.tabMap.clear(); this.activeTab = undefined;
    });
    for (const t of this.tabMap.values()) this.watch(t.page);
    this.watch(page);
    this.page = page;
    this.targetId = this.activeTab ? this.tabMap.get(this.activeTab)?.targetId : undefined;
    // Playwright's action annotations highlight its own clicks/fills on the page, so the mirror and recordings
    // show what the agent did. agent-browser's actions are shown by the Studio overlay instead.
    if (!this.ab) await page.screencast.showActions({ duration: 900, position: 'top-right', fontSize: 18 }).catch(() => undefined);
    if (startUrl) await this.goto(startUrl).catch((e: Error) => this.pushConsole('error', e.message));
    return page;
  }

  private watch(page: Page): void {
    if (this.watched.has(page)) return;
    this.watched.add(page);
    const tab = (): string | undefined => this.tabOf(page);
    page.on('crash', () => this.crashedPages.add(page));
    page.on('console', (m) => this.pushConsole(m.type(), m.text(), tab()));
    page.on('pageerror', (e) => this.pushConsole('pageerror', e.message, tab()));
    page.on('requestfailed', (r) => {
      this.pushConsole('network', `${r.method()} ${redactUrl(r.url())} — ${r.failure()?.errorText ?? 'failed'}`, tab());
      if (!this.ab) this.trackResponse({ method: r.method(), url: r.url(), startedAt: r.timing().startTime });
    });
    page.on('response', (r) => {
      const status = r.status();
      if (status >= 400) this.pushConsole('network', `${r.request().method()} ${redactUrl(r.url())} — HTTP ${status}`, tab());
      if (!this.ab) this.trackResponse({ method: r.request().method(), url: r.url(), status, startedAt: r.request().timing().startTime });
    });
  }

  /** The project tab `page` belongs to. */
  private tabOf(page: Page): string | undefined {
    for (const [key, t] of this.tabMap) if (t.page === page) return key;
    return page === this.page ? this.activeTab : undefined;
  }

  /** After Playwright attached anew: points each project tab at its page in the new connection, by target id. */
  private async rebind(pages: Page[]): Promise<void> {
    if (!this.tabMap.size) return;
    const byTarget = new Map<string, Page>();
    for (const p of pages) {
      const id = await targetIdOf(p);
      if (id) byTarget.set(id, p);
    }
    for (const [key, t] of [...this.tabMap]) {
      const p = t.targetId ? byTarget.get(t.targetId) : undefined;
      if (p) this.tabMap.set(key, { page: p, targetId: t.targetId });
      else this.tabMap.delete(key);
    }
    if (this.activeTab && !this.tabMap.has(this.activeTab)) this.activeTab = undefined;
  }

  /** The Playwright page of a CDP target. A tab agent-browser has just opened can take a moment to show up. */
  private async pageFor(targetId: string, waitMs = 0): Promise<Page | undefined> {
    const until = Date.now() + waitMs;
    for (;;) {
      for (const p of this.browser?.contexts().flatMap((c) => c.pages()) ?? []) {
        if (await targetIdOf(p) === targetId) return p;
      }
      if (Date.now() >= until) return undefined;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  private trackResponse(r: { method: string; url: string; status?: number; startedAt: number }): void {
    this.responses.push(r);
    if (this.responses.length > 5000) this.responses.splice(0, this.responses.length - 5000);
  }

  /** agent-browser opened the page in another tab: watch that tab from now on. */
  private async follow(targetId: string): Promise<void> {
    if (!this.browser || targetId === this.targetId) return;
    const page = await this.pageFor(targetId);
    if (!page) return;
    this.watch(page);
    // A page of another project tab brings that tab to the front; otherwise the tab in front now shows this page.
    const owner = [...this.tabMap].find(([, t]) => t.page === page || t.targetId === targetId)?.[0];
    if (owner) this.activeTab = owner;
    if (this.activeTab) this.tabMap.set(this.activeTab, { page, targetId });
    this.page = page;
    this.context = page.context();
    this.targetId = targetId;
  }

  private pushConsole(type: string, text: string, tab = this.activeTab): void {
    this.consoleLog.push({ ts: new Date().toISOString(), type, text: text.slice(0, 2000), ...(tab ? { tab } : {}) });
    if (this.consoleLog.length > 500) this.consoleLog.splice(0, this.consoleLog.length - 500);
  }

  isRunning(): boolean {
    return this.page !== null && !this.page.isClosed() && !!this.browser?.isConnected();
  }

  url(): string {
    return this.page?.url() ?? '';
  }

  async title(): Promise<string> {
    return this.page ? this.page.title() : '';
  }

  /** The console and failed-request log; with `tab`, only that tab's lines (and those from before tabs had names). */
  console(limit = 100, tab?: string): ConsoleEntry[] {
    const log = tab ? this.consoleLog.filter((e) => !e.tab || e.tab === tab) : this.consoleLog;
    return log.slice(-limit);
  }

  async goto(url: string): Promise<void> {
    const page = await this.ensure();
    if (this.ab) {
      const target = await this.ab.goto(url);
      if (target) await this.follow(target);
      return;
    }
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  }

  async nav(action: 'back' | 'forward' | 'reload'): Promise<void> {
    const page = await this.ensure();
    if (this.ab) return this.ab.nav(action);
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

  /** The boxes of what the page shows, for the layout review (gaps, alignment, cut-off text…). Reads only. */
  async layout(): Promise<LayoutScreen> {
    const page = await this.ensure();
    return page.evaluate(collectLayout);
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
    let host: Browser;
    if (this.ab || this.fallback !== undefined) {
      this.conceptBrowser = this.conceptBrowser?.isConnected() ? this.conceptBrowser : await chromium.launch({ headless: true });
      host = this.conceptBrowser;
    } else {
      if (!this.browser) await this.ensure();
      host = this.browser!;
    }
    const context = await host.newContext({ viewport: { width: spec.width, height: spec.height ?? 800 }, javaScriptEnabled: false, serviceWorkers: 'block' });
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
    if (this.ab) return this.ab.clickAt(x, y);
    await page.mouse.click(x, y);
  }

  async scroll(dy: number): Promise<void> {
    const page = await this.ensure();
    if (this.ab) return this.ab.wheel(dy);
    await page.mouse.wheel(0, dy);
  }

  async type(text: string): Promise<void> {
    const page = await this.ensure();
    if (this.ab) return this.ab.typeText(text);
    await page.keyboard.type(text, { delay: 10 });
  }

  async press(key: string): Promise<void> {
    const page = await this.ensure();
    if (this.ab) return this.ab.press(key);
    await page.keyboard.press(key);
  }

  /**
   * The agent's structured view of the page: agent-browser's full accessibility snapshot with a `[ref=eN]` on
   * each element, or Playwright's ARIA snapshot (no refs) with the Playwright driver.
   */
  async ariaSnapshot(): Promise<string> {
    const page = await this.ensure();
    if (this.ab) return this.ab.snapshot();
    return page.locator('body').ariaSnapshot({ timeout: 10_000 });
  }

  /**
   * Measures a fresh load of the current page: reloads it (so what was typed is lost and refs from before are
   * gone), then reads Core Web Vitals and the requests that load made. A value the browser did not report is
   * listed in `unavailable` with the reason, never given as 0.
   */
  async performance(): Promise<WebPerfReport> {
    const page = await this.ensure();
    const since = new Date().toISOString();
    let vitals: WebPerfReport['vitals'];
    let requests: { method: string; url: string; status?: number }[];
    if (this.ab) {
      await this.ab.clearRequests();
      vitals = await this.ab.vitals();
      requests = await this.ab.requests();
    } else {
      this.responses = [];
      const reloadAt = Date.now();
      await page.reload({ waitUntil: 'load', timeout: 45_000 });
      await page.waitForTimeout(1000);
      vitals = await pageVitals(page);
      // Only requests this load started: a late answer to a request from before the reload is not counted.
      requests = this.responses.splice(0).filter((r) => r.startedAt >= reloadAt);
    }
    const unavailable: Record<string, string> = {};
    const why: Record<string, string> = {
      lcpMs: 'the page reported no largest contentful paint (nothing large was drawn, or it was still loading).',
      fcpMs: 'the page reported no first contentful paint.',
      ttfbMs: 'the browser has no navigation timing for this page.',
      cls: 'the browser reported no layout-shift data for this page.',
      inpMs: 'INP needs someone to interact with the page after it loads; this measurement reloads the page, so there was no interaction to time.',
    };
    for (const [k, reason] of Object.entries(why)) {
      if (vitals[k as keyof WebPerfReport['vitals']] === undefined) unavailable[k] ??= reason;
    }
    return {
      timestamp: new Date().toISOString(),
      url: redactUrl(page.url()),
      driver: this.ab ? 'agent-browser' : 'playwright',
      vitals,
      failedRequests: requests.filter((r) => r.status !== undefined && r.status >= 400).slice(0, 50).map((r) => ({ method: r.method, url: redactUrl(r.url), status: r.status! })),
      requestCount: requests.length,
      noResponseCount: requests.filter((r) => r.status === undefined).length,
      requestsSince: since,
      unavailable,
    };
  }

  /** Starts a WebM screen recording of the live page. `onEnd`: the browser or the page was closed while it ran. */
  async startRecording(path: string, onEnd?: () => void): Promise<void> {
    if (this.recording) return;
    const page = await this.ensure();
    await page.screencast.start({ path, size: this.viewport });
    const recording = { path, startedAt: new Date().toISOString(), page, onEnd };
    this.recording = recording;
    page.once('close', () => { if (this.recording === recording) { this.recording = null; onEnd?.(); } });
  }

  /** Stops the recording, on the tab it started on; resolves with the finished file's path. */
  async stopRecording(): Promise<string> {
    const r = this.recording;
    if (!r) throw new Error('No recording in progress');
    this.recording = null;
    await r.page.screencast.stop();
    return r.path;
  }

  recordingState(): { recording: boolean; startedAt?: string } {
    return { recording: !!this.recording, startedAt: this.recording?.startedAt };
  }

  /** Bounding box (viewport px) of the element a target resolves to. */
  async boundingBox(target: WebTarget): Promise<{ x: number; y: number; width: number; height: number } | null> {
    if (target.ref) {
      await this.ensure();
      if (!this.ab) throw this.noRefs();
      return this.ab.box(refSelector(target.ref));
    }
    const loc = await this.locate(target);
    return (await loc.count()) ? loc.first().boundingBox({ timeout: 5_000 }).catch(() => null) : null;
  }

  private noRefs(): WebInputError {
    return new WebInputError(`Refs come from agent-browser, and this browser is driven by Playwright${this.fallback ? ` (${this.fallback})` : ' (Settings → Drivers)'}. Name the element by role and name, label, placeholder, text, testId or css.`);
  }

  private async locate(target: WebTarget) {
    const page = await this.ensure();
    if (target.ref) throw new WebInputError('A ref works with web_act and bug marks. For this, name the element by role and name, label, placeholder, text, testId or css.');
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
    if (target.ref) {
      await this.ensure();
      if (!this.ab) throw this.noRefs();
      const sel = refSelector(target.ref);
      const text = await this.ab.act(sel, action.type, action.value);
      return action.type === 'text' ? (text ?? '').slice(0, 4000) : `${action.type} ok (ref ${sel.slice(1)})`;
    }
    let loc = await this.locate(target);
    // Like Playwright's auto-wait: give a page that is still rendering (after a click/navigation) a moment.
    await loc.first().waitFor({ state: 'attached', timeout: 5_000 }).catch(() => undefined);
    const count = await loc.count();
    if (count === 0) {
      const page = await this.ensure();
      throw new NoMatchError(`no element matches the target on ${page.url()} (waited 5 s). Call web_snapshot to see the page's roles and names; text/label/name match a case-insensitive substring unless exact is true.`);
    }
    if (count > 1 && target.nth === undefined) loc = loc.first();
    if (this.ab) {
      // Located with Playwright's rules (the ones the exported tests use: case-insensitive substrings unless
      // exact), then marked so agent-browser acts on exactly that element.
      const ab = this.ab;
      const mark = randomBytes(6).toString('hex');
      const sel = `[data-mobpilot-target="${mark}"]`;
      await loc.evaluate((el: any, m: string) => el.setAttribute('data-mobpilot-target', m), mark, { timeout: 10_000 });
      try {
        const text = await ab.act(sel, action.type, action.value);
        if (action.type === 'text') return (text ?? '').slice(0, 4000);
      } finally {
        await this.page?.evaluate((s: string) => (globalThis as any).document.querySelector(s)?.removeAttribute('data-mobpilot-target'), sel).catch(() => undefined);
      }
      return `${action.type} ok (${count} match${count === 1 ? '' : 'es'})`;
    }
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
    const ended = this.recording?.onEnd;
    if (this.recording) await this.stopRecording().catch(() => undefined);
    ended?.();
    const browser = this.browser;
    this.browser = null;
    this.context = null;
    this.page = null;
    this.tabMap.clear();
    this.activeTab = undefined;
    // With agent-browser this only disconnects Playwright; closing the session below ends its Chrome.
    try { await browser?.close(); } catch { /* already gone */ }
    if (this.ab) await this.ab.close().catch(() => undefined);
    try { await this.conceptBrowser?.close(); } catch { /* already gone */ }
    this.conceptBrowser = null;
  }
}

/** Web Vitals read in the page with the Playwright driver. CLS here is the sum of all shifts without input. */
async function pageVitals(page: Page): Promise<WebPerfReport['vitals']> {
  const r = await page.evaluate(async () => {
    const g = globalThis as any;
    const nav = g.performance.getEntriesByType('navigation')[0];
    const fcp = g.performance.getEntriesByName('first-contentful-paint')[0];
    const observe = (type: string, pick: (entries: any[]) => number | undefined) => new Promise<number | undefined>((done) => {
      try {
        const seen: any[] = [];
        const po = new g.PerformanceObserver((l: any) => seen.push(...l.getEntries()));
        po.observe({ type, buffered: true });
        g.setTimeout(() => { po.disconnect(); done(pick(seen)); }, 150);
      } catch { done(undefined); }
    });
    const lcp = await observe('largest-contentful-paint', (e) => e.at(-1)?.startTime);
    const cls = await observe('layout-shift', (e) => e.reduce((s: number, x: any) => (x.hadRecentInput ? s : s + x.value), 0));
    return { ttfb: nav?.responseStart, fcp: fcp?.startTime, lcp, cls } as Record<string, number | undefined>;
  }).catch(() => ({} as Record<string, number | undefined>));
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) / 1000 : undefined);
  return { ttfbMs: n(r['ttfb']), fcpMs: n(r['fcp']), lcpMs: n(r['lcp']), cls: n(r['cls']) };
}

export interface WebTarget {
  /** A ref from web_snapshot (`e12` or `@e12`): agent-browser driver only. */
  ref?: string;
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

/**
 * One live browser per project portal (each web URL: web app, admin panel…), keyed "<projectId>::<portal>".
 * Each portal has its own Chrome, so its sign-in, its page and its refs are its own: two agents can test two
 * portals of one project at the same time, and signing in to one never signs the other out.
 */
const browsers = new Map<string, LiveBrowser>();
const browserKey = (projectId: string, portal = ''): string => `${projectId}::${portal}`;

interface LiveSetup {
  /** The driver chosen in Settings; read when a project's browser is created. */
  mode: () => WebDriverMode;
  /** Runs agent-browser (adds --json, no shell). Without it every browser uses Playwright. */
  agentBrowser?: JsonCliRunner;
}
let setup: LiveSetup = { mode: () => 'playwright' };

/** Called once by the server: which driver new browsers use and how to run agent-browser. */
export function configureLiveBrowsers(s: LiveSetup): void {
  setup = s;
}

/** The live browser of one portal of a project (a tab key such as "admin-panel"); no portal is the project's own. */
export function liveBrowser(projectId: string, portal?: string): LiveBrowser {
  const key = browserKey(projectId, portal);
  let b = browsers.get(key);
  if (!b) {
    const session = sessionName('mobpilot-web', portal ? `${projectId}-${portal}` : projectId);
    const ab = setup.mode() === 'agent-browser' && setup.agentBrowser ? new AgentBrowserCli(setup.agentBrowser, session) : undefined;
    b = new LiveBrowser(ab);
    browsers.set(key, b);
  }
  return b;
}

/** The portals of a project whose browser exists now, with their browsers. */
export function liveBrowsers(projectId: string): { portal: string; browser: LiveBrowser }[] {
  const prefix = browserKey(projectId);
  return [...browsers].filter(([k]) => k.startsWith(prefix)).map(([k, browser]) => ({ portal: k.slice(prefix.length), browser }));
}

/** Closes one portal's browser, or every browser of the project when no portal is named. */
export async function closeLiveBrowser(projectId: string, portal?: string): Promise<void> {
  const keys = portal === undefined ? liveBrowsers(projectId).map((b) => browserKey(projectId, b.portal)) : [browserKey(projectId, portal)];
  await Promise.all(keys.map(async (k) => {
    const b = browsers.get(k);
    browsers.delete(k);
    await b?.close();
  }));
}

export async function closeAllLiveBrowsers(): Promise<void> {
  const all = [...browsers.values()];
  browsers.clear();
  await Promise.all(all.map((b) => b.close()));
}
