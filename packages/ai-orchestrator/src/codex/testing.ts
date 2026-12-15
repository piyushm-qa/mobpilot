import type { ProcessRunner } from '../process';
import { isObj, type Obj } from './protocol';

/** A fake Codex's own answer to one request: a result, an Error to refuse it, or undefined for the usual answer. */
type Answer = (params: Obj, proc: FakeCodexProc) => Obj | Error | undefined;

export interface FakeCodexOptions {
  /** Codex's user agent, which carries its version. */
  userAgent?: string;
  /** The signed-in account; null when nobody is signed in. */
  account?: Obj | null;
  /** The tool servers in the user's own Codex settings. */
  servers?: Obj;
  /** What `model/list` returns. */
  models?: Obj[];
  /** Answers of the test's own, by method. */
  answers?: Partial<Record<string, Answer>>;
  /** Answers nothing at all, like a Codex that hangs. */
  silent?: boolean;
}

/** One `codex app-server` process the fake started. */
export interface FakeCodexProc {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Every message MobPilot wrote to it, in order, also after it ended. */
  sent: Obj[];
  /** The methods of the requests and notifications MobPilot sent, in order. */
  methods: () => string[];
  /** The params of the `n`th message of this method (1: the first). Throws when there is none. */
  request: (method: string, n?: number) => Obj;
  count: (method: string) => number;
  /** Waits until MobPilot has sent the `n`th message of this method, and gives its params. */
  waitFor: (method: string, n?: number) => Promise<Obj>;
  /** Codex says something: a notification, or with `id` a request of its own that waits for an answer. */
  emit: (method: string, params?: Obj, id?: string | number) => void;
  /** Waits for MobPilot's answer to one of Codex's own requests, and gives the whole message. */
  answerTo: (id: string | number) => Promise<Obj>;
  /** The process ends by itself. `error`: what it printed; none is a clean exit. */
  crash: (error?: string) => void;
  inputEnded: boolean;
  killed: boolean;
}

export const FAKE_CODEX_USER_AGENT = 'mobpilot/0.177.0-alpha.2.1 (Windows 10.0.19045; x86_64) unknown';

/**
 * A fake `codex app-server` for tests. It speaks the same JSON lines as the real one, answers what MobPilot asks the
 * way Codex 0.177 does (a turn it accepts starts at once), and says whatever the test makes it say. It never runs a
 * model or touches the network.
 */
export function fakeCodex(opts: FakeCodexOptions = {}): { runner: ProcessRunner; procs: FakeCodexProc[] } {
  const procs: FakeCodexProc[] = [];
  const runner: ProcessRunner = (command, args, _stdin, { cwd, env }) => {
    const queue: string[] = [];
    let wake: (() => void) | undefined;
    let ended = false;
    let exit!: (v: { code: number | null; error?: string }) => void;
    const exited = new Promise<{ code: number | null; error?: string }>((r) => { exit = r; });
    let [threads, turns] = [0, 0];
    let checks: (() => boolean)[] = [];

    const out = (m: Obj): void => {
      if (ended) return;
      queue.push(JSON.stringify(m));
      wake?.();
    };
    const end = (v: { code: number | null; error?: string }): void => {
      if (ended) return;
      ended = true;
      exit(v);
      wake?.();
    };
    const messages = (method: string): Obj[] =>
      proc.sent.filter((m) => m['method'] === method).map((m) => (isObj(m['params']) ? m['params'] : {}));
    const until = <T>(found: () => T | undefined): Promise<T> => new Promise((resolve) => {
      const check = (): boolean => {
        const v = found();
        if (v === undefined) return false;
        resolve(v);
        return true;
      };
      if (!check()) checks.push(check);
    });

    const proc: FakeCodexProc = {
      command, args, cwd, env: env ?? {}, sent: [],
      methods: () => proc.sent.flatMap((m) => (typeof m['method'] === 'string' ? [m['method']] : [])),
      request: (method, n = 1) => {
        const m = messages(method)[n - 1];
        if (!m) throw new Error(`MobPilot sent no ${method} number ${n}; it sent ${proc.methods().join(', ')}`);
        return m;
      },
      count: (method) => messages(method).length,
      waitFor: (method, n = 1) => until(() => messages(method)[n - 1]),
      emit: (method, params = {}, id) => out({ ...(id !== undefined ? { id } : {}), method, params }),
      answerTo: (id) => until(() => proc.sent.find((m) => m['id'] === id && m['method'] === undefined)),
      crash: (error) => end({ code: error ? 1 : 0, ...(error ? { error } : {}) }),
      inputEnded: false,
      killed: false,
    };
    procs.push(proc);

    const answer = (method: string, params: Obj): Obj | Error => {
      const own = opts.answers?.[method]?.(params, proc);
      if (own !== undefined) return own;
      switch (method) {
        case 'initialize': return { userAgent: opts.userAgent ?? FAKE_CODEX_USER_AGENT };
        case 'account/read': return { account: opts.account === undefined ? { type: 'chatgpt', planType: 'plus' } : opts.account, requiresOpenaiAuth: true };
        case 'config/read': return { config: { mcp_servers: opts.servers ?? {} } };
        case 'model/list': return { data: opts.models ?? [] };
        case 'thread/start': return { thread: { id: `thr-${++threads}` }, model: params['model'] ?? 'gpt-6.2-sol' };
        case 'thread/resume': return { thread: { id: params['threadId'] }, model: params['model'] ?? 'gpt-6.2-sol' };
        case 'turn/start': return { turn: { id: `turn-${++turns}`, status: 'inProgress' } };
        case 'turn/steer': return { turnId: params['expectedTurnId'] };
        case 'thread/compact/start': return {};
        default: return new Error(`Unknown method ${method}`);
      }
    };

    const take = (line: string): void => {
      const m = JSON.parse(line) as Obj;
      proc.sent.push(m);
      const method = typeof m['method'] === 'string' ? m['method'] : undefined;
      if (method && m['id'] !== undefined && !ended && !opts.silent) {
        const params = isObj(m['params']) ? m['params'] : {};
        const result = answer(method, params);
        out(result instanceof Error ? { id: m['id'], error: { code: -32600, message: result.message } } : { id: m['id'], result });
        if (method === 'turn/start' && !(result instanceof Error)) {
          out({ method: 'turn/started', params: { threadId: params['threadId'], turn: isObj(result['turn']) ? result['turn'] : {} } });
        }
      }
      checks = checks.filter((check) => !check());
    };

    async function* lines(): AsyncGenerator<string> {
      for (;;) {
        while (queue.length) yield queue.shift()!;
        if (ended) return;
        await new Promise<void>((r) => { wake = r; });
        wake = undefined;
      }
    }

    return {
      lines: lines(),
      send: (line) => { take(line.trim()); },
      // Codex ends once its input closes.
      endInput: () => { proc.inputEnded = true; end({ code: 0 }); },
      kill: () => { proc.killed = true; end({ code: null }); },
      exited,
    };
  };
  return { runner, procs };
}
