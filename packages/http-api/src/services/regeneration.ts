import { changedTestCaseFields, type RegenerationDiff, type TestCase, type TestCaseRegeneration } from '@mobpilot/shared';

export const inRegenerationScope = (r: Pick<TestCaseRegeneration, 'module'>, c: TestCase): boolean => !r.module || c.module === r.module;

const byCode = (a: TestCase, b: TestCase): number => a.code.localeCompare(b.code, undefined, { numeric: true });

/**
 * What a regeneration changed, comparing the copy taken at the start with the cases now.
 * "Added" means created by the regeneration's own agent session, so a case the user added by
 * hand in the meantime is neither listed nor removed by a restore.
 */
export function diffRegeneration(r: TestCaseRegeneration, current: TestCase[]): RegenerationDiff {
  const nowById = new Map(current.map((c) => [c.id, c]));
  const nowByCode = new Map(current.map((c) => [c.code, c]));
  const before = new Set(r.snapshot.map((c) => c.id));
  const diff: RegenerationDiff = {
    added: current.filter((c) => !before.has(c.id) && c.sessionId === r.sessionId).sort(byCode),
    updated: [], removed: [], obsolete: [], unchanged: 0,
  };
  for (const old of [...r.snapshot].sort(byCode)) {
    const cur = nowById.get(old.id);
    if (!cur) { diff.removed.push(old); continue; }
    const fields = changedTestCaseFields(old, cur);
    if (fields.length) diff.updated.push({ before: old, after: cur, fields });
    else diff.unchanged += 1;
  }
  for (const o of r.obsolete) {
    const tc = nowByCode.get(o.code);
    if (tc) diff.obsolete.push({ testCase: tc, reason: o.reason });
  }
  return diff;
}

/** The opening request for the agent: what to regenerate and what the user said changed. */
export function regenerationGoal(snapshot: TestCase[], module: string | undefined, instructions: string | undefined): string {
  const codes = [...snapshot].sort(byCode).map((c) => c.code);
  const list = codes.length > 40 ? `${codes.slice(0, 40).join(', ')} … and ${codes.length - 40} more` : codes.join(', ');
  return [
    module
      ? `Regenerate the test cases of module ${module} (${codes.length}: ${list}). Leave other modules alone.`
      : `Regenerate all ${codes.length} test cases (${list}).`,
    instructions?.trim() ? `\nWhat changed:\n${instructions.trim()}` : '',
  ].join('\n').trim();
}
