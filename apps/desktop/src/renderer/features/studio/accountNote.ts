import { resetTime, type AgentEvent } from '@mobpilot/shared';

type AccountEvent = Extract<AgentEvent, { kind: 'account' }>;

/** The name the server gives an account that was taken off the list. */
const REMOVED = 'A removed account';

/**
 * What a conversation says when its account could not go on: "Personal reached its 5-hour limit (resets 3:10 pm).
 * Carrying on with Work." Without `to`, no other account was free, and it says when the first one is.
 */
export function accountNote(e: Pick<AccountEvent, 'from' | 'to' | 'why' | 'resetsAt' | 'what'>, now = Date.now()): string {
  const from = e.from && e.from !== REMOVED ? e.from : undefined;
  const at = e.resetsAt ? resetTime(e.resetsAt, now) : undefined;
  const ended = e.why === 'removed' ? (from ? `${from} was taken off the list` : 'Its account was taken off the list')
    : e.why === 'signed-out' ? `${from ?? 'Its account'} is signed out`
      : e.what === 'credit balance' ? `${from ?? 'Its account'} ran out of credit`
        : `${from ?? 'Its account'} reached its ${e.what ?? 'limit'}`;
  if (e.to) return `${ended}${e.why === 'limit' && at ? ` (resets ${at})` : ''}. Carrying on with ${e.to}.`;
  return `${ended}. No other account is free now${at ? `: the first is used again at ${at}` : ''}.`;
}
