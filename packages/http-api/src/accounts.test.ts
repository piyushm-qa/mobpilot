import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import { rulePath, type AgentConfig, type ProcessRunner, type SpawnHandle } from '@mobpilot/ai-orchestrator';
import { fakeCodex, type FakeCodexProc } from '@mobpilot/ai-orchestrator/src/codex/testing';
import type { AccountView, AgentAccountsView, Session, SignInView, StoredEvent } from '@mobpilot/shared';
import { createServer, type MobPilotServer } from './server';
import { HarnessService } from './services/harnesses';

// A whole API, several programs and agents per test, on a busy 4-thread PC at low priority.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TOKEN = 'secret-token-0123456789';
const H = { 'x-mobpilot-token': TOKEN };
type Obj = Record<string, unknown>;

/** What carries a sign-in or picks a program's folder: each test starts without the developer's own. */
const PC_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME'];

const CLAUDE_KEY = `sk-ant-api03-${'a'.repeat(40)}K3y1`;
const CLAUDE_TOKEN = `sk-ant-oat01-${'b'.repeat(40)}T0k1`;
const OPENAI_KEY = `sk-proj-${'c'.repeat(40)}Op3n`;
const BAD_OPENAI_KEY = `sk-proj-${'d'.repeat(40)}B4d0`;
/** The code Claude's sign-in page shows; any other is refused. */
const GOOD_CODE = 'good-code#state-123';
const PC = "This PC's sign-in";

let dir: string;
let pcClaude: string;
let pcCodex: string;
let accountsDir: string;
let now: number;
/** When a limit reached in a test resets, in epoch seconds as the programs say it. */
let resetS: number;
const resetIso = (): string => new Date(resetS * 1000).toISOString();

const norm = (p: string | undefined): string => (process.platform === 'win32' ? resolve(p ?? '').toLowerCase() : resolve(p ?? ''));

// ─── Fake programs: one sign-in per folder, like the real ones ───────────────

/** Who is signed in to Claude Code in each folder, as `claude auth status` tells. */
let claudeUsers: Map<string, { email: string; plan: string }>;
/** Who the next Claude sign-in with the right code signs in. */
let nextClaudeUser: { email: string; plan: string };
/** Who is signed in to Codex in each folder. */
let codexUsers: Map<string, Obj>;
/** Sign-ins and keys at their limit: their turns fail the way each program says so. */
let limited: Set<string>;
/** What a Claude agent answers a message with, when a test says so (stream-json lines); otherwise "ok", or its limit. */
let claudeAnswer: ((text: string) => Obj[] | undefined) | undefined;
/** What `claude -p /usage` prints, by whose quota it is (a test sets it); otherwise no plan limits. */
let planUsage: Map<string, string>;
/** Every `claude -p /usage`, by whose quota. */
let usageAsks: string[];

/** One Claude Code agent process: how it was started and what it was sent. */
interface ClaudeProc { args: string[]; env: NodeJS.ProcessEnv; sent: string[]; killed: boolean }
let claudeProcs: ClaudeProc[];
/** Every `claude auth …` command. */
let authProcs: { args: string[]; env: NodeJS.ProcessEnv }[];

/** Output lines a fake process gives, and its exit. */
function output(): { push: (line: string) => void; end: (v: { code: number | null; error?: string }) => void; lines: AsyncGenerator<string>; exited: Promise<{ code: number | null; error?: string }> } {
  const queue: string[] = [];
  let wake = (): void => {};
  let ended = false;
  let exit!: (v: { code: number | null; error?: string }) => void;
  const exited = new Promise<{ code: number | null; error?: string }>((r) => { exit = r; });
  async function* lines(): AsyncGenerator<string> {
    for (;;) {
      while (queue.length) yield queue.shift()!;
      if (ended) return;
      await new Promise<void>((r) => { wake = r; });
    }
  }
  return {
    push: (line) => { if (!ended) { queue.push(line); wake(); } },
    end: (v) => { if (ended) return; ended = true; exit(v); wake(); },
    lines: lines(),
    exited,
  };
}

/** Whose quota a Claude Code process uses: its key, else its folder's sign-in. */
const claudeWho = (env: NodeJS.ProcessEnv): string => env['ANTHROPIC_API_KEY'] ?? env['CLAUDE_CODE_OAUTH_TOKEN'] ?? norm(env['CLAUDE_CONFIG_DIR']);
const transcriptIn = (home: string, id: string): string => join(home, 'projects', 'D--ws', `${id}.jsonl`);
const textOf = (line: string): string => String((JSON.parse(line) as { message: { content: unknown } }).message.content);

/** `claude auth status --json | login | logout`, in the folder CLAUDE_CONFIG_DIR names. */
function claudeAuth(args: string[], env: NodeJS.ProcessEnv): SpawnHandle {
  authProcs.push({ args, env });
  const out = output();
  const home = norm(env['CLAUDE_CONFIG_DIR']);
  const quiet = { send: () => {}, endInput: () => {}, kill: () => out.end({ code: null }) };
  if (args[1] === 'status') {
    const user = claudeUsers.get(home);
    const said = env['ANTHROPIC_API_KEY'] ? { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' }
      : env['CLAUDE_CODE_OAUTH_TOKEN'] ? { loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty' }
        : user ? { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: user.email, subscriptionType: user.plan }
          : { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' };
    for (const line of JSON.stringify(said, null, 2).split('\n')) out.push(line);
    out.end({ code: said.loggedIn ? 0 : 1 });
    return { lines: out.lines, exited: out.exited, ...quiet };
  }
  if (args[1] === 'logout') {
    claudeUsers.delete(home);
    out.push('Successfully logged out from your Anthropic account.');
    out.end({ code: 0 });
    return { lines: out.lines, exited: out.exited, ...quiet };
  }
  // login: Claude Code opens its page itself, shows the link, and takes the code the page may show.
  out.push('Opening browser to sign in…');
  out.push("If the browser didn't open, visit:");
  out.push(`\u001b[1mhttps://claude.com/cai/oauth/authorize?code=true&client_id=test-client&state=st${authProcs.length}\u001b[0m`);
  return {
    lines: out.lines, exited: out.exited, endInput: () => {}, kill: () => out.end({ code: null }),
    send: (line) => {
      if (line.trim() !== GOOD_CODE) { out.end({ code: 1, error: "Couldn't log in: That code wasn't accepted. Try again.\n" }); return; }
      claudeUsers.set(home, nextClaudeUser);
      out.push('Login successful.');
      out.end({ code: 0 });
    },
  };
}

/**
 * A Claude Code agent in stream-json mode. Like the real one it keeps its conversation in its folder and resumes
 * only a conversation whose file is there. A turn on a sign-in or key at its limit fails as Claude Code says it.
 */
function claudeAgent(args: string[], stdin: string, env: NodeJS.ProcessEnv): SpawnHandle {
  const proc: ClaudeProc = { args, env, sent: [], killed: false };
  claudeProcs.push(proc);
  const out = output();
  const at = args.indexOf('--resume');
  const id = at >= 0 ? args[at + 1]! : `claude-${claudeProcs.length}`;
  const file = transcriptIn(env['CLAUDE_CONFIG_DIR']!, id);
  const kill = (): void => { proc.killed = true; setTimeout(() => out.end({ code: 0 }), 20); };
  if (at >= 0 && !existsSync(file)) {
    out.push(JSON.stringify({ type: 'result', is_error: true, result: `No conversation found with session ID: ${id}` }));
    out.end({ code: 1 });
    return { lines: out.lines, exited: out.exited, send: () => {}, endInput: () => {}, kill };
  }
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, '{"type":"summary"}\n');
  out.push(JSON.stringify({ type: 'system', subtype: 'init', session_id: id, model: 'claude-opus-5-5' }));
  const turn = (line: string): void => {
    proc.sent.push(line);
    const own = limited.has(claudeWho(env)) ? undefined : claudeAnswer?.(textOf(line));
    if (own) {
      for (const l of own) out.push(JSON.stringify(l));
    } else if (!limited.has(claudeWho(env))) {
      out.push(JSON.stringify({ type: 'result', is_error: false, result: 'ok' }));
    } else if (env['ANTHROPIC_API_KEY']) {
      // A key's limits come as the API's own error.
      out.push(JSON.stringify({ type: 'result', is_error: true, result: 'API Error: Request rejected (429) · This request would exceed the rate limit for your organization' }));
    } else {
      out.push(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: resetS, rateLimitType: 'five_hour' } }));
      out.push(JSON.stringify({ type: 'result', is_error: true, result: "You've hit your 5-hour limit · resets 3:10pm" }));
    }
  };
  turn(stdin);
  return { lines: out.lines, exited: out.exited, send: turn, endInput: () => {}, kill };
}

/** `codex app-server`, fake, with one sign-in per CODEX_HOME. */
let codex: ReturnType<typeof fakeCodex>;
const codexHome = (p: FakeCodexProc): string => norm(p.env['CODEX_HOME']);
const isAgent = (p: FakeCodexProc): boolean => p.env['MOBPILOT_TOKEN'] !== undefined;
const codexAgents = (): FakeCodexProc[] => codex.procs.filter(isAgent);
const signInProcs = (): FakeCodexProc[] => codex.procs.filter((p) => p.count('account/login/start') > 0);
const turnText = (turn: Obj): string => (turn['input'] as { text: string }[]).map((i) => i.text).join('\n');

