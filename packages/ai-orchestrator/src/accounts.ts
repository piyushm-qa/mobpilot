import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, mkdir, readdir, realpath, stat, unlink, writeFile, access } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type { AccountMethod, AccountUsage, AgentHarness } from '@mobpilot/shared';
import { accountEnv, type AccountRun } from './account-env';
import { spawnClaude, spawnCodex, type ProcessRunner, type SpawnHandle } from './process';
import { CodexClient, CodexError, isObj, openCodex, versionProblem } from './codex/protocol';
import { CODEX_ARGS } from './codex/session';

// ─── Codex: an account's folder ─────────────────────────────────────────────

/**
 * Makes an account's Codex folder. On Windows Codex keeps the sign-in encrypted, with its key in Windows Credential
 * Manager, instead of in a plain auth.json (checked with Codex 0.177).
 */
export async function prepareCodexHome(home: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  await mkdir(home, { recursive: true });
  const config = join(home, 'config.toml');
  if (platform === 'win32' && !(await exists(config))) await writeFile(config, 'cli_auth_credentials_store = "keyring"\n');
}

/** The Credential Manager entry Codex 0.177 keeps for a folder's sign-in. It stays after Codex signs out. */
export async function codexKeyringEntry(home: string): Promise<string> {
  const real = await realpath(home);
  return `secrets|${createHash('sha256').update(`\\\\?\\${real}`).digest('hex').slice(0, 16)}.codex`;
}

/** Deletes that entry (Windows only). Nothing to delete is fine. */
export async function forgetCodexKeyring(home: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (platform !== 'win32') return;
  const entry = await codexKeyringEntry(home).catch(() => undefined);
  if (!entry) return;
  await new Promise<void>((resolve) => {
    execFile('cmdkey', [`/delete:${entry}`], { windowsHide: true, timeout: 10_000 }, () => resolve());
  });
}

const exists = (p: string): Promise<boolean> => access(p, constants.F_OK).then(() => true, () => false);

// ─── Codex: signing in and out ──────────────────────────────────────────────

/** How long a Codex sign-in may wait for the user. ChatGPT's codes last 15 minutes. */
const SIGN_IN_MS = 20 * 60_000;
const ASK_MS = 30_000;

export type SignInEnd = { ok: true } | { ok: false; error: string };

export interface CodexSignIn {
  /** ChatGPT's one-time code (way 'code'). */
  code?: string;
  /** Where the code goes, or the sign-in page. */
  url: string;
  /** Ends when Codex says the sign-in finished, failed or was given up. */
  done: Promise<SignInEnd>;
  cancel: () => Promise<void>;
}

interface ProgramOptions { cwd: string; runner?: ProcessRunner }

/** One `codex app-server` in an account's folder, for account work: nothing it asks is answered yes. */
function codexIn(bin: string, home: string, o: ProgramOptions, onMessage: (method: string, params: Record<string, unknown>) => void = () => undefined, onEnd: (error?: string) => void = () => undefined): { codex: CodexClient; handle: SpawnHandle; close: () => void } {
  const handle = (o.runner ?? spawnCodex)(bin, CODEX_ARGS, '', { cwd: o.cwd, env: accountEnv('codex', process.env, { home }) });
  const codex: CodexClient = new CodexClient(handle, {
    onMessage: (m) => {
      if (m.id !== undefined) codex.refuse(m.id, 'MobPilot does not support this.');
      else onMessage(m.method, m.params);
    },
    onEnd,
  });
  return { codex, handle, close: () => { handle.endInput(); handle.kill(); } };
}

async function within<T>(ms: number, work: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(what)), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Starts a ChatGPT sign-in in an account's folder: with a one-time code the user enters on ChatGPT's page ('code'),
 * or on ChatGPT's sign-in page, which returns to Codex on this PC ('link'). Codex runs until the sign-in ends.
 */
