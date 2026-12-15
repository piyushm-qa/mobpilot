import { link, mkdir, mkdtemp, readFile, rm, stat, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentEvent } from '@mobpilot/shared';
import { accountEnv } from './account-env';
import { bringConversation, claudeAccountStatus, claudeResetTime, hasConversations, parseClaudeUsage, readClaudeUsage, startClaudeSignIn, startCodexSignIn } from './accounts';
import { CodexEvents, limitReset } from './codex/events';
import { fakeCodex } from './codex/testing';
import { buildClaudeArgs, denyRules, rulePath } from './config';
import type { ProcessRunner } from './process';
import { parseAgentEvent } from './stream-json';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'mp-accounts-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

describe('accountEnv', () => {
  const pc = { PATH: 'C:\\bin', ANTHROPIC_API_KEY: 'sk-ant-pc', openai_api_key: 'sk-pc', CODEX_API_KEY: 'x', CLAUDE_CONFIG_DIR: 'C:\\pc', HOME: 'C:\\Users\\me' };

  it("should keep this PC's environment as it is for this PC's sign-in", () => {
    expect(accountEnv('claude', pc, undefined)).toBe(pc);
  });

  it("should give an added account its own folder and none of the PC's keys, whatever their case", () => {
    const env = accountEnv('claude', pc, { home: 'D:\\accounts\\claude-1' });
    expect(env).toEqual({ PATH: 'C:\\bin', HOME: 'C:\\Users\\me', CLAUDE_CONFIG_DIR: 'D:\\accounts\\claude-1' });
  });

  it('should give an added Claude Code account its own key', () => {
    const env = accountEnv('claude', pc, { home: 'D:\\a', env: { CLAUDE_CODE_OAUTH_TOKEN: 'tok-1234' } });
    expect(env['CLAUDE_CODE_OAUTH_TOKEN']).toBe('tok-1234');
    expect(env['ANTHROPIC_API_KEY']).toBeUndefined();
  });

  it('should point Codex at the account folder', () => {
    expect(accountEnv('codex', pc, { home: 'D:\\b' })['CODEX_HOME']).toBe('D:\\b');
  });
});

describe('deny rules', () => {
  it('should write absolute paths the way Claude Code reads them', () => {
    expect(rulePath('C:\\Users\\QA\\AppData\\Roaming\\MobPilot\\agent-accounts\\')).toBe('//c/Users/QA/AppData/Roaming/MobPilot/agent-accounts');
    expect(rulePath('/home/qa/.claude/.credentials.json')).toBe('//home/qa/.claude/.credentials.json');
  });

  it('should keep every file tool out of the folders and files, and leave out a path with a comma', () => {
    const rules = denyRules({ folders: ['C:\\acc'], files: ['C:\\u\\.claude\\.credentials.json', 'C:\\a,b'] });
    expect(rules).toEqual(['Read', 'Glob', 'Grep', 'Edit', 'Write'].flatMap((t) => [`${t}(//c/acc/**)`, `${t}(//c/u/.claude/.credentials.json)`]));
  });

  it('should add them to the tools Claude Code refuses', () => {
    const args = buildClaudeArgs({ mcpConfigPath: 'C:\\t\\mcp.json', deny: { folders: ['C:\\acc'] } });
    const refused = args[args.indexOf('--disallowedTools') + 1]!.split(',');
    expect(refused).toEqual(expect.arrayContaining(['Bash', 'Read(//c/acc/**)', 'Write(//c/acc/**)']));
  });
});

