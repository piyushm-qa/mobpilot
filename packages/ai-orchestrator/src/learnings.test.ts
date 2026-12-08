import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { QA_LEARNINGS } from './learnings';
import { WORKSPACE_CLAUDE_MD } from './skills';

describe('QA learnings', () => {
  it('match docs/QA_LEARNINGS.md row for row', async () => {
    const doc = await readFile(join(__dirname, '../../../docs/QA_LEARNINGS.md'), 'utf8');
    const rows = doc.split(/\r?\n/).filter((l) => /^\| L\d{3} \|/.test(l))
      .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
      .map(([id, added, area, rule]) => ({ id, added, area, rule }));
    expect(rows).toEqual(QA_LEARNINGS.map(({ id, added, area, rule }) => ({ id, added, area, rule })));
  });

  it('have unique, ordered ids and reach every agent session through CLAUDE.md', () => {
    expect(QA_LEARNINGS.map((l) => l.id)).toEqual(QA_LEARNINGS.map((_, i) => `L${String(i + 1).padStart(3, '0')}`));
    for (const l of QA_LEARNINGS) expect(WORKSPACE_CLAUDE_MD).toContain(`(${l.id}): ${l.rule}`);
    expect(WORKSPACE_CLAUDE_MD).toContain('## Lessons from the QA team (always apply)');
  });
});

describe('rate limits', () => {
  it('tell the agent to block the case on a 429 and still report how the app behaves', async () => {
    const { SKILLS } = await import('./skills');
    const body = (name: string) => SKILLS.find((k) => k.name === name)!.body;
    expect(body('mobpilot-qa-workflow')).toContain('### Rate limits');
    expect(body('mobpilot-qa-workflow')).toContain('Rate limited (429)');
    expect(body('mobpilot-qa-workflow')).toContain('mcp__mobpilot__get_logs');
    expect(body('test-case-writer')).toContain('a server rate limit (429)');
    expect(body('bug-reporter')).toContain('is a real bug');
  });
});

describe('retest-and-regression section', () => {
  it('sets the retest bar (attempts, evidence, blocked is never fixed) and the regression queue order', async () => {
    const { SKILLS, mobpilotGuide } = await import('./skills');
    const s = SKILLS.find((k) => k.name === 'retest-and-regression')!;
    expect(s.description).toBe('when retesting bugs or running a regression pass');
    expect(s.body).toContain('(Always 2, Once 3, Intermittent 5)');
    expect(s.body).toContain('**while the screen shows it**');
    expect(s.body).toContain('Never record "fixed" for a retest you could not complete.');
    expect(s.body).toContain('is never reported again');
    expect(s.body).toContain('open bugs first, then one automation script at a\ntime, then the test cases (Critical first)');
    expect(s.body).toContain('"Regression: passed before this pass"');
    expect(s.body).toContain('Do not mark the remaining cases blocked.');
    expect(mobpilotGuide()).toContain('<!-- section: retest-and-regression -->');
    expect(WORKSPACE_CLAUDE_MD).toContain('security-tester, retest-and-regression');
  });

  it('opens retest and regression sessions with their own brief', async () => {
    const { buildRunPrompt } = await import('./prompt');
    const project = { id: 'p', name: 'Shop', platform: 'web', startUrl: 'https://shop.test', env: 'UAT', module: 'GEN', agentInstructions: '' } as unknown as Parameters<typeof buildRunPrompt>[0]['project'];
    const retest = buildRunPrompt({ project, docs: [], mode: 'retest', goal: 'Retest these bugs' });
    expect(retest).toContain('**Mode:** RETEST BUGS.');
    expect(retest).toContain('retest-and-regression section');
    expect(retest).toContain('Retest only these bugs');
    const regression = buildRunPrompt({ project, docs: [], mode: 'regression', goal: '' });
    expect(regression).toContain('**Mode:** REGRESSION PASS.');
    expect(regression).toContain('next_regression_batch');
    expect(regression).toContain('Do not explore or write new test cases.');
  });
});

describe('security-tester section', () => {
  it('ships with MobPilot and builds on the playbook Security section', async () => {
    const { SKILLS } = await import('./skills');
    const s = SKILLS.find((k) => k.name === 'security-tester')!;
    expect(s.body).toContain('Read the **Security** section of the QA playbook');
    expect(s.body).toContain('Evidence before a bug');
    expect(WORKSPACE_CLAUDE_MD).toContain('locator-healer, security-tester');
  });
});
