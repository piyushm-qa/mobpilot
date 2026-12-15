import { resetTime, type AccountTestView, type AccountView, type AgentAccountsView } from '@mobpilot/shared';
import { post } from '../../lib/api';
import { keys } from '../../lib/data';
import { invalidate, setQueryData } from '../../lib/query';
import { toast, type Tone } from '../../ui';

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "5-hour limit reached", "Out of credit". */
function limitReached(what: string | undefined): string {
  if (!what) return 'Limit reached';
  return what === 'credit balance' ? 'Out of credit' : `${cap(what)} reached`;
}

/** An account's status line and its dot: its plan, its limit, or why it can't run agents. Its use shows apart, as bars. */
export function accountStatus(a: AccountView, now = Date.now()): { tone: Tone; text: string } {
  switch (a.state) {
    case 'limited': {
      const what = limitReached(a.limit?.what);
      if (!a.limit) return { tone: 'warning', text: what };
      return { tone: 'warning', text: `${what}, ${a.limit.known ? 'used again' : 'tried again'} at ${resetTime(a.limit.until, now)}` };
    }
    case 'ready': {
      const label = a.kind === 'key' ? `${a.plan ?? 'Key'}${a.keyHint ? ` …${a.keyHint}` : ''}` : a.plan;
      return { tone: 'success', text: label || 'Ready' };
    }
    case 'signed-out': return { tone: 'warning', text: a.detail ?? 'Signed out' };
    case 'problem': return { tone: 'danger', text: a.detail ?? 'Could not be checked' };
    default: return { tone: 'neutral', text: 'Checking…' };
  }
}

/** What a test found, in a few words: the plan and how much of each limit is used. */
export function testSummary(a: AccountView): string {
  const usage = (a.usage ?? []).map((u) => `${u.what} ${Math.round(u.usedPercent)}% used`);
  return [accountStatus(a).text, ...usage].join(' · ');
}

/**
 * "Test" (also right after an account is added): asks the program whether the account is signed in and how much of
 * its limits is used, shows the list as it is now and says what it found. Uses no model quota.
 */
export async function testAccount(id: string, o: { added?: string } = {}): Promise<AccountView | undefined> {
  try {
    const { account: a, accounts } = await post<AccountTestView>(`/agents/accounts/${id}/test`, {});
    setQueryData<AgentAccountsView>(keys.agentAccounts, () => accounts);
    invalidate(keys.agentModels);
    if (a.state === 'ready') toast('success', o.added ?? `${a.name} works`, testSummary(a));
    else if (a.state === 'limited') toast('warning', o.added ?? `${a.name} is at its limit`, testSummary(a));
    else toast(o.added ? 'warning' : 'error', o.added ? `${o.added}, but it doesn't work yet` : `${a.name} doesn't work`, accountStatus(a).text);
    return a;
  } catch (e) {
    toast.error(e, o.added ? `${o.added}, but it could not be tested` : 'Not tested');
    return undefined;
  }
}
