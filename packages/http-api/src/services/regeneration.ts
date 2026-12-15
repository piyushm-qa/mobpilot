import { invalidatesResult, type RegenerationDiff, type TestCase, type TestCaseRegeneration } from '@mobpilot/shared';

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
  const before = new Map(r.snapshot.map((c) => [c.id, c]));
  return {
    added: current.filter((c) => !before.has(c.id) && c.sessionId === r.sessionId).sort(byCode),
    deleted: r.snapshot.filter((c) => !now.has(c.id)).sort(byCode),
    ...(r.kind === 'cleanup' ? {
      changed: current.filter((c) => { const was = before.get(c.id); return !!was && (c.title !== was.title || invalidatesResult(was, c)); }).sort(byCode),
    } : {}),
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

/** The opening request of a clean-up: how many cases there are per module, and what the user wants. */
export function cleanupGoal(cases: TestCase[], instructions: string | undefined): string {
  const modules = new Map<string, number>();
  for (const c of cases) modules.set(c.module, (modules.get(c.module) ?? 0) + 1);
  return [
    `Clean up the ${cases.length} test case${cases.length === 1 ? '' : 's'} of this project: ${[...modules].sort(([a], [b]) => a.localeCompare(b)).map(([m, n]) => `${m} ${n}`).join(', ')}.`,
    instructions?.trim() ? `\nFocus / notes:\n${instructions.trim()}` : '',
  ].join('\n').trim();
}
