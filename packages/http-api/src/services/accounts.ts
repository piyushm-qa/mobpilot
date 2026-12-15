import { createHash, randomBytes } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  accountEnv, checkCodex, claudeAccountStatus, claudeSignOut, codexKeySignIn, codexSignOut, hasConversations, pcHome, readClaudeUsage,
  signInFiles, startClaudeSignIn, startCodexSignIn, type AccountRun, type AgentConfig, type ClaudeUsageRead, type CodexCheck,
  type ProcessRunner, type SignInEnd,
} from '@mobpilot/ai-orchestrator';
import {
  DEFAULT_ACCOUNT_STRATEGY, LIMIT_RETRY_MS, PC_ACCOUNT_ID, accountsOf, isLimited, nextReset, noAccountProblem, pcAccount, pickAccount,
  usageNow, usedPercent, type AccountCandidate, type AccountMethod, type AccountStrategy, type AccountUsage, type AccountView,
  type AgentAccount, type AgentAccountsView,
  type AgentEvent, type AgentHarness, type SavedAccounts, type SignInView, type SignInWay,
} from '@mobpilot/shared';
import type { SettingsService } from './settings';

/** How long what a program said about an account is kept: asking starts the program, which takes a few seconds. */
const KEEP_MS = 60_000;
/**
 * The accounts list (Settings → Agent, which refreshes it every minute) uses what was said for this long, so it never
 * keeps starting the programs on a small PC. Limits are always current: MobPilot keeps them itself.
 */
const LIST_KEEP_MS = 5 * 60_000;
/** A sign-in or key that stopped working is not tried again for this long, unless the user checks it again. */
const SIGNED_OUT_MS = LIMIT_RETRY_MS;
/** How long a finished sign-in stays readable for the screen that started it. */
const ENDED_SIGN_IN_MS = 10 * 60_000;
/** More accounts than this per program would only slow every check down. */
export const MAX_ACCOUNTS = 10;

type LimitEvent = Extract<AgentEvent, { kind: 'limit' }>;

/** What a program last said about an account. */
interface Seen {
  state: 'ready' | 'signed-out' | 'problem';
  detail?: string;
  plan?: string;
  email?: string;
  usage?: AccountUsage[];
  /** The models it can run, when the program says (Codex). */
  models?: string[];
  /** Codex's whole check (its version, models and sign-in) for Settings → Agent. */
  codex?: CodexCheck;
}

interface Kept { at: number; keep: number; answer: Promise<Seen> }

interface SignInRun {
  view: SignInView;
  /** The account it adds, or signs in again. */
  accountId: string;
  again: boolean;
  name?: string;
  cancel: () => Promise<void> | void;
  sendCode?: (code: string) => void;
}

export interface AccountServiceOptions {
  settings: SettingsService;
  /** The programs and the agents' folder; undefined when agents are not set up. */
  config: () => Promise<AgentConfig | undefined>;
  /** One folder per added account, with its sign-in and its conversations. */
  dir: string;
  runner?: ProcessRunner;
  now?: () => number;
  /** The list or an account's mark changed (the program cards' kept answers are out of date). */
  onChange?: () => void;
  /** How many agents run on each account now. */
  running?: () => Map<string, number>;
}

const unavailable = (message: string): Error => Object.assign(new Error(message), { name: 'UnavailableError' });
const badRequest = (message: string): Error => Object.assign(new Error(message), { name: 'BadRequestError' });
const notFound = (): Error => Object.assign(new Error('That account is not on the list.'), { name: 'NotFoundError' });

const PROGRAM: Record<AgentHarness, string> = { claude: 'Claude Code', codex: 'Codex' };

/** The account's list in `saved`, made real (nothing saved means this PC's sign-in alone). */
function listIn(saved: SavedAccounts, harness: AgentHarness): AgentAccount[] {
  saved[harness] ??= [pcAccount(harness)];
  return saved[harness];
}

const harnessOf = (id: string): AgentHarness => (id.startsWith('codex-') ? 'codex' : 'claude');