describe("Claude Code's limit signals", () => {
  it('should turn a rejected rate limit event into a limit with its reset', () => {
    const line = JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1_765_702_440, rateLimitType: 'five_hour', isUsingOverage: false } });
    expect(parseAgentEvent(line)).toEqual([{ kind: 'limit', resetsAt: new Date(1_765_702_440_000).toISOString(), what: '5-hour limit' }]);
  });

  it('should ignore rate limit events that still allow the request', () => {
    expect(parseAgentEvent(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', resetsAt: 1 } }))).toEqual([]);
  });

  it("should report a plan's use of its 5-hour and weekly windows, as Claude Code 2.1.33x sends them", () => {
    const [fiveHour, week] = [1_765_702_440, 1_766_000_000];
    const line = JSON.stringify({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed', utilization: 0.42, rateLimitType: 'five_hour', resetsAt: fiveHour,
        unifiedWindows: {
          five_hour: { utilization: 0.42, resetsAt: fiveHour, status: 'allowed' },
          seven_day: { utilization: 0.1234, resetsAt: week, status: 'allowed' },
          seven_day_overage_included: { utilization: 0.9, resetsAt: week },
        },
      },
    });
    expect(parseAgentEvent(line)).toEqual([{
      kind: 'usage',
      usage: [
        { what: 'Current session', usedPercent: 42, resetsAt: new Date(fiveHour * 1000).toISOString() },
        { what: 'Current week', usedPercent: 12.3, resetsAt: new Date(week * 1000).toISOString() },
      ],
    }]);
  });

  it('should take the one window an event is about when it has no per-window use, and cap use past the limit', () => {
    const line = JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', utilization: 1.3, rateLimitType: 'seven_day', resetsAt: 1_766_000_000 } });
    expect(parseAgentEvent(line)).toEqual([{ kind: 'usage', usage: [{ what: 'Current week', usedPercent: 100, resetsAt: new Date(1_766_000_000_000).toISOString() }] }]);
  });

  it('should give the use before the limit when the event says the limit is reached', () => {
    const line = JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', utilization: 1, rateLimitType: 'five_hour', resetsAt: 1_765_702_440 } });
    expect(parseAgentEvent(line).map((e) => e.kind)).toEqual(['usage', 'limit']);
  });

  it('should see the limit in a failed turn, before its result', () => {
    const events = parseAgentEvent(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: "You've hit your 5-hour limit · resets 2:04pm (Asia/Kolkata)" }));
    expect(events.map((e) => e.kind)).toEqual(['limit', 'result']);
    expect(events[0]).toEqual({ kind: 'limit', what: '5-hour limit' });
  });

  it("should see an API key's 429 and empty credit as limits, and a refused key as signed out", () => {
    const failed = (result: string): AgentEvent | undefined => parseAgentEvent(JSON.stringify({ type: 'result', is_error: true, result }))[0];
    expect(failed("API Error: Request rejected (429) · This request would exceed your account's rate limit.")).toMatchObject({ kind: 'limit' });
    expect(failed('Credit balance is too low')).toEqual({ kind: 'limit', what: 'credit balance' });
    expect(failed('Invalid API key · Please run /login')).toEqual({ kind: 'limit', signedOut: true });
    expect(failed('Claude AI usage limit reached|1765702440')).toEqual({ kind: 'limit', resetsAt: new Date(1_765_702_440_000).toISOString() });
  });

  it('should never read an app limit the agent wrote about in a finished turn as the account limit', () => {
    expect(parseAgentEvent(JSON.stringify({ type: 'result', is_error: false, result: 'The upload hit your daily limit message at 5 files' })).map((e) => e.kind)).toEqual(['result']);
    expect(parseAgentEvent(JSON.stringify({ type: 'result', is_error: true, result: 'API Error: 529 Overloaded' })).map((e) => e.kind)).toEqual(['result']);
  });
});

