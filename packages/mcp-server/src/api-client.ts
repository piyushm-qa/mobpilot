/** Minimal HTTP client for the MobPilot API, authenticated with the per-launch token. */
export class ApiClient {
  constructor(private readonly baseUrl: string, private readonly token: string) {}

  async call<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}/api/v1${path}`, {
      method,
      headers: { 'x-mobpilot-token': this.token, 'x-mobpilot-source': 'agent', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text;
      try { msg = (JSON.parse(text) as { error?: string }).error ?? text; } catch { /* plain text */ }
      throw new Error(`${res.status}: ${msg.slice(0, 1500)}`);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }
}
