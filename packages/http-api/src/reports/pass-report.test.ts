import { describe, expect, it } from 'vitest';
import type { Artifact, Bug, PassCaseResult, PassItem, Project, Run, Script, TestPass } from '@mobpilot/shared';
import { renderPassReportHtml, type PassReportData } from './pass-report';

const project: Project = {
  id: 'prj_1', name: 'FarmerProsperity', platform: 'android', appPackage: 'com.farm.app', env: 'Dev', module: 'GEN',
  description: '', agentInstructions: '', createdAt: '2026-11-17T10:00:00Z', updatedAt: '2026-11-17T10:00:00Z',
};

const pass = (over: Partial<TestPass> = {}): TestPass => ({
  id: 'pass_1', projectId: 'prj_1', sessionId: 'ses_1', kind: 'regression', scope: { retestBugs: true, runScripts: true },
  bugIds: [], scriptIds: [], counts: { total: 0, passed: 0, failed: 0, blocked: 0, notRun: 0, regressions: 0, excluded: 0 },
  environment: 'Pixel 8 · Android 15 · com.farm.app · Dev', createdAt: '2026-12-07T09:00:00Z', updatedAt: '2026-12-07T09:00:00Z', ...over,
});

const item = (code: string, over: Partial<PassItem> = {}): PassItem => ({
  code, title: `Case ${code}`, module: 'AUTH', priority: 'High', platform: 'app', baseline: 'pending', ...over,
});
const result = (code: string, status: PassCaseResult['status'], over: Partial<PassCaseResult> = {}): [string, PassCaseResult] =>
  [code, { code, status, at: '2026-12-07T09:30:00Z', source: 'agent', ...over }];

const bug = (over: Partial<Bug>): Bug => ({
  id: 'bug_x', projectId: 'prj_1', title: '[Home] Label truncated', severity: 'Low', priority: 'Low', steps: ['Open the app'],
  expected: 'Full label', actual: 'Truncated', environment: 'Pixel', attachments: [], status: 'open',
  createdAt: '2026-11-17T10:45:00Z', updatedAt: '2026-11-17T10:45:00Z', ...over,
} as Bug);

const data = (over: Partial<PassReportData>): PassReportData => ({
  project, pass: pass(), state: 'finished', items: [], results: new Map(), bugs: [], runs: new Map<string, Run>(),
  scripts: new Map<string, Script>(), artifacts: new Map<string, Artifact>(), generatedAt: new Date('2026-12-07T12:00:00Z'), ...over,
});

describe('pass report', () => {
  it('lists what was never reached as not run, never as passed, and says the pass did not finish', async () => {
    const html = await renderPassReportHtml(data({
      state: 'stopped',
      items: [item('TC_AUTH_001'), item('TC_AUTH_002'), item('TC_AUTH_003')],
      results: new Map([result('TC_AUTH_001', 'passed')]),
    }), async () => undefined);
    expect(html).toContain('Stopped before the end');
    expect(html).toContain('2 cases were not run');
    const notRun = html.slice(html.indexOf('<h2>Not run</h2>'), html.indexOf('<h2>Passed</h2>'));
    expect(notRun).toContain('TC_AUTH_002, TC_AUTH_003');
    const passed = html.slice(html.indexOf('<h2>Passed</h2>'));
    expect(passed).toContain('TC_AUTH_001');
    expect(passed).not.toContain('TC_AUTH_002');
  });

  it('calls out regressions apart from other failures, and lists left-out cases by reason', async () => {
    const html = await renderPassReportHtml(data({
      items: [
        item('TC_AUTH_001', { baseline: 'passed' }), item('TC_AUTH_002', { baseline: 'failed' }),
        item('TC_PAY_001', { module: 'PAY', excluded: 'Needs a device: start the pass with a device' }),
      ],
      results: new Map([result('TC_AUTH_001', 'failed', { actual: 'Login button does nothing' }), result('TC_AUTH_002', 'failed', { source: 'script' })]),
    }), async () => undefined);
    const regressions = html.slice(html.indexOf('<h2>Regressions</h2>'), html.indexOf('<h2>Other failed cases</h2>'));
    expect(regressions).toContain('TC_AUTH_001');
    expect(regressions).toContain('Login button does nothing');
    expect(regressions).not.toContain('TC_AUTH_002');
    expect(html.slice(html.indexOf('<h2>Other failed cases</h2>'))).toContain('TC_AUTH_002');
    expect(html).toContain('<h3>Needs a device: start the pass with a device</h3>');
    expect(html).toContain('<b>PAY</b> (1): TC_PAY_001');
  });

  it('reports each retested bug with its outcome and the screenshot taken when it was recorded', async () => {
    const fixed = bug({
      id: 'bug_1', title: '[Login] OTP accepted after expiry', status: 'closed', createdAt: '2026-11-01T00:00:00Z',
      retests: [{ id: 'rt_1', sessionId: 'ses_1', passId: 'pass_1', result: 'fixed', note: 'Expired OTP is refused', attempts: 2, environment: 'Pixel', attachments: ['art_1'], at: '2026-12-07T09:10:00Z' }],
    });
    const untouched = bug({ id: 'bug_2', title: '[Home] Banner overlaps', createdAt: '2026-11-02T00:00:00Z' });
    const found = bug({ id: 'bug_3', title: '[Cart] Total wrong', sessionId: 'ses_1', createdAt: '2026-12-07T09:20:00Z' });
    const shot: Artifact = { id: 'art_1', projectId: 'prj_1', kind: 'screenshot', file: 'a.png', mime: 'image/png', label: 'Retest', createdAt: '' };
    const html = await renderPassReportHtml(data({
      pass: pass({ kind: 'retest', bugIds: ['bug_1', 'bug_2'] }), state: 'stopped', bugs: [fixed, untouched, found], artifacts: new Map([['art_1', shot]]),
    }), async (a) => `data:image/png;base64,${a.id}`);
    expect(html).toContain('Bug retest report');
    expect(html).toContain('Expired OTP is refused');
    expect(html).toContain('checked 2 times');
    expect(html).toContain('base64,art_1');
    expect(html).toContain('BUG-001 · Fixed');
    // Not reached: stated, not hidden.
    expect(html).toContain('The pass ended before this bug');
    expect(html).toContain('1 bug was not retested');
    // A new bug found by the pass's session.
    const fresh = html.slice(html.indexOf('<h2>New bugs found in this pass</h2>'));
    expect(fresh).toContain('[Cart] Total wrong');
    expect(fresh).toContain('BUG-003');
  });

  it('escapes text from the app under test and masks secrets', async () => {
    const html = await renderPassReportHtml(data({
      pass: pass({ notes: 'Build 2.3.1; password=Hunter2!' }),
      items: [item('TC_AUTH_001', { title: '<img src=x onerror=alert(1)>' })],
      results: new Map([result('TC_AUTH_001', 'blocked', { actual: '<script>alert(1)</script> OTP 123456' })]),
    }), async () => undefined);
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;img src=x');
    expect(html).not.toContain('Hunter2');
    expect(html).not.toContain('123456');
    expect(html).toContain("default-src 'none'");
  });
});
