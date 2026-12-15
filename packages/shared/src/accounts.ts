import type { AgentHarness } from './agent-models';

// ─── The accounts agents run on (Settings → Agent) ──────────────────────────

/**
 * How an account signs in. 'pc': this PC's own sign-in (`~/.claude`, `~/.codex`), the one agents used before accounts
 * existed. 'browser': signed in through MobPilot, in the browser. 'key': an API key, or a token made with `claude setup-token`.
 */
export type AccountKind = 'pc' | 'browser' | 'key';

/**
 * 'chatgpt': a ChatGPT account (Codex). 'claudeai': a Claude plan, 'console': an Anthropic Console account (Claude Code).
 * 'api-key': an OpenAI or Anthropic API key. 'token': a Claude Code token made with `claude setup-token`.
 */
export type AccountMethod = 'chatgpt' | 'claudeai' | 'console' | 'api-key' | 'token';

/** An account reached its limit. */
export interface AccountLimit {
  /** When (ISO). */
  at: string;
  /** When agents use it again (ISO): the provider's reset time, else a short wait. */
  until: string;
  /** `until` is the provider's own reset time. */
  known?: boolean;
  /** What ran out, in a few words ("5-hour limit"). */
  what?: string;
}

/** One account a program runs agents on. A program's accounts are kept in fallback order. */
export interface AgentAccount {
  /** `claude-pc` / `codex-pc` for this PC's sign-in, else the program and 12 hex digits. */
  id: string;
  harness: AgentHarness;
  kind: AccountKind;
  method?: AccountMethod;
  /** The user's name for it. Conversations show this name, never the email. */
  name: string;
  /** The signed-in account's email. Shown in Settings → Agent only. */
  email?: string;
  /** A key's last 4 characters. */
  keyHint?: string;
  addedAt: string;
  limit?: AccountLimit;
}

export const PC_ACCOUNT_ID: Record<AgentHarness, string> = { claude: 'claude-pc', codex: 'codex-pc' };

/** An account id: what routes accept. */
export const ACCOUNT_ID_PATTERN = /^(?:claude|codex)-(?:pc|[0-9a-f]{12})$/;

export const PC_ACCOUNT_NAME = "This PC's sign-in";

/** This PC's own sign-in, as an account. */
export const pcAccount = (harness: AgentHarness): AgentAccount =>
  ({ id: PC_ACCOUNT_ID[harness], harness, kind: 'pc', name: PC_ACCOUNT_NAME, addedAt: new Date(0).toISOString() });

/**
 * How a program's new conversations are spread over its accounts. 'in-order': the first free account in the list,
 * until it reaches its limit. 'take-turns': each new conversation starts on the next account after the last one used.
 * 'most-room': the account with the most of its limits left. In every way a conversation stays on its account while
 * that can go on (moving costs it its cached context), and moves to the next when it reaches its limit.
 */
export type AccountStrategy = 'in-order' | 'take-turns' | 'most-room';

export const ACCOUNT_STRATEGIES: readonly AccountStrategy[] = ['in-order', 'take-turns', 'most-room'];

export const DEFAULT_ACCOUNT_STRATEGY: AccountStrategy = 'in-order';

/** Each way in the user's words, for Settings → Agent. */
export const ACCOUNT_STRATEGY_TEXT: Record<AccountStrategy, { label: string; summary: string }> = {
  'in-order': { label: 'In order', summary: 'Agents use the first account that is free. When it reaches its limit, they carry on with the next.' },
  'take-turns': { label: 'Take turns', summary: 'Each new agent starts on the next account, so the accounts are used evenly.' },
  'most-room': { label: 'Most left', summary: 'Each new agent starts on the account with the most of its limits left. API keys, billed by use, come after the plans.' },
};

export type SavedAccounts = Partial<Record<AgentHarness, AgentAccount[]>> & {
  /** How each program's new conversations are spread over its accounts. Unset: in order. */
  strategy?: Partial<Record<AgentHarness, AccountStrategy>>;
};

