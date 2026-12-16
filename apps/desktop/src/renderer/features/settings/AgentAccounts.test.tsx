// @vitest-environment jsdom
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { resetTime, type AccountView, type AgentAccountsView, type AgentHarness, type SignInView } from '@mobpilot/shared';

/**
 * What the server holds for the screen: the account lists (`GET /agents/accounts`) and the sign-in the dialog
 * follows (`GET /agents/accounts/sign-in/:id`). `changed()` draws the screen again, as a fetch would.
 */
const server = {
  view: undefined as AgentAccountsView | undefined,
  error: undefined as unknown,
  signIn: {} as { data?: SignInView; error?: unknown },
};
let version = 0;
const listeners = new Set<() => void>();
const changed = (): void => { version++; listeners.forEach((l) => l()); };
const watch = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const useServer = (): number => useSyncExternalStore(watch, () => version);
/** Each time the dialog asked to follow a sign-in: its id and how often. */
const follows: Array<[string | null, number | undefined]> = [];

vi.mock('../../lib/data', () => ({
  keys: { agentAccounts: 'agents/accounts', agentModels: 'agents/models', signIn: (id: string) => `agents/accounts/sign-in/${id}` },
  isOlderApi: (e: unknown) => (e as { status?: number } | undefined)?.status === 404,
  useAgentAccounts: () => { useServer(); return { data: server.view, error: server.error }; },
  useSignIn: (id: string | null, pollMs?: number) => { useServer(); follows.push([id, pollMs]); return id ? server.signIn : {}; },
}));
const answer = () => vi.fn(async (..._a: unknown[]): Promise<unknown> => undefined);
/** The server's routes, made again for each test (a reset mock would answer undefined, not a promise). */
const api = { post: answer(), put: answer(), patch: answer(), del: answer() };
vi.mock('../../lib/api', () => ({
  post: (...a: unknown[]) => api.post(...a), put: (...a: unknown[]) => api.put(...a),
  patch: (...a: unknown[]) => api.patch(...a), del: (...a: unknown[]) => api.del(...a), get: vi.fn(), subscribe: vi.fn(),
}));
const invalidate = vi.fn();
vi.mock('../../lib/query', () => ({
  invalidate: (k: string) => invalidate(k),
  // What a change answered is the list now.
  setQueryData: (key: string, next: (old: unknown) => unknown) => {
    if (key === 'agents/accounts') { server.view = next(server.view) as AgentAccountsView; changed(); }
  },
}));
// Toasts are checked by what they say; the confirmation dialog and the rest of the UI are the real ones.
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock('../../ui', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../ui')>()), toast }));

const { AgentAccounts, accountStatus } = await import('./AgentAccounts');
const { ConfirmHost } = await import('../../ui');

const NOW = Date.now();
const ADDED = new Date(NOW - 86_400_000).toISOString();
const inMinutes = (m: number): string => new Date(NOW + m * 60_000).toISOString();

const PC: AccountView = {
  id: 'codex-pc', harness: 'codex', kind: 'pc', name: "This PC's sign-in", addedAt: new Date(0).toISOString(),
  email: 'me@example.com', state: 'ready', plan: 'ChatGPT Plus', usage: [{ what: '5-hour limit', usedPercent: 42.4 }],
};
const WORK: AccountView = {
  id: 'codex-0123456789ab', harness: 'codex', kind: 'browser', method: 'chatgpt', name: 'Work', email: 'qa.lead@example.com',
  addedAt: ADDED, state: 'limited', plan: 'ChatGPT Pro', limit: { at: ADDED, until: inMinutes(120), known: true, what: '5-hour limit' },
};
const KEY: AccountView = {
  id: 'codex-abcdef012345', harness: 'codex', kind: 'key', method: 'api-key', name: 'Team key', keyHint: '4f2a', addedAt: ADDED,
  state: 'ready', plan: 'API key',
};
const view = (codex: AccountView[], claude: AccountView[] = []): AgentAccountsView => ({ codex, claude, signIns: [] });
/** What "Test" answers: the account, and the list. */
const tested = (account: AccountView) => ({ account, accounts: server.view ?? view([]) });
const { limit: _workLimit, ...WORK_FREE } = WORK;

let openExternal: Mock;
let writeText: Mock;
beforeEach(() => {
  server.view = view([PC, WORK, KEY]);
  server.error = undefined;
  server.signIn = {};
  follows.length = 0;
  Object.assign(api, { post: answer(), put: answer(), patch: answer(), del: answer() });
  openExternal = vi.fn(async () => undefined);
  writeText = vi.fn(async () => undefined);
  Object.assign(window, { mobpilot: { openExternal } });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const show = (harness: AgentHarness = 'codex') => render(<><AgentAccounts harness={harness} /><ConfirmHost /></>);
const section = (harness: AgentHarness = 'codex'): HTMLElement => screen.getByRole('region', { name: `${harness === 'codex' ? 'Codex' : 'Claude Code'} accounts` });
const rows = (): HTMLElement[] => within(within(section()).getByRole('list')).getAllByRole('listitem');
/** The accounts in the order shown, by the name each row's menu carries. */
const names = (): string[] => rows().map((r) => within(r).getByRole('button', { name: /: more$/ }).getAttribute('aria-label')!.replace(/: more$/, ''));
const row = (name: string): HTMLElement => rows().find((r) => within(r).queryByRole('button', { name: `${name}: more` }))!;
const menu = (name: string, item: string): void => {
  fireEvent.click(within(row(name)).getByRole('button', { name: `${name}: more` }));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};
const usePcButton = () => screen.queryByRole('button', { name: 'Use this PC’s sign-in' });

describe('Settings → Agent → Accounts: the list', () => {
  it('lists the accounts in the order agents use them, each with its email and what it can do now', () => {
    show();
    expect(names()).toEqual(["This PC's sign-in", 'Work', 'Team key']);
    expect(rows().map((r) => r.querySelector('span')?.textContent)).toEqual(['1', '2', '3']);
    const [pc, work, key] = rows() as [HTMLElement, HTMLElement, HTMLElement];
    expect(within(pc).getByText('me@example.com')).toBeTruthy();
    expect(within(pc).getByText('ChatGPT Plus')).toBeTruthy();
    expect(within(pc).getByRole('progressbar', { name: "This PC's sign-in: 5-hour limit, 42% used" }).getAttribute('aria-valuenow')).toBe('42');
    expect(within(work).getByText('qa.lead@example.com')).toBeTruthy();
    expect(within(work).getByText(`5-hour limit reached, used again at ${resetTime(WORK.limit!.until, Date.now())}`)).toBeTruthy();
    // A key shows its last 4 characters only.
    expect(within(key).getByText('API key …4f2a')).toBeTruthy();
    // Only an account at its limit offers to try it now.
    expect(within(work).getByRole('button', { name: 'Try now' })).toBeTruthy();
    expect(within(pc).queryByRole('button', { name: 'Try now' })).toBeNull();
    expect(within(key).queryByRole('button', { name: 'Try now' })).toBeNull();
    // This PC's sign-in is on the list, so it isn't offered again.
    expect(usePcButton()).toBeNull();
  });

  it('tries an account at its limit again on request, and shows the list the server answers with', async () => {
    const { limit: _limit, ...rest } = WORK;
    api.patch.mockResolvedValueOnce(view([PC, { ...rest, state: 'ready', usage: [{ what: '5-hour limit', usedPercent: 3 }] }, KEY]));
    show();
    fireEvent.click(within(row('Work')).getByRole('button', { name: 'Try now' }));
    await waitFor(() => expect(within(row('Work')).getByText('3% used')).toBeTruthy());
    expect(within(row('Work')).getByText('ChatGPT Pro')).toBeTruthy();
    expect(api.patch).toHaveBeenCalledWith('/agents/accounts/codex-0123456789ab', { clearLimit: true });
    expect(toast).toHaveBeenCalledWith('success', 'Agents use Work again');
    // Whether Codex can run agents depends on its accounts.
    expect(invalidate).toHaveBeenCalledWith('agents/models');
    expect(within(row('Work')).queryByRole('button', { name: 'Try now' })).toBeNull();
  });

  it("moves an account up or down the list; the first can't go up and the last can't go down", async () => {
    api.put.mockResolvedValueOnce(view([WORK, PC, KEY]));
    show();
    expect((within(row("This PC's sign-in")).getByRole('button', { name: "Move This PC's sign-in up" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(row('Team key')).getByRole('button', { name: 'Move Team key down' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(row('Work')).getByRole('button', { name: 'Move Work up' }));
    await waitFor(() => expect(names()).toEqual(['Work', "This PC's sign-in", 'Team key']));
    expect(api.put).toHaveBeenCalledWith('/agents/accounts/order', { harness: 'codex', ids: ['codex-0123456789ab', 'codex-pc', 'codex-abcdef012345'] });
  });

  it('says what Remove does and asks first; Cancel keeps the account', async () => {
    api.del.mockResolvedValueOnce(view([PC, KEY]));
    show();
    menu('Work', 'Remove');
    let dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Remove Work?');
    expect(dialog.textContent).toContain('MobPilot signs it out of Codex and deletes its sign-in. Its conversations stay, and carry on with another account.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.del).not.toHaveBeenCalled();
    expect(names()).toContain('Work');

    menu('Work', 'Remove');
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(names()).toEqual(["This PC's sign-in", 'Team key']));
    expect(api.del).toHaveBeenCalledWith('/agents/accounts/codex-0123456789ab');
    expect(toast).toHaveBeenCalledWith('success', 'Work removed');
  });

  it("says a key's removal deletes the key", async () => {
    show();
    menu('Team key', 'Remove');
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Codex deletes the key from this PC. Its conversations stay, and carry on with another account.');
    // A key has no browser sign-in to do again.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(row('Team key')).getByRole('button', { name: 'Team key: more' }));
    expect(screen.queryByRole('menuitem', { name: 'Sign in again' })).toBeNull();
  });

  it("takes this PC's sign-in off the list without signing the PC out, and puts it back", async () => {
    api.del.mockResolvedValueOnce(view([WORK, KEY]));
    api.post.mockResolvedValueOnce(view([WORK, KEY, PC]));
    show();
    fireEvent.click(within(row("This PC's sign-in")).getByRole('button', { name: "This PC's sign-in: more" }));
    // The PC's sign-in is the PC's own: MobPilot never signs in there.
    expect(screen.queryByRole('menuitem', { name: 'Sign in again' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Take off the list' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain("Take this PC's sign-in off the list?");
    expect(dialog.textContent).toContain('This PC stays signed in to Codex');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take off the list' }));
    await waitFor(() => expect(names()).toEqual(['Work', 'Team key']));
    expect(api.del).toHaveBeenCalledWith('/agents/accounts/codex-pc');

    fireEvent.click(usePcButton()!);
    await waitFor(() => expect(names()).toEqual(['Work', 'Team key', "This PC's sign-in"]));
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/pc', { harness: 'codex' });
  });

  it('renames an account; Escape keeps its name', async () => {
    api.patch.mockResolvedValueOnce(view([PC, { ...WORK, name: 'Work (Pro)' }, KEY]));
    show();
    menu('Work', 'Rename');
    let input = screen.getByRole('textbox', { name: 'New name for Work' });
    fireEvent.change(input, { target: { value: 'Something else' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'New name for Work' })).toBeNull();
    expect(names()).toContain('Work');
    expect(api.patch).not.toHaveBeenCalled();

    menu('Work', 'Rename');
    input = screen.getByRole('textbox', { name: 'New name for Work' });
    fireEvent.change(input, { target: { value: '  Work (Pro) ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(names()).toEqual(["This PC's sign-in", 'Work (Pro)', 'Team key']));
    expect(api.patch).toHaveBeenCalledWith('/agents/accounts/codex-0123456789ab', { name: 'Work (Pro)' });
  });

  it("says agents can't start when no account is on the list, and offers this PC's sign-in", () => {
    server.view = view([]);
    show();
    expect(within(section()).getByText(/^No Codex account is on the list, so Codex agents can.t start\./)).toBeTruthy();
    expect(usePcButton()).toBeTruthy();
  });

  it('takes no more than 10 accounts per program', () => {
    server.view = view(Array.from({ length: 10 }, (_, i) => ({ ...KEY, id: `codex-${String(i).padStart(12, '0')}`, name: `Key ${i + 1}` })));
    show();
    const add = within(section()).getByRole('button', { name: 'Add account' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.title).toBe('Codex has 10 accounts already');
  });

  it('asks for a restart when MobPilot still runs a server from before accounts', () => {
    server.view = undefined;
    server.error = Object.assign(new Error('Not found'), { status: 404 });
    show();
    expect(screen.getByText(/^Restart MobPilot to add Codex accounts/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add account' })).toBeNull();
  });
});

describe('Settings → Agent → Accounts: live, and how agents spread over them', () => {
  const STRATEGY = { codex: 'in-order', claude: 'in-order' } as const;

  it('shows each limit as a bar with when it resets, and how many agents work on the account now', () => {
    const resets = inMinutes(90);
    server.view = { ...view([
      { ...PC, running: 2, usageAt: new Date(NOW).toISOString(), usage: [{ what: '5-hour limit', usedPercent: 64.6, resetsAt: resets }, { what: 'Weekly limit', usedPercent: 10 }] },
      { ...KEY, running: 1 },
      { ...WORK, state: 'ready', usage: [{ what: '5-hour limit', usedPercent: 5 }], usageAt: new Date(NOW - 3 * 3_600_000).toISOString() },
    ]), strategy: STRATEGY };
    show();
    const pc = row("This PC's sign-in");
    expect(within(pc).getByText('65% used')).toBeTruthy();
    expect(within(pc).getByText(`Resets ${resetTime(resets, Date.now())}`)).toBeTruthy();
    // A limit without a reset time says none.
    expect(within(pc).getAllByText(/^Resets /)).toHaveLength(1);
    expect(within(pc).getByRole('progressbar', { name: "This PC's sign-in: Weekly limit, 10% used" })).toBeTruthy();
    expect(within(pc).getByText('2 agents working on it now')).toBeTruthy();
    expect(within(row('Team key')).getByText('1 agent working on it now')).toBeTruthy();
    // Fresh numbers need no time; old ones say when they were seen.
    expect(within(pc).queryByText(/^As of/)).toBeNull();
    const seen = within(row('Work')).getByText(/^As of .+$/);
    expect(seen.getAttribute('title')).toBe('It updates when an agent works on this account, or when you test it.');
    expect(within(row('Work')).queryByText(/working on it now/)).toBeNull();
  });

  it('lets the user choose how new agents spread over the accounts, and says what each way does', async () => {
    server.view = { ...view([PC, WORK, KEY]), strategy: STRATEGY };
    api.put.mockResolvedValueOnce({ ...view([PC, WORK, KEY]), strategy: { ...STRATEGY, codex: 'take-turns' } });
    show();
    const ways = within(section()).getByRole('group', { name: 'How Codex agents use the accounts' });
    expect(within(ways).getAllByRole('tab').map((t) => t.textContent)).toEqual(['In order', 'Take turns', 'Most left']);
    expect(within(ways).getByRole('tab', { name: 'In order' }).getAttribute('aria-selected')).toBe('true');
    expect(section().textContent).toContain('Agents use the first account that is free.');

    fireEvent.click(within(ways).getByRole('tab', { name: 'Take turns' }));
    expect(api.put).toHaveBeenCalledWith('/agents/accounts/strategy', { harness: 'codex', strategy: 'take-turns' });
    await waitFor(() => expect(within(ways).getByRole('tab', { name: 'Take turns' }).getAttribute('aria-selected')).toBe('true'));
    expect(section().textContent).toContain('Each new agent starts on the next account, so the accounts are used evenly. An agent stays on its account until that reaches its limit, then carries on with another.');
  });

  it('tests an account from its row: what it found, and the list as it is now', async () => {
    api.post
      .mockResolvedValueOnce(tested({ ...KEY, usage: [] }))
      .mockResolvedValueOnce(tested({ ...WORK_FREE, state: 'signed-out', detail: 'Work is signed out of ChatGPT. Sign in again.' }))
      .mockResolvedValueOnce(tested({ ...WORK }));
    show();
    fireEvent.click(within(row('Team key')).getByRole('button', { name: 'Test' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('success', 'Team key works', 'API key …4f2a'));
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/codex-abcdef012345/test', {});
    expect(invalidate).toHaveBeenCalledWith('agents/models');

    fireEvent.click(within(row('Work')).getByRole('button', { name: 'Test' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('error', "Work doesn't work", 'Work is signed out of ChatGPT. Sign in again.'));
    fireEvent.click(within(row('Work')).getByRole('button', { name: 'Test' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('warning', 'Work is at its limit', `5-hour limit reached, used again at ${resetTime(WORK.limit!.until, Date.now())}`));
  });

  it("says why a Claude plan's limits can't be shown", () => {
    server.view = view([], [{ ...PC, id: 'claude-pc', harness: 'claude', plan: 'Claude Max', usage: undefined, usageNote: 'Claude Code 2.1.300 can’t report plan limits by itself. Update it to 2.1.335 or later.' }]);
    show('claude');
    expect(within(section('claude')).getByText(/Update it to 2\.1\.335 or later\.$/)).toBeTruthy();
  });

  it('offers no choice with one account, nor from a MobPilot service that has none', () => {
    server.view = { ...view([PC]), strategy: STRATEGY };
    show();
    expect(within(section()).queryByRole('group', { name: 'How Codex agents use the accounts' })).toBeNull();
    cleanup();
    server.view = view([PC, WORK]);
    show();
    expect(within(section()).queryByRole('group', { name: 'How Codex agents use the accounts' })).toBeNull();
    expect(section().textContent).toContain('Agents use the first account that is free. When it reaches its limit, they carry on with the next.');
  });
});

describe('Settings → Agent → Add account: ChatGPT', () => {
  const STARTED: SignInView = { id: 'si_1', harness: 'codex', way: 'code', status: 'waiting', code: 'ABCD-1234', url: 'https://auth.openai.com/codex/device' };
  const openDialog = (): HTMLElement => {
    fireEvent.click(within(section()).getByRole('button', { name: 'Add account' }));
    return screen.getByRole('dialog');
  };
  const signedIn = (s: Partial<SignInView>): void => act(() => { server.signIn = { data: { ...STARTED, ...s } }; changed(); });

  it("shows ChatGPT's one-time code, opens its page, copies the code, and adds and tests the account once signed in", async () => {
    api.post.mockResolvedValueOnce(STARTED)
      .mockResolvedValueOnce(tested({ ...WORK_FREE, state: 'ready', usage: [{ what: '5-hour limit', usedPercent: 12 }, { what: 'Weekly limit', usedPercent: 3 }] }));
    show();
    const dialog = openDialog();
    expect(dialog.textContent).toContain('Add a Codex account');
    expect(within(dialog).getByRole('tab', { name: 'ChatGPT' }).getAttribute('aria-selected')).toBe('true');
    // Field adds "(optional)" by itself: said once.
    expect(within(dialog).getByText('Name').parentElement?.textContent).toBe('Name(optional)');
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Name/ }), { target: { value: ' Work ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Get a sign-in code' }));

    expect((await within(dialog).findByLabelText('Sign-in code')).textContent).toBe('ABCD-1234');
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/sign-in', { harness: 'codex', way: 'code', name: 'Work' });
    // While the user signs in, the dialog follows the sign-in every 1.5 s.
    expect(follows).toContainEqual(['si_1', 1500]);
    expect(dialog.textContent).toContain('Waiting for you to sign in');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open sign-in page' }));
    expect(openExternal).toHaveBeenCalledWith('https://auth.openai.com/codex/device');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy code' }));
    await within(dialog).findByRole('button', { name: 'Copied' });
    expect(writeText).toHaveBeenCalledWith('ABCD-1234');
    // Signing in on another computer or phone: the page and the code go there in one message.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy message to send' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(
      'To add this ChatGPT account to MobPilot, open https://auth.openai.com/codex/device in a browser, sign in to ChatGPT, and enter this code: ABCD-1234\nThe code lasts 15 minutes.'));

    signedIn({ status: 'done', accountId: 'codex-0123456789ab' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Tested at once: its limits show, and the message says what the test found. No quota is used.
    await waitFor(() => expect(toast).toHaveBeenCalledWith('success', 'Codex account added', 'ChatGPT Pro · 5-hour limit 12% used · Weekly limit 3% used'));
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/codex-0123456789ab/test', {});
    expect(invalidate).toHaveBeenCalledWith('agents/accounts');
    expect(invalidate).toHaveBeenCalledWith('agents/models');
    // A sign-in that finished is not given up.
    expect(api.del).not.toHaveBeenCalled();
  });

  it('gives up the sign-in when the dialog closes while waiting', async () => {
    api.post.mockResolvedValueOnce(STARTED);
    show();
    const dialog = openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Get a sign-in code' }));
    await within(dialog).findByLabelText('Sign-in code');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.del).toHaveBeenCalledWith('/agents/accounts/sign-in/si_1');
  });

  it("says why ChatGPT refused the code sign-in, and starts again", async () => {
    api.post.mockResolvedValueOnce(STARTED).mockResolvedValueOnce({ ...STARTED, id: 'si_2', code: 'WXYZ-9876' });
    show();
    const dialog = openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Get a sign-in code' }));
    await within(dialog).findByLabelText('Sign-in code');
    signedIn({ status: 'failed', error: 'ChatGPT turned the code sign-in down. Turn on code sign-in in ChatGPT’s security settings, or use a sign-in link.' });
    expect((await within(dialog).findByRole('alert')).textContent).toContain('ChatGPT turned the code sign-in down.');
    // Nothing is under way to give up any more: the footer says Close, not Cancel.
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start again' }));
    await waitFor(() => expect(within(dialog).getByLabelText('Sign-in code').textContent).toBe('WXYZ-9876'));
    expect(api.post).toHaveBeenLastCalledWith('/agents/accounts/sign-in', { harness: 'codex', way: 'code' });
  });

  it('treats a sign-in the server no longer knows as ended', async () => {
    api.post.mockResolvedValueOnce(STARTED);
    show();
    const dialog = openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Get a sign-in code' }));
    await within(dialog).findByLabelText('Sign-in code');
    act(() => { server.signIn = { error: Object.assign(new Error('That sign-in has ended. Start again.'), { status: 404 }) }; changed(); });
    expect((await within(dialog).findByRole('alert')).textContent).toContain('That sign-in has ended. Start again.');
    expect(within(dialog).getByRole('button', { name: 'Start again' })).toBeTruthy();
  });

  it('signs in with a link instead, and opens the page', async () => {
    const LINK: SignInView = { id: 'si_3', harness: 'codex', way: 'link', status: 'waiting', url: 'https://auth.openai.com/oauth/authorize?client_id=x' };
    api.post.mockResolvedValueOnce(LINK);
    show();
    const dialog = openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use a sign-in link instead' }));
    await within(dialog).findByText(/Sign in on ChatGPT.s page in your browser/);
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/sign-in', { harness: 'codex', way: 'link' });
    expect(openExternal).toHaveBeenCalledWith(LINK.url);
    expect(within(dialog).queryByLabelText('Sign-in code')).toBeNull();
  });

  it('signs a signed-out account in again, from its row', async () => {
    const OUT: AccountView = { ...WORK, state: 'signed-out', detail: 'Work is signed out of ChatGPT. Sign in again.' };
    delete OUT.limit;
    server.view = view([PC, OUT, KEY]);
    api.post.mockResolvedValueOnce(STARTED).mockResolvedValueOnce(tested({ ...WORK_FREE, state: 'ready' }));
    show();
    expect(within(row('Work')).getByText('Work is signed out of ChatGPT. Sign in again.')).toBeTruthy();
    fireEvent.click(within(row('Work')).getByRole('button', { name: 'Sign in again' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Sign in to Work again');
    // The same account: no name, and no switch to a key.
    expect(within(dialog).queryByRole('textbox', { name: /^Name/ })).toBeNull();
    expect(within(dialog).queryByRole('tab', { name: 'API key' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Get a sign-in code' }));
    await within(dialog).findByLabelText('Sign-in code');
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/sign-in', { harness: 'codex', way: 'code', accountId: 'codex-0123456789ab' });
    signedIn({ status: 'done', accountId: 'codex-0123456789ab' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(toast).toHaveBeenCalledWith('success', 'Work is signed in again', 'ChatGPT Pro'));
  });
});

describe('Settings → Agent → Add account: Claude', () => {
  const STARTED: SignInView = { id: 'si_c', harness: 'claude', way: 'console', status: 'waiting', takesCode: true, url: 'https://claude.ai/oauth/authorize?code=true' };

  it("signs in in the browser, takes the code the page shows, and says when the code isn't accepted", async () => {
    server.view = view([], [{ ...PC, id: 'claude-pc', harness: 'claude', plan: 'Claude Max', usage: [] }]);
    api.post
      .mockResolvedValueOnce(STARTED)
      .mockRejectedValueOnce(new Error("That code wasn't accepted. Copy it again from the page and paste it here."))
      .mockResolvedValueOnce({ ...STARTED })
      .mockResolvedValueOnce(tested({ ...PC, id: 'claude-0123456789ab', harness: 'claude', name: 'Claude Max', plan: 'Claude Max', email: undefined, usage: [{ what: 'Current session', usedPercent: 5 }] }));
    show('claude');
    fireEvent.click(within(section('claude')).getByRole('button', { name: 'Add account' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Add a Claude Code account');
    expect(within(dialog).getByRole('tab', { name: 'Claude' }).getAttribute('aria-selected')).toBe('true');
    const kind = within(dialog).getByRole('group', { name: 'Account' });
    expect(within(kind).getByRole('tab', { name: 'Claude plan' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(within(kind).getByRole('tab', { name: 'Anthropic Console' }));
    // The word "Account" is not a label: a click on it doesn't pass to the first choice.
    fireEvent.click(within(kind).getByText('Account'));
    expect(within(kind).getByRole('tab', { name: 'Anthropic Console' }).getAttribute('aria-selected')).toBe('true');
    expect(dialog.textContent).toContain('An Anthropic Console account: agents are billed to its organization by the API.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in in the browser' }));

    const code = await within(dialog).findByRole('textbox', { name: /^Code from the page/ });
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/sign-in', { harness: 'claude', way: 'console' });
    expect(dialog.textContent).toContain('Claude’s sign-in page opened in your browser.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open the page again' }));
    expect(openExternal).toHaveBeenCalledWith(STARTED.url);

    fireEvent.change(code, { target: { value: ' bad-code ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain("That code wasn't accepted.");
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/sign-in/si_c/code', { code: 'bad-code' });

    fireEvent.change(code, { target: { value: 'good-code#state' } });
    fireEvent.keyDown(code, { key: 'Enter' });
    await waitFor(() => expect(within(dialog).queryByRole('alert')).toBeNull());
    expect(api.post).toHaveBeenLastCalledWith('/agents/accounts/sign-in/si_c/code', { code: 'good-code#state' });
    act(() => { server.signIn = { data: { ...STARTED, status: 'done', accountId: 'claude-0123456789ab' } }; changed(); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(toast).toHaveBeenCalledWith('success', 'Claude Code account added', 'Claude Max · Current session 5% used'));
  });
});

describe('Settings → Agent → Add account: Claude on another device', () => {
  const STARTED: SignInView = { id: 'si_r', harness: 'claude', way: 'claudeai', status: 'waiting', takesCode: true, url: 'https://claude.com/cai/oauth/authorize?code=true&state=st1' };

  it('gives the link to send to the other device, and takes the code its page shows', async () => {
    server.view = view([], [{ ...PC, id: 'claude-pc', harness: 'claude', plan: 'Claude Max', usage: [] }]);
    api.post.mockResolvedValueOnce(STARTED).mockResolvedValueOnce({ ...STARTED });
    show('claude');
    fireEvent.click(within(section('claude')).getByRole('button', { name: 'Add account' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in on another device' }));

    const code = await within(dialog).findByRole('textbox', { name: /^Code from the page/ });
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/sign-in', { harness: 'claude', way: 'claudeai' });
    expect(dialog.textContent).toContain('Send this link to the other computer or phone and sign in to Claude there.');
    expect(dialog.textContent).toContain('The code Claude’s page shows after the sign-in on the other device.');
    // Nothing is opened on this PC by MobPilot itself.
    expect(openExternal).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(STARTED.url));
    await within(dialog).findByRole('button', { name: 'Copied' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy message to send' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(expect.stringMatching(/^To add this Claude account to MobPilot, open this link in a browser and sign in to Claude\. The page then shows a code: send it back so it can be pasted into MobPilot\.\nhttps:\/\/claude\.com\//)));

    fireEvent.change(code, { target: { value: 'good-code#state' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/agents/accounts/sign-in/si_r/code', { code: 'good-code#state' }));
    act(() => { server.signIn = { data: { ...STARTED, status: 'done', accountId: 'claude-0123456789ab' } }; changed(); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('switches a sign-in already opened on this PC to another device', async () => {
    server.view = view([], [{ ...PC, id: 'claude-pc', harness: 'claude', plan: 'Claude Max', usage: [] }]);
    api.post.mockResolvedValueOnce(STARTED);
    show('claude');
    fireEvent.click(within(section('claude')).getByRole('button', { name: 'Add account' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in in the browser' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Sign in on another device instead' }));
    expect(within(dialog).getByRole('button', { name: 'Copy message to send' })).toBeTruthy();
    // The same sign-in: nothing new is started.
    expect(api.post).toHaveBeenCalledTimes(1);
  });
});

describe('Settings → Agent → Add account: a key', () => {
  it('adds an OpenAI API key, and shows why a key was refused', async () => {
    api.post
      .mockRejectedValueOnce(new Error('OpenAI refused the key: Incorrect API key provided.'))
      .mockResolvedValueOnce({ ...KEY, id: 'codex-999999999999', name: 'CI key', keyHint: '9f9f' })
      .mockResolvedValueOnce(tested({ ...KEY, id: 'codex-999999999999', name: 'CI key', keyHint: '9f9f' }));
    show();
    fireEvent.click(within(section()).getByRole('button', { name: 'Add account' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'API key' }));
    // The key is required, and hidden as it is typed.
    expect(within(dialog).getByText('OpenAI API key').parentElement?.textContent).toBe('OpenAI API key*');
    const input = within(dialog).getByPlaceholderText('sk-…') as HTMLInputElement;
    expect(input.type).toBe('password');
    const add = within(dialog).getByRole('button', { name: 'Add key' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);

    fireEvent.change(input, { target: { value: ' sk-wrong ' } });
    fireEvent.click(add);
    expect((await within(dialog).findByRole('alert')).textContent).toContain('OpenAI refused the key: Incorrect API key provided.');
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/key', { harness: 'codex', key: 'sk-wrong' });
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.change(input, { target: { value: 'sk-right-9f9f' } });
    fireEvent.change(within(dialog).getByPlaceholderText('Team key'), { target: { value: 'CI key' } });
    fireEvent.click(add);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.post).toHaveBeenCalledWith('/agents/accounts/key', { harness: 'codex', key: 'sk-right-9f9f', name: 'CI key' });
    await waitFor(() => expect(toast).toHaveBeenCalledWith('success', 'CI key added', 'API key …9f9f'));
    expect(api.post).toHaveBeenLastCalledWith('/agents/accounts/codex-999999999999/test', {});
    expect(invalidate).toHaveBeenCalledWith('agents/accounts');
  });

  it("takes an Anthropic key or a Claude Code token for Claude Code", () => {
    server.view = view([], []);
    show('claude');
    fireEvent.click(within(section('claude')).getByRole('button', { name: 'Add account' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Key or token' }));
    expect(within(dialog).getByText('Anthropic API key, or Claude Code token')).toBeTruthy();
    expect(dialog.textContent).toContain('a token made with claude setup-token');
  });
});

describe('accountStatus', () => {
  const now = NOW;
  it('says when an account at its limit is used again, or tried again when the provider gave no time', () => {
    const until = inMinutes(90);
    expect(accountStatus({ ...WORK, limit: { at: ADDED, until, known: true, what: '5-hour limit' } }, now))
      .toEqual({ tone: 'warning', text: `5-hour limit reached, used again at ${resetTime(until, now)}` });
    expect(accountStatus({ ...WORK, limit: { at: ADDED, until } }, now).text).toBe(`Limit reached, tried again at ${resetTime(until, now)}`);
    expect(accountStatus({ ...KEY, state: 'limited', limit: { at: ADDED, until, known: true, what: 'credit balance' } }, now).text)
      .toBe(`Out of credit, used again at ${resetTime(until, now)}`);
  });

  it('gives the plan (its use shows apart, as bars), or the key and its last 4 characters', () => {
    expect(accountStatus({ ...PC, usage: [{ what: '5-hour limit', usedPercent: 42.4 }, { what: 'Weekly limit', usedPercent: 9.6 }] }, now))
      .toEqual({ tone: 'success', text: 'ChatGPT Plus' });
    expect(accountStatus(KEY, now).text).toBe('API key …4f2a');
    expect(accountStatus({ ...KEY, plan: undefined, keyHint: undefined }, now).text).toBe('Key');
  });

  it("says why an account can't run agents", () => {
    expect(accountStatus({ ...WORK, state: 'signed-out', detail: 'Work is signed out.' }, now)).toEqual({ tone: 'warning', text: 'Work is signed out.' });
    expect(accountStatus({ ...WORK, state: 'problem', detail: 'Codex did not answer.' }, now)).toEqual({ tone: 'danger', text: 'Codex did not answer.' });
    expect(accountStatus({ ...WORK, state: 'unchecked' }, now)).toEqual({ tone: 'neutral', text: 'Checking…' });
  });
});
