import type { Point } from '@mobpilot/shared';

/**
 * A client for WebDriverAgent, the test app Appium runs on an iPhone to drive its UI
 * (github.com/appium/WebDriverAgent). Requests reach it through Apple's USB service (usbmux.ts).
 *
 * Coordinates sent to WebDriverAgent are in points. Screenshots are in pixels; the engine converts.
 */

export class WdaError extends Error {
  override readonly name = 'WdaError';
  constructor(message: string, readonly status: number, readonly error?: string) {
    super(message);
  }
}

type Fetch = typeof fetch;

export interface WdaAlert { text: string; buttons: string[] }
export interface WdaActiveApp { bundleId: string; name?: string; pid?: number }

export class WdaClient {
  private session: string | undefined;

  constructor(readonly baseUrl: string, private readonly http: Fetch = fetch) {}

  private async call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, timeoutMs = 60_000): Promise<T> {
    const res = await this.http(`${this.baseUrl}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json: { value?: unknown; sessionId?: string } = {};
    try { json = text ? JSON.parse(text) as typeof json : {}; } catch { /* not JSON */ }
    const v = json.value as { error?: string; message?: string } | undefined;
    if (!res.ok || (v && typeof v === 'object' && typeof v.error === 'string')) {
      throw new WdaError(v?.message || v?.error || `WebDriverAgent answered ${res.status}`, res.status, v?.error);
    }
    if (json.sessionId && path === '/session') this.session = json.sessionId;
    return json.value as T;
  }

  /** True once WebDriverAgent answers on its port. */
  async ready(timeoutMs = 3000): Promise<boolean> {
    try {
      const v = await this.call<{ ready?: boolean }>('GET', '/status', undefined, timeoutMs);
      return v?.ready !== false;
    } catch {
      return false;
    }
  }

  /** The session most commands need; one is opened on first use and reopened if it went away. */
  private async sid(): Promise<string> {
    if (this.session) return this.session;
    const v = await this.call<{ sessionId?: string }>('POST', '/session', { capabilities: { alwaysMatch: {} } });
    this.session ??= v?.sessionId;
    if (!this.session) throw new WdaError('WebDriverAgent did not open a session', 500);
    return this.session;
  }

  /** Runs a session command; when the session has expired (WebDriverAgent restarted) it opens a new one once. */
  private async inSession<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const sid = await this.sid();
    try {
      return await this.call<T>(method, `/session/${sid}${path}`, body);
    } catch (e) {
      if (e instanceof WdaError && (e.error === 'invalid session id' || e.status === 404 && /session/i.test(e.message))) {
        this.session = undefined;
        return this.call<T>(method, `/session/${await this.sid()}${path}`, body);
      }
      throw e;
    }
  }

  async screenshot(): Promise<Buffer> {
    return Buffer.from(await this.call<string>('GET', '/screenshot'), 'base64');
  }

  /** The screen's element tree as XML. */
  async source(): Promise<string> {
    return this.call<string>('GET', '/source?format=xml');
  }

  /** Screen size in points. */
  async windowSize(): Promise<{ width: number; height: number }> {
    return this.inSession('GET', '/window/size');
  }

  /** Pixels per point (2 or 3 on current iPhones). */
  async scale(): Promise<number> {
    try {
      const v = await this.inSession<{ scale?: number }>('GET', '/wda/screen');
      if (v?.scale && v.scale > 0) return v.scale;
    } catch { /* older WebDriverAgent: measure instead */ }
    const [png, size] = await Promise.all([this.screenshot(), this.windowSize()]);
    const width = png.length > 24 ? png.readUInt32BE(16) : 0;
    return width && size.width ? width / size.width : 1;
  }

  private touch(steps: unknown[]): Promise<unknown> {
    return this.inSession('POST', '/actions', {
      actions: [{ type: 'pointer', id: 'finger1', parameters: { pointerType: 'touch' }, actions: steps }],
    });
  }

  async tap(p: Point): Promise<void> {
    await this.touch([
      { type: 'pointerMove', duration: 0, x: p.x, y: p.y },
      { type: 'pointerDown', button: 0 },
      { type: 'pause', duration: 80 },
      { type: 'pointerUp', button: 0 },
    ]);
  }

  async longPress(p: Point, durationMs: number): Promise<void> {
    await this.touch([
      { type: 'pointerMove', duration: 0, x: p.x, y: p.y },
      { type: 'pointerDown', button: 0 },
      { type: 'pause', duration: durationMs },
      { type: 'pointerUp', button: 0 },
    ]);
  }

  async swipe(from: Point, to: Point, durationMs: number): Promise<void> {
    await this.touch([
      { type: 'pointerMove', duration: 0, x: from.x, y: from.y },
      { type: 'pointerDown', button: 0 },
      { type: 'pause', duration: 50 },
      { type: 'pointerMove', duration: durationMs, x: to.x, y: to.y },
      { type: 'pointerUp', button: 0 },
    ]);
  }

  /** Types into the focused field. "\n" is Return, "\b" deletes one character. */
  async keys(text: string): Promise<void> {
    await this.inSession('POST', '/wda/keys', { value: [...text] });
  }

  async home(): Promise<void> {
    await this.call('POST', '/wda/homescreen');
  }

  async pressButton(name: 'home' | 'volumeUp' | 'volumeDown'): Promise<void> {
    await this.inSession('POST', '/wda/pressButton', { name });
  }

  async lock(): Promise<void> {
    await this.call('POST', '/wda/lock');
  }

  async launch(bundleId: string): Promise<void> {
    await this.inSession('POST', '/wda/apps/launch', { bundleId });
  }

  async terminate(bundleId: string): Promise<void> {
    await this.inSession('POST', '/wda/apps/terminate', { bundleId });
  }

  async activeApp(): Promise<WdaActiveApp | null> {
    const v = await this.call<{ bundleId?: string; name?: string; pid?: number }>('GET', '/wda/activeAppInfo');
    return v?.bundleId ? { bundleId: v.bundleId, name: v.name, pid: v.pid } : null;
  }

  /** The system pop-up on screen (permission request, alert), or null when there is none. */
  async alert(): Promise<WdaAlert | null> {
    try {
      const text = await this.inSession<string>('GET', '/alert/text');
      const buttons = await this.inSession<string[]>('GET', '/wda/alert/buttons').catch(() => []);
      return { text: text ?? '', buttons: Array.isArray(buttons) ? buttons : [] };
    } catch (e) {
      if (e instanceof WdaError && /no such alert|no alert/i.test(`${e.error} ${e.message}`)) return null;
      throw e;
    }
  }

  /** Taps an alert button: `button` by its label, else the default accept/dismiss button. */
  async answerAlert(accept: boolean, button?: string): Promise<void> {
    await this.inSession('POST', accept ? '/alert/accept' : '/alert/dismiss', button ? { name: button } : {});
  }

  async close(): Promise<void> {
    const s = this.session;
    this.session = undefined;
    if (s) await this.call('DELETE', `/session/${s}`, undefined, 3000).catch(() => undefined);
  }
}