/** `claude --version`, and `claude -p /usage`, which Claude Code answers itself (no model turn). */
function claudeLocal(args: string[], env: NodeJS.ProcessEnv): SpawnHandle {
  const out = output();
  if (args[0] === '--version') out.push('2.1.335 (Claude Code)');
  else {
    usageAsks.push(claudeWho(env));
    const said = planUsage.get(claudeWho(env)) ?? 'You are currently using your API key';
    out.push(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, local_command: 'usage', total_cost_usd: 0, result: said }));
  }
  out.end({ code: 0 });
  return { lines: out.lines, exited: out.exited, send: () => {}, endInput: () => {}, kill: () => out.end({ code: null }) };
}

const runner: ProcessRunner = (cmd, args, stdin, opts) => {
  if (args[0] === 'app-server') return codex.runner(cmd, args, stdin, opts);
  if (args[0] === 'auth') return claudeAuth(args, opts.env ?? {});
  if (args[0] === '--version' || (args[0] === '-p' && args[1] === '/usage')) return claudeLocal(args, opts.env ?? {});
  return claudeAgent(args, stdin, opts.env ?? {});
};

let saved: Record<string, string | undefined>;
let srv: MobPilotServer;
beforeEach(async () => {
  saved = Object.fromEntries(PC_VARS.map((k) => [k, process.env[k]]));
  for (const k of PC_VARS) delete process.env[k];
  dir = await mkdtemp(join(tmpdir(), 'mp-accounts-'));
  [pcClaude, pcCodex, accountsDir] = [join(dir, 'pc-claude'), join(dir, 'pc-codex'), join(dir, 'agent-accounts')];
  // This PC's own sign-ins: the programs find them through these, as they do in ~/.claude and ~/.codex.
  process.env['CLAUDE_CONFIG_DIR'] = pcClaude;
  process.env['CODEX_HOME'] = pcCodex;
  now = Date.now();
  resetS = Math.floor(now / 1000) + 2 * 3600;
  claudeUsers = new Map([[norm(pcClaude), { email: 'pc@example.com', plan: 'pro' }]]);
  nextClaudeUser = { email: 'me@example.com', plan: 'max' };
  codexUsers = new Map([[norm(pcCodex), { type: 'chatgpt', email: 'pc@example.com', planType: 'plus' }]]);
  limited = new Set();
  claudeAnswer = undefined;
  planUsage = new Map();
  usageAsks = [];
  claudeProcs = [];
  authProcs = [];
  codex = fakeCodex({
    answers: {
      'account/read': (_p, proc) => ({ account: codexUsers.get(codexHome(proc)) ?? null, requiresOpenaiAuth: true }),
      'account/login/start': (p, proc) => {
        if (p['type'] === 'apiKey') {
          if (p['apiKey'] === BAD_OPENAI_KEY) return new Error(`Incorrect API key provided: ${BAD_OPENAI_KEY}`);
          codexUsers.set(codexHome(proc), { type: 'apiKey' });
          return { type: 'apiKey' };
        }
        if (p['type'] === 'chatgptDeviceCode') return { type: 'chatgptDeviceCode', loginId: 'login-1', userCode: 'WXYZ-1234', verificationUrl: 'https://auth.openai.com/codex/device' };
        return { type: 'chatgpt', loginId: 'login-2', authUrl: 'https://auth.openai.com/oauth/authorize?state=st2' };
      },
      'account/login/cancel': () => ({ status: 'canceled' }),
      'account/logout': (_p, proc) => { codexUsers.delete(codexHome(proc)); return {}; },
      'account/rateLimits/read': () => ({ rateLimits: { primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: resetS } } }),
    },
  });
  srv = await createServer({
    workspaceRoot: join(dir, 'ws'), token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0',
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))),
    watchIntervalMs: 60_000, runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude', accountsDir },
    agentRunner: runner,
    // Like Windows' encryption: what is stored is never the key as written.
    secretCodec: { encrypt: (s) => `enc:${Buffer.from(s).toString('base64')}`, decrypt: (s) => Buffer.from(s.slice(4), 'base64').toString() },
    clock: () => now,
  });
});
afterEach(async () => {
  srv.ctx.agents.stopAll();
  await srv.app.close();
  await srv.ctx.agents.settled();
  for (const k of PC_VARS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function call<T = Obj>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown): Promise<{ status: number; body: T & { error?: string } }> {
  const r = await srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: r.statusCode, body: (r.body ? r.json() : null) as T & { error?: string } };
}
const accounts = async (fresh = false): Promise<AgentAccountsView> => (await call<AgentAccountsView>('GET', `/agents/accounts${fresh ? '?fresh=1' : ''}`)).body;
const ids = (list: AccountView[]): string[] => list.map((a) => a.id);
const addKey = (harness: string, key: string, name?: string) => call<AccountView>('POST', '/agents/accounts/key', { harness, key, ...(name ? { name } : {}) });
const order = (harness: string, list: string[]) => call<AgentAccountsView>('PUT', '/agents/accounts/order', { harness, ids: list });
const startSignIn = (body: Obj) => call<SignInView>('POST', '/agents/accounts/sign-in', body);
const signInNow = async (id: string): Promise<SignInView> => (await call<SignInView>('GET', `/agents/accounts/sign-in/${id}`)).body;
const settingsFile = (): Promise<string> => readFile(join(dir, 'ws', 'settings.json'), 'utf8');
const putSettings = (patch: Obj) => call('PUT', '/settings', patch);
const project = async (): Promise<string> =>
  (await call<{ id: string }>('POST', '/projects', { name: 'Shop', platform: 'web', startUrl: 'https://shop.example.com' })).body.id;
const startSession = (pid: string, goal = 'Check the login') => call<Session>('POST', `/projects/${pid}/sessions`, { mode: 'chat', goal });
const send = (pid: string, sid: string, text: string) => call('POST', `/projects/${pid}/sessions/${sid}/messages`, { text });
const sessionOf = async (pid: string, sid: string) =>
  (await call<{ session: Session; events: (StoredEvent & Obj)[] }>('GET', `/projects/${pid}/sessions/${sid}`)).body;
const accountNotes = async (pid: string, sid: string): Promise<Obj[]> => (await sessionOf(pid, sid)).events.filter((e) => e.kind === 'account');
const argAfter = (args: string[], flag: string): string | undefined => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
async function waitFor(check: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 500; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error('timed out');
}
const statusIs = (pid: string, sid: string, status: string) => async () => (await sessionOf(pid, sid)).session.status === status;
/** A chat whose first turn is over. */
async function startChat(goal?: string): Promise<{ pid: string; sid: string }> {
  const pid = await project();
  const s = await startSession(pid, goal);
  expect(s.status, s.body.error).toBe(200);
  await waitFor(statusIs(pid, s.body.id, 'done'));
  return { pid, sid: s.body.id };
}
const sameFile = async (a: string, b: string): Promise<boolean> => {
  const [x, y] = await Promise.all([stat(a, { bigint: true }), stat(b, { bigint: true })]);
  return x.ino === y.ino && x.dev === y.dev;
};

describe('The accounts list', () => {
  it("is this PC's sign-in alone until the user adds one, with its plan and use; emails show only here", async () => {
    const list = await accounts();
    expect(list.claude).toEqual([expect.objectContaining({ id: 'claude-pc', kind: 'pc', name: PC, state: 'ready', plan: 'Claude Pro', email: 'pc@example.com' })]);
    expect(list.codex).toEqual([expect.objectContaining({
      id: 'codex-pc', kind: 'pc', name: PC, state: 'ready', plan: 'ChatGPT Plus', email: 'pc@example.com',
      usage: [{ what: '5-hour limit', usedPercent: 42, resetsAt: resetIso() }],
    })]);
    expect(list.signIns).toEqual([]);
    // MobPilot asked the programs about this PC's own folders, and changed nothing there.
    expect(authProcs.every((p) => p.args.join(' ') === 'auth status --json')).toBe(true);
    expect(existsSync(accountsDir)).toBe(false);

    expect(JSON.stringify((await call('GET', '/settings')).body)).not.toContain('@example.com');
    expect(JSON.stringify((await call('GET', '/agents/models')).body)).not.toContain('@example.com');
    // Saved accounts change through their own routes only.
    expect((await putSettings({ agentAccounts: { claude: [] } })).status).toBe(400);
  });

  it("says Claude Code is ready when one of its accounts is signed in, once more than this PC's sign-in is on the list", async () => {
    // The doctor's quick look at this PC: here it finds no sign-in file.
    const harnesses = new HarnessService({
      config: async () => ({ claudeBin: 'claude' }) as AgentConfig,
      claudeStatus: async (bin) => ({ ready: false, detail: 'Not signed in. Open a terminal, run claude and sign in.', version: '2.1.335', path: bin }),
      codexCheck: async () => ({ ready: true, detail: 'Signed in', models: [] }),
      claudeCheck: (fresh) => srv.ctx.accounts.claudeReady(fresh),
    });
    const card = async () => { harnesses.forget(); return (await harnesses.status()).claude; };
    expect(await card()).toMatchObject({ ready: false, detail: 'Not signed in. Open a terminal, run claude and sign in.' });

    const key = (await addKey('claude', CLAUDE_KEY)).body;
    expect(await card()).toMatchObject({ ready: true, detail: 'Ready', version: '2.1.335' });
    await call('DELETE', '/agents/accounts/claude-pc');
    await call('DELETE', `/agents/accounts/${key.id}`);
    expect(await card()).toMatchObject({ ready: false, detail: 'No Claude Code account is on the list. Add one below.' });
    // Signed out of the only account added: nobody is signed in.
    const s = (await startSignIn({ harness: 'claude', way: 'claudeai' })).body;
    await call('POST', `/agents/accounts/sign-in/${s.id}/code`, { code: GOOD_CODE });
    await waitFor(async () => (await signInNow(s.id)).status === 'done');
    claudeUsers.delete(norm(join(accountsDir, (await signInNow(s.id)).accountId!)));
    await accounts(true);
    expect(await card()).toMatchObject({ ready: false, detail: 'No Claude Code account is signed in. Sign one in below.' });
    // Nothing is free to start an agent either, and the reason says so.
    expect((await startSession(await project())).body.error).toBe('No Claude Code account is signed in. Sign in or add an account in Settings → Agent.');
  });

  it('takes a Claude key: kept encrypted, shown by its last 4 characters only, refused twice, deleted on Remove', async () => {
    for (const bad of ['too-short', `${CLAUDE_KEY} x`]) expect((await addKey('claude', bad)).status, bad).toBe(400);
    expect((await call('POST', '/agents/accounts/key', { harness: 'claude', key: CLAUDE_KEY, keyId: 'x' })).status).toBe(400);

    const added = await addKey('claude', CLAUDE_KEY);
    expect(added.status, added.body.error).toBe(200);
    expect(added.body).toMatchObject({ harness: 'claude', kind: 'key', method: 'api-key', name: 'API key …K3y1', keyHint: 'K3y1', state: 'ready', plan: 'API key' });
    const id = added.body.id;
    expect(id).toMatch(/^claude-[0-9a-f]{12}$/);
    // Claude Code was asked with the key, in the account's own folder.
    expect(authProcs.at(-1)!.env).toMatchObject({ ANTHROPIC_API_KEY: CLAUDE_KEY, CLAUDE_CONFIG_DIR: join(accountsDir, id) });

    const everything = JSON.stringify([added.body, await accounts(), (await call('GET', '/settings')).body]);
    expect(everything).not.toContain(CLAUDE_KEY);
    expect(everything).not.toContain('keyId');
    expect(await settingsFile()).not.toContain(CLAUDE_KEY);
    expect(await settingsFile()).toContain(`account:${id}`);

    const twice = await addKey('claude', CLAUDE_KEY, 'Second');
    expect([twice.status, twice.body.error]).toEqual([400, 'This key is on the list already, as API key …K3y1.']);
    // A token made with `claude setup-token` is told apart from an API key.
    const token = await addKey('claude', CLAUDE_TOKEN, 'Night runs');
    expect(token.body).toMatchObject({ method: 'token', name: 'Night runs', keyHint: 'T0k1', state: 'ready', plan: 'Claude Code token' });

    expect(ids((await call<AgentAccountsView>('DELETE', `/agents/accounts/${id}`)).body.claude)).toEqual(['claude-pc', token.body.id]);
    expect(await settingsFile()).not.toContain(`account:${id}`);
    expect(existsSync(join(accountsDir, id))).toBe(false);
  });

  it('gives an OpenAI key to Codex in the account’s own folder, and adds nothing when Codex refuses a key', async () => {
    const added = await addKey('codex', OPENAI_KEY, 'Team key');
    expect(added.status, added.body.error).toBe(200);
    expect(added.body).toMatchObject({ harness: 'codex', kind: 'key', method: 'api-key', name: 'Team key', keyHint: 'Op3n', state: 'ready', plan: 'API key' });
    const home = join(accountsDir, added.body.id);
    const [signIn] = signInProcs();
    expect(signIn!.request('account/login/start')).toEqual({ type: 'apiKey', apiKey: OPENAI_KEY });
    expect(signIn!.env['CODEX_HOME']).toBe(home);
    // Codex keeps the key (in Windows Credential Manager); MobPilot keeps its last 4 characters.
    if (process.platform === 'win32') expect(await readFile(join(home, 'config.toml'), 'utf8')).toBe('cli_auth_credentials_store = "keyring"\n');
    expect(await settingsFile()).not.toContain(OPENAI_KEY);
    expect(JSON.stringify(await accounts())).not.toContain(OPENAI_KEY);

    const refused = await addKey('codex', BAD_OPENAI_KEY);
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/^Codex did not take the key: .*Incorrect API key provided/);
    // Even when the program repeats the key, the answer holds only its last 4 characters.
    expect(refused.body.error).not.toContain(BAD_OPENAI_KEY);
    expect(refused.body.error).toContain('…B4d0');
    expect(ids((await accounts()).codex)).toEqual(['codex-pc', added.body.id]);
    expect(existsSync(signInProcs()[1]!.env['CODEX_HOME']!)).toBe(false);
  });

  it("orders, renames and removes accounts; taking this PC's sign-in off the list leaves the PC signed in", async () => {
    await mkdir(pcClaude, { recursive: true });
    await writeFile(join(pcClaude, '.credentials.json'), '{}');
    const key = (await addKey('claude', CLAUDE_KEY)).body;

    for (const wrong of [[key.id], [key.id, key.id], [key.id, 'claude-pc', 'claude-0123456789ab'], [key.id, 'codex-pc']]) {
      expect((await order('claude', wrong)).status, wrong.join()).toBe(400);
    }
    expect(ids((await order('claude', [key.id, 'claude-pc'])).body.claude)).toEqual([key.id, 'claude-pc']);
    // New agents start on the first.
    await startChat();
    expect(claudeProcs[0]!.env['ANTHROPIC_API_KEY']).toBe(CLAUDE_KEY);

    expect((await call<AgentAccountsView>('PATCH', `/agents/accounts/${key.id}`, { name: '  Team key  ' })).body.claude[0]!.name).toBe('Team key');
    expect((await call('PATCH', `/agents/accounts/${key.id}`, { name: '' })).status).toBe(400);
    expect((await call('PATCH', `/agents/accounts/${key.id}`, { name: 'x'.repeat(41) })).status).toBe(400);
    expect((await call('PATCH', '/agents/accounts/claude-0123456789ab', { name: 'Gone' })).status).toBe(404);
    expect((await call('DELETE', '/agents/accounts/..%2F..%2Fws')).status).toBe(400);

    expect(ids((await call<AgentAccountsView>('DELETE', '/agents/accounts/claude-pc')).body.claude)).toEqual([key.id]);
    expect(existsSync(join(pcClaude, '.credentials.json'))).toBe(true);
    expect(authProcs.some((p) => p.args[1] === 'logout')).toBe(false);
    expect(ids((await call<AgentAccountsView>('POST', '/agents/accounts/pc', { harness: 'claude' })).body.claude)).toEqual([key.id, 'claude-pc']);
    // Signing in again is for accounts signed in through MobPilot.
    expect((await startSignIn({ harness: 'claude', way: 'claudeai', accountId: 'claude-pc' })).status).toBe(400);
    expect((await startSignIn({ harness: 'claude', way: 'claudeai', accountId: key.id })).status).toBe(400);
  });
});