/** A program's accounts in fallback order. Nothing saved: this PC's sign-in only, as before accounts existed. */
export const accountsOf = (saved: SavedAccounts | undefined, harness: AgentHarness): AgentAccount[] =>
  saved?.[harness] ?? [pcAccount(harness)];

/** When a provider says an account reached its limit but not when it resets: agents try it again after this long. */
export const LIMIT_RETRY_MS = 15 * 60_000;

export const isLimited = (a: Pick<AgentAccount, 'limit'>, now: number): boolean => !!a.limit && Date.parse(a.limit.until) > now;

/** An account and what MobPilot last saw of it. */
export interface AccountCandidate {
  account: AgentAccount;
  /** false: signed out, or its key was refused. Unset: not checked yet, so worth a try. */
  ready?: boolean;
  /** The models it can run, when the program says (Codex). Unset: any. */
  models?: readonly string[];
}

export interface PickOptions {
  now: number;
  model?: string;
  /** Accounts already tried. */
  skip?: readonly string[];
  /** Unset: in order. */
  strategy?: AccountStrategy;
  /** 'take-turns': the account the last new conversation started on. */
  after?: string;
  /** 'most-room': how much of its tightest limit an account has used (0–100); undefined when not known yet. */
  used?: (id: string) => number | undefined;
}

/**
 * The account an agent runs on: of the accounts that are signed in (or not checked yet), not at their limit and able
 * to run the model, the first in the user's order; or, by the strategy, the next after the last one used, or the one
 * with the most left (an account whose use is not known yet counts as unused; ties go by the user's order). An empty
 * model is the program's default, which every account can run.
 */
export function pickAccount(list: readonly AccountCandidate[], o: PickOptions): AgentAccount | undefined {
  const free = list.filter(({ account, ready, models }) =>
    ready !== false
    && !o.skip?.includes(account.id)
    && !isLimited(account, o.now)
    && (!o.model || !models || models.includes(o.model))).map((c) => c.account);
  if (free.length < 2 || !o.strategy || o.strategy === 'in-order') return free[0];
  if (o.strategy === 'take-turns') {
    const at = list.findIndex((c) => c.account.id === o.after);
    if (at < 0) return free[0];
    // The first free account after the last one used, round the list.
    const order = [...list.slice(at + 1), ...list.slice(0, at + 1)].map((c) => c.account.id);
    return order.map((id) => free.find((a) => a.id === id)).find(Boolean);
  }
  const used = (a: AgentAccount): number => o.used?.(a.id) ?? 0;
  return free.reduce((best, a) => (used(a) < used(best) ? a : best));
}

/**
 * An account's limits as they stand now: a window whose reset time has passed has started again, empty (its new
 * reset time is not known until the account is used).
 */
export function usageNow(usage: readonly AccountUsage[] | undefined, now: number): AccountUsage[] | undefined {
  if (!usage?.length) return undefined;
  return usage.map((u) => (u.resetsAt && Date.parse(u.resetsAt) <= now ? { what: u.what, usedPercent: 0 } : u));
}

/** How much of its tightest limit an account has used now (0–100); undefined when not known. */
export function usedPercent(usage: readonly AccountUsage[] | undefined, now: number): number | undefined {
  const current = usageNow(usage, now);
  return current ? Math.max(...current.map((u) => u.usedPercent)) : undefined;
}

/** The soonest time an account at its limit is used again; undefined when none waits for a reset. */
export function nextReset(list: readonly Pick<AgentAccount, 'limit'>[], now: number): string | undefined {
  const times = list.filter((a) => isLimited(a, now)).map((a) => a.limit!.until).sort();
  return times[0];
}

// ─── What Settings → Agent shows (`GET /agents/accounts`) ────────────────────

/** 'unchecked': not asked yet (it is used all the same). 'problem': the program could not tell (see `detail`). */
export type AccountState = 'ready' | 'limited' | 'signed-out' | 'unchecked' | 'problem';

