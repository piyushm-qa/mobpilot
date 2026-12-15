import { CliToolError, type JsonCliRunner } from '@mobpilot/appium-runner';
import { NoMatchError, WebInputError } from './errors';

/** A ref from agent-browser's snapshot, with or without the leading @. */
export const WEB_REF = /^@?(e\d{1,6})$/;

/** agent-browser's answers that mean "that element is not on the page (any more)". */
const GONE = /Unknown ref|from a document that is no longer loaded|No element found|but none match/i;

export type ElementAction = 'click' | 'fill' | 'press' | 'check' | 'uncheck' | 'select' | 'hover' | 'text';

export interface AgentBrowserVitals { lcpMs?: number; fcpMs?: number; ttfbMs?: number; cls?: number; inpMs?: number }
export interface AgentBrowserRequest { method: string; url: string; status?: number }

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const field = (v: unknown, key: string): unknown => (v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined);

/**
 * One MobPilot session of agent-browser (Vercel Labs): Chrome driven over CDP by a native CLI. Every call names
 * the session; free text (URLs, typed text, keys, options) goes after `--`, so nothing a page or an agent
 * supplies can become a flag. Selectors are only refs (`@eN`) or the marker MobPilot puts on an element it
 * located itself, never text from the agent.
 */
export class AgentBrowserCli {
  constructor(private readonly run: JsonCliRunner, readonly session: string) {}

  call(args: string[], timeoutMs = 30_000): Promise<Record<string, unknown>> {
    return this.run(['--session', this.session, ...args], { timeoutMs });
  }