describe('Signing in through MobPilot', () => {
  it('signs in to ChatGPT with a one-time code shown in MobPilot, and names the account after its plan', async () => {
    expect((await startSignIn({ harness: 'codex', way: 'claudeai' })).status).toBe(400);
    expect((await startSignIn({ harness: 'claude', way: 'code' })).status).toBe(400);

    const started = await startSignIn({ harness: 'codex', way: 'code' });
    expect(started.status, started.body.error).toBe(200);
    expect(started.body).toMatchObject({ harness: 'codex', way: 'code', status: 'waiting', code: 'WXYZ-1234', url: 'https://auth.openai.com/codex/device' });
    const [proc] = signInProcs();
    expect(proc!.request('account/login/start')).toEqual({ type: 'chatgptDeviceCode' });
    const home = proc!.env['CODEX_HOME']!;
    expect(dirname(home)).toBe(accountsDir);
    expect((await accounts()).signIns).toEqual([expect.objectContaining({ id: started.body.id, status: 'waiting', code: 'WXYZ-1234' })]);

    // The user enters the code on ChatGPT's page, and Codex says the sign-in is done.
    codexUsers.set(norm(home), { type: 'chatgpt', email: 'work@example.com', planType: 'pro' });
    proc!.emit('account/login/completed', { loginId: 'login-1', success: true });
    await waitFor(async () => (await signInNow(started.body.id)).status === 'done');
    const done = await signInNow(started.body.id);
    expect(done.accountId).toBe(join(home).split(/[\\/]/).at(-1));
    expect((await accounts()).codex).toEqual([
      expect.objectContaining({ id: 'codex-pc' }),
      expect.objectContaining({ id: done.accountId, kind: 'browser', method: 'chatgpt', name: 'ChatGPT Pro', email: 'work@example.com', state: 'ready', plan: 'ChatGPT Pro' }),
    ]);
    expect(proc!.killed).toBe(true);

    // Signing that account in again uses its own folder, and adds nothing.
    const again = await startSignIn({ harness: 'codex', way: 'code', accountId: done.accountId });
    expect(again.body).toMatchObject({ status: 'waiting', accountId: done.accountId });
    expect(signInProcs()[1]!.env['CODEX_HOME']).toBe(home);
    signInProcs()[1]!.emit('account/login/completed', { loginId: 'login-1', success: true });
    await waitFor(async () => (await signInNow(again.body.id)).status === 'done');
    expect(ids((await accounts()).codex)).toEqual(['codex-pc', done.accountId]);
  });

  it('refuses an account already on the list, gives up a canceled or replaced sign-in, and leaves no folder', async () => {
    await accounts();
    const twin = await startSignIn({ harness: 'codex', way: 'code' });
    const proc = signInProcs()[0]!;
    const home = proc.env['CODEX_HOME']!;
    codexUsers.set(norm(home), { type: 'chatgpt', email: 'PC@example.com', planType: 'plus' });
    proc.emit('account/login/completed', { loginId: 'login-1', success: true });
    await waitFor(async () => (await signInNow(twin.body.id)).status === 'failed');
    expect((await signInNow(twin.body.id)).error).toBe(`This account is on the list already, as ${PC}.`);
    // Signed out of that folder again, and the folder gone.
    await waitFor(() => !existsSync(home));
    expect(codexUsers.has(norm(home))).toBe(false);
    expect(ids((await accounts()).codex)).toEqual(['codex-pc']);

    // ChatGPT may refuse codes: a sign-in link works instead. Cancel gives it up.
    const link = await startSignIn({ harness: 'codex', way: 'link' });
    expect(link.body).toMatchObject({ way: 'link', status: 'waiting', url: 'https://auth.openai.com/oauth/authorize?state=st2' });
    expect(link.body.code).toBeUndefined();
    const linkHome = signInProcs()[1]!.env['CODEX_HOME']!;
    expect((await call<SignInView>('DELETE', `/agents/accounts/sign-in/${link.body.id}`)).status).toBe(200);
    await waitFor(async () => (await signInNow(link.body.id)).status === 'canceled');
    expect(signInProcs()[1]!.request('account/login/cancel')).toEqual({ loginId: 'login-2' });
    await waitFor(() => !existsSync(linkHome));

    // One sign-in at a time per program: a new one gives up the one under way.
    const first = await startSignIn({ harness: 'codex', way: 'code' });
    const second = await startSignIn({ harness: 'codex', way: 'code' });
    expect((await signInNow(first.body.id)).status).toBe('canceled');
    expect((await signInNow(second.body.id)).status).toBe('waiting');
    expect((await call('GET', '/agents/accounts/sign-in/0123456789abcdef')).body.error).toBe('That sign-in has ended. Start it again.');
  });

  it("signs in to Claude in the browser, taking the code Claude's page shows", async () => {
    const started = await startSignIn({ harness: 'claude', way: 'claudeai', name: 'Personal' });
    expect(started.status, started.body.error).toBe(200);
    expect(started.body).toMatchObject({ harness: 'claude', way: 'claudeai', status: 'waiting', takesCode: true });
    expect(started.body.url).toMatch(/^https:\/\/claude\.com\/cai\/oauth\/authorize\?code=true&client_id=test-client&state=st\d+$/);
    const login = authProcs.find((p) => p.args[1] === 'login')!;
    expect(login.args).toEqual(['auth', 'login', '--claudeai']);
    expect(dirname(login.env['CLAUDE_CONFIG_DIR']!)).toBe(accountsDir);

    // A wrong code ends the sign-in with Claude Code's reason.
    expect((await call('POST', `/agents/accounts/sign-in/${started.body.id}/code`, { code: 'has spaces in it' })).status).toBe(400);
    expect((await call('POST', `/agents/accounts/sign-in/${started.body.id}/code`, { code: 'wrong-code' })).status).toBe(200);
    await waitFor(async () => (await signInNow(started.body.id)).status === 'failed');
    expect((await signInNow(started.body.id)).error).toBe("That code wasn't accepted. Try again.");
    await waitFor(() => !existsSync(login.env['CLAUDE_CONFIG_DIR']!));

    const second = (await startSignIn({ harness: 'claude', way: 'claudeai', name: 'Personal' })).body;
    expect((await call('POST', `/agents/accounts/sign-in/${second.id}/code`, { code: GOOD_CODE })).status).toBe(200);
    await waitFor(async () => (await signInNow(second.id)).status === 'done');
    expect((await accounts()).claude).toEqual([
      expect.objectContaining({ id: 'claude-pc' }),
      expect.objectContaining({ id: (await signInNow(second.id)).accountId, kind: 'browser', method: 'claudeai', name: 'Personal', email: 'me@example.com', plan: 'Claude Max', state: 'ready' }),
    ]);
    expect((await call('POST', `/agents/accounts/sign-in/${second.id}/code`, { code: GOOD_CODE })).body.error).toBe('This sign-in is not waiting for a code.');

    // An Anthropic Console account signs in the same way.
    await startSignIn({ harness: 'claude', way: 'console' });
    expect(authProcs.filter((p) => p.args[1] === 'login').at(-1)!.args).toEqual(['auth', 'login', '--console']);
  });
});