/** How much of one of its limits an account has used. */
export interface AccountUsage {
  /** "5-hour limit", "Weekly limit". */
  what: string;
  usedPercent: number;
  resetsAt?: string;
}

export interface AccountView extends AgentAccount {
  state: AccountState;
  /** What is wrong and what to do (signed out, could not be checked). */
  detail?: string;
  /** "ChatGPT Plus", "Claude Max", "API key". */
  plan?: string;
  /** Its limits as last seen: from its program's check, or live from agents running on it, whichever is newer. */
  usage?: AccountUsage[];
  /** When `usage` was seen (ISO). */
  usageAt?: string;
  /** How many agents run on it now. */
  running?: number;
  /** Why its plan's limits can't be shown (an older Claude Code), when none are known. */
  usageNote?: string;
}

/** What "Test" found (`POST /agents/accounts/:id/test`): the account, and the list as it is now. */
export interface AccountTestView {
  account: AccountView;
  accounts: AgentAccountsView;
}

/** 'code': ChatGPT's one-time code. 'link': ChatGPT's sign-in page. 'claudeai' / 'console': Claude's sign-in page. */
export type SignInWay = 'code' | 'link' | 'claudeai' | 'console';

/** A sign-in under way in MobPilot. */
export interface SignInView {
  id: string;
  harness: AgentHarness;
  way: SignInWay;
  /** 'starting': asking the program. 'waiting': for the user to sign in. Then how it ended. */
  status: 'starting' | 'waiting' | 'done' | 'failed' | 'canceled';
  /** ChatGPT's one-time code, entered on `url`. */
  code?: string;
  /** The page to open: where the code goes, or the sign-in page. */
  url?: string;
  /** Claude Code takes the code its sign-in page shows when the page can't return to MobPilot. */
  takesCode?: boolean;
  /** The account it signs in again, or the one it added once done. */
  accountId?: string;
  /** Why it failed, in words for the user. */
  error?: string;
}

export interface AgentAccountsView {
  claude: AccountView[];
  codex: AccountView[];
  /** How each program's new conversations are spread over its accounts. Missing from an older MobPilot: in order. */
  strategy?: Record<AgentHarness, AccountStrategy>;
  /** Sign-ins under way or just ended, newest first. */
  signIns: SignInView[];
}

/** Codex's plan names ("plus") in ChatGPT's words. */
export function chatgptPlan(plan: string | undefined): string | undefined {
  if (!plan || plan === 'unknown') return undefined;
  const words: Record<string, string> = { free: 'Free', go: 'Go', plus: 'Plus', pro: 'Pro', prolite: 'Pro Lite', promax: 'Pro Max', team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu' };
  return `ChatGPT ${words[plan] ?? plan.replace(/_/g, ' ')}`;
}

const PROGRAM: Record<AgentHarness, string> = { claude: 'Claude Code', codex: 'Codex' };

/** A reset time for people: "3:10 PM" today, else with its day ("Mon 3:10 PM"). */
export function resetTime(iso: string, now: number, locale?: string): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  return at.toDateString() === new Date(now).toDateString() ? time : `${at.toLocaleDateString(locale, { weekday: 'short' })} ${time}`;
}

/** Why no account of the program can run an agent now, in words for the user. Pairs with `pickAccount`. */
export function noAccountProblem(harness: AgentHarness, list: readonly AccountCandidate[], o: { now: number; model?: string }): string {
  const program = PROGRAM[harness];
  const usable = list.filter((c) => c.ready !== false);
  if (!usable.length) return `No ${program} account is signed in. Sign in or add an account in Settings → Agent.`;
  const free = usable.filter((c) => !isLimited(c.account, o.now));
  if (!free.length) {
    const first = nextReset(usable.map((c) => c.account), o.now);
    return `Every ${program} account is at its limit${first ? `. The first is used again at ${resetTime(first, o.now)}` : ''}. Add another account in Settings → Agent, or try again then.`;
  }
  return `No ${program} account that is free now can run ${o.model}. Choose another model in Settings → Agent, or wait for an account that can.`;
}
