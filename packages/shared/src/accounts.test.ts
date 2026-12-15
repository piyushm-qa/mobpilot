import { describe, expect, it } from 'vitest';
import { accountsOf, isEnvironmentError, nextReset, noAccountProblem, pcAccount, pickAccount, resetTime, usageNow, usedPercent, type AccountCandidate, type AgentAccount } from './index';

const NOW = Date.parse('2026-12-14T10:00:00Z');
const at = (min: number): string => new Date(NOW + min * 60_000).toISOString();

const account = (id: string, extra: Partial<AgentAccount> = {}): AgentAccount =>
  ({ id, harness: 'codex', kind: 'browser', name: id, addedAt: at(-60), ...extra });
const limited = (min: number) => ({ limit: { at: at(-1), until: at(min), known: true } });

describe('accountsOf', () => {
  it('should give this PC sign-in alone when nothing was saved', () => {
    expect(accountsOf(undefined, 'claude')).toEqual([pcAccount('claude')]);
    expect(accountsOf({ claude: [account('claude-0123456789ab')] }, 'codex')).toEqual([pcAccount('codex')]);
  });

  it('should keep the saved order, also an empty list', () => {
    const list = [account('codex-0123456789ab'), pcAccount('codex')];
    expect(accountsOf({ codex: list }, 'codex')).toBe(list);
    expect(accountsOf({ codex: [] }, 'codex')).toEqual([]);
  });
});

describe('pickAccount', () => {
  const a = account('codex-aaaaaaaaaaaa');
  const b = account('codex-bbbbbbbbbbbb');
  const c = account('codex-cccccccccccc');

  it('should take the first account in the user order', () => {
    expect(pickAccount([{ account: a }, { account: b }], { now: NOW })?.id).toBe(a.id);
  });

  it('should skip an account at its limit until its reset, then use it again', () => {
    const list: AccountCandidate[] = [{ account: { ...a, ...limited(30) } }, { account: b }];
    expect(pickAccount(list, { now: NOW })?.id).toBe(b.id);
    expect(pickAccount(list, { now: NOW + 31 * 60_000 })?.id).toBe(a.id);
  });

  it('should skip signed-out accounts but try ones not checked yet', () => {
    expect(pickAccount([{ account: a, ready: false }, { account: b }], { now: NOW })?.id).toBe(b.id);
    expect(pickAccount([{ account: a, ready: undefined }], { now: NOW })?.id).toBe(a.id);
  });

  it('should skip accounts already tried', () => {
    expect(pickAccount([{ account: a }, { account: b }, { account: c }], { now: NOW, skip: [a.id, b.id] })?.id).toBe(c.id);
  });

  it('should skip an account that cannot run the model, and never for the default model', () => {
    const list: AccountCandidate[] = [{ account: a, models: ['gpt-6.2-sol'] }, { account: b, models: ['gpt-6.2-sol', 'gpt-6.2-mini'] }];
    expect(pickAccount(list, { now: NOW, model: 'gpt-6.2-mini' })?.id).toBe(b.id);
    expect(pickAccount(list, { now: NOW, model: '' })?.id).toBe(a.id);
    // Unknown models (Claude Code says none): every account may run it.
    expect(pickAccount([{ account: c }], { now: NOW, model: 'claude-opus-5-5' })?.id).toBe(c.id);
  });

  it('should give nothing when every account is at its limit', () => {
    expect(pickAccount([{ account: { ...a, ...limited(30) } }, { account: { ...b, ...limited(10) } }], { now: NOW })).toBeUndefined();
  });
});