describe("A Claude plan's limits from Claude Code's /usage", () => {
  // 14 December 2026, 3:30 PM in India (UTC+5:30, no daylight saving).
  const NOW = Date.parse('2026-12-14T10:00:00Z');
  /** What Claude Code 2.1.335 printed for `claude -p /usage` on this PC. */
  const SAID = [
    'You are currently using your subscription to power your Claude Code usage',
    '',
    'Current session: 64% used · 4h 2m of 5h · resets Dec 14, 6:50pm (Asia/Kolkata)',
    'Current week (all models): 57% used · day 4 of 7 · resets Dec 18, 7:30am (Asia/Kolkata)',
    'Current week (Fable): 0% used · resets Dec 18, 7:30am (Asia/Kolkata)',
    '',
    "What's contributing to your usage?",
    '  88%  Start fresh when you switch tasks · run /clear',
  ].join('\n');

  it('should read the session and weekly limits with their reset times, and nothing else', () => {
    expect(parseClaudeUsage(SAID, NOW)).toEqual([
      { what: 'Current session', usedPercent: 64, resetsAt: '2026-12-14T13:20:00.000Z' },
      { what: 'Current week', usedPercent: 57, resetsAt: '2026-12-18T02:00:00.000Z' },
      { what: 'Current week (Fable)', usedPercent: 0, resetsAt: '2026-12-18T02:00:00.000Z' },
    ]);
    expect(parseClaudeUsage('You are currently using your API key', NOW)).toEqual([]);
  });

  it('should read reset times in any zone, a date early next year, and a time alone as the next one', () => {
    expect(claudeResetTime('Dec 14, 6:50pm (America/New_York)', NOW)).toBe('2026-12-14T23:50:00.000Z');
    expect(claudeResetTime('Jan 2, 9am (UTC)', Date.parse('2026-12-30T10:00:00Z'))).toBe('2027-01-02T09:00:00.000Z');
    expect(claudeResetTime('6:50pm (Asia/Kolkata)', NOW)).toBe('2026-12-14T13:20:00.000Z');
    expect(claudeResetTime('2:00pm (Asia/Kolkata)', NOW)).toBe('2026-12-15T08:30:00.000Z');
    expect(claudeResetTime('Dec 14, 6:50pm (Not/AZone)', NOW)).toBeUndefined();
    expect(claudeResetTime('soon', NOW)).toBeUndefined();
  });

  /** Claude Code answering `--version` and `-p /usage`, and what each call was. */
  function claude(version: string, answer: Record<string, unknown>): { runner: ProcessRunner; calls: string[][] } {
    const calls: string[][] = [];
    const runner: ProcessRunner = (_cmd, args) => {
      calls.push(args);
      const lines = args[0] === '--version' ? [`${version} (Claude Code)`] : [JSON.stringify(answer)];
      return {
        lines: (async function* () { yield* lines; })(), exited: Promise.resolve({ code: 0 }),
        send: () => {}, endInput: () => {}, kill: () => {},
      };
    };
    return { runner, calls };
  }
  const LOCAL = { type: 'result', subtype: 'success', is_error: false, num_turns: 0, local_command: 'usage', total_cost_usd: 0, result: SAID };

  it('should ask Claude Code itself, with no model turn', async () => {
    const { runner, calls } = claude('2.1.335', LOCAL);
    const read = await readClaudeUsage('claude-a', { cwd: dir, runner, now: NOW });
    expect(read).toEqual({ usage: parseClaudeUsage(SAID, NOW) });
    expect(calls).toEqual([['--version'], ['-p', '/usage', '--output-format', 'json']]);
  });

  it('should never ask an older Claude Code, which could pass /usage to the model', async () => {
    const { runner, calls } = claude('2.1.331', LOCAL);
    expect(await readClaudeUsage('claude-b', { cwd: dir, runner, now: NOW })).toMatchObject({ skipped: true, problem: expect.stringContaining('Update it to 2.1.335') });
    expect(calls).toEqual([['--version']]);
  });

  it('should stop asking a Claude Code that answered with a model turn after all', async () => {
    const { runner, calls } = claude('2.1.335', { ...LOCAL, local_command: undefined, num_turns: 1, result: 'I think you meant /usage' });
    expect(await readClaudeUsage('claude-c', { cwd: dir, runner, now: NOW })).toMatchObject({ skipped: true });
    expect(await readClaudeUsage('claude-c', { cwd: dir, runner, now: NOW })).toMatchObject({ skipped: true });
    expect(calls.filter((a) => a[0] === '-p')).toHaveLength(1);
  });
});

