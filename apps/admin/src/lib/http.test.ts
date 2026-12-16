import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * The panel's requests (lib/http.ts) against a fake server: fetch and XMLHttpRequest are replaced,
 * nothing leaves the process. The module holds the access token, so each test loads it fresh.
 */

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

const envelope = (status: number, data: unknown, meta: Record<string, unknown> = {}) =>
  JSON.stringify({ data, meta: { status, success: status < 400, ...meta } });
const json = (status: number, data: unknown, meta: Record<string, unknown> = {}) =>
  new Response(envelope(status, data, meta), { status, headers: { 'Content-Type': 'application/json' } });

let calls: { url: string; auth?: string }[] = [];
const serve = (handler: Handler) => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, auth: (init.headers as Record<string, string> | undefined)?.Authorization });
    return handler(url, init);
  }));
};
const count = (path: string) => calls.filter((c) => c.url === path).length;
const load = async () => {
  vi.resetModules();
  return import('./http');
};
const REFRESH = '/api/auth/refresh-token';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api()', () => {
  it('shares one refresh between two requests that meet a 401 together, then sends each again once', async () => {
    serve(async (url, init) => {
      if (url === REFRESH) {
        await new Promise((r) => setTimeout(r, 20));
        return json(200, { access_token: 'new' });
      }
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === 'Bearer new' ? json(200, { ok: url }) : json(401, null, { code: 'UNAUTHENTICATED' });
    });
    const http = await load();
    http.setAccessToken('old');
    const [a, b] = await Promise.all([http.api<{ ok: string }>('/api/a'), http.api<{ ok: string }>('/api/b')]);
    expect(a.ok).toBe('/api/a');
    expect(b.ok).toBe('/api/b');
    expect(count(REFRESH)).toBe(1);
    expect(count('/api/a')).toBe(2);
    expect(count('/api/b')).toBe(2);
  });

  it.each([429, 500, 503])('never signs the admin out when the refresh answers %i', async (status) => {
    serve((url) => (url === REFRESH ? json(status, null) : json(401, null, { code: 'UNAUTHENTICATED' })));
    const http = await load();
    const signedOut = vi.fn();
    http.onSignedOut(signedOut);
    http.setAccessToken('old');
    await expect(http.api('/api/x')).rejects.toBeInstanceOf(http.Unreachable);
    expect(signedOut).not.toHaveBeenCalled();
    expect(http.hasAccessToken()).toBe(true);
  });

  it('reports a 500 with the server message and keeps the session', async () => {
    serve(() => json(500, null, { message: 'The database is not answering.' }));
    const http = await load();
    const signedOut = vi.fn();
    http.onSignedOut(signedOut);
    http.setAccessToken('token');
    const error = await http.api('/api/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(http.ApiError);
    expect((error as InstanceType<typeof http.ApiError>).status).toBe(500);
    expect((error as Error).message).toBe('The database is not answering.');
    expect(count(REFRESH)).toBe(0);
    expect(signedOut).not.toHaveBeenCalled();
  });

  it('treats no network as "can\'t reach", not as a sign-out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    const http = await load();
    const signedOut = vi.fn();
    http.onSignedOut(signedOut);
    await expect(http.api('/api/x')).rejects.toBeInstanceOf(http.Unreachable);
    expect(signedOut).not.toHaveBeenCalled();
  });

  it('signs out once, and says so, when the server refuses the refresh', async () => {
    serve((url) => (url === REFRESH ? json(401, null, { code: 'UNAUTHENTICATED' }) : json(401, null, { code: 'UNAUTHENTICATED' })));
    const http = await load();
    const signedOut = vi.fn();
    http.onSignedOut(signedOut);
    http.setAccessToken('old');
    const error = await http.api('/api/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(http.ApiError);
    expect((error as InstanceType<typeof http.ApiError>).code).toBe('UNAUTHENTICATED');
    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(http.hasAccessToken()).toBe(false);
    expect(count('/api/x')).toBe(1);
  });

  it('does not refresh after a refused sign-in', async () => {
    serve(() => json(401, null, { code: 'INVALID_CREDENTIALS', message: 'Wrong email or password.' }));
    const http = await load();
    const error = await http.api('/api/auth/signin', { method: 'POST', body: { email: 'a@b.test' }, noRetry: true }).catch((e: unknown) => e);
    expect((error as InstanceType<typeof http.ApiError>).code).toBe('INVALID_CREDENTIALS');
    expect(count(REFRESH)).toBe(0);
  });

  it('gives each field its own message from a validation error', async () => {
    serve(() => json(400, { errors: [{ field: 'email', message: 'Enter a valid email address' }, { field: 'phone', message: 'Use digits' }] }, { message: 'Check the highlighted fields.' }));
    const http = await load();
    const error = (await http.api('/api/x', { method: 'POST', body: {} }).catch((e: unknown) => e)) as InstanceType<typeof http.ApiError>;
    expect(error.fields).toEqual({ email: 'Enter a valid email address', phone: 'Use digits' });
  });

  it('sends the cookie for this site only and never caches', async () => {
    let seen: RequestInit | undefined;
    serve((_url, init) => {
      seen = init;
      return json(200, {});
    });
    const http = await load();
    await http.api('/api/x');
    expect(seen?.credentials).toBe('same-origin');
    expect(seen?.cache).toBe('no-store');
  });
});

