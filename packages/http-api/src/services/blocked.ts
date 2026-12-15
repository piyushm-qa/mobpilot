import { BLOCKED_REASON_LABEL, type BlockedReason, type TestCaseStatus } from '@mobpilot/shared';

/** Cases each session blocked one after the other, for a reason that can be put right. In memory: a restart starts over. */
const streaks = new Map<string, { code: string; reason: BlockedReason }[]>();

const STOP_AFTER = 3;

/**
 * What to tell the agent after it recorded a result: that a case it called failed is blocked (the error was its own
 * setup), and after three blocked cases in a row, to put the cause right instead of blocking the rest.
 */
export function blockedNotice(sessionId: string | undefined, r: { code: string; status?: TestCaseStatus; reason?: BlockedReason }, setup = false): string | undefined {
  const out: string[] = [];
  if (setup) out.push('Saved as blocked, not failed: what you saw is a problem of the test setup, not of the app. If the app itself is at fault, say what the app showed and record it again.');
  if (sessionId && r.status) {
    // A reported bug in the way, or a feature this build lacks, is not something the agent can put right.
    if (r.status === 'blocked' && r.reason && r.reason !== 'bug' && r.reason !== 'not-in-build') {
      const list = [...(streaks.get(sessionId) ?? []).filter((x) => x.code !== r.code), { code: r.code, reason: r.reason }];
      streaks.set(sessionId, list);
      if (list.length >= STOP_AFTER) {
        const reasons = [...new Set(list.map((x) => BLOCKED_REASON_LABEL[x.reason].toLowerCase()))].join(', ');
        out.push(`${list.length} cases blocked in a row (${reasons}). Stop here: find the cause and put it right, or ask the user for what is missing with ask_user, then run these again: ${list.map((x) => x.code).join(', ')}. Do not block the rest for the same reason; cases you have not tried stay pending.`);
      }
    } else if (r.status !== 'blocked') streaks.delete(sessionId);
  }
  return out.length ? out.join('\n') : undefined;
}