/** The first name in `base`, `base 2`, `base 3`… that no account has yet. */
function freeName(base: string, taken: AgentAccount[]): string {
  const names = new Set(taken.map((a) => a.name.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/** A key's fingerprint, to spot the same key added twice. The key itself is never kept in the list. */
const keyId = (key: string): string => createHash('sha256').update(key).digest('hex').slice(0, 16);

/**
 * The accounts agents run on (Settings → Agent): this PC's sign-in, accounts signed in through MobPilot and API keys,
 * per program in the user's fallback order. It picks the account an agent runs on, marks accounts that reached their
 * limit, and signs accounts in and out. Each added account has its own folder, which agents' file tools can't open.
 */
export class AccountService {
  private readonly seen = new Map<string, Kept>();
  private readonly signIns = new Map<string, SignInRun>();
  private chain: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;
  /**
   * Each account's limits by name, each as last seen and when: from agents working on it, and from Claude Code's
   * `/usage`. Codex's check adds its own when the list is drawn, the newer of the two per limit.
   */
  private readonly live = new Map<string, Map<string, { window: AccountUsage; at: number }>>();
  /** Claude Code's `/usage` per account, asked one at a time (each starts Claude Code). */
  private readonly planAsked = new Map<string, { at: number; answer: Promise<ClaudeUsageRead> }>();
  private planChain: Promise<unknown> = Promise.resolve();
  /** The account each program's last new conversation started on ("Take turns"). */
  private readonly lastStart = new Map<AgentHarness, string>();
  private running: () => Map<string, number>;

  constructor(private readonly o: AccountServiceOptions) {
    this.now = o.now ?? Date.now;
    this.running = o.running ?? (() => new Map());
  }

  /** Where the running agents are counted (the agent manager is made after this service). */
  setRunning(fn: () => Map<string, number>): void {
    this.running = fn;
  }

  /** What agents' file tools must never open: every account's folder, and this PC's own sign-ins. */
  get deny(): { folders: string[]; files: string[] } {
    return { folders: [this.o.dir], files: signInFiles() };
  }

  /** Account names by id, as last read: for the Orchestrator's tree, which is drawn without waiting. */
  private readonly names = new Map<string, string>();

  nameNow(id: string): string | undefined {
    return this.names.get(id);
  }

  /** Changes to the saved accounts, one at a time, so none is lost. */
  private change<T>(fn: (saved: SavedAccounts) => T | Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const saved = await this.o.settings.agentAccounts();
      const out = await fn(saved);
      await this.o.settings.saveAgentAccounts(saved);
      this.o.onChange?.();
      return out;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  async accounts(harness: AgentHarness): Promise<AgentAccount[]> {
    const list = accountsOf(await this.o.settings.agentAccounts(), harness);
    for (const a of list) this.names.set(a.id, a.name);
    return list;
  }

  async byId(id: string): Promise<AgentAccount | undefined> {
    return (await this.accounts(harnessOf(id))).find((a) => a.id === id);
  }

  /** An account's folder; also of one taken off the list, whose conversations stay there. */
  home(harness: AgentHarness, id: string | undefined): string {
    return !id || id === PC_ACCOUNT_ID[harness] ? pcHome(harness) : join(this.o.dir, id);
  }

  /** How the program runs on the account: its folder and key. Undefined for this PC's sign-in. */
  async run(account: AgentAccount): Promise<AccountRun | undefined> {
    if (account.kind === 'pc') return undefined;
    const home = this.home(account.harness, account.id);
    if (account.harness === 'codex' || account.kind === 'browser') return { home };
    const key = await this.o.settings.secret(`account:${account.id}`);
    if (!key) throw unavailable(`The key of ${account.name} could not be read. Remove it and add it again in Settings → Agent.`);
    return { home, env: { [account.method === 'token' ? 'CLAUDE_CODE_OAUTH_TOKEN' : 'ANTHROPIC_API_KEY']: key } };
  }

  /** The account's name, for what conversations show; one taken off the list keeps a plain name. */
  async nameOf(harness: AgentHarness, id: string | undefined): Promise<string> {
    const found = (await this.accounts(harness)).find((a) => a.id === (id ?? PC_ACCOUNT_ID[harness]));
    return found?.name ?? (id && id !== PC_ACCOUNT_ID[harness] ? 'A removed account' : pcAccount(harness).name);
  }

  // ─── What the programs say about each account ─────────────────────────────

  private check(account: AgentAccount, fresh = false, keep = KEEP_MS): Promise<Seen> {
    const kept = this.seen.get(account.id);
    if (!fresh && kept && this.now() - kept.at < Math.max(kept.keep, keep)) return kept.answer;
    const answer = this.ask(account).catch((e: unknown): Seen => ({ state: 'problem', detail: (e as Error).message }));
    this.seen.set(account.id, { at: this.now(), keep: KEEP_MS, answer });
    return answer;
  }

  private async ask(account: AgentAccount): Promise<Seen> {
    const config = await this.o.config();
    if (!config) return { state: 'problem', detail: 'Agents are not set up in this copy of MobPilot.' };
    let run: AccountRun | undefined;
    try { run = await this.run(account); } catch (e) { return { state: 'signed-out', detail: (e as Error).message }; }
    await mkdir(config.workspaceDir, { recursive: true });
    if (account.harness === 'codex') {
      const c = await checkCodex(config.codexBin ?? 'codex', { cwd: config.workspaceDir, runner: this.o.runner, env: accountEnv('codex', process.env, run), usage: true });
      if (!c.ready) return { state: c.signedIn === false ? 'signed-out' : 'problem', detail: c.detail, codex: c };
      return { state: 'ready', ...(c.account?.plan ? { plan: c.account.plan } : {}), ...(c.account?.email ? { email: c.account.email } : {}), ...(c.usage ? { usage: c.usage } : {}), models: c.models.map((m) => m.id), codex: c };
    }
    const s = await claudeAccountStatus(config.claudeBin, { cwd: config.workspaceDir, runner: this.o.runner, ...(run ? { account: run } : {}) });
    if (s.problem) return { state: 'problem', detail: s.problem };
    if (!s.signedIn) return { state: 'signed-out', detail: account.kind === 'pc' ? 'Claude Code is not signed in on this PC. Run claude in a terminal and sign in with /login, or add an account in Settings → Agent.' : 'Signed out. Sign in again.' };
    return { state: 'ready', ...(s.plan ? { plan: s.plan } : {}), ...(s.email ? { email: s.email } : {}) };
  }

  /** What was last seen, without asking anyone. */
  private async kept(id: string): Promise<Seen | undefined> {
    const kept = this.seen.get(id);
    return kept && this.now() - kept.at < kept.keep ? kept.answer : undefined;
  }

  private async view(account: AgentAccount, seen: Seen | undefined, checkedAt?: number): Promise<AccountView> {
    const { keyId: _k, ...own } = account as AgentAccount & { keyId?: string };
    const state = isLimited(account, this.now()) ? 'limited' : seen?.state ?? 'unchecked';
    const email = account.email ?? seen?.email;
    const usage = this.latestUsage(account.id, seen, checkedAt);
    const running = this.running().get(account.id) ?? 0;
    const plan = await this.planKept(account.id);
    const usageNote = plan && 'skipped' in plan && plan.skipped ? plan.problem : undefined;
    return {
      ...own, state,
      ...(email ? { email } : {}),
      ...(seen?.detail && seen.state !== 'ready' ? { detail: seen.detail } : {}),
      ...(seen?.plan ? { plan: seen.plan } : {}),
      ...(usage ? { usage: usageNow(usage.usage, this.now())!, usageAt: new Date(usage.at).toISOString() } : {}),
      ...(running ? { running } : {}),
      ...(usageNote && !usage ? { usageNote } : {}),
    };
  }

  /** Each of the account's limits as last seen, the newer per limit of what was said and what Codex's check said. */
  private latestUsage(id: string, seen: Seen | undefined, checkedAt: number | undefined): { usage: AccountUsage[]; at: number } | undefined {
    const merged = new Map(this.live.get(id));
    if (seen?.usage && checkedAt !== undefined) {
      for (const w of seen.usage) {
        const had = merged.get(w.what);
        if (!had || had.at < checkedAt) merged.set(w.what, { window: w, at: checkedAt });
      }
    }
    if (!merged.size) return undefined;
    const all = [...merged.values()];
    return { usage: all.map((x) => x.window), at: Math.max(...all.map((x) => x.at)) };
  }

  /** How much of its limits the account has used, as its program said while an agent worked on it. */
  noteUsage(id: string, usage: AccountUsage[]): void {
    if (!usage.length) return;
    const windows = this.live.get(id) ?? new Map<string, { window: AccountUsage; at: number }>();
    for (const w of usage) windows.set(w.what, { window: w, at: this.now() });
    this.live.set(id, windows);
  }

  /**
   * A check found room left on every limit of an account marked as at its limit before the check began: its limit
   * has reset, and agents use it again at once.
   */
  private async resetIfFree(id: string, usage: AccountUsage[] | undefined, since: number): Promise<void> {
    if (!usage?.length || usage.some((u) => u.usedPercent >= 100)) return;
    const account = await this.byId(id);
    if (!account?.limit || Date.parse(account.limit.at) >= since) return;
    await this.change((saved) => {
      const a = listIn(saved, harnessOf(id)).find((x) => x.id === id);
      if (a?.limit && Date.parse(a.limit.at) < since) delete a.limit;
    });
  }

  // ─── A Claude plan's limits (Claude Code's own /usage) ────────────────────

  /** What `/usage` last said of the account, while it is kept. */
  private async planKept(id: string): Promise<ClaudeUsageRead | undefined> {
    const kept = this.planAsked.get(id);
    return kept && this.now() - kept.at < LIST_KEEP_MS ? kept.answer : undefined;
  }

  /**
   * Asks Claude Code's `/usage` for a Claude plan's limits (no model turn), kept for five minutes; `fresh` asks again
   * unless an answer is on its way already. Undefined for programs and keys that have no plan limits.
   */
  private planUsage(account: AgentAccount, fresh = false): Promise<ClaudeUsageRead> | undefined {
    if (account.harness !== 'claude' || account.method === 'api-key') return undefined;
    const kept = this.planAsked.get(account.id);
    if (kept && this.now() - kept.at < (fresh ? 10_000 : LIST_KEEP_MS)) return kept.answer;
    const since = this.now();
    const answer = this.planChain.then(async (): Promise<ClaudeUsageRead> => {
      const config = await this.o.config();
      if (!config) return { problem: 'Agents are not set up in this copy of MobPilot.' };
      let run: AccountRun | undefined;
      try { run = await this.run(account); } catch (e) { return { problem: (e as Error).message }; }
      const read = await readClaudeUsage(config.claudeBin, { cwd: config.workspaceDir, runner: this.o.runner, now: this.now(), ...(run ? { account: run } : {}) });
      if ('usage' in read && read.usage.length) {
        this.noteUsage(account.id, read.usage);
        await this.resetIfFree(account.id, read.usage, since);
      }
      return read;
    });
    this.planChain = answer.catch(() => undefined);
    this.planAsked.set(account.id, { at: since, answer });
    return answer;
  }

  /**
   * "Test": asks the program again whether the account is signed in, and reads its limits (Claude Code's `/usage`,
   * Codex's rate limits). Uses no model quota. A limit that has reset is cleared.
   */
  async test(id: string): Promise<AccountView> {
    const account = await this.byId(id);
    if (!account) throw notFound();
    const since = this.now();
    const seen = await this.check(account, true);
    if (seen.state === 'ready') {
      await this.planUsage(account, true);
      if (seen.usage) await this.resetIfFree(id, seen.usage, since);
    }
    return this.view((await this.byId(id)) ?? account, seen, this.seen.get(id)?.at);
  }

  /**
   * How much of its tightest limit an account has used, for "Most left". An API key, billed by use, counts as full,
   * so it is used only once the plans have run low; another account not used yet counts as unused.
   */
  private async usedNow(account: AgentAccount): Promise<number | undefined> {
    if (account.method === 'api-key') return 100;
    const kept = this.seen.get(account.id);
    const seen = kept ? await kept.answer : undefined;
    return usedPercent(this.latestUsage(account.id, seen, kept?.at)?.usage, this.now());
  }

  async strategy(harness: AgentHarness): Promise<AccountStrategy> {
    return (await this.o.settings.agentAccounts()).strategy?.[harness] ?? DEFAULT_ACCOUNT_STRATEGY;
  }

  /** How the program's new conversations are spread over its accounts (Settings → Agent). */
  async setStrategy(harness: AgentHarness, strategy: AccountStrategy): Promise<void> {
    await this.change((saved) => {
      saved.strategy = { ...saved.strategy, [harness]: strategy };
    });
  }

  /** Every account with what its program says about it. `fresh`: ask again now ("Check again"). */
  async list(fresh = false): Promise<AgentAccountsView> {
    const one = async (harness: AgentHarness): Promise<AccountView[]> => {
      const out: AccountView[] = [];
      // One program at a time per list: each check starts it, and this may be a small PC.
      for (const a of await this.accounts(harness)) {
        const since = this.now();
        const seen = await this.check(a, fresh, LIST_KEEP_MS);
        if (seen.state === 'ready') {
          // Claude plans' limits come in the background: the next read of the list shows them.
          void this.planUsage(a, fresh);
          if (seen.usage) await this.resetIfFree(a.id, seen.usage, Math.min(since, this.seen.get(a.id)?.at ?? since));
        }
        out.push(await this.view((await this.byId(a.id)) ?? a, seen, this.seen.get(a.id)?.at));
      }
      return out;
    };
    const [claude, codex, claudeWay, codexWay] = await Promise.all([one('claude'), one('codex'), this.strategy('claude'), this.strategy('codex')]);
    return { claude, codex, strategy: { claude: claudeWay, codex: codexWay }, signIns: [...this.signIns.values()].map((r) => r.view).reverse() };
  }

  /**
   * Codex as the first signed-in account sees it (its version and models): for Settings → Agent's program card and
   * model lists. Nobody signed in: the first account's answer.
   */
  async codexCheck(fresh = false): Promise<CodexCheck> {
    const list = await this.accounts('codex');
    let first: CodexCheck | undefined;
    for (const a of list) {
      const seen = await this.check(a, fresh);
      // An account an agent found signed out has no check of its own: it counts as signed out.
      const c = seen.codex ?? { ready: false, ...(seen.state === 'signed-out' ? { signedIn: false } : {}), detail: seen.detail ?? 'Codex could not be checked.', models: [] };
      if (c.ready) return c;
      first ??= c;
      if (c.signedIn !== false) return c;
    }
    return first
      ? { ...first, detail: list.length > 1 ? 'No Codex account is signed in. Sign one in below.' : first.detail }
      : { ready: false, detail: 'No Codex account is on the list. Add one below.', models: [] };
  }

  /**
   * Whether Claude Code can run agents on one of its accounts, for Settings → Agent's program card. Undefined while
   * this PC's sign-in is the only account: the doctor's quick look at this PC says it then, as before accounts.
   */
  async claudeReady(fresh = false): Promise<{ ready: boolean; detail: string } | undefined> {
    const list = await this.accounts('claude');
    if (list.length === 1 && list[0]!.kind === 'pc') return undefined;
    if (!list.length) return { ready: false, detail: 'No Claude Code account is on the list. Add one below.' };
    for (const a of list) if ((await this.check(a, fresh)).state === 'ready') return { ready: true, detail: 'Ready' };
    return { ready: false, detail: 'No Claude Code account is signed in. Sign one in below.' };
  }

  // ─── Picking the account an agent runs on ─────────────────────────────────

  /**
   * The accounts with what is known of them. Codex is asked again before an account is used, so what was seen of it
   * doesn't pass it over here. Codex lists the models it shows, not every model an account can run, so models
   * pass no account over either.
   */
  private async candidates(list: AgentAccount[]): Promise<AccountCandidate[]> {
    return Promise.all(list.map(async (account) => {
      const seen = account.harness === 'claude' ? await this.kept(account.id) : undefined;
      return { account, ...(seen?.state === 'signed-out' ? { ready: false } : {}) };
    }));
  }

  /** Forgets what the programs said (a program's path changed). */
  forget(): void {
    this.seen.clear();
  }

  /** Whether the account can run this model now, without asking anyone: not at its limit, not signed out, on the list. */
  async usable(harness: AgentHarness, id: string | undefined, model: string): Promise<boolean> {
    const account = (await this.accounts(harness)).find((a) => a.id === (id ?? PC_ACCOUNT_ID[harness]));
    if (!account) return false;
    const [c] = await this.candidates([account]);
    return pickAccount([c!], { now: this.now(), model }) !== undefined;
  }

  /**
   * The account an agent runs on now: of the accounts that are signed in, not at their limit and able to run the
   * model, the one the program's strategy gives (the first in the user's order, the next in turn, or the one with the
   * most left). Codex is asked first (kept a minute), so an account signed out since is passed over. Throws (503)
   * with the reason when none can. `skip`: accounts tried already. `prefer`: the conversation's own account, kept
   * while it can go on. `start`: a conversation starts or moves on the account picked ("Take turns" goes on from it).
   */
  async pick(harness: AgentHarness, model: string, skip: readonly string[] = [], prefer?: string, o: { start?: boolean } = {}): Promise<{ account: AgentAccount; run?: AccountRun }> {
    const tried = [...skip];
    /** Why the last account passed over can't run agents: with one account on the list, its own words say it best. */
    let said: string | undefined;
    const strategy = await this.strategy(harness);
    for (;;) {
      const list = await this.accounts(harness);
      const candidates = await this.candidates(list);
      const used = strategy === 'most-room' ? new Map(await Promise.all(list.map(async (a) => [a.id, await this.usedNow(a)] as const))) : undefined;
      // A conversation stays on its account while that can go on: moving costs it its cached context.
      const own = prefer && !tried.includes(prefer) ? candidates.filter((c) => c.account.id === prefer) : [];
      const account = pickAccount(own, { now: this.now(), model }) ?? pickAccount(candidates, {
        now: this.now(), model, skip: tried, strategy, after: this.lastStart.get(harness), ...(used ? { used: (id) => used.get(id) } : {}),
      });
      if (!account) {
        if (list.length === 1 && said && !isLimited(list[0]!, this.now())) throw unavailable(said);
        throw unavailable(noAccountProblem(harness, candidates.filter((c) => !skip.includes(c.account.id)), { now: this.now(), model }));
      }
      if (harness === 'codex') {
        let seen = await this.check(account);
        // A kept "no" is asked again: a sign-in made since counts at once.
        if (seen.state !== 'ready') seen = await this.check(account, true);
        if (seen.state === 'problem') throw unavailable(seen.detail ?? 'Codex cannot run agents now.');
        if (seen.state === 'signed-out') {
          said = seen.detail;
          tried.push(account.id);
          continue;
        }
      }
      try {
        const run = await this.run(account);
        if (o.start && account.id !== prefer) this.lastStart.set(harness, account.id);
        return { account, run };
      } catch {
        this.markSignedOut(account.id);
        tried.push(account.id);
      }
    }
  }

  /** Why a conversation left an account it did not end a turn on. */
  async whyNot(harness: AgentHarness, id: string | undefined): Promise<{ why: 'limit' | 'signed-out' | 'removed'; resetsAt?: string; what?: string }> {
    const account = (await this.accounts(harness)).find((a) => a.id === (id ?? PC_ACCOUNT_ID[harness]));
    if (!account) return { why: 'removed' };
    if (account.limit && isLimited(account, this.now())) return { why: 'limit', ...(account.limit.known ? { resetsAt: account.limit.until } : {}), ...(account.limit.what ? { what: account.limit.what } : {}) };
    return { why: 'signed-out' };
  }

  /** When the first of the program's accounts at their limit is used again. */
  async nextReset(harness: AgentHarness): Promise<string | undefined> {
    return nextReset(await this.accounts(harness), this.now());
  }

  /** Why no account can run the agent now; undefined when one can. Asks nothing new of Claude Code. */
  async problem(harness: AgentHarness, model: string): Promise<string | undefined> {
    return this.pick(harness, model).then(() => undefined, (e: unknown) => (e as Error).message);
  }

  /** The account can't go on: it reached its limit (kept, also over a restart), or its sign-in stopped working. */
  async markEnded(id: string, ev: LimitEvent): Promise<void> {
    if (ev.signedOut) { this.markSignedOut(id); return; }
    const now = this.now();
    const known = !!ev.resetsAt && Date.parse(ev.resetsAt) > now;
    const limit = {
      at: new Date(now).toISOString(),
      until: known ? ev.resetsAt! : new Date(now + LIMIT_RETRY_MS).toISOString(),
      ...(known ? { known: true } : {}),
      ...(ev.what ? { what: ev.what } : {}),
    };
    await this.change((saved) => {
      const a = listIn(saved, harnessOf(id)).find((x) => x.id === id);
      if (a) a.limit = limit;
    });
  }

  private markSignedOut(id: string): void {
    this.seen.set(id, { at: this.now(), keep: SIGNED_OUT_MS, answer: Promise.resolve({ state: 'signed-out', detail: 'Its sign-in or key stopped working. Sign in again, or check the key.' }) });
  }

  /** "Try now": the account is used again at once, and checked again. */
  async clearLimit(id: string): Promise<void> {
    this.seen.delete(id);
    await this.change((saved) => {
      const a = listIn(saved, harnessOf(id)).find((x) => x.id === id);
      if (!a) throw notFound();
      delete a.limit;
    });
  }

  // ─── Adding, ordering and removing ────────────────────────────────────────

  private async room(harness: AgentHarness): Promise<void> {
    if ((await this.accounts(harness)).length >= MAX_ACCOUNTS) throw badRequest(`${PROGRAM[harness]} has ${MAX_ACCOUNTS} accounts already. Remove one first.`);
  }

  /** Puts this PC's sign-in back on the list, last. MobPilot never signs this PC in or out. */
  async addPc(harness: AgentHarness): Promise<void> {
    await this.change((saved) => {
      const list = listIn(saved, harness);
      if (!list.some((a) => a.kind === 'pc')) list.push(pcAccount(harness));
    });
  }

  /**
   * Adds an account with a key: an OpenAI API key (Codex keeps it, in Windows Credential Manager), or an Anthropic
   * API key or `claude setup-token` token (MobPilot keeps it, encrypted with Windows). Only its last 4 characters are
   * ever shown.
   */
  async addKey(harness: AgentHarness, key: string, name?: string): Promise<AccountView> {
    await this.room(harness);
    const config = await this.o.config();
    if (!config) throw unavailable('Agents are not set up in this copy of MobPilot.');
    const fingerprint = keyId(key);
    const same = (await this.accounts(harness)).find((a) => (a as AgentAccount & { keyId?: string }).keyId === fingerprint);
    if (same) throw badRequest(`This key is on the list already, as ${same.name}.`);
    const id = `${harness}-${randomBytes(6).toString('hex')}`;
    const home = this.home(harness, id);
    const method: AccountMethod = harness === 'claude' && key.startsWith('sk-ant-oat') ? 'token' : 'api-key';
    try {
      if (harness === 'codex') await codexKeySignIn(config.codexBin ?? 'codex', home, key, { cwd: config.workspaceDir, runner: this.o.runner });
      else {
        await mkdir(home, { recursive: true });
        await this.o.settings.setSecret(`account:${id}`, key);
      }
    } catch (e) {
      await this.o.settings.setSecret(`account:${id}`, null);
      await removeFolder(home);
      // What went wrong, never with the key in it: a program may repeat the key it refuses.
      const said = (e as Error).message.split(key).join(`…${key.slice(-4)}`);
      throw badRequest(harness === 'codex' ? `Codex did not take the key: ${said}` : `The key was not saved: ${said}`);
    }
    const hint = key.slice(-4);
    const added = await this.change((saved) => {
      const list = listIn(saved, harness);
      const base = method === 'token' ? 'Claude Code token' : 'API key';
      const a: AgentAccount & { keyId: string } = {
        id, harness, kind: 'key', method, name: name?.trim() || freeName(`${base} …${hint}`, list), keyHint: hint, addedAt: new Date(this.now()).toISOString(), keyId: fingerprint,
      };
      list.push(a);
      return a;
    });
    return this.view(added, await this.check(added, true));
  }

  async reorder(harness: AgentHarness, ids: string[]): Promise<void> {
    await this.change((saved) => {
      const list = listIn(saved, harness);
      if (ids.length !== list.length || new Set(ids).size !== ids.length || !list.every((a) => ids.includes(a.id))) {
        throw badRequest('Send every account of the program once, in the new order.');
      }
      saved[harness] = ids.map((id) => list.find((a) => a.id === id)!);
    });
  }

  async rename(id: string, name: string): Promise<void> {
    await this.change((saved) => {
      const a = listIn(saved, harnessOf(id)).find((x) => x.id === id);
      if (!a) throw notFound();
      a.name = name.trim();
    });
  }

  /**
   * Takes an account off the list. An added one is signed out of MobPilot and its sign-in or key deleted; its
   * folder stays while it holds conversations, which carry on with another account. This PC's sign-in is only taken
   * off the list: the PC stays signed in.
   */
  async remove(id: string): Promise<void> {
    const harness = harnessOf(id);
    const account = await this.change((saved) => {
      const list = listIn(saved, harness);
      const at = list.findIndex((a) => a.id === id);
      if (at < 0) throw notFound();
      return list.splice(at, 1)[0]!;
    });
    this.seen.delete(id);
    this.live.delete(id);
    this.planAsked.delete(id);
    for (const r of this.signIns.values()) if (r.accountId === id && r.view.status === 'waiting') await r.cancel();
    if (account.kind === 'pc') return;
    await this.signOut(account);
  }

  private async signOut(account: AgentAccount): Promise<void> {
    const home = this.home(account.harness, account.id);
    await this.o.settings.setSecret(`account:${account.id}`, null);
    const config = await this.o.config();
    if (config) {
      const o = { cwd: config.workspaceDir, runner: this.o.runner };
      if (account.harness === 'codex') await codexSignOut(config.codexBin ?? 'codex', home, o).catch(() => undefined);
      else if (account.kind === 'browser') await claudeSignOut(config.claudeBin, home, o).catch(() => undefined);
    }
    if (!(await hasConversations(account.harness, home))) await removeFolder(home);
  }

  // ─── Signing in through MobPilot ──────────────────────────────────────────

  /**
   * Starts a sign-in in the browser: ChatGPT with a one-time code or a link (Codex), a Claude plan or an Anthropic
   * Console account (Claude Code). `accountId`: an account on the list to sign in again. A sign-in still under way
   * for the program is given up first (ChatGPT's link sign-in listens on one fixed port).
   */
  async startSignIn(harness: AgentHarness, way: SignInWay, o: { name?: string; accountId?: string } = {}): Promise<SignInView> {
    if ((harness === 'codex') !== (way === 'code' || way === 'link')) throw badRequest(`${PROGRAM[harness]} does not sign in that way.`);
    const config = await this.o.config();
    if (!config) throw unavailable('Agents are not set up in this copy of MobPilot.');
    const again = o.accountId ? await this.byId(o.accountId) : undefined;
    if (o.accountId && (!again || again.harness !== harness)) throw notFound();
    if (again && again.kind !== 'browser') throw badRequest(again.kind === 'pc' ? "MobPilot never signs this PC in or out. Sign in where you usually do (Codex app, or claude in a terminal)." : 'A key has no sign-in. Remove it and add the new key.');
    if (!again) await this.room(harness);
    for (const r of this.signIns.values()) if (r.view.harness === harness && (r.view.status === 'waiting' || r.view.status === 'starting')) await r.cancel();

    const accountId = again?.id ?? `${harness}-${randomBytes(6).toString('hex')}`;
    const home = this.home(harness, accountId);
    const view: SignInView = { id: randomBytes(8).toString('hex'), harness, way, status: 'starting', ...(again ? { accountId } : {}) };
    const opts = { cwd: config.workspaceDir, runner: this.o.runner };
    let done: Promise<SignInEnd>;
    let cancel: () => Promise<void> | void;
    let sendCode: ((code: string) => void) | undefined;
    try {
      if (harness === 'codex') {
        const s = await startCodexSignIn(config.codexBin ?? 'codex', home, way as 'code' | 'link', opts);
        Object.assign(view, { url: s.url, ...(s.code ? { code: s.code } : {}) });
        ({ done, cancel } = s);
      } else {
        const s = await startClaudeSignIn(config.claudeBin, home, way as 'claudeai' | 'console', opts);
        ({ done, cancel, sendCode } = s);
        try {
          view.url = await s.url;
        } catch (e) {
          s.cancel();
          throw e;
        }
        view.takesCode = true;
      }
    } catch (e) {
      if (!again) await removeFolder(home);
      throw unavailable(`${PROGRAM[harness]} could not start the sign-in: ${(e as Error).message}`);
    }
    view.status = 'waiting';
    const run: SignInRun = { view, accountId, again: !!again, ...(o.name?.trim() ? { name: o.name.trim() } : {}), cancel, ...(sendCode ? { sendCode } : {}) };
    this.signIns.set(view.id, run);
    void done.then((end) => this.finish(run, end));
    return { ...view };
  }

  signIn(id: string): SignInView | undefined {
    const r = this.signIns.get(id);
    return r ? { ...r.view } : undefined;
  }

  /** The code Claude's sign-in page showed. */
  sendCode(id: string, code: string): SignInView {
    const r = this.signIns.get(id);
    if (!r) throw notFound();
    if (r.view.status !== 'waiting' || !r.sendCode) throw badRequest('This sign-in is not waiting for a code.');
    r.sendCode(code);
    return { ...r.view };
  }

  async cancelSignIn(id: string): Promise<SignInView> {
    const r = this.signIns.get(id);
    if (!r) throw notFound();
    if (r.view.status === 'waiting' || r.view.status === 'starting') await r.cancel();
    return { ...r.view };
  }

  private async finish(run: SignInRun, end: SignInEnd): Promise<void> {
    const { view } = run;
    const home = this.home(view.harness, run.accountId);
    setTimeout(() => this.signIns.delete(view.id), ENDED_SIGN_IN_MS).unref?.();
    if (!end.ok) {
      Object.assign(view, end.error === 'Canceled' ? { status: 'canceled' } : { status: 'failed', error: end.error });
      if (!run.again) await removeFolder(home);
      return;
    }
    try {
      const method: AccountMethod = view.way === 'code' || view.way === 'link' ? 'chatgpt' : view.way;
      const probe: AgentAccount = { id: run.accountId, harness: view.harness, kind: 'browser', method, name: '', addedAt: '' };
      this.seen.delete(run.accountId);
      const seen = await this.check(probe, true);
      if (seen.state !== 'ready') throw new Error(seen.detail ?? 'The sign-in did not take.');
      const others = (await this.accounts(view.harness)).filter((a) => a.id !== run.accountId);
      const emails = await Promise.all(others.map(async (a) => a.email ?? (await this.kept(a.id))?.email));
      const twin = seen.email ? others.find((_, i) => emails[i]?.toLowerCase() === seen.email!.toLowerCase()) : undefined;
      if (twin) {
        if (!run.again) await this.signOut(probe);
        throw new Error(`This account is on the list already, as ${twin.name}.`);
      }
      const base = seen.plan ?? (view.harness === 'codex' ? 'ChatGPT' : 'Claude');
      await this.change((saved) => {
        const list = listIn(saved, view.harness);
        const existing = list.find((a) => a.id === run.accountId);
        if (existing) {
          if (seen.email) existing.email = seen.email;
          existing.method = method;
          delete existing.limit;
          return;
        }
        list.push({
          id: run.accountId, harness: view.harness, kind: 'browser', method, name: run.name ?? freeName(base, list),
          ...(seen.email ? { email: seen.email } : {}), addedAt: new Date(this.now()).toISOString(),
        });
      });
      Object.assign(view, { status: 'done', accountId: run.accountId });
    } catch (e) {
      Object.assign(view, { status: 'failed', error: (e as Error).message });
      if (!run.again && !(await this.byId(run.accountId))) await removeFolder(home);
    }
  }

  /** Gives up every sign-in under way (MobPilot is closing). */
  async close(): Promise<void> {
    for (const r of this.signIns.values()) if (r.view.status === 'waiting' || r.view.status === 'starting') await Promise.resolve(r.cancel()).catch(() => undefined);
  }
}

/** Deletes a folder; Windows may hold a program's files a moment after it ends. */
async function removeFolder(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => undefined);
}
