import { keys } from '../../lib/data';
import { invalidate } from '../../lib/query';

/** Everything a regeneration or a clean-up of the test cases changes. */
export const refreshRegeneration = (pid: string): void => {
  invalidate(keys.regeneration(pid)); invalidate(keys.testCases(pid)); invalidate(keys.summary(pid)); invalidate(keys.sessions(pid));
};
