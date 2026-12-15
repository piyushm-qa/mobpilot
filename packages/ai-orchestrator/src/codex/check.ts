import { CODEX_MODELS, agentModelLabel, chatgptPlan, type AccountUsage, type CodexModel } from '@mobpilot/shared';
import { spawnCodex, type ProcessRunner } from '../process';
import { usageOf } from './events';
import { CodexClient, NOT_SIGNED_IN, isObj, openCodex, versionProblem, type Obj } from './protocol';
import { CODEX_ARGS } from './session';

/** Whether Codex can run agents here, and the models this account can use. */
export interface CodexCheck {
  ready: boolean;
  detail: string;
  version?: string;
  models: CodexModel[];
  /** false when what is missing is a sign-in (Codex itself runs). */
  signedIn?: boolean;
  /** Who is signed in. */
  account?: { method: 'chatgpt' | 'api-key'; email?: string; plan?: string };
  /** How much of its limits a ChatGPT account has used (`usage: true`). */
  usage?: AccountUsage[];
}

const CHECK_TIMEOUT_MS = 30_000;

export interface CheckOptions {
  cwd: string;
  runner?: ProcessRunner;
  timeoutMs?: number;
  /** Codex's environment: an account's folder (CODEX_HOME). Unset: this PC's. */
  env?: NodeJS.ProcessEnv;
  /** Also read how much of its limits the account has used (Settings → Agent). */
  usage?: boolean;
}

/** Asks Codex itself: starts it, reads its version, sign-in and models, and stops it. Uses none of the account's quota. */
export async function checkCodex(bin: string, opts: CheckOptions): Promise<CodexCheck> {
  const handle = (opts.runner ?? spawnCodex)(bin, CODEX_ARGS, '', { cwd: opts.cwd, env: opts.env ?? process.env });
  const codex = new CodexClient(handle, {
    onMessage: (m) => { if (m.id !== undefined) codex.refuse(m.id, 'MobPilot does not support this.'); },
    onEnd: () => undefined,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Codex did not answer.')), opts.timeoutMs ?? CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([ask(codex, opts.usage === true), slow]);
  } catch (e) {
    return { ready: false, detail: (e as Error).message, models: [] };
  } finally {
    clearTimeout(timer);
    handle.endInput();
    handle.kill();
  }
}

async function ask(codex: CodexClient, withUsage: boolean): Promise<CodexCheck> {
  const { version } = await openCodex(codex);
  const old = versionProblem(version);
  if (old) return { ready: false, detail: old, ...(version ? { version } : {}), models: [] };
  // No refresh: it would renew the sign-in over the network just to ask whether there is one.
  const read = await codex.request('account/read', { refreshToken: false });
  if (!isObj(read['account']) && read['requiresOpenaiAuth'] !== false) return { ready: false, signedIn: false, detail: NOT_SIGNED_IN, ...(version ? { version } : {}), models: [] };
  const listed = await codex.request('model/list', { limit: 100, includeHidden: false });
  const account = accountOf(read['account']);
  const usage = withUsage && account?.method === 'chatgpt'
    ? await codex.request('account/rateLimits/read', {}).then((r) => usageOf(r['rateLimits']), () => undefined)
    : undefined;
  const { data } = listed;
  return {
    ready: true, signedIn: true, detail: 'Signed in', ...(version ? { version } : {}),
    models: models(Array.isArray(data) ? data.filter(isObj) : []),
    ...(account ? { account } : {}),
    ...(usage?.length ? { usage } : {}),
  };
}

function accountOf(a: unknown): CodexCheck['account'] {
  if (!isObj(a)) return undefined;
  if (a['type'] === 'apiKey') return { method: 'api-key', plan: 'API key' };
  if (a['type'] !== 'chatgpt') return undefined;
  const plan = chatgptPlan(typeof a['planType'] === 'string' ? a['planType'] : undefined);
  const email = typeof a['email'] === 'string' && a['email'] ? a['email'] : undefined;
  return { method: 'chatgpt', ...(email ? { email } : {}), ...(plan ? { plan } : {}) };
}


/** In MobPilot's own order (cheapest first); models it doesn't know yet come last, as Codex describes them. */
function models(list: Obj[]): CodexModel[] {
  const ids = [...new Set(list.map((m) => String(m['model'] ?? m['id'] ?? '')).filter(Boolean))];
  const known = CODEX_MODELS.filter((m) => ids.includes(m.id)).map(({ id, name, summary, price, recommended }) => ({ id, name, summary, price, ...(recommended ? { recommended } : {}) }));
  const others = ids.filter((id) => !CODEX_MODELS.some((m) => m.id === id)).map((id) => {
    const says = list.find((m) => m['model'] === id || m['id'] === id)?.['description'];
    return { id, name: agentModelLabel(id, 'codex'), ...(typeof says === 'string' && says ? { summary: says } : {}) };
  });
  return [...known, ...others];
}
