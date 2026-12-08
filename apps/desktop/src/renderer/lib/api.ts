// Thin client for the local MobPilot API. Every request carries the per-launch
// token from the preload bridge; URLs used by <img>/EventSource put it in the query.

const bridge = window.mobpilot;
export const API_BASE = bridge?.apiBase ?? 'http://127.0.0.1:8686';
const TOKEN = bridge?.token ?? '';

export class ApiError extends Error {
  /** Extra string fields of the error body, e.g. the `sessionId` of a 409 "a pass is running". */
  constructor(public status: number, message: string, public data: Record<string, string> = {}) {
    super(message);
  }
}

/** The string fields of an error body besides `error`. */
function errorData(data: unknown): Record<string, string> {
  if (!data || typeof data !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(data)) if (k !== 'error' && typeof v === 'string') out[k] = v;
  return out;
}

/** Absolute URL with the token attached — for <img src>, downloads and SSE. */
export function apiUrl(path: string, query: Record<string, string | number | undefined> = {}): string {
  const u = new URL(`/api/v1${path}`, API_BASE);
  u.searchParams.set('token', TOKEN);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) u.searchParams.set(k, String(v));
  return u.toString();
}

/** Downloads a file from the API (with the token in a header, not the URL); Electron shows a Save dialog. */
export async function download(path: string, fallbackName: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, { headers: { 'x-mobpilot-token': TOKEN } });
  } catch {
    throw new ApiError(0, 'Lost connection to the MobPilot service. Reconnecting…');
  }
  if (!res.ok) {
    const text = await res.text();
    const data = text ? safeJson(text) : undefined;
    throw new ApiError(res.status, (data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : text) || res.statusText);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = decodeURIComponent(name);
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      method,
      headers: { 'x-mobpilot-token': TOKEN, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Lost connection to the MobPilot service. Reconnecting…');
  }
  const text = await res.text();
  const data = text ? safeJson(text) : undefined;
  if (!res.ok) {
    const msg = (data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : text) || res.statusText;
    throw new ApiError(res.status, msg, errorData(data));
  }
  return data as T;
}

function safeJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return text; }
}

export const get = <T>(path: string) => api<T>('GET', path);
export const post = <T>(path: string, body: unknown = {}) => api<T>('POST', path, body);
export const put = <T>(path: string, body: unknown) => api<T>('PUT', path, body);
export const patch = <T>(path: string, body: unknown) => api<T>('PATCH', path, body);
export const del = <T>(path: string) => api<T>('DELETE', path);

/**
 * Subscribes to a server-sent event stream. Reconnects automatically (native
 * EventSource behaviour) unless `once` is set; returns an unsubscribe function.
 */
export function subscribe<T>(path: string, onData: (v: T) => void, opts: { query?: Record<string, string | number | undefined>; onEnd?: () => void; once?: boolean } = {}): () => void {
  const es = new EventSource(apiUrl(path, opts.query));
  es.onmessage = (e) => {
    try { onData(JSON.parse(e.data) as T); } catch { /* ignore malformed frame */ }
  };
  es.onerror = () => {
    if (opts.once || es.readyState === EventSource.CLOSED) {
      es.close();
      opts.onEnd?.();
    }
  };
  return () => es.close();
}

export async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