describe('Which account an agent runs on', () => {
  it("runs added accounts without this PC's keys, and keeps agents' file tools out of every sign-in", async () => {
    process.env['ANTHROPIC_API_KEY'] = 'sk-ant-pc-own-key-0000';
    process.env['ANTHROPIC_AUTH_TOKEN'] = 'pc-own-auth-token';
    const s = (await startSignIn({ harness: 'claude', way: 'claudeai', name: 'Personal' })).body;
    await call('POST', `/agents/accounts/sign-in/${s.id}/code`, { code: GOOD_CODE });
    await waitFor(async () => (await signInNow(s.id)).status === 'done');
    const personal = (await signInNow(s.id)).accountId!;
    await order('claude', [personal, 'claude-pc']);

    const { pid, sid } = await startChat();
    const env = claudeProcs[0]!.env;
    expect(env['CLAUDE_CONFIG_DIR']).toBe(join(accountsDir, personal));
    for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']) expect(env[k], k).toBeUndefined();
    expect((await sessionOf(pid, sid)).session.accountId).toBe(personal);
    expect(JSON.stringify((await call('GET', '/orchestrator?view=recent')).body)).toContain('"account":"Personal"');

    const deny = argAfter(claudeProcs[0]!.args, '--disallowedTools')!.split(',');
    const mcpDir = dirname(argAfter(claudeProcs[0]!.args, '--mcp-config')!);
    for (const tool of ['Read', 'Glob', 'Grep', 'Edit', 'Write']) {
      expect(deny).toContain(`${tool}(${rulePath(accountsDir)}/**)`);
      expect(deny).toContain(`${tool}(${rulePath(mcpDir)}/**)`);
      expect(deny).toContain(`${tool}(${rulePath(join(pcClaude, '.credentials.json'))})`);
      expect(deny).toContain(`${tool}(${rulePath(join(pcCodex, 'auth.json'))})`);
    }

    // This PC's sign-in keeps the PC's own environment, as before accounts.
    await order('claude', ['claude-pc', personal]);
    await startChat();
    expect(claudeProcs[1]!.env).toMatchObject({ ANTHROPIC_API_KEY: 'sk-ant-pc-own-key-0000', CLAUDE_CONFIG_DIR: pcClaude });
    // Nothing about who is signed in reaches a conversation.
    expect(JSON.stringify((await sessionOf(pid, sid)).events)).not.toContain('@example.com');
  });

  it('hands a Claude conversation that reaches its limit to the next account, from where it stopped', async () => {
    const key = (await addKey('claude', CLAUDE_KEY, 'Team key')).body;
    const { pid, sid } = await startChat();
    expect(claudeProcs[0]!.env['CLAUDE_CONFIG_DIR']).toBe(pcClaude);
    expect((await sessionOf(pid, sid)).session.accountId).toBe('claude-pc');

    // This PC's Claude plan reaches its 5-hour limit in the next turn.
    limited.add(norm(pcClaude));
    await send(pid, sid, 'Now the sign-up');
    await waitFor(() => claudeProcs.length === 2);
    const [first, next] = claudeProcs as [ClaudeProc, ClaudeProc];
    expect(first.killed).toBe(true);
    expect(argAfter(next.args, '--resume')).toBe('claude-1');
    expect(next.env).toMatchObject({ CLAUDE_CONFIG_DIR: join(accountsDir, key.id), ANTHROPIC_API_KEY: CLAUDE_KEY });
    expect(textOf(next.sent[0]!)).toMatch(/^Your last turn was cut off: the account it ran on could not go on/);
    expect(textOf(next.sent[0]!)).toContain('My last message, in case it did not reach you:\nNow the sign-up');
    // The same conversation file in both folders: linked, not copied.
    expect(await sameFile(transcriptIn(pcClaude, 'claude-1'), transcriptIn(join(accountsDir, key.id), 'claude-1'))).toBe(true);

    await waitFor(statusIs(pid, sid, 'done'));
    const { session, events } = await sessionOf(pid, sid);
    expect(session.accountId).toBe(key.id);
    expect(events.filter((e) => e.kind === 'account')).toEqual([expect.objectContaining({ from: PC, to: 'Team key', why: 'limit', what: '5-hour limit', resetsAt: resetIso() })]);
    expect(events.some((e) => e.kind === 'limit' || e.kind === 'error')).toBe(false);
    expect(events.filter((e) => e.kind === 'result').map((e) => e['isError'])).toEqual([false, true, false]);
    expect((await accounts()).claude[0]).toMatchObject({ id: 'claude-pc', state: 'limited', limit: { until: resetIso(), known: true, what: '5-hour limit' } });

    // New agents start on the key meanwhile, and on this PC's sign-in again once its limit resets.
    await startChat();
    expect(claudeProcs[2]!.env['ANTHROPIC_API_KEY']).toBe(CLAUDE_KEY);
    limited.clear();
    now = (resetS + 60) * 1000;
    await startChat();
    expect(claudeProcs[3]!.env['CLAUDE_CONFIG_DIR']).toBe(pcClaude);
    expect(claudeProcs[3]!.env['ANTHROPIC_API_KEY']).toBeUndefined();
  });

  it('stops and refuses new agents while every account is at its limit, says when one is free, and "Try now" frees it', async () => {
    await addKey('claude', CLAUDE_KEY, 'Team key');
    const { pid, sid } = await startChat();
    limited.add(norm(pcClaude));
    limited.add(CLAUDE_KEY);
    await send(pid, sid, 'Now the sign-up');
    // The key takes over and reaches its limit too.
    await waitFor(async () => (await accountNotes(pid, sid)).length === 2);
    await waitFor(statusIs(pid, sid, 'done'));
    const notes = await accountNotes(pid, sid);
    expect(notes[0]).toMatchObject({ from: PC, to: 'Team key', why: 'limit' });
    // The key's limit gives no reset time: it is tried again in 15 minutes, the first account used again.
    expect(notes[1]).toEqual(expect.objectContaining({ kind: 'account', from: 'Team key', why: 'limit', resetsAt: new Date(now + 15 * 60_000).toISOString() }));
    expect(notes[1]!['to']).toBeUndefined();
    expect(claudeProcs).toHaveLength(2);

    const refused = await startSession(await project());
    expect(refused.status).toBe(503);
    expect(refused.body.error).toMatch(/^Every Claude Code account is at its limit\. The first is used again at .+\. Add another account in Settings → Agent, or try again then\.$/);
    // A message is refused too, before anything changes.
    const users = (await sessionOf(pid, sid)).events.filter((e) => e.kind === 'user').length;
    expect((await send(pid, sid, 'Carry on')).status).toBe(503);
    expect((await sessionOf(pid, sid)).events.filter((e) => e.kind === 'user')).toHaveLength(users);
    expect(claudeProcs[1]!.killed).toBe(false);

    limited.delete(norm(pcClaude));
    const tried = await call<AgentAccountsView>('PATCH', '/agents/accounts/claude-pc', { clearLimit: true });
    expect(tried.body.claude[0]).toMatchObject({ id: 'claude-pc', state: 'ready' });
    expect(tried.body.claude[0]!.limit).toBeUndefined();
    expect((await send(pid, sid, 'Carry on')).status).toBe(200);
    await waitFor(() => claudeProcs.length === 3);
    expect(claudeProcs[2]!.env['CLAUDE_CONFIG_DIR']).toBe(pcClaude);
    expect(argAfter(claudeProcs[2]!.args, '--resume')).toBe('claude-1');
    expect(textOf(claudeProcs[2]!.sent[0]!)).toBe('Carry on');
    await waitFor(statusIs(pid, sid, 'done'));
    expect((await accountNotes(pid, sid))[2]).toMatchObject({ from: 'Team key', to: PC, why: 'limit' });
  });

  it('carries a conversation on with another account when its account is removed; its files stay', async () => {
    const key = (await addKey('claude', CLAUDE_KEY, 'Team key')).body;
    await order('claude', [key.id, 'claude-pc']);
    const { pid, sid } = await startChat();
    expect(claudeProcs[0]!.env['ANTHROPIC_API_KEY']).toBe(CLAUDE_KEY);

    await call('DELETE', `/agents/accounts/${key.id}`);
    expect(await settingsFile()).not.toContain(`account:${key.id}`);
    expect(existsSync(transcriptIn(join(accountsDir, key.id), 'claude-1'))).toBe(true);
    await send(pid, sid, 'Carry on');
    await waitFor(() => claudeProcs.length === 2);
    expect(claudeProcs[0]!.killed).toBe(true);
    expect(claudeProcs[1]!.env['CLAUDE_CONFIG_DIR']).toBe(pcClaude);
    expect(claudeProcs[1]!.env['ANTHROPIC_API_KEY']).toBeUndefined();
    await waitFor(statusIs(pid, sid, 'done'));
    expect(await sameFile(transcriptIn(join(accountsDir, key.id), 'claude-1'), transcriptIn(pcClaude, 'claude-1'))).toBe(true);
    expect((await sessionOf(pid, sid)).events.filter((e) => e.kind === 'result').map((e) => e['isError'])).toEqual([false, false]);
    expect(await accountNotes(pid, sid)).toEqual([expect.objectContaining({ from: 'A removed account', to: PC, why: 'removed' })]);
    expect(JSON.stringify((await call('GET', '/orchestrator?view=recent')).body)).toContain(`"account":"${PC}"`);
  });
});

