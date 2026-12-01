import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRODUCT_EXPERIENCE_SKILL_TEXT } from './product-insights-skill';
import { buildRunPrompt } from './prompt';
import { SKILLS, mobpilotGuide } from './skills';

describe('Product insights skill', () => {
  it('matches docs/skills/product-experience-improvement.md (run scripts/sync-insights-skill.mjs after editing it)', async () => {
    const doc = (await readFile(join(__dirname, '../../../docs/skills/product-experience-improvement.md'), 'utf8')).replace(/\r\n/g, '\n');
    expect(PRODUCT_EXPERIENCE_SKILL_TEXT).toBe(doc.replace(/^---\n[\s\S]*?\n---\n+/, '').trimEnd());
  });

  it('is a section of the MobPilot guide, with how to save findings in MobPilot first', () => {
    const s = SKILLS.find((k) => k.name === 'product-insights')!;
    expect(s.body.indexOf('mcp__mobpilot__save_insights')).toBeLessThan(s.body.indexOf('# Product Experience & Feature Improvement Skill'));
    expect(s.body).toContain('## 12. Mandatory individual recommendation format');
    expect(mobpilotGuide()).toContain('<!-- section: product-insights -->');
  });

  it('starts a review session on the review, not on the QA workflow', () => {
    const prompt = buildRunPrompt({
      project: { id: 'p', name: 'Shop', platform: 'web', startUrl: 'https://s.example.com', env: 'Dev', module: 'GEN', description: '', agentInstructions: '', purpose: 'insights', createdAt: '', updatedAt: '' },
      docs: [], mode: 'insights', goal: 'Focus on search',
    });
    expect(prompt).toContain('PRODUCT INSIGHTS REVIEW. Read the product-insights section of the MobPilot guide first');
    expect(prompt).toContain('no test cases, scripts or bug reports');
    expect(prompt).toContain('Focus on search');
  });
});