export async function startCodexSignIn(bin: string, home: string, way: 'code' | 'link', o: ProgramOptions): Promise<CodexSignIn> {
  await prepareCodexHome(home);
  let finish!: (end: SignInEnd) => void;
  const done = new Promise<SignInEnd>((r) => { finish = r; });
  let loginId: string | undefined;
  const { codex, close } = codexIn(bin, home, o, (method, params) => {
    if (method !== 'account/login/completed' || (loginId && params['loginId'] && params['loginId'] !== loginId)) return;
    finish(params['success'] === true ? { ok: true } : { ok: false, error: signInError(String(params['error'] ?? '')) });
  }, (error) => finish({ ok: false, error: error ?? 'Codex stopped before the sign-in finished.' }));
  try {
    const started = await within(ASK_MS, (async () => {
      const { version } = await openCodex(codex);
      const old = versionProblem(version);
      if (old) throw new CodexError(old);
      return codex.request('account/login/start', way === 'code' ? { type: 'chatgptDeviceCode' } : { type: 'chatgpt' });
    })(), 'Codex did not answer.');
    loginId = typeof started['loginId'] === 'string' ? started['loginId'] : undefined;
    const url = String((way === 'code' ? started['verificationUrl'] : started['authUrl']) ?? '');
    const code = typeof started['userCode'] === 'string' ? started['userCode'] : undefined;
    if (!url || (way === 'code' && !code)) throw new CodexError('Codex did not give a way to sign in.');
    const timer = setTimeout(() => finish({ ok: false, error: 'The sign-in took too long. Start it again.' }), SIGN_IN_MS);
    void done.finally(() => { clearTimeout(timer); close(); });
    return {
      url, ...(code ? { code } : {}), done,
      cancel: async () => {
        await within(5_000, codex.request('account/login/cancel', { loginId }), '').catch(() => undefined);
        finish({ ok: false, error: 'Canceled' });
      },
    };
  } catch (e) {
    close();
    throw e;
  }
}

/** Codex's reason in the user's words. ChatGPT may refuse codes until they are turned on in its security settings. */
function signInError(said: string): string {
  if (/device code|device authorization|not enabled/i.test(said)) {
    return 'ChatGPT did not accept sign-in with a code for this account. Turn on code sign-in in ChatGPT\'s security settings (in a company workspace, an admin does that), or use a sign-in link instead.';
  }
  return said.trim() || 'The sign-in did not finish.';
}

/** Signs an account's folder in with an OpenAI API key. Codex keeps the key; MobPilot only keeps its last 4 characters. */
export async function codexKeySignIn(bin: string, home: string, apiKey: string, o: ProgramOptions): Promise<void> {
  await prepareCodexHome(home);
  const { codex, close } = codexIn(bin, home, o);
  try {
    await within(ASK_MS, (async () => {
      const { version } = await openCodex(codex);
      const old = versionProblem(version);
      if (old) throw new CodexError(old);
      await codex.request('account/login/start', { type: 'apiKey', apiKey });
      const r = await codex.request('account/read', { refreshToken: false });
      if (!isObj(r['account'])) throw new CodexError('Codex did not take the key.');
    })(), 'Codex did not answer.');
  } finally {
    close();
  }
}

/** Signs an account's folder out, and deletes what Codex leaves in Windows Credential Manager. */
export async function codexSignOut(bin: string, home: string, o: ProgramOptions): Promise<void> {
  const { codex, close } = codexIn(bin, home, o);
  try {
    await within(ASK_MS, (async () => {
      await openCodex(codex);
      await codex.request('account/logout', {});
    })(), 'Codex did not answer.').catch(() => undefined);
  } finally {
    close();
  }
  await forgetCodexKeyring(home);
}

// ─── Claude Code: signing in and out ────────────────────────────────────────

export interface ClaudeSignIn {
  /** Claude's sign-in page, once Claude Code shows it (it opens it in the browser itself). */
  url: Promise<string>;
  /** Gives Claude Code the code its page shows when the page can't return to Claude Code on this PC. */
  sendCode: (code: string) => void;
  done: Promise<SignInEnd>;
  cancel: () => void;
}

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