describe("Codex's limit signals", () => {
  const events = (): CodexEvents => new CodexEvents({ threadId: 'thr-1', resumed: false, model: () => 'gpt-6.2-sol' });
  const failed = (codexErrorInfo: unknown) => ({ method: 'turn/completed', params: { threadId: 'thr-1', turn: { id: 't1', status: 'failed', error: { message: 'You hit your usage limit.', codexErrorInfo } } } });

  it('should turn a usage limit into a limit, reset when its full window resets', () => {
    const e = events();
    e.take({ method: 'account/rateLimits/updated', params: { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1_765_702_440 }, secondary: { usedPercent: 40, windowDurationMins: 10_080, resetsAt: 1_766_000_000 } } } });
    const out = e.take(failed('usageLimitExceeded'));
    expect(out[0]).toEqual({ kind: 'limit', resetsAt: new Date(1_765_702_440_000).toISOString(), what: '5-hour limit' });
    expect(out[1]).toMatchObject({ kind: 'result', isError: true });
  });

  it("should report a ChatGPT plan's use live each time Codex updates its limits, and nothing for an API key", () => {
    const e = events();
    const out = e.take({ method: 'account/rateLimits/updated', params: { rateLimits: { primary: { usedPercent: 63, windowDurationMins: 300, resetsAt: 1_765_702_440 }, secondary: { usedPercent: 12, windowDurationMins: 10_080 } } } });
    expect(out).toEqual([{ kind: 'usage', usage: [
      { what: '5-hour limit', usedPercent: 63, resetsAt: new Date(1_765_702_440_000).toISOString() },
      { what: 'Weekly limit', usedPercent: 12 },
    ] }]);
    expect(e.take({ method: 'account/rateLimits/updated', params: { rateLimits: { primary: null, secondary: null } } })).toEqual([]);
  });

  it('should take the later reset when both windows are full', () => {
    expect(limitReset({ primary: { usedPercent: 100, resetsAt: 10 }, secondary: { usedPercent: 100, resetsAt: 20, windowDurationMins: 10_080 } }))
      .toEqual({ resetsAt: new Date(20_000).toISOString(), what: 'weekly limit' });
  });

  it('should see spend limits and a refused sign-in, and nothing in other failures', () => {
    expect(events().take(failed('apiKeySpendLimitExceeded'))[0]).toEqual({ kind: 'limit', what: 'spend limit' });
    expect(events().take(failed('unauthorized'))[0]).toEqual({ kind: 'limit', signedOut: true });
    expect(events().take(failed('serverOverloaded')).map((x) => x.kind)).toEqual(['result']);
  });
});

describe('bringConversation', () => {
  const [A, B] = ['A', 'B'];
  const home = (n: string): string => join(dir, n);

  it("should link a Claude Code conversation and what it keeps beside it into the other account's folder", async () => {
    const project = join(home(A), 'projects', 'D--ws-agent');
    await mkdir(join(project, 'abc-1', 'subagents'), { recursive: true });
    await writeFile(join(project, 'abc-1.jsonl'), '{"turn":1}\n');
    await writeFile(join(project, 'abc-1', 'subagents', 'agent-1.jsonl'), '{}\n');
    await writeFile(join(project, 'other.jsonl'), '{}\n');

    expect(await bringConversation('claude', 'abc-1', home(A), home(B))).toBe(true);
    const moved = join(home(B), 'projects', 'D--ws-agent', 'abc-1.jsonl');
    // One file under two names: a turn on either account is in both.
    await appendFile(moved, '{"turn":2}\n');
    expect(await readFile(join(project, 'abc-1.jsonl'), 'utf8')).toBe('{"turn":1}\n{"turn":2}\n');
    expect((await stat(join(home(B), 'projects', 'D--ws-agent', 'abc-1', 'subagents', 'agent-1.jsonl'))).isFile()).toBe(true);
    await expect(stat(join(home(B), 'projects', 'D--ws-agent', 'other.jsonl'))).rejects.toThrow();
  });

  it('should link a Codex conversation at the same place, also an archived one', async () => {
    const day = join(home(A), 'sessions', '2026', '12', '14');
    await mkdir(day, { recursive: true });
    await writeFile(join(day, 'rollout-2026-12-14T10-00-00-019b-thr.jsonl'), 'x\n');
    await mkdir(join(home(A), 'archived_sessions'), { recursive: true });
    await writeFile(join(home(A), 'archived_sessions', 'rollout-2026-12-13T10-00-00-old-thr.jsonl'), 'y\n');

    expect(await bringConversation('codex', '019b-thr', home(A), home(B))).toBe(true);
    expect(await readFile(join(home(B), 'sessions', '2026', '12', '14', 'rollout-2026-12-14T10-00-00-019b-thr.jsonl'), 'utf8')).toBe('x\n');
    expect(await bringConversation('codex', 'old-thr', home(A), home(B))).toBe(true);
    expect(await hasConversations('codex', home(B))).toBe(true);
  });

  it('should replace a stale copy and leave a link already there alone', async () => {
    const rel = join('projects', 'p', 'abc-1.jsonl');
    await mkdir(join(home(A), 'projects', 'p'), { recursive: true });
    await mkdir(join(home(B), 'projects', 'p'), { recursive: true });
    await writeFile(join(home(A), rel), 'new\n');
    await writeFile(join(home(B), rel), 'old\n');
    await bringConversation('claude', 'abc-1', home(A), home(B));
    expect(await readFile(join(home(B), rel), 'utf8')).toBe('new\n');
    const before = await stat(join(home(B), rel), { bigint: true });
    await bringConversation('claude', 'abc-1', home(B), home(A));
    expect((await stat(join(home(A), rel), { bigint: true })).ino).toBe(before.ino);
  });

  it('should say when the account it last ran on does not have it, and refuse odd ids', async () => {
    expect(await bringConversation('claude', 'nope', home(A), home(B))).toBe(false);
    expect(await bringConversation('claude', '../x', home(A), home(B))).toBe(false);
    expect(await hasConversations('claude', home(B))).toBe(false);
  });

  it('should keep hard links working under the test folder', async () => {
    // Guards the tests above: links need a file system that has them.
    await writeFile(join(dir, 'f'), '1');
    await link(join(dir, 'f'), join(dir, 'g'));
    expect((await stat(join(dir, 'g'))).nlink).toBe(2);
  });
});

