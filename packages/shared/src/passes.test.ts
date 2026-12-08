import { describe, expect, it } from 'vitest';
import {
  countPassCases, lastRetest, latestPassResults, minRetestAttempts, orderPassCases, passBugCounts, passCaseOpen, passModules,
  passRetest, passScriptCounts, reopenStatus, type BugRetest, type PassCaseResult, type PassItem,
} from './index';

const item = (code: string, module: string, baseline: PassItem['baseline'] = 'pending', excluded?: string): PassItem =>
  ({ code, title: code, module, priority: 'High', platform: 'web', baseline, ...(excluded ? { excluded } : {}) });
const result = (code: string, status: PassCaseResult['status'], source: PassCaseResult['source'] = 'agent'): PassCaseResult =>
  ({ code, status, source, at: '2026-12-07T10:00:00.000Z' });
const retest = (passId: string, result: BugRetest['result'], sessionId = 'ses_p'): BugRetest =>
  ({ id: `rt_${passId}_${result}`, sessionId, passId, result, note: '', attempts: 2, environment: '', attachments: [], at: '2026-12-07T10:00:00.000Z' });

describe('regression pass helpers', () => {
  it('orders the cases in scope Critical first, then by module, then by code (numbers in order)', () => {
    const cases = [
      { code: 'TC_B_010', module: 'B', priority: 'Low' as const },
      { code: 'TC_A_010', module: 'A', priority: 'Critical' as const },
      { code: 'TC_A_002', module: 'A', priority: 'Critical' as const },
      { code: 'TC_B_001', module: 'B', priority: 'Critical' as const },
      { code: 'TC_C_001', module: 'C', priority: 'High' as const },
    ];
    expect(orderPassCases(cases, {}).map((c) => c.code)).toEqual(['TC_A_002', 'TC_A_010', 'TC_B_001', 'TC_C_001', 'TC_B_010']);
    expect(orderPassCases(cases, { modules: ['B'], priorities: ['Critical', 'Low'] }).map((c) => c.code)).toEqual(['TC_B_001', 'TC_B_010']);
  });

  it('counts the newest result of each case, regressions, not run and excluded cases', () => {
    const items = [item('TC_1', 'A', 'passed'), item('TC_2', 'A', 'failed'), item('TC_3', 'B', 'passed'), item('TC_4', 'B'), item('TC_5', 'B', 'pending', 'Needs a device')];
    // TC_1: the script failed it, then the agent passed it by hand: the newest result counts.
    const results = latestPassResults([result('TC_1', 'failed', 'script'), result('TC_1', 'passed'), result('TC_2', 'failed'), result('TC_3', 'failed'), result('TC_5', 'passed')]);
    expect(countPassCases(items, results)).toEqual({ total: 4, passed: 1, failed: 2, blocked: 0, notRun: 1, regressions: 1, excluded: 1 });
    expect(passModules(items, results)).toEqual([
      { module: 'A', total: 2, passed: 1, failed: 1, blocked: 0, notRun: 0 },
      { module: 'B', total: 2, passed: 0, failed: 1, blocked: 0, notRun: 1 },
    ]);
  });

  it('hands a case its script failed back to the agent, and nothing the agent recorded', () => {
    expect(passCaseOpen(undefined)).toBe(true);
    expect(passCaseOpen(result('TC_1', 'failed', 'script'))).toBe(true);
    expect(passCaseOpen(result('TC_1', 'blocked', 'script'))).toBe(true);
    expect(passCaseOpen(result('TC_1', 'passed', 'script'))).toBe(false);
    expect(passCaseOpen(result('TC_1', 'failed'))).toBe(false);
    expect(passCaseOpen(result('TC_1', 'blocked'))).toBe(false);
  });

  it('reads bug outcomes from the retests of this pass only, and counts the bugs its session reported', () => {
    const pass = { id: 'pass_1', sessionId: 'ses_p', bugIds: ['b1', 'b2', 'b3', 'b4'] };
    const bugs = [
      { id: 'b1', retests: [retest('pass_0', 'still-failing', 'ses_old'), retest('pass_1', 'fixed')] },
      { id: 'b2', retests: [retest('pass_1', 'fixed'), retest('pass_1', 'still-failing')] },
      { id: 'b3', retests: [retest('pass_0', 'fixed', 'ses_old')] },
      { id: 'b4' },
      { id: 'b9', sessionId: 'ses_p' },
    ];
    expect(passBugCounts(pass, bugs)).toEqual({ total: 4, fixed: 1, stillFailing: 1, blocked: 0, notRetested: 2, reported: 1 });
    expect(passRetest(bugs[1]!, pass)?.result).toBe('still-failing');
    expect(lastRetest(bugs[2]!)?.passId).toBe('pass_0');
  });

  it('counts each script once, by its latest run in this session', () => {
    const pass = { sessionId: 'ses_p', scriptIds: ['s1', 's2', 's3'] };
    const runs = [
      { scriptId: 's1', sessionId: 'ses_p', status: 'failed' as const, startedAt: '2026-12-07T10:00:00Z' },
      { scriptId: 's1', sessionId: 'ses_p', status: 'passed' as const, startedAt: '2026-12-07T11:00:00Z' },
      { scriptId: 's2', sessionId: 'ses_other', status: 'passed' as const, startedAt: '2026-12-07T11:00:00Z' },
      { scriptId: 's3', sessionId: 'ses_p', status: 'running' as const, startedAt: '2026-12-07T11:00:00Z' },
    ];
    expect(passScriptCounts(pass, runs)).toEqual({ total: 3, run: 1, passed: 1, failed: 0 });
  });
});

describe('bug retest rules', () => {
  it('needs more clean attempts for a bug that did not happen every time', () => {
    expect(minRetestAttempts({})).toBe(2);
    expect(minRetestAttempts({ reproducibility: 'Always' })).toBe(2);
    expect(minRetestAttempts({ reproducibility: 'Once' })).toBe(3);
    expect(minRetestAttempts({ reproducibility: 'Intermittent' })).toBe(5);
  });

  it('reopens a bug that still has its Jira or ClickUp ticket as filed', () => {
    expect(reopenStatus({})).toBe('open');
    expect(reopenStatus({ external: { system: 'jira', id: 'QA-1', url: 'https://x.atlassian.net/browse/QA-1' } })).toBe('filed');
  });
});