/**
 * Starts `claude auth login` in an account's folder: a Claude plan ('claudeai') or an Anthropic Console account
 * ('console'). Claude Code opens its page in the browser and waits for the page to come back; when the page shows a
 * code instead, Claude Code takes it on its input. Checked with Claude Code 2.1.335.
 */
export async function startClaudeSignIn(bin: string, home: string, way: 'claudeai' | 'console', o: ProgramOptions): Promise<ClaudeSignIn> {
  await mkdir(home, { recursive: true });
  const handle = (o.runner ?? spawnClaude)(bin, ['auth', 'login', way === 'console' ? '--console' : '--claudeai'], '', {
    cwd: o.cwd, env: accountEnv('claude', process.env, { home }),
  });
  let shown!: (url: string) => void;
  let missing!: (e: Error) => void;
  const url = new Promise<string>((resolve, reject) => { shown = resolve; missing = reject; });
  let canceled = false;
  const done = (async (): Promise<SignInEnd> => {
    try {
      for await (const raw of handle.lines) {
        const found = /https:\/\/\S+/.exec(raw.replace(ANSI, ''));
        if (found) shown(found[0]);
      }
    } catch { /* the pipe broke: the exit says why */ }
    const exit = await handle.exited;
    missing(new Error((exit.error ?? '').replace(ANSI, '').trim() || 'Claude Code did not show a sign-in page.'));
    if (canceled) return { ok: false, error: 'Canceled' };
    if (exit.code === 0) return { ok: true };
    return { ok: false, error: claudeSignInError(exit.error) };
  })();
  void url.catch(() => undefined);
  const timer = setTimeout(() => { canceled = true; handle.kill(); }, SIGN_IN_MS);
  void done.finally(() => clearTimeout(timer));
  return {
    url: within(ASK_MS, url, 'Claude Code did not show a sign-in page.'),
    sendCode: (code) => handle.send(`${code.trim()}\n`),
    done,
    cancel: () => { canceled = true; handle.endInput(); handle.kill(); },
  };
}

function claudeSignInError(said: string | undefined): string {
  const text = (said ?? '').replace(ANSI, '').replace(/^Couldn't log in:\s*/i, '').trim();
  return text.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 400) || 'The sign-in did not finish.';
}

/** What `claude auth status --json` says about a folder's (or this PC's) sign-in. */
export interface ClaudeAccountStatus {
  signedIn: boolean;
  method?: AccountMethod;
  email?: string;
  /** "Claude Max", "API key". */
  plan?: string;
  /** Why it could not tell. */
  problem?: string;
}

const CLAUDE_PLANS: Record<string, string> = { max: 'Claude Max', pro: 'Claude Pro', team: 'Claude Team', enterprise: 'Claude Enterprise', free: 'Claude Free' };

/** Asks Claude Code who is signed in. `account` unset: this PC's sign-in. Uses no quota. */
export async function claudeAccountStatus(bin: string, o: ProgramOptions & { account?: AccountRun; timeoutMs?: number }): Promise<ClaudeAccountStatus> {
  const handle = (o.runner ?? spawnClaude)(bin, ['auth', 'status', '--json'], '', { cwd: o.cwd, env: accountEnv('claude', process.env, o.account) });
  try {
    const out = await within(o.timeoutMs ?? ASK_MS, (async () => {
      const lines: string[] = [];
      for await (const line of handle.lines) lines.push(line);
      const exit = await handle.exited;
      return { text: lines.join('\n'), exit };
    })(), 'Claude Code did not answer.');
    let said: Record<string, unknown> | undefined;
    try { const v: unknown = JSON.parse(out.text.slice(out.text.indexOf('{'))); if (isObj(v)) said = v; } catch { /* below */ }
    if (!said) return { signedIn: false, problem: (out.exit.error ?? '').trim().slice(0, 300) || 'Claude Code did not say who is signed in.' };
    const signedIn = said['loggedIn'] === true;
    const how = String(said['authMethod'] ?? '');
    const method: AccountMethod | undefined = how === 'claude.ai' ? 'claudeai' : how === 'api_key' ? 'api-key' : how === 'oauth_token' ? 'token' : how && how !== 'none' ? 'console' : undefined;
    const sub = String(said['subscriptionType'] ?? '').toLowerCase();
    const plan = CLAUDE_PLANS[sub] ?? (method === 'api-key' ? 'API key' : method === 'token' ? 'Claude Code token' : method === 'console' ? 'Anthropic Console' : undefined);
    const email = typeof said['email'] === 'string' && said['email'] ? said['email'] : undefined;
    return { signedIn, ...(method ? { method } : {}), ...(plan ? { plan } : {}), ...(email ? { email } : {}) };
  } catch (e) {
    return { signedIn: false, problem: (e as Error).message };
  } finally {
    handle.kill();
  }
}

