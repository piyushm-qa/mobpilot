import type { SpawnHandle } from '../process';

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What Codex says by itself: a notification, or (with an id) a request of its own that waits for an answer. */
export interface CodexMessage { method: string; params: Obj; id?: string | number }

/** Codex refused a request, or ended before it answered one. */
export class CodexError extends Error {
  override name = 'CodexError';
}

interface CodexClientOptions {
  onMessage: (m: CodexMessage) => void;
  /** Codex's process has ended. `error`: why, when it did not end cleanly. */
  onEnd: (error?: string) => void;
}

/**
 * Talks to `codex app-server`, the way OpenAI's own VS Code extension does: one JSON message per line, each
 * answer matched to its request by id.
 */
export class CodexClient {
  private nextId = 1;
  private readonly waiting = new Map<number, { resolve: (result: Obj) => void; reject: (e: Error) => void }>();
  private ended: string | undefined;

  constructor(private readonly handle: SpawnHandle, private readonly opts: CodexClientOptions) {
    void this.read();
  }

  request(method: string, params: Obj = {}): Promise<Obj> {
    if (this.ended) return Promise.reject(new CodexError(this.ended));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.send({ id, method, params });
    });
  }

  notify(method: string, params: Obj = {}): void {
    this.send({ method, params });
  }

  answer(id: string | number, result: Obj): void {
    this.send({ id, result });
  }

  refuse(id: string | number, message: string): void {
    this.send({ id, error: { code: -32601, message } });
  }

  private send(message: Obj): void {
    this.handle.send(`${JSON.stringify(message)}\n`);
  }

  private async read(): Promise<void> {
    try {
      for await (const line of this.handle.lines) this.take(line);
    } catch { /* the pipe broke: the process is gone */ }
    const { error } = await this.handle.exited;
    this.ended = error ?? 'Codex stopped.';
    for (const w of this.waiting.values()) w.reject(new CodexError(this.ended));
    this.waiting.clear();
    this.opts.onEnd(error);
  }

  private take(line: string): void {
    let m: unknown;
    try { m = JSON.parse(line); } catch { return; }
    if (!isObj(m)) return;
    const id = typeof m['id'] === 'number' || typeof m['id'] === 'string' ? m['id'] : undefined;
    if (typeof m['method'] === 'string') {
      this.opts.onMessage({ method: m['method'], params: isObj(m['params']) ? m['params'] : {}, ...(id !== undefined ? { id } : {}) });
      return;
    }
    const w = typeof id === 'number' ? this.waiting.get(id) : undefined;
    if (!w) return;
    this.waiting.delete(id as number);
    if (isObj(m['error'])) w.reject(new CodexError(String(m['error']['message'] ?? 'Codex refused the request.')));
    else w.resolve(isObj(m['result']) ? m['result'] : {});
  }
}

/**
 * Opens the conversation with a fresh Codex process. Every other request comes after it. `version`: Codex's own,
 * from its user agent ("mobpilot/0.177.0-alpha.2.1 (Windows …)").
 */
export async function openCodex(codex: CodexClient): Promise<{ hello: Obj; version?: string }> {
  const hello = await codex.request('initialize', {
    clientInfo: { name: 'mobpilot', title: 'MobPilot', version: '1' },
    // `environments`, which takes the PC's files away from the agent, is still behind this switch.
    capabilities: { experimentalApi: true },
  });
  codex.notify('initialized');
  const version = /^[^/]*\/(\d+\.\d+\.\d+\S*)/.exec(String(hello['userAgent'] ?? ''))?.[1];
  return { hello, ...(version ? { version } : {}) };
}

/**
 * The oldest Codex MobPilot was checked with. Its agents get no shell and no file editing only because Codex takes
 * them away when a turn has no environment (`environments: []`); an older Codex may not, and would let an agent run
 * commands on this PC. So older ones, and ones whose version can't be read, run no agents.
 */
export const MIN_CODEX_VERSION = '0.174.0';

/** Why MobPilot won't run agents on this version of Codex; undefined when it is new enough. */
export function versionProblem(version: string | undefined): string | undefined {
  if (!version) return 'MobPilot could not tell which version of Codex this is, so it runs no agents on it. Update Codex, then try again.';
  const parts = (v: string): number[] => v.split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10));
  const [have, need] = [parts(version), parts(MIN_CODEX_VERSION)];
  for (let i = 0; i < 3; i++) {
    const a = have[i] ?? Number.NaN;
    const b = need[i]!;
    if (a > b) return undefined;
    if (!(a === b)) return `Codex ${version} is older than ${MIN_CODEX_VERSION}, the oldest version MobPilot can keep away from this PC's files and commands. Update Codex, then try again.`;
  }
  return undefined;
}

export const NOT_SIGNED_IN = 'Codex is not signed in. Open the Codex app (or run `codex login` in a terminal) and sign in, or add an account in Settings → Agent. Then try again.';

/** An account added in Settings → Agent whose sign-in or key no longer works. */
export const ACCOUNT_SIGNED_OUT = 'This Codex account is signed out. Sign it in again in Settings → Agent, then try again.';

/** Why this account can't run agents; undefined when it is signed in, or its provider needs no sign-in. */
export async function signInProblem(codex: CodexClient): Promise<string | undefined> {
  // No refresh: it would renew the sign-in over the network just to ask whether there is one.
  const r = await codex.request('account/read', { refreshToken: false });
  return !isObj(r['account']) && r['requiresOpenaiAuth'] !== false ? NOT_SIGNED_IN : undefined;
}
