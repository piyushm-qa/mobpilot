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

describe('security-tester skill', () => {
  it('ships with MobPilot and builds on security-audit in guidance mode only', async () => {
    const { SKILLS } = await import('./skills');
    const s = SKILLS.find((k) => k.name === 'security-tester')!;
    expect(s.body).toContain('Load the **security-audit** skill and use it in **guidance mode only**');
    expect(s.body).toContain('Evidence before a bug');
    expect(WORKSPACE_CLAUDE_MD).toContain('locator-healer, security-tester');
  });
});
