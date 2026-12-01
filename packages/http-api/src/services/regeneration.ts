import type { RegenerationDiff, TestCase, TestCaseRegeneration } from '@mobpilot/shared';

export const inRegenerationScope = (r: Pick<TestCaseRegeneration, 'module'>, c: TestCase): boolean => !r.module || c.module === r.module;

const byCode = (a: TestCase, b: TestCase): number => a.code.localeCompare(b.code, undefined, { numeric: true });

/**
 * What a regeneration did, comparing the copy taken at the start with the cases now.
 * "Added" means created by the regeneration's own agent session, so a case the user added by
 * hand in the meantime is neither listed nor removed by a restore. "Deleted" is every old case
 * that is gone (all of them, as they are deleted when the regeneration starts).
 */
export function diffRegeneration(r: TestCaseRegeneration, current: TestCase[]): RegenerationDiff {
  const now = new Set(current.map((c) => c.id));
  const before = new Set(r.snapshot.map((c) => c.id));
  return {
    added: current.filter((c) => !before.has(c.id) && c.sessionId === r.sessionId).sort(byCode),
    deleted: r.snapshot.filter((c) => !now.has(c.id)).sort(byCode),
  };
}

/** The opening request for the agent: what was deleted, what to write, and what the user said changed. */
export function regenerationGoal(snapshot: TestCase[], module: string | undefined, instructions: string | undefined): string {
  const n = snapshot.length;
  const cases = `${n} test case${n === 1 ? '' : 's'}`;
  return [
    module
      ? `Regenerate the test cases of module ${module}. Its ${cases} were deleted: write a complete new set for module ${module} only. Leave other modules alone.`
      : `Regenerate all test cases. The ${cases} were deleted: write a complete new set for the whole project.`,
    instructions?.trim() ? `\nWhat changed:\n${instructions.trim()}` : '',
  ].join('\n').trim();
}