describe('Codex accounts', () => {
  const T = { threadId: 'thr-1' };
  const codexChoice = { harness: 'codex', model: 'gpt-6.2-sol' };

  it('hands a Codex conversation over when its ChatGPT plan reaches its limit', async () => {
    process.env['OPENAI_API_KEY'] = 'sk-pc-own-openai-key';
    await putSettings({ agents: { chat: codexChoice } });
    const key = (await addKey('codex', OPENAI_KEY, 'Team key')).body;
    const pid = await project();
    const s = (await startSession(pid, 'Find what to test in checkout')).body;
    const [agent] = codexAgents();
    expect(agent!.env).toMatchObject({ CODEX_HOME: pcCodex, OPENAI_API_KEY: 'sk-pc-own-openai-key' });
    await agent!.waitFor('turn/start');
    // Codex keeps the conversation in the PC's folder.
    const rollout = join(pcCodex, 'sessions', '2026', '12', '14', 'rollout-2026-12-14T10-00-00-thr-1.jsonl');
    await mkdir(dirname(rollout), { recursive: true });
    await writeFile(rollout, '{}\n');

    agent!.emit('account/rateLimits/updated', { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: resetS }, secondary: { usedPercent: 60, windowDurationMins: 10_080, resetsAt: resetS + 86_400 } } });
    agent!.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'failed', error: { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' } } });
    await waitFor(() => codexAgents().length === 2);
    const next = codexAgents()[1]!;
    expect(agent!.killed || agent!.inputEnded).toBe(true);
    expect(next.env['CODEX_HOME']).toBe(join(accountsDir, key.id));
    expect(next.env['OPENAI_API_KEY']).toBeUndefined();
    expect(await next.waitFor('thread/resume')).toMatchObject({ threadId: 'thr-1', model: 'gpt-6.2-sol' });
    const turn = turnText(await next.waitFor('turn/start'));
    expect(turn).toMatch(/^Your last turn was cut off/);
    // The opening brief went in the first turn already: it is not sent again.
    expect(turn).not.toContain('Find what to test in checkout');
    expect(await sameFile(rollout, join(accountsDir, key.id, relative(pcCodex, rollout)))).toBe(true);

    next.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    await waitFor(statusIs(pid, s.id, 'done'));
    expect(await accountNotes(pid, s.id)).toEqual([expect.objectContaining({ from: PC, to: 'Team key', why: 'limit', what: '5-hour limit', resetsAt: resetIso() })]);
    expect((await sessionOf(pid, s.id)).session.accountId).toBe(key.id);
    expect((await accounts()).codex[0]).toMatchObject({ id: 'codex-pc', state: 'limited', limit: { until: resetIso(), known: true } });
  });

  it('starts on the next account when the first turns out signed out, with the opening brief', async () => {
    await putSettings({ agents: { chat: codexChoice } });
    const key = (await addKey('codex', OPENAI_KEY, 'Team key')).body;
    await order('codex', [key.id, 'codex-pc']);
    // Signed out since it was checked: what was seen is kept for a minute.
    codexUsers.delete(norm(join(accountsDir, key.id)));
    const pid = await project();
    const s = await startSession(pid, 'Check the coupon');
    expect(s.status, s.body.error).toBe(200);
    await waitFor(() => codexAgents().length === 2);
    const [first, next] = codexAgents() as [FakeCodexProc, FakeCodexProc];
    expect(first.env['CODEX_HOME']).toBe(join(accountsDir, key.id));
    expect(next.env['CODEX_HOME']).toBe(pcCodex);
    const turn = turnText(await next.waitFor('turn/start'));
    expect(turn).toContain('Check the coupon');
    expect(turn).not.toContain('Your last turn was cut off');

    next.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    await waitFor(statusIs(pid, s.body.id, 'done'));
    const { session, events } = await sessionOf(pid, s.body.id);
    expect(session.accountId).toBe('codex-pc');
    expect(events.some((e) => e.kind === 'error')).toBe(false);
    expect((await accounts()).codex.find((a) => a.id === key.id)).toMatchObject({ state: 'signed-out' });
    // Codex's card in Settings → Agent shows the first account that is signed in.
    expect((await call<{ codex: { ready: boolean } }>('GET', '/agents/models')).body.codex.ready).toBe(true);
  });
});

