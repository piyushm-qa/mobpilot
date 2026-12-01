import { describe, expect, it } from 'vitest';
import { insightClassLabel, insightKindOf, isInsightsReview, nextInsightCode, sortInsights } from './index';

describe('Product insights helpers', () => {
  it('numbers each kind on its own', () => {
    const list = [{ code: 'IMP-001' }, { code: 'IMP-009' }, { code: 'BUG-C-002' }];
    expect(nextInsightCode('recommendation', list)).toBe('IMP-010');
    expect(nextInsightCode('defect', list)).toBe('BUG-C-003');
    expect(nextInsightCode('clarification', list)).toBe('CLAR-001');
    expect(insightKindOf('BUG-C-012')).toBe('defect');
    expect(insightKindOf('IMP-3')).toBe('recommendation');
    expect(insightKindOf('TC_LOGIN_001')).toBeUndefined();
  });

  it('orders the backlog by priority, then code, and labels categories in words', () => {
    const sorted = sortInsights([{ code: 'IMP-002', priority: 'P3' }, { code: 'IMP-010', priority: 'P1' }, { code: 'IMP-001' }, { code: 'IMP-003', priority: 'P1' }, { code: 'IMP-004', priority: 'Discovery' }]);
    expect(sorted.map((i) => i.code)).toEqual(['IMP-003', 'IMP-010', 'IMP-002', 'IMP-004', 'IMP-001']);
    expect(insightClassLabel('UX_IMPROVEMENT')).toBe('UX improvement');
    expect(insightClassLabel('TRUST_OR_RESILIENCE_IMPROVEMENT')).toBe('Trust / resilience improvement');
    expect(isInsightsReview({ purpose: 'insights' })).toBe(true);
    expect(isInsightsReview({})).toBe(false);
  });
});