  /** Launches the session's Chrome (or reuses it) and returns its DevTools URL, for Playwright to attach. */
  async start(viewport: { width: number; height: number }): Promise<string> {
    await this.call(['open'], 60_000);
    await this.call(['set', 'viewport', String(viewport.width), String(viewport.height)]);
    const url = (await this.call(['get', 'cdp-url']))['cdpUrl'];
    if (typeof url !== 'string' || !/^wss?:\/\//.test(url)) throw new CliToolError('agent-browser gave no DevTools URL for its browser.', 'agent-browser', 'BAD_OUTPUT');
    return url;
  }

  /** Opens a web page; returns the tab's CDP target id. agent-browser would also open file: and data: URLs. */
  async goto(url: string): Promise<string | undefined> {
    if (!/^https?:\/\//i.test(url)) throw new WebInputError(`Only http and https pages can be opened (got ${url.slice(0, 80)}).`);
    const d = await this.call(['open', '--', url], 45_000);
    return typeof d['targetId'] === 'string' ? d['targetId'] : undefined;
  }

  /** Opens a new tab, blank or at a web page; it becomes the active one. Returns the tab's CDP target id. */
  async newTab(url?: string): Promise<string | undefined> {
    if (url !== undefined && !/^https?:\/\//i.test(url)) throw new WebInputError(`Only http and https pages can be opened (got ${url.slice(0, 80)}).`);
    const d = await this.call(url === undefined ? ['tab', 'new'] : ['tab', 'new', '--', url], 45_000);
    if (typeof d['targetId'] === 'string') return d['targetId'];
    return (await this.listTabs()).find((t) => t.active)?.targetId;
  }

  /**
   * Brings a tab to the front by its CDP target id; agent-browser's commands act on it from then on. Only ids
   * MobPilot read from the browser itself are passed, never text from the agent.
   */
  async switchTab(targetId: string): Promise<void> {
    if (!/^[A-Za-z0-9]{8,64}$/.test(targetId)) throw new WebInputError('Not a browser tab id.');
    await this.call(['tab', targetId]);
  }

  async closeTab(targetId: string): Promise<void> {
    if (!/^[A-Za-z0-9]{8,64}$/.test(targetId)) throw new WebInputError('Not a browser tab id.');
    await this.call(['tab', 'close', targetId]);
  }

  async listTabs(): Promise<{ targetId: string; url: string; title: string; active: boolean }[]> {
    const tabs = (await this.call(['tab', 'list']))['tabs'];
    if (!Array.isArray(tabs)) return [];
    return tabs.filter((t) => typeof field(t, 'targetId') === 'string').map((t) => ({
      targetId: field(t, 'targetId') as string,
      url: String(field(t, 'url') ?? ''),
      title: String(field(t, 'title') ?? ''),
      active: field(t, 'active') === true,
    }));
  }

  async nav(action: 'back' | 'forward' | 'reload'): Promise<void> {
    await this.call([action], 45_000);
  }

  /** Full accessibility snapshot (not -i, so static text stays), each element tagged `[ref=eN]`. */
  async snapshot(): Promise<string> {
    const s = (await this.call(['snapshot']))['snapshot'];
    return typeof s === 'string' ? s : '';
  }

  /** Acts on `@eN` or MobPilot's own marker selector. Returns the element's text for `text`. */
  async act(selector: string, action: ElementAction, value?: string): Promise<string | undefined> {
    return this.element(async () => {
      switch (action) {
        case 'fill': await this.call(['fill', selector, '--', value ?? '']); return undefined;
        case 'select': await this.call(['select', selector, '--', value ?? '']); return undefined;
        case 'press':
          await this.call(['focus', selector]);
          await this.call(['press', '--', value ?? 'Enter']);
          return undefined;
        case 'text': {
          const t = (await this.call(['get', 'text', selector]))['text'];
          return typeof t === 'string' ? t : '';
        }
        default: await this.call([action, selector]); return undefined;
      }
    });
  }

  /** Viewport px box of `@eN`, or null when the element has none (hidden). */
  async box(ref: string): Promise<{ x: number; y: number; width: number; height: number } | null> {
    const d = await this.element(() => this.call(['get', 'box', ref]));
    const x = num(d['x']); const y = num(d['y']); const width = num(d['width']); const height = num(d['height']);
    return x !== undefined && y !== undefined && width && height ? { x, y, width, height } : null;
  }

  /** A click at viewport px, as the user's click on the Studio mirror. */
  async clickAt(x: number, y: number): Promise<void> {
    await this.call(['mouse', 'move', String(Math.round(x)), String(Math.round(y))]);
    await this.call(['mouse', 'down', 'left']);
    await this.call(['mouse', 'up', 'left']);
  }

  /** Wheel scroll at the pointer (where the last click was), like a mouse wheel over the mirror. */
  async wheel(dy: number): Promise<void> {
    await this.call(['mouse', 'wheel', String(Math.round(dy))]);
  }

  async typeText(text: string): Promise<void> {
    await this.call(['keyboard', 'type', '--', text], 60_000);
  }

  async press(key: string): Promise<void> {
    await this.call(['press', '--', key]);
  }

  /**
   * Core Web Vitals as agent-browser measures them: it reloads the current page and measures that load (what was
   * typed into the page is lost, and refs from before are gone). Absent = not reported.
   */
  async vitals(): Promise<AgentBrowserVitals> {
    const d = await this.call(['vitals'], 30_000);
    const lcp = d['lcp']; const cls = d['cls']; const inp = d['inp'];
    return {
      lcpMs: num(lcp) ?? num(field(lcp, 'startTime')),
      fcpMs: num(d['fcp']),
      ttfbMs: num(d['ttfb']),
      cls: num(cls) ?? num(field(cls, 'score')),
      inpMs: num(inp) ?? num(field(inp, 'value')) ?? num(field(inp, 'duration')),
    };
  }

  async clearRequests(): Promise<void> {
    await this.call(['network', 'requests', '--clear']);
  }

  /** Requests tracked since the last clear (or since the browser opened). */
  async requests(): Promise<AgentBrowserRequest[]> {
    const list = (await this.call(['network', 'requests']))['requests'];
    return (Array.isArray(list) ? list : []).map((r) => ({
      method: String(field(r, 'method') ?? 'GET'),
      url: String(field(r, 'url') ?? ''),
      status: num(field(r, 'status')),
    }));
  }

  /** Closes this session only (never `close --all`, which would close other sessions too). */
  async close(): Promise<void> {
    await this.call(['close'], 20_000);
  }

  /** "No such element" answers become NoMatchError (404) with what to do next. */
  private async element<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof CliToolError && GONE.test(e.message)) {
        throw new NoMatchError(`${e.message}. Refs belong to one page load: call web_snapshot again and use a ref from it.`);
      }
      throw e;
    }
  }
}

/** Checks a ref from the agent; returns it as `@eN`. */
export function refSelector(ref: string): string {
  const m = WEB_REF.exec(ref.trim());
  if (!m) throw new WebInputError(`"${ref.slice(0, 40)}" is not a ref. Refs look like e12, from web_snapshot's [ref=e12].`);
  return `@${m[1]}`;
}