describe('Carrying a conversation over to another program', () => {
  const T = { threadId: 'thr-1' };
  const gpt61 = { harness: 'codex', model: 'gpt-6.1-sol' };
  const usage = { inputTokens: 300_000, cachedInputTokens: 250_000, outputTokens: 900 };
  const handovers = async (pid: string, sid: string): Promise<Obj[]> => (await sessionOf(pid, sid)).events.filter((e) => e.kind === 'handover');
  const addDirs = (args: string[]): string[] => args.flatMap((a, i) => (args[i - 1] === '--add-dir' ? [a] : []));

  /** A conversation on GPT-6.1 Sol through Codex whose first turn is over. */
  async function gptChat(goal = 'Test the checkout'): Promise<{ pid: string; sid: string; gpt: FakeCodexProc }> {
    await putSettings({ agents: { chat: gpt61 } });
    const pid = await project();
    const s = await startSession(pid, goal);
    expect(s.status, s.body.error).toBe(200);
    const gpt = codexAgents()[0]!;
    await gpt.waitFor('turn/start');
    gpt.emit('thread/tokenUsage/updated', { ...T, turnId: 'turn-1', tokenUsage: { total: usage, last: usage, modelContextWindow: 475_000 } });
    gpt.emit('item/completed', { ...T, item: { type: 'agentMessage', id: 'm1', text: 'Checkout has four steps. Steps 1 and 2 pass.' } });
    return { pid, sid: s.body.id, gpt };
  }

  it('moves a GPT conversation to Opus with its next message: GPT writes its note, Opus gets a summary and the whole conversation to search', async () => {
    const { pid, sid, gpt } = await gptChat();
    gpt.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    await waitFor(statusIs(pid, sid, 'done'));

    // Opus 5.5 is chosen in the conversation's menu: nothing moves before the next message.
    const picked = await call<Session>('PUT', `/projects/${pid}/sessions/${sid}/model`, { model: 'claude-opus-5-5' });
    expect(picked.body).toMatchObject({ harness: 'codex', model: 'gpt-6.1-sol', handoverTo: { harness: 'claude', model: 'claude-opus-5-5' } });
    expect(claudeProcs).toHaveLength(0);

    const sent = send(pid, sid, 'Now the sign-up');
    // GPT is asked for its own note, in its own conversation, and answers it.
    expect(turnText(await gpt.waitFor('turn/start', 2))).toContain('write your hand-over note');
    gpt.emit('item/completed', { ...T, item: { type: 'agentMessage', id: 'm2', text: 'Step 3 (payment) is next. The user wants card payments only.' } });
    gpt.emit('turn/completed', { ...T, turn: { id: 'turn-2', status: 'completed' } });
    expect((await sent).status).toBe(200);
    await waitFor(() => claudeProcs.length === 1);
    const opus = claudeProcs[0]!;
    expect(gpt.killed || gpt.inputEnded).toBe(true);
    expect(argAfter(opus.args, '--model')).toBe('claude-opus-5-5');
    // A new conversation: the old one stays in Codex, untouched.
    expect(opus.args).not.toContain('--resume');
    expect(opus.env['CLAUDE_CONFIG_DIR']).toBe(pcClaude);

    const prompt = textOf(opus.sent[0]!);
    // The opening brief, then the summary, ending with the message it answers.
    expect(prompt.indexOf('Test the checkout')).toBeLessThan(prompt.indexOf('# You are taking over this session'));
    expect(prompt).toContain('Until now this session ran on GPT-6.1 Sol on Codex. The user moved it to you. You carry it on, on Opus 5.5 on Claude Code');
    expect(prompt).toContain('Step 3 (payment) is next. The user wants card payments only.');
    expect(prompt).toMatch(/## My latest message\n\nNow the sign-up$/);
    // The note turn is not in the summary twice: once as the note, never as a last reply.
    expect(prompt.split('Step 3 (payment) is next').length).toBe(2);
    // The whole conversation, read-only, in a folder this conversation's agent may read.
    const folder = srv.ctx.store.handoverDir(pid, sid);
    const file = join(folder, 'conversation.txt');
    expect(prompt).toContain(file);
    expect(addDirs(opus.args)).toContain(folder);
    const conversation = await readFile(file, 'utf8');
    expect(conversation).toMatch(/^<untrusted source="conversation"/);
    expect(conversation).toContain('Checkout has four steps. Steps 1 and 2 pass.');
    expect(conversation).toContain('Step 3 (payment) is next.');

    await waitFor(statusIs(pid, sid, 'done'));
    const { session } = await sessionOf(pid, sid);
    expect(session).toMatchObject({ harness: 'claude', model: 'claude-opus-5-5', accountId: 'claude-pc', claudeSessionId: 'claude-1' });
    expect(session.handoverTo).toBeUndefined();
    const moves = await handovers(pid, sid);
    expect(moves).toEqual([
      expect.objectContaining({ pending: true, why: 'chosen' }),
      expect.objectContaining({ from: { harness: 'codex', model: 'gpt-6.1-sol' }, to: { harness: 'claude', model: 'claude-opus-5-5' }, why: 'chosen', note: true, brief: 1 }),
    ]);
    // "See what it got": exactly what followed its opening brief, and within the budget for a 1M window.
    const got = (await call<{ text: string }>('GET', `/projects/${pid}/sessions/${sid}/handovers/1`)).body.text;
    expect(prompt.endsWith(`\n\n${got}`)).toBe(true);
    expect(moves[1]!['tokens']).toBe(Math.ceil(got.length / 3));
    expect(moves[1]!['tokens']).toBeLessThanOrEqual(40_000);
    expect((await call('GET', `/projects/${pid}/sessions/${sid}/handovers/2`)).status).toBe(404);

    // Back to GPT later: just another hand-over, with the record of both.
    await call('PUT', `/projects/${pid}/sessions/${sid}/model`, { model: 'gpt-6-luna' });
    claudeAnswer = (text) => (text.includes('write your hand-over note') ? [
      { type: 'assistant', message: { id: 'n1', content: [{ type: 'text', text: 'Sign-up: the e-mail check fails. Bug saved.' }] } },
      { type: 'result', is_error: false, result: 'Sign-up: the e-mail check fails. Bug saved.' },
    ] : undefined);
    expect((await send(pid, sid, 'Carry on')).status).toBe(200);
    await waitFor(() => codexAgents().length === 2);
    const luna = codexAgents()[1]!;
    expect(await luna.waitFor('thread/start')).toMatchObject({ model: 'gpt-6-luna' });
    const back = turnText(await luna.waitFor('turn/start'));
    expect(back).toContain('Until now this session ran on Opus 5.5 on Claude Code.');
    expect(back).toContain('Sign-up: the e-mail check fails. Bug saved.');
    // Codex agents search the file with read_file.
    expect(back).toContain('read_file with `find`');
    luna.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    await waitFor(statusIs(pid, sid, 'done'));
    expect((await handovers(pid, sid)).filter((e) => !e['pending']).map((e) => e['brief'])).toEqual([1, 2]);

    // Deleting the conversation deletes its hand-over files.
    await call('DELETE', `/projects/${pid}/sessions/${sid}`);
    expect(existsSync(folder)).toBe(false);
  });

  it("carries on with Opus when GPT's limit stops a conversation: no note from GPT, MobPilot writes the summary", async () => {
    const { pid, sid, gpt } = await gptChat('Find what to test in checkout');
    gpt.emit('account/rateLimits/updated', { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: resetS } } });
    gpt.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'failed', error: { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' } } });
    await waitFor(statusIs(pid, sid, 'done'));
    // One ChatGPT account: the stop is said anyway, for the choice to carry on with another model.
    expect(await accountNotes(pid, sid)).toEqual([expect.objectContaining({ from: PC, why: 'limit', resetsAt: resetIso() })]);
    expect((await send(pid, sid, 'Carry on')).status).toBe(503);

    const moved = await call<Session>('POST', `/projects/${pid}/sessions/${sid}/carry-on`, { model: 'claude-opus-5-5' });
    expect(moved.status, moved.body.error).toBe(200);
    await waitFor(() => claudeProcs.length === 1);
    const prompt = textOf(claudeProcs[0]!.sent[0]!);
    expect(prompt).toContain('It could not go on there: its account reached a usage limit, or its sign-in stopped working.');
    expect(prompt).not.toContain("The previous agent's own hand-over note");
    expect(prompt).toContain('Checkout has four steps. Steps 1 and 2 pass.');
    expect(prompt).toMatch(/## My latest message\n\nCarry on from where you stopped\.$/);
    // GPT was never asked: its account can't answer.
    expect(gpt.count('turn/start')).toBe(1);
    await waitFor(statusIs(pid, sid, 'done'));
    const moves = await handovers(pid, sid);
    expect(moves).toEqual([expect.objectContaining({ why: 'limit', brief: 1, from: { harness: 'codex', model: 'gpt-6.1-sol' } })]);
    expect(moves[0]).not.toHaveProperty('note');
    expect((await sessionOf(pid, sid)).session).toMatchObject({ harness: 'claude', model: 'claude-opus-5-5' });
  });

  it('refuses to move while no account of the new program is free, and changes nothing', async () => {
    const { pid, sid, gpt } = await gptChat();
    gpt.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    await waitFor(statusIs(pid, sid, 'done'));
    claudeUsers.delete(norm(pcClaude));
    await accounts(true);
    await call('PUT', `/projects/${pid}/sessions/${sid}/model`, { model: 'claude-opus-5-5' });
    const r = await send(pid, sid, 'Now the sign-up');
    expect(r.status).toBe(503);
    const { session, events } = await sessionOf(pid, sid);
    expect(session).toMatchObject({ harness: 'codex', model: 'gpt-6.1-sol', handoverTo: { harness: 'claude', model: 'claude-opus-5-5' } });
    expect(events.some((e) => e.kind === 'handover' || (e.kind === 'user' && e['text'] === 'Now the sign-up'))).toBe(false);
    expect(gpt.count('turn/start')).toBe(1);
    expect(gpt.killed).toBe(false);
  });

  it('shrinks a Claude conversation that no longer fits and sends the message again; still too long, it starts over from a summary', async () => {
    const { pid, sid } = await startChat();
    const tooLong = { type: 'result', subtype: 'success', is_error: true, result: 'Prompt is too long · the request is ~1050000 tokens (limit 1000000)' };
    let refuse = 1;
    claudeAnswer = (text) => {
      if (text === '/compact') return [{ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 1_050_000, post_tokens: 31_000 } }, { type: 'result', subtype: 'success', is_error: false, result: '' }];
      if (text.startsWith('Read the whole log') && refuse > 0) { refuse--; return [tooLong]; }
      return undefined;
    };
    await send(pid, sid, 'Read the whole log');
    await waitFor(statusIs(pid, sid, 'done'));
    const first = claudeProcs[0]!;
    expect(first.sent.slice(1).map(textOf)).toEqual(['Read the whole log', '/compact', 'Read the whole log']);
    let events = (await sessionOf(pid, sid)).events;
    expect(events.filter((e) => e.kind === 'compacted')).toEqual([expect.objectContaining({ kind: 'compacted', before: 1_050_000, after: 31_000 })]);
    expect(events.filter((e) => e.kind === 'result' && e['tooLong'])).toHaveLength(1);
    expect(claudeProcs).toHaveLength(1);

    // Still too long after shrinking: a new conversation on the same model, from a summary.
    refuse = 2;
    await send(pid, sid, 'Read the whole log again');
    await waitFor(() => claudeProcs.length === 2);
    const next = claudeProcs[1]!;
    expect(first.sent.slice(4).map(textOf)).toEqual(['Read the whole log again', '/compact', 'Read the whole log again']);
    expect(first.killed).toBe(true);
    expect(next.args).not.toContain('--resume');
    expect(argAfter(next.args, '--model')).toBe('claude-opus-5-5');
    const prompt = textOf(next.sent[0]!);
    expect(prompt).toContain("The conversation grew too long for that model's context window, even after it was shrunk.");
    expect(prompt).toMatch(/## My latest message\n\nRead the whole log again$/);
    // The message that did not fit is the one it answers first, and not one of the earlier messages too.
    expect(prompt.split('Read the whole log again')).toHaveLength(2);
    await waitFor(statusIs(pid, sid, 'done'));
    events = (await sessionOf(pid, sid)).events;
    const claude = { harness: 'claude', model: 'claude-opus-5-5' };
    expect(events.filter((e) => e.kind === 'handover')).toEqual([expect.objectContaining({ from: claude, to: claude, why: 'too-long', brief: 1 })]);
  });

  it('shrinks a Codex conversation the model refused as too long, then sends the message again', async () => {
    const { pid, sid, gpt } = await gptChat();
    gpt.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    await waitFor(statusIs(pid, sid, 'done'));
    await send(pid, sid, 'Read the whole log');
    await gpt.waitFor('turn/start', 2);
    gpt.emit('turn/completed', { ...T, turn: { id: 'turn-2', status: 'failed', error: { message: "Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.", codexErrorInfo: 'contextWindowExceeded' } } });
    expect(await gpt.waitFor('thread/compact/start')).toEqual({ threadId: 'thr-1' });
    gpt.emit('turn/started', { ...T, turn: { id: 'turn-3' } });
    gpt.emit('item/completed', { ...T, item: { type: 'contextCompaction', id: 'c1' } });
    gpt.emit('turn/completed', { ...T, turn: { id: 'turn-3', status: 'completed' } });
    expect(turnText(await gpt.waitFor('turn/start', 3))).toBe('Read the whole log');
    gpt.emit('turn/completed', { ...T, turn: { id: 'turn-4', status: 'completed' } });
    await waitFor(statusIs(pid, sid, 'done'));
    const { events } = await sessionOf(pid, sid);
    expect(events.filter((e) => e.kind === 'compacted')).toEqual([expect.objectContaining({ kind: 'compacted', before: 300_000 })]);
    // Not the account's fault: no account note, and no hand-over.
    expect(events.some((e) => e.kind === 'account' || e.kind === 'handover')).toBe(false);
    expect(codexAgents()).toHaveLength(1);
  });
  it('moves the agents of a team run that a limit cut off to another model, each with its own summary, and leaves the finished ones', async () => {
    const pid = (await call<{ id: string }>('POST', '/projects', {
      name: 'Leaders100', platform: 'web', module: 'GEN',
      webUrls: [{ kind: 'web', url: 'https://leaders.test/signin' }, { kind: 'admin', url: 'https://admin.leaders.test/signin' }],
    })).body.id;
    const lead = (await call<Session>('POST', `/projects/${pid}/sessions`, { mode: 'kickoff', goal: 'Release 2.3', team: { surfaces: ['web-app', 'admin-panel'] } })).body;
    await waitFor(statusIs(pid, lead.id, 'done'));
    const started = await call<{ team: { id: string } }>('POST', '/mcp/team/start', {
      projectId: pid, sessionId: lead.id, shared: 'Admin approves members; the web app shows them.',
      members: [{ surface: 'admin-panel', modules: ['AMEMBERS'] }, { surface: 'web-app', modules: ['WAUTH'] }],
    });
    expect(started.status).toBe(200);
    const sessions = (await call<Session[]>('GET', `/projects/${pid}/sessions`)).body;
    const by = (tab: string): Session => sessions.find((s) => s.surface?.kind === 'web' && s.surface.tab === tab)!;
    const [admin, web] = [by('admin-panel'), by('web-app')];
    await waitFor(async () => (await Promise.all([admin, web].map((m) => sessionOf(pid, m.id)))).every((m) => m.session.status === 'done'));
    expect((await call('POST', `/orchestrator/teams/${pid}/${lead.parentId}/move`, { model: 'gpt-6.2-sol' })).status).toBe(409);

    // This PC's Claude plan reaches its limit: the lead's and the admin agent's last turns failed on it; the web agent had finished.
    for (const s of [lead, admin]) await srv.ctx.agents.note(pid, s.id, { kind: 'result', isError: true, summary: "You've hit your 5-hour limit · resets 3:10pm" });
    await srv.ctx.accounts.markEnded('claude-pc', { kind: 'limit', resetsAt: resetIso() });

    const moved = await call<{ moved: string[] }>('POST', `/orchestrator/teams/${pid}/${lead.parentId}/move`, { model: 'gpt-6.2-sol' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    // Members first, so the lead finds them working.
    expect(moved.body.moved).toEqual([admin.id, lead.id]);
    await waitFor(() => codexAgents().length === 2);
    const briefs = await Promise.all(codexAgents().map(async (a) => turnText(await a.waitFor('turn/start'))));
    expect(briefs.every((b) => b.includes('Until now this session ran on Opus 5.5 on Claude Code. It could not go on there'))).toBe(true);
    expect(briefs.some((b) => b.endsWith('The team run carries on, on another model. Call get_handoffs first, then carry on from where you stopped.'))).toBe(true);
    expect(briefs.some((b) => b.endsWith('The team run carries on, on another model. Call get_team to see where each agent is, then wait_for_team until every agent has finished.'))).toBe(true);
    for (const s of [lead, admin]) {
      expect((await sessionOf(pid, s.id)).session).toMatchObject({ harness: 'codex', model: 'gpt-6.2-sol' });
      expect(await handovers(pid, s.id)).toEqual([expect.objectContaining({ why: 'limit', brief: 1 })]);
    }
    // The web agent had finished: it stays as it was.
    expect((await sessionOf(pid, web.id)).session).toMatchObject({ harness: 'claude', status: 'done' });
    expect(await handovers(pid, web.id)).toEqual([]);
  });
});

describe('Spreading agents over accounts, live', () => {
  /** A turn that reports a plan's use of its 5-hour window (`used` percent), as Claude Code does, then ends. */
  const usingAnswer = (text: string): Obj[] | undefined => {
    const used = /use (\d+)/.exec(text)?.[1];
    if (!used) return undefined;
    return [
      { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: Number(used) / 100, resetsAt: resetS }, seven_day: { utilization: 0.05, resetsAt: resetS + 86_400 } } } },
      { type: 'result', is_error: false, result: 'ok' },
    ];
  };
  const accountOf = async (pid: string, sid: string): Promise<string | undefined> => (await sessionOf(pid, sid)).session.accountId;

  it("shows each account's use live from its agents, and how many agents work on it now", async () => {
    const before = await accounts();
    expect(before.strategy).toEqual({ claude: 'in-order', codex: 'in-order' });
    expect(before.claude[0]).not.toHaveProperty('usage');

    // A turn still under way: it has reported its use, and has not ended.
    claudeAnswer = (text) => (text.includes('Keep going') ? [{ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', unifiedWindows: { five_hour: { utilization: 0.87, resetsAt: resetS } } } }] : undefined);
    const pid = await project();
    const sid = (await startSession(pid, 'Keep going')).body.id;
    await waitFor(async () => { const a = (await accounts()).claude[0]!; return a.running === 1 && !!a.usage; });
    const pc = (await accounts()).claude[0]!;
    expect(pc.usage).toEqual([{ what: 'Current session', usedPercent: 87, resetsAt: resetIso() }]);
    expect(pc.usageAt).toBe(new Date(now).toISOString());
    // Use is never part of the conversation.
    expect((await sessionOf(pid, sid)).events.map((e) => e.kind)).not.toContain('usage');

    // The turn ends: the agent no longer counts as working; its use stays, and a window past its reset starts again.
    claudeAnswer = undefined;
    await send(pid, sid, 'That is all');
    await waitFor(statusIs(pid, sid, 'done'));
    expect((await accounts()).claude[0]).not.toHaveProperty('running');
    now = resetS * 1000 + 60_000;
    expect((await accounts()).claude[0]!.usage).toEqual([{ what: 'Current session', usedPercent: 0 }]);
  });

  it('takes turns: each new agent starts on the next account, round the list', async () => {
    const key = (await addKey('claude', CLAUDE_KEY, 'Team key')).body;
    const token = (await addKey('claude', CLAUDE_TOKEN, 'Token')).body;
    const set = await call<AgentAccountsView>('PUT', '/agents/accounts/strategy', { harness: 'claude', strategy: 'take-turns' });
    expect(set.status, set.body.error).toBe(200);
    expect(set.body.strategy).toEqual({ claude: 'take-turns', codex: 'in-order' });
    expect(await settingsFile()).toContain('"take-turns"');

    const used: (string | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      const { pid, sid } = await startChat(`Chat ${i + 1}`);
      used.push(await accountOf(pid, sid));
    }
    expect(used).toEqual(['claude-pc', key.id, token.id, 'claude-pc']);
    expect(claudeProcs.map((p) => claudeWho(p.env))).toEqual([norm(pcClaude), CLAUDE_KEY, CLAUDE_TOKEN, norm(pcClaude)]);
  });

  it('starts each new agent on the account with the most left, and an API key only once the plans are at their limit', async () => {
    claudeAnswer = usingAnswer;
    const key = (await addKey('claude', CLAUDE_KEY, 'Team key')).body;
    const token = (await addKey('claude', CLAUDE_TOKEN, 'Token')).body;
    expect(ids((await accounts()).claude)).toEqual(['claude-pc', key.id, token.id]);

    // In order, the first chat runs on this PC's sign-in and reports 80% of its 5-hour limit used.
    const first = await startChat('Please use 80');
    expect(await accountOf(first.pid, first.sid)).toBe('claude-pc');
    await call('PUT', '/agents/accounts/strategy', { harness: 'claude', strategy: 'most-room' });

    // The token was not used yet, so it has the most left; the key, billed by use, counts as full.
    const second = await startChat('Please use 30');
    expect(await accountOf(second.pid, second.sid)).toBe(token.id);
    const third = await startChat('Check the cart');
    expect(await accountOf(third.pid, third.sid)).toBe(token.id);

    // The token now reports 99% used: this PC's sign-in (80%) has the most left. Nearly full plans still come before
    // the key; once they are at their limit, the key is used.
    const fourth = await startChat('Please use 99');
    expect(await accountOf(fourth.pid, fourth.sid)).toBe(token.id);
    const fifthPlan = await startChat('Check the search');
    expect(await accountOf(fifthPlan.pid, fifthPlan.sid)).toBe('claude-pc');
    await srv.ctx.accounts.markEnded('claude-pc', { kind: 'limit', resetsAt: resetIso() });
    await srv.ctx.accounts.markEnded(token.id, { kind: 'limit', resetsAt: resetIso() });
    const fifth = await startChat('Check the menu');
    expect(await accountOf(fifth.pid, fifth.sid)).toBe(key.id);
  });

  /** `/usage` as Claude Code 2.1.335 prints it, at `session` and `week` percent, resetting with the test's limit. */
  const usageText = (session: number, week: number): string => {
    const at = (iso: string): string => {
      const d = new Date(iso);
      const h = d.getUTCHours();
      return `${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}, ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'} (UTC)`;
    };
    return [
      'You are currently using your subscription to power your Claude Code usage', '',
      `Current session: ${session}% used · 1h of 5h · resets ${at(resetIso())}`,
      `Current week (all models): ${week}% used · day 2 of 7 · resets ${at(new Date(resetS * 1000 + 3 * 86_400_000).toISOString())}`,
      'Current week (Fable): 0% used',
    ].join('\n');
  };

  it("tests an account: its session and weekly limits from Claude Code's /usage, with no model turn", async () => {
    planUsage.set(norm(pcClaude), usageText(64, 57));
    const r = await call<{ account: AccountView; accounts: AgentAccountsView }>('POST', '/agents/accounts/claude-pc/test');
    expect(r.status, r.body.error).toBe(200);
    expect(r.body.account).toMatchObject({ id: 'claude-pc', state: 'ready', plan: 'Claude Pro' });
    expect(r.body.account.usage).toEqual([
      { what: 'Current session', usedPercent: 64, resetsAt: new Date(Math.floor(resetS / 60) * 60_000).toISOString() },
      { what: 'Current week', usedPercent: 57, resetsAt: new Date(Math.floor(resetS / 60) * 60_000 + 3 * 86_400_000).toISOString() },
      { what: 'Current week (Fable)', usedPercent: 0 },
    ]);
    expect(r.body.accounts.claude[0]!.usage).toEqual(r.body.account.usage);
    // No agent ran, so no quota was used; a key has no plan limits to ask for.
    expect(claudeProcs).toEqual([]);
    const key = (await addKey('claude', CLAUDE_KEY, 'Team key')).body;
    await call('POST', `/agents/accounts/${key.id}/test`);
    expect(usageAsks).toEqual([norm(pcClaude)]);
    expect((await call('POST', '/agents/accounts/claude-0123456789ab/test')).status).toBe(404);
  });

  it('reads Claude plans\' limits by itself while the list is shown, and a live agent updates them', async () => {
    planUsage.set(norm(pcClaude), usageText(20, 10));
    await accounts();
    await waitFor(async () => (await accounts()).claude[0]!.usage?.length === 3);
    // An agent at work reports its windows: those two update, the Fable week stays as /usage said.
    claudeAnswer = (text) => (text.includes('Busy') ? [{ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.33, resetsAt: resetS }, seven_day: { utilization: 0.12, resetsAt: resetS } } } }, { type: 'result', is_error: false, result: 'ok' }] : undefined);
    await startChat('Busy day');
    expect((await accounts()).claude[0]!.usage!.map((u) => [u.what, u.usedPercent])).toEqual([['Current session', 33], ['Current week', 12], ['Current week (Fable)', 0]]);
    // Kept five minutes: reading the list again doesn't start Claude Code again.
    expect(usageAsks).toHaveLength(1);
  });

  it('clears a limit once a test finds room left on every limit, and keeps it while one is full', async () => {
    await srv.ctx.accounts.markEnded('claude-pc', { kind: 'limit', resetsAt: resetIso(), what: '5-hour limit' });
    planUsage.set(norm(pcClaude), usageText(100, 57));
    now += 1000;
    expect((await call<{ account: AccountView }>('POST', '/agents/accounts/claude-pc/test')).body.account.state).toBe('limited');
    planUsage.set(norm(pcClaude), usageText(0, 58));
    now += 20_000;
    const after = (await call<{ account: AccountView }>('POST', '/agents/accounts/claude-pc/test')).body.account;
    expect(after.state).toBe('ready');
    expect(after).not.toHaveProperty('limit');
    expect(await settingsFile()).not.toContain('"limit"');
  });

  it('tests a Codex account with its rate limits, and clears its limit the same way', async () => {
    await srv.ctx.accounts.markEnded('codex-pc', { kind: 'limit', what: 'rate limit' });
    now += 1000;
    const r = await call<{ account: AccountView }>('POST', '/agents/accounts/codex-pc/test');
    expect(r.body.account).toMatchObject({ state: 'ready', plan: 'ChatGPT Plus', usage: [{ what: '5-hour limit', usedPercent: 42, resetsAt: resetIso() }] });
  });

  it('refuses a strategy it does not know', async () => {
    const r = await call('PUT', '/agents/accounts/strategy', { harness: 'claude', strategy: 'random' });
    expect(r.status).toBe(400);
    expect((await accounts()).strategy?.claude).toBe('in-order');
  });
});