// ─── Claude Code: a plan's limits (`/usage`) ─────────────────────────────────

/**
 * The first Claude Code checked to answer `claude -p /usage` by itself, with no model turn (2.1.335: the command is
 * `supportsNonInteractive`, and its result says `local_command: "usage"`). An older one could pass "/usage" to the
 * model as a message, which would use the plan's quota, so it is never asked.
 */
export const CLAUDE_USAGE_SINCE = '2.1.335';

/** Claude Code versions by path, asked once each. */
const claudeVersions = new Map<string, Promise<string | undefined>>();
/** Paths whose Claude Code answered /usage with a model turn after all: never asked again. */
const usageRefused = new Set<string>();

const versionAtLeast = (have: string, want: string): boolean => {
  const [a, b] = [have, want].map((v) => v.split('.').map((n) => Number.parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i++) if ((a![i] ?? 0) !== (b![i] ?? 0)) return (a![i] ?? 0) > (b![i] ?? 0);
  return true;
};

/** Reads a program's whole output, within a time. */
async function readAll(handle: SpawnHandle, ms: number, what: string): Promise<{ text: string; code: number | null; error?: string }> {
  try {
    return await within(ms, (async () => {
      const lines: string[] = [];
      for await (const line of handle.lines) lines.push(line);
      const exit = await handle.exited;
      return { text: lines.join('\n'), code: exit.code, ...(exit.error ? { error: exit.error } : {}) };
    })(), what);
  } finally {
    handle.kill();
  }
}

async function claudeVersion(bin: string, o: ProgramOptions): Promise<string | undefined> {
  let known = claudeVersions.get(bin);
  if (!known) {
    known = readAll((o.runner ?? spawnClaude)(bin, ['--version'], '', { cwd: o.cwd }), ASK_MS, 'Claude Code did not answer.')
      .then((r) => /(\d+\.\d+\.\d+)/.exec(r.text)?.[1], () => undefined);
    claudeVersions.set(bin, known);
    // An answer that failed is asked again next time.
    void known.then((v) => { if (!v) claudeVersions.delete(bin); });
  }
  return known;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A wall-clock time in an IANA time zone, as epoch milliseconds; undefined for a zone the system doesn't know. */
function zonedTime(year: number, month: number, day: number, hour: number, minute: number, zone: string): number | undefined {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    const offset = (t: number): number => {
      const p = Object.fromEntries(parts.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
      return Date.UTC(p['year']!, p['month']! - 1, p['day']!, p['hour']! % 24, p['minute']!, p['second']!) - t;
    };
    const wall = Date.UTC(year, month, day, hour, minute);
    return wall - offset(wall - offset(wall));
  } catch {
    return undefined;
  }
}

/** "Dec 14, 6:50pm (Asia/Kolkata)" or "6:50pm (Asia/Kolkata)" as an ISO time: the next such time from `now`. */
export function claudeResetTime(said: string, now: number): string | undefined {
  const m = /^(?:([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([^)]+)\)/i.exec(said.trim());
  if (!m) return undefined;
  const hour = (Number(m[3]) % 12) + (m[5]!.toLowerCase() === 'pm' ? 12 : 0);
  const minute = Number(m[4] ?? 0);
  const zone = m[6]!.trim();
  let today: Intl.DateTimeFormatPart[];
  // A zone this system doesn't know: no time, rather than a wrong one.
  try { today = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(now)); } catch { return undefined; }
  const field = (k: string): number => Number(today.find((x) => x.type === k)?.value);
  let [year, month, day] = [field('year'), field('month') - 1, field('day')];
  if (m[1]) {
    month = MONTHS.indexOf(m[1].toLowerCase());
    day = Number(m[2]);
    if (month < 0) return undefined;
  }
  let at = zonedTime(year, month, day, hour, minute, zone);
  // A reset is never long past: a date early in the year, read late in December, is next year's.
  if (at !== undefined && m[1] && at < now - 2 * 86_400_000) at = zonedTime(year + 1, month, day, hour, minute, zone);
  // A time alone that has passed today is tomorrow's.
  if (at !== undefined && !m[1] && at < now) at += 86_400_000;
  return at === undefined || Number.isNaN(at) ? undefined : new Date(at).toISOString();
}

/**
 * A Claude plan's limits from what `/usage` prints: "Current session: 64% used · 4h 2m of 5h · resets Dec 14,
 * 6:50pm (Asia/Kolkata)", "Current week (all models): 57% used · …", "Current week (Fable): 0% used · …".
 */
export function parseClaudeUsage(text: string, now: number): AccountUsage[] {
  const out: AccountUsage[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*Current (session|week)(?: \(([^)]+)\))?:\s*(\d+(?:\.\d+)?)% used(.*)$/i.exec(line);
    if (!m) continue;
    const kind = m[1]!.toLowerCase();
    const scope = m[2]?.trim();
    const what = kind === 'session' ? 'Current session' : !scope || /^all models$/i.test(scope) ? 'Current week' : `Current week (${scope})`;
    const resets = /·\s*resets\s+(.+)$/i.exec(m[4] ?? '')?.[1];
    const resetsAt = resets ? claudeResetTime(resets, now) : undefined;
    out.push({ what, usedPercent: Math.min(100, Number(m[3])), ...(resetsAt ? { resetsAt } : {}) });
  }
  return out;
}

export type ClaudeUsageRead = { usage: AccountUsage[] } | { problem: string; skipped?: true };

/**
 * A Claude plan's limits, as Claude Code's own `/usage` reads them from Anthropic: `claude -p /usage`, answered by
 * Claude Code itself (no model turn, no quota; Claude Code keeps its sign-in fresh). `account` unset: this PC's
 * sign-in. `skipped`: this Claude Code is too old to ask, or once answered with a model turn.
 */
export async function readClaudeUsage(bin: string, o: ProgramOptions & { account?: AccountRun; now?: number; timeoutMs?: number }): Promise<ClaudeUsageRead> {
  if (usageRefused.has(bin)) return { problem: 'This Claude Code does not report plan limits by itself.', skipped: true };
  const version = await claudeVersion(bin, o);
  if (!version || !versionAtLeast(version, CLAUDE_USAGE_SINCE)) {
    return { problem: `Claude Code ${version ?? '(version unknown)'} can't report plan limits by itself. Update it to ${CLAUDE_USAGE_SINCE} or later.`, skipped: true };
  }
  const handle = (o.runner ?? spawnClaude)(bin, ['-p', '/usage', '--output-format', 'json'], '', { cwd: o.cwd, env: accountEnv('claude', process.env, o.account) });
  let r: Awaited<ReturnType<typeof readAll>>;
  try { r = await readAll(handle, o.timeoutMs ?? ASK_MS, 'Claude Code did not report the limits.'); } catch (e) { return { problem: (e as Error).message }; }
  let said: Record<string, unknown> | undefined;
  try { const v: unknown = JSON.parse(r.text.slice(r.text.indexOf('{'))); if (isObj(v)) said = v; } catch { /* below */ }
  if (!said) return { problem: (r.error ?? '').replace(ANSI, '').trim().slice(0, 300) || 'Claude Code did not report the limits.' };
  if (said['local_command'] !== 'usage' || (typeof said['num_turns'] === 'number' && said['num_turns'] > 0)) {
    usageRefused.add(bin);
    return { problem: 'This Claude Code does not report plan limits by itself.', skipped: true };
  }
  const text = String(said['result'] ?? '');
  if (said['is_error'] === true) return { problem: text.trim().slice(0, 300) || 'Claude Code could not read the limits.' };
  return { usage: parseClaudeUsage(text, o.now ?? Date.now()) };
}

/** Signs an account's folder out of Claude Code (deletes its sign-in there). */
export async function claudeSignOut(bin: string, home: string, o: ProgramOptions): Promise<void> {
  const handle = (o.runner ?? spawnClaude)(bin, ['auth', 'logout'], '', { cwd: o.cwd, env: accountEnv('claude', process.env, { home }) });
  try {
    await within(ASK_MS, (async () => { for await (const _ of handle.lines) { /* read to the end */ } await handle.exited; })(), '').catch(() => undefined);
  } finally {
    handle.kill();
  }
}

// ─── Carrying a conversation over to another account ────────────────────────

/** The files of one conversation in a program's folder, relative to it. */
async function conversationFiles(harness: AgentHarness, id: string, home: string): Promise<string[]> {
  const found: string[] = [];
  const scan = async (dir: string, keep: (rel: string) => boolean): Promise<void> => {
    const names = await readdir(join(home, dir), { recursive: true }).catch(() => [] as string[]);
    for (const name of names) {
      const rel = join(dir, name);
      if (keep(rel) && (await stat(join(home, rel)).catch(() => undefined))?.isFile()) found.push(rel);
    }
  };
  if (harness === 'codex') {
    const own = (rel: string): boolean => rel.endsWith(`-${id}.jsonl`);
    await scan('sessions', own);
    await scan('archived_sessions', own);
  } else {
    // projects/<project>/<id>.jsonl, and what Claude Code keeps beside it (helpers' transcripts, long tool results).
    await scan('projects', (rel) => {
      const parts = rel.split(sep);
      return parts.length >= 3 && (parts[2] === `${id}.jsonl` || (parts[2] === id && parts.length > 3));
    });
  }
  return found;
}

const sameFile = async (a: string, b: string): Promise<boolean> => {
  const [x, y] = await Promise.all([stat(a, { bigint: true }).catch(() => undefined), stat(b, { bigint: true }).catch(() => undefined)]);
  return !!x && !!y && x.ino === y.ino && x.dev === y.dev && x.ino !== 0n;
};

/**
 * Puts a conversation that ran in one account's folder into another's, at the same place, so the other account
 * carries it on (Claude Code's `--resume`, Codex's resume by id). Its files are hard-linked, so both accounts write one
 * file and each sees every turn; on another drive they are copied. A copy already there is replaced: the conversation
 * moves on from the account it last ran on. False when `from` doesn't have it.
 */
export async function bringConversation(harness: AgentHarness, id: string, from: string, to: string): Promise<boolean> {
  if (!/^[\w-]+$/.test(id)) return false;
  const files = await conversationFiles(harness, id, from);
  for (const rel of files) {
    const [src, dest] = [join(from, rel), join(to, rel)];
    if (relative(to, dest).startsWith('..')) continue;
    if (await sameFile(src, dest)) continue;
    await mkdir(dirname(dest), { recursive: true });
    await unlink(dest).catch(() => undefined);
    await link(src, dest).catch(async (e: NodeJS.ErrnoException) => {
      if (e.code === 'EXDEV' || e.code === 'EPERM' || e.code === 'ENOTSUP') await copyFile(src, dest);
      else throw e;
    });
  }
  return files.length > 0;
}

/** Whether a folder holds any conversation (when an account is removed, its folder stays for them). */
export async function hasConversations(harness: AgentHarness, home: string): Promise<boolean> {
  const dirs = harness === 'codex' ? ['sessions', 'archived_sessions'] : ['projects'];
  for (const dir of dirs) {
    const names = await readdir(join(home, dir), { recursive: true }).catch(() => [] as string[]);
    if (names.some((n) => n.endsWith('.jsonl'))) return true;
  }
  return false;
}
