/**
 * Minimal HTTP client for the MobPilot API, authenticated with the per-launch token. Each call is labelled with
 * the agent's session, so the API knows which agent drives which portal. The label is not authentication:
 * every session shares the token.
 */
export class ApiClient {
  constructor(private readonly baseUrl: string, private readonly token: string, private readonly sessionId?: string) {}

  async call<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}/api/v1${path}`, {
      method,
      headers: {
        'x-mobpilot-token': this.token, 'x-mobpilot-source': 'agent',
        ...(this.sessionId ? { 'x-mobpilot-session': this.sessionId } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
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