// ------------------------------------------------------------------ upload

type Progress = { lengthComputable: boolean; loaded: number; total: number };

class FakeXHR {
  static sent: FakeXHR[] = [];
  static respond: (x: FakeXHR) => void = () => {};
  upload: { onprogress: ((e: Progress) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  responseText = '';
  method = '';
  url = '';
  headers: Record<string, string> = {};
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send() {
    FakeXHR.sent.push(this);
    queueMicrotask(() => FakeXHR.respond(this));
  }
  abort() {
    this.onabort?.();
  }
  finish(status: number, body: string) {
    this.status = status;
    this.responseText = body;
    this.onload?.();
  }
}

describe('upload()', () => {
  it('reports progress, and after a 401 refreshes once and starts again from zero', async () => {
    FakeXHR.sent = [];
    FakeXHR.respond = (x) => {
      if (x.headers.Authorization !== 'Bearer new') return x.finish(401, envelope(401, null, { code: 'UNAUTHENTICATED' }));
      x.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
      x.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
      x.finish(200, envelope(200, { release: { uuid: 'r1' } }));
    };
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    serve(() => json(200, { access_token: 'new' }));
    const http = await load();
    http.setAccessToken('old');
    const progress: number[] = [];
    const data = await http.upload<{ release: { uuid: string } }>('/api/admin/releases/r1/file', new Blob(['x']), (f) => progress.push(f));
    expect(data.release.uuid).toBe('r1');
    expect(progress).toEqual([0, 0.5, 1]);
    expect(count(REFRESH)).toBe(1);
    expect(FakeXHR.sent).toHaveLength(2);
    expect(FakeXHR.sent[1]!.method).toBe('PUT');
    expect(FakeXHR.sent[1]!.headers['Content-Type']).toBe('application/octet-stream');
  });

  it('rejects with AbortError when the admin cancels', async () => {
    FakeXHR.sent = [];
    FakeXHR.respond = () => {};
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const http = await load();
    const controller = new AbortController();
    const pending = http.upload('/api/admin/releases/r1/file', new Blob(['x']), () => {}, controller.signal);
    await Promise.resolve();
    controller.abort();
    const error = await pending.catch((e: unknown) => e);
    expect((error as DOMException).name).toBe('AbortError');
  });

  it("reports the server's reason when it refuses the file", async () => {
    FakeXHR.respond = (x) => x.finish(400, envelope(400, null, { code: 'RELEASE_FILE_MISMATCH', message: 'The file does not match its signature.' }));
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const http = await load();
    const error = (await http.upload('/api/x', new Blob(['x']), () => {}).catch((e: unknown) => e)) as InstanceType<typeof http.ApiError>;
    expect(error.code).toBe('RELEASE_FILE_MISMATCH');
    expect(error.message).toBe('The file does not match its signature.');
  });
});