describe('Codex sign-in', () => {
  it('should give the code and its page, and end when Codex says the sign-in finished', async () => {
    const fake = fakeCodex({ answers: { 'account/login/start': (p) => (p['type'] === 'chatgptDeviceCode' ? { type: 'chatgptDeviceCode', loginId: 'l1', userCode: 'ABCD-12345', verificationUrl: 'https://auth.openai.com/codex/device' } : undefined) } });
    const s = await startCodexSignIn('codex', join(dir, 'h'), 'code', { cwd: dir, runner: fake.runner });
    expect(s).toMatchObject({ code: 'ABCD-12345', url: 'https://auth.openai.com/codex/device' });
    const proc = fake.procs[0]!;
    expect(proc.env['CODEX_HOME']).toBe(join(dir, 'h'));
    proc.emit('account/login/completed', { loginId: 'l1', success: true });
    expect(await s.done).toEqual({ ok: true });
    expect(proc.inputEnded || proc.killed).toBe(true);
  });

  it('should cancel a sign-in at Codex, and keep the key store setting in the folder on Windows', async () => {
    const fake = fakeCodex({ answers: { 'account/login/start': () => ({ type: 'chatgpt', loginId: 'l2', authUrl: 'https://auth.openai.com/oauth/authorize?x=1' }), 'account/login/cancel': () => ({ status: 'canceled' }) } });
    const s = await startCodexSignIn('codex', join(dir, 'h2'), 'link', { cwd: dir, runner: fake.runner });
    expect(s.url).toContain('https://auth.openai.com/oauth/authorize');
    await s.cancel();
    expect(await s.done).toEqual({ ok: false, error: 'Canceled' });
    expect(fake.procs[0]!.request('account/login/cancel')).toEqual({ loginId: 'l2' });
    if (process.platform === 'win32') expect(await readFile(join(dir, 'h2', 'config.toml'), 'utf8')).toContain('cli_auth_credentials_store = "keyring"');
  });

  it("should explain ChatGPT refusing the code, in the user's words", async () => {
    const fake = fakeCodex({ answers: { 'account/login/start': () => ({ loginId: 'l3', userCode: 'X-1', verificationUrl: 'https://auth.openai.com/codex/device' }) } });
    const s = await startCodexSignIn('codex', join(dir, 'h3'), 'code', { cwd: dir, runner: fake.runner });
    fake.procs[0]!.emit('account/login/completed', { loginId: 'l3', success: false, error: 'device code login is not enabled for this workspace' });
    expect(await s.done).toMatchObject({ ok: false, error: expect.stringContaining('use a sign-in link instead') });
  });
});

