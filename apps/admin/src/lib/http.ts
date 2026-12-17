/*
 * Requests to the MobPilot API (supabase/functions/api), as the admin panel makes them.
 *
 * - The access token lives in memory only. The refresh token is the httpOnly mp_admin_rt cookie,
 *   which scripts cannot read; reloading the page asks the server for a new access token.
 * - One refresh at a time: requests that meet a 401 together share the same refresh, then each
 *   is sent again once.
 * - "Can't reach" (no network, 429, 5xx during a refresh) never signs the admin out: only a clear
 *   answer from the server does.
 */

export interface Envelope<T> {
  data: T;
  meta: { status: number; success: boolean; code?: string; message?: string };
}

/** The server answered with an error. `fields` holds per-field messages from validation. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
    readonly data: unknown = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get fields(): Record<string, string> {
    const errors = (this.data as { errors?: { field: string; message: string }[] } | null)?.errors ?? [];
    return Object.fromEntries(errors.map((e) => [e.field, e.message]));
  }
}

/** The server could not be reached, or was too busy to answer. Nothing about the session changed. */
export class Unreachable extends Error {
  constructor(message = "Can't reach the MobPilot server. Check that it is running, then try again.") {
    super(message);
    this.name = 'Unreachable';
  }
}

let accessToken: string | null = null;
let refreshing: Promise<'ok' | 'signed_out'> | null = null;
let signedOutHandler: (() => void) | null = null;

export const setAccessToken = (token: string | null) => {
  accessToken = token;
};
export const hasAccessToken = () => accessToken !== null;

/** Called when the server says the session is over (the session provider shows sign-in). */
export const onSignedOut = (handler: (() => void) | null) => {
  signedOutHandler = handler;
};

const send = async (path: string, init: RequestInit): Promise<Response> => {
  try {
    return await fetch(path, { ...init, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new Unreachable();
  }
};

const readEnvelope = async <T>(res: Response): Promise<Envelope<T> | null> => {
  try {
    return (await res.json()) as Envelope<T>;
  } catch {
    return null;
  }
};

/** Asks for a new access token with the refresh cookie. Shared by every caller while it runs. */
export const refreshSession = (): Promise<'ok' | 'signed_out'> => {
  if (!refreshing) {
    refreshing = (async () => {
      const res = await send('/api/auth/refresh-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client: 'admin_web' }),
      });
      if (res.status === 429 || res.status >= 500) throw new Unreachable();
      const body = await readEnvelope<{ access_token: string }>(res);
      if (!res.ok || !body?.data?.access_token) {
        accessToken = null;
        return 'signed_out' as const;
      }
      accessToken = body.data.access_token;
      return 'ok' as const;
    })().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
};

const toError = (res: Response, body: Envelope<unknown> | null): Error => {
  const message = body?.meta?.message || (res.status >= 500 ? 'The server had a problem. Try again.' : `The request failed (${res.status}).`);
  return new ApiError(res.status, body?.meta?.code, message, body?.data ?? null);
};

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Do not refresh and retry on 401 (sign-in itself). */
  noRetry?: boolean;
}

/** JSON request to the API. Returns the envelope's data; throws ApiError or Unreachable. */
export async function api<T>(path: string, { method = 'GET', body, noRetry }: RequestOptions = {}): Promise<T> {
  const attempt = () =>
    send(path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  let res = await attempt();
  if (res.status === 401 && !noRetry) {
    const outcome = await refreshSession();
    if (outcome === 'signed_out') {
      signedOutHandler?.();
      throw new ApiError(401, 'UNAUTHENTICATED', 'Your session has ended. Sign in again.');
    }
    res = await attempt();
  }
  const envelope = await readEnvelope<T>(res);
  if (!res.ok || !envelope) throw toError(res, envelope as Envelope<unknown> | null);
  return envelope.data;
}

/**
 * Raw upload (PUT, application/octet-stream) with progress, for installers. Uses XMLHttpRequest
 * because fetch cannot report upload progress. Refreshes and retries once on 401.
 */
export function upload<T>(path: string, file: Blob, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<T> {
  const once = () =>
    new Promise<{ status: number; body: Envelope<T> | null }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', path);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('Accept', 'application/json');
      if (accessToken) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded / e.total);
      };
      xhr.onload = () => {
        let body: Envelope<T> | null = null;
        try {
          body = JSON.parse(xhr.responseText) as Envelope<T>;
        } catch {
          body = null;
        }
        resolve({ status: xhr.status, body });
      };
      xhr.onerror = () => reject(new Unreachable('The upload stopped: the server could not be reached. Try again.'));
      xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
      signal?.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.send(file);
    });
  return (async () => {
    let result = await once();
    if (result.status === 401) {
      if ((await refreshSession()) === 'signed_out') {
        signedOutHandler?.();
        throw new ApiError(401, 'UNAUTHENTICATED', 'Your session has ended. Sign in again.');
      }
      onProgress(0);
      result = await once();
    }
    if (result.status < 200 || result.status >= 300 || !result.body) {
      const message = result.body?.meta?.message || (result.status >= 500 ? 'The server had a problem. Try again.' : `The upload failed (${result.status}).`);
      throw new ApiError(result.status, result.body?.meta?.code, message, result.body?.data ?? null);
    }
    return result.body.data;
  })();
}

/** Sign-out: tells the server to end the session, but waits at most 2 seconds for it. */
export async function signOutOnServer(): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: 'admin_web' }),
      signal: controller.signal,
    });
  } catch {
    // The cookie is cleared by the server when it answers; if it does not, the session ends on its own.
  } finally {
    clearTimeout(timer);
    accessToken = null;
  }
}

/** Human message for any error a request can throw. */
export const errorMessage = (error: unknown): string =>
  error instanceof ApiError || error instanceof Unreachable ? error.message : error instanceof Error ? error.message : String(error);