describe('pickAccount with a strategy', () => {
  const a = account('codex-aaaaaaaaaaaa');
  const b = account('codex-bbbbbbbbbbbb');
  const c = account('codex-cccccccccccc');
  const all: AccountCandidate[] = [{ account: a }, { account: b }, { account: c }];

  it('should keep to the user order when the strategy is in order, whatever was used last', () => {
    expect(pickAccount(all, { now: NOW, strategy: 'in-order', after: a.id })?.id).toBe(a.id);
  });

  it('should take turns: the next account after the last one used, round the list', () => {
    expect(pickAccount(all, { now: NOW, strategy: 'take-turns', after: a.id })?.id).toBe(b.id);
    expect(pickAccount(all, { now: NOW, strategy: 'take-turns', after: c.id })?.id).toBe(a.id);
    // Nothing used yet, or the last one was taken off the list: the first.
    expect(pickAccount(all, { now: NOW, strategy: 'take-turns' })?.id).toBe(a.id);
    expect(pickAccount(all, { now: NOW, strategy: 'take-turns', after: 'codex-dddddddddddd' })?.id).toBe(a.id);
  });

  it('should pass over an account at its limit when taking turns', () => {
    const list: AccountCandidate[] = [{ account: a }, { account: { ...b, ...limited(30) } }, { account: c }];
    expect(pickAccount(list, { now: NOW, strategy: 'take-turns', after: a.id })?.id).toBe(c.id);
  });

  it('should take the account with the most left, counting one not seen yet as unused, ties in the user order', () => {
    const used = new Map([[a.id, 80], [b.id, 15], [c.id, 40]]);
    expect(pickAccount(all, { now: NOW, strategy: 'most-room', used: (id) => used.get(id) })?.id).toBe(b.id);
    expect(pickAccount(all, { now: NOW, strategy: 'most-room', used: (id) => (id === a.id ? 5 : undefined) })?.id).toBe(b.id);
    expect(pickAccount(all, { now: NOW, strategy: 'most-room', used: () => 50 })?.id).toBe(a.id);
  });

  it('should never pick an account at its limit for having the most left', () => {
    const list: AccountCandidate[] = [{ account: { ...a, ...limited(30) } }, { account: b }];
    expect(pickAccount(list, { now: NOW, strategy: 'most-room', used: (id) => (id === a.id ? 0 : 90) })?.id).toBe(b.id);
  });
});

describe('usageNow and usedPercent', () => {
  const usage = [
    { what: '5-hour limit', usedPercent: 70, resetsAt: at(-5) },
    { what: 'Weekly limit', usedPercent: 35, resetsAt: at(3 * 24 * 60) },
  ];

  it('should count a window whose reset has passed as empty again', () => {
    expect(usageNow(usage, NOW)).toEqual([{ what: '5-hour limit', usedPercent: 0 }, usage[1]]);
    expect(usageNow(usage, NOW - 10 * 60_000)).toEqual(usage);
  });

  it('should give the tightest limit, or nothing when no use is known', () => {
    expect(usedPercent(usage, NOW - 10 * 60_000)).toBe(70);
    expect(usedPercent(usage, NOW)).toBe(35);
    expect(usedPercent(undefined, NOW)).toBeUndefined();
    expect(usedPercent([], NOW)).toBeUndefined();
  });
});

describe('nextReset and noAccountProblem', () => {
  const a = { ...account('codex-aaaaaaaaaaaa'), ...limited(30) };
  const b = { ...account('codex-bbbbbbbbbbbb'), ...limited(10) };

  it('should give the soonest reset of the accounts at their limit', () => {
    expect(nextReset([a, b, account('codex-cccccccccccc')], NOW)).toBe(at(10));
    expect(nextReset([account('codex-cccccccccccc')], NOW)).toBeUndefined();
  });

  it('should say when the first account is used again when every one is at its limit', () => {
    const text = noAccountProblem('codex', [{ account: a }, { account: b }], { now: NOW });
    expect(text).toMatch(/^Every Codex account is at its limit\. The first is used again at .+\. Add another account in Settings → Agent/);
  });

  it('should ask for a sign-in when no account is signed in', () => {
    expect(noAccountProblem('claude', [{ account: pcAccount('claude'), ready: false }], { now: NOW })).toBe(
      'No Claude Code account is signed in. Sign in or add an account in Settings → Agent.');
  });

  it('should name the model when no free account can run it', () => {
    expect(noAccountProblem('codex', [{ account: account('codex-cccccccccccc'), models: ['gpt-6.2-sol'] }], { now: NOW, model: 'gpt-6.2-mini' }))
      .toContain('can run gpt-6.2-mini');
  });

  it('should count those words as a setup problem, never as a bug in the app', () => {
    expect(isEnvironmentError(noAccountProblem('codex', [{ account: a }], { now: NOW }))).toBe(true);
    expect(isEnvironmentError("You've hit your 5-hour limit · resets 2:04pm (Asia/Kolkata)")).toBe(true);
    expect(isEnvironmentError("The app says You've hit your daily upload limit when the quota is not used")).toBe(false);
  });
});

describe('resetTime', () => {
  // Built from local times, so the test reads the same in every time zone. 14 December 2026 is a Monday.
  const mondayMorning = new Date(2026, 11, 14, 9, 0).getTime();

  it('should give the time alone for a reset later the same day', () => {
    expect(resetTime(new Date(2026, 11, 14, 15, 10).toISOString(), mondayMorning, 'en-US')).toMatch(/^3:10\sPM$/);
  });

  it('should add the day for a reset on another day', () => {
    expect(resetTime(new Date(2026, 11, 15, 8, 5).toISOString(), mondayMorning, 'en-US')).toMatch(/^Tue 8:05\sAM$/);
  });
});