/** A fake `claude` for `auth` commands: prints `out`, takes what is written to it, exits with `code`. */
function fakeAuth(out: string[], finish: (sent: string[]) => { code: number; error?: string }): { runner: ProcessRunner; calls: { args: string[]; env: NodeJS.ProcessEnv; sent: string[] }[] } {
  const calls: { args: string[]; env: NodeJS.ProcessEnv; sent: string[] }[] = [];
  const runner: ProcessRunner = (_cmd, args, _stdin, o) => {
    const call = { args, env: o.env ?? {}, sent: [] as string[] };
    calls.push(call);
    let exit!: (v: { code: number | null; error?: string }) => void;
    const exited = new Promise<{ code: number | null; error?: string }>((r) => { exit = r; });
    let wake: (() => void) | undefined;
    let over = false;
    async function* lines(): AsyncGenerator<string> {
      for (const l of out) yield l;
      while (!over) await new Promise<void>((r) => { wake = r; });
    }
    const end = (v: { code: number | null; error?: string }): void => { if (!over) { over = true; exit(v); wake?.(); } };
    if (!args.includes('login')) queueMicrotask(() => end(finish([])));
    return {
      lines: lines(),
      send: (l) => { call.sent.push(l); end(finish(call.sent)); },
      endInput: () => undefined,
      kill: () => end({ code: null }),
      exited,
    };
  };
  return { runner, calls };
}

describe('Claude Code sign-in', () => {
  const page = 'https://claude.ai/oauth/authorize?code=true&client_id=x';
  const shows = ['Opening browser to sign in…', "If the browser didn't open, visit:", page];

  it('should give the page Claude Code shows, take the code from it, and end signed in', async () => {
    const fake = fakeAuth(shows, (sent) => (sent[0] === 'good-code#state\n' ? { code: 0 } : { code: 1 }));
    const s = await startClaudeSignIn('claude', join(dir, 'c1'), 'claudeai', { cwd: dir, runner: fake.runner });
    expect(await s.url).toBe(page);
    expect(fake.calls[0]!.args).toEqual(['auth', 'login', '--claudeai']);
    expect(fake.calls[0]!.env['CLAUDE_CONFIG_DIR']).toBe(join(dir, 'c1'));
    s.sendCode('  good-code#state ');
    expect(await s.done).toEqual({ ok: true });
  });

  it("should give Claude Code's reason when it refuses the code", async () => {
    const fake = fakeAuth(shows, () => ({ code: 1, error: "Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code." }));
    const s = await startClaudeSignIn('claude', join(dir, 'c2'), 'console', { cwd: dir, runner: fake.runner });
    expect(fake.calls[0]!.args).toEqual(['auth', 'login', '--console']);
    s.sendCode('bad');
    expect(await s.done).toEqual({ ok: false, error: expect.stringMatching(/^That code wasn't accepted\./) });
  });

  it('should read who is signed in from auth status, signed out too', async () => {
    const yes = fakeAuth([JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'qa@example.com', subscriptionType: 'max' })], () => ({ code: 0 }));
    expect(await claudeAccountStatus('claude', { cwd: dir, runner: yes.runner, account: { home: join(dir, 'c3') } }))
      .toEqual({ signedIn: true, method: 'claudeai', plan: 'Claude Max', email: 'qa@example.com' });
    const no = fakeAuth([JSON.stringify({ loggedIn: false, authMethod: 'none' })], () => ({ code: 1 }));
    expect(await claudeAccountStatus('claude', { cwd: dir, runner: no.runner })).toEqual({ signedIn: false });
    const key = fakeAuth([JSON.stringify({ loggedIn: true, authMethod: 'api_key', apiKeySource: 'ANTHROPIC_API_KEY' })], () => ({ code: 0 }));
    expect(await claudeAccountStatus('claude', { cwd: dir, runner: key.runner, account: { home: dir, env: { ANTHROPIC_API_KEY: 'k' } } }))
      .toEqual({ signedIn: true, method: 'api-key', plan: 'API key' });
  });
});
