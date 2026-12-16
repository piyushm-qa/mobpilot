// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Bug, Project, Script, TestCase } from '@mobpilot/shared';

const post = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ id: 'ses_1' }));
class ApiError extends Error {
  constructor(public status: number, message: string, public data: Record<string, string> = {}) { super(message); }
}
const get = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({}));
vi.mock('../../lib/api', () => ({ post: (...a: unknown[]) => post(...a), del: vi.fn(), get: (...a: unknown[]) => get(...a), ApiError }));
let cases: TestCase[] = [];
let bugs: Bug[] = [];
let scripts: Script[] = [];
let devicePlatform: 'android' | 'ios' | undefined;
/** The project's sessions as `GET /sessions` gives them: newest first. */
let sessionRows: unknown[] = [];
vi.mock('../../lib/data', () => ({
  // The agent model picker reads the settings.
  useSettings: () => ({ data: {} }),
  // Both programs as the server reports them: Claude Code ready, Codex not installed.
  useAgentHarnesses: () => ({ data: { claude: { ready: true, detail: 'Ready' }, codex: { ready: false, detail: 'Codex not found.', models: [] } } }),
  isOlderApi: () => false,
  keys: {
    sessions: (id: string) => `p/${id}/ss`, passes: (id: string) => `p/${id}/passes`, bugs: (id: string) => `p/${id}/bugs`, summary: (id: string) => `p/${id}/s`,
  },
  useDocs: () => ({ data: [{ id: 'd', name: 'SOW.pdf', kind: 'sow' }] }),
  useTestCases: () => ({ data: cases }),
  useBugs: () => ({ data: bugs }),
  useScripts: () => ({ data: scripts }),
  useSessions: () => ({ data: sessionRows, loading: false }),
  useActivePass: () => ({ data: null }),
  usePass: () => ({ data: undefined }),
  useDevicePlatform: (id: string | null) => (id ? devicePlatform : undefined),
}));
vi.mock('../projects/DocsPanel', () => ({ DocsPanel: () => null }));
vi.mock('../qa/Evidence', () => ({ EvidenceStrip: () => null, HighlightedShot: () => null, ShotLightbox: () => null, bugRegions: () => [] }));
// After a start the panel opens the conversation: an empty, running one is enough here.
let items: unknown[] = [];
let session: unknown;
let usage: unknown;
let status = 'running';
vi.mock('./useSession', () => ({ useSession: () => ({ items, todos: [], status, liveText: '', session, usage, error: undefined }) }));

const { AgentPanel, latestStop, sessionTree } = await import('./AgentPanel');
const { useApp } = await import('../../store/app');
const { useStudio } = await import('./state');

const base = {
  id: 'prj_1', name: 'Farm', platform: 'android', appPackage: 'com.farm.app', env: 'Dev', module: 'GEN',
  description: '', agentInstructions: '', createdAt: '', updatedAt: '',
} as Project;
const withWeb = { ...base, startUrl: 'https://app.farm.example.com', webUrls: [{ kind: 'web', url: 'https://app.farm.example.com' }] } as Project;
const webButton = () => screen.queryByRole('button', { name: /start testing on web/i });

afterEach(() => {
  cleanup(); post.mockReset(); post.mockImplementation(async () => ({ id: 'ses_1' })); get.mockReset(); get.mockImplementation(async () => ({}));
  cases = []; bugs = []; scripts = []; items = []; session = undefined; usage = undefined; devicePlatform = undefined; sessionRows = []; status = 'running';
  useApp.setState({ deviceId: null, sessionId: null, restoredSessionId: null }); useStudio.setState({ surface: 'app' });
});

describe('Studio → conversation tool rows', () => {
  it('name bugs by count and the retest by its result, never by internal bug ids', () => {
    items = [
      { t: 'tool', key: '1', id: 't1', name: 'mcp__mobpilot__get_bugs', input: { ids: ['bug_mxcx60os_0f932dc8', 'bug_mxcx60nx_f4760e68'] }, ts: '' },
      { t: 'tool', key: '2', id: 't2', name: 'mcp__mobpilot__get_bugs', input: { status: 'all' }, ts: '' },
      // Still running: the one-line row, before the retest card replaces it.
      { t: 'tool', key: '3', id: 't3', name: 'mcp__mobpilot__record_retest', input: { bugId: 'bug_mxcx60os_0f932dc8', result: 'still-failing', note: 'Kept 60 characters', attempts: 2 }, ts: '' },
    ];
    session = { id: 'ses_1', projectId: 'prj_1', mode: 'retest', title: 'Retest 2 bugs', status: 'running', live: true };
    useApp.setState({ deviceId: null, sessionId: 'ses_1' });
    render(<AgentPanel project={base} />);
    expect(screen.getByText('2 bugs')).toBeTruthy();
    expect(screen.getByText('all bugs')).toBeTruthy();
    expect(screen.getByText('still failing')).toBeTruthy();
    expect(screen.queryByText(/bug_mx/)).toBeNull();
  });
});

describe('Studio → token count', () => {
  it("shows each turn's tokens and cost, and the session's total in the header with the breakdown on hover", () => {
    items = [
      { t: 'result', key: '1', isError: false, summary: 'done', durationMs: 8200, turnCostUsd: 0.0642, tokens: { input: 1204, output: 3410, cacheRead: 170_000, cacheWrite: 9500 } },
      // Recorded before per-turn figures: no cost, rather than the process's running total.
      { t: 'result', key: '2', isError: false, summary: 'done', durationMs: 3000 },
    ];
    usage = { tokens: { input: 1204, output: 3410, cacheRead: 170_000, cacheWrite: 9500 }, costUsd: 0.0642, turns: 1, unpriced: 0, uncounted: 1 };
    session = { id: 'ses_1', projectId: 'prj_1', mode: 'kickoff', title: 'Kickoff', status: 'done', live: false };
    useApp.setState({ deviceId: null, sessionId: 'ses_1' });
    render(<AgentPanel project={base} />);
    const turn = screen.getByText('· 184K tokens');
    expect(turn.getAttribute('title')).toBe('Input 1,204 · output 3,410 · cache read 170,000 · cache write 9,500');
    expect(screen.getByText('· $0.064')).toBeTruthy();
    expect(screen.getAllByText(/\$/)).toHaveLength(2); // the counted turn and the header; nothing for the old turn
    const total = screen.getByText('184K tokens · $0.064');
    expect(total.getAttribute('title')).toMatch(/^This session so far, 1 turn\. Input 1,204 .*1 earlier turn ran before MobPilot counted tokens and is not included\.$/);
    expect(total.getAttribute('title')).toContain('Cost estimated by Claude Code at Anthropic’s API prices.');
  });

  it('never shows a cost of $0 for turns on a model MobPilot has no price for', () => {
    items = [
      { t: 'result', key: '1', isError: false, summary: 'done', durationMs: 4000, turnCostUsd: 0.003, tokens: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 } },
      // The model has no price: tokens, and no cost at all.
      { t: 'result', key: '2', isError: false, summary: 'done', durationMs: 2000, tokens: { input: 300, output: 20, cacheRead: 0, cacheWrite: 0 } },
    ];
    usage = { tokens: { input: 1300, output: 120, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.003, turns: 2, unpriced: 1, uncounted: 0 };
    session = { id: 'ses_1', projectId: 'prj_1', mode: 'chat', title: 'Chat', status: 'done', live: false, harness: 'codex', model: 'gpt-7-nova' };
    useApp.setState({ deviceId: null, sessionId: 'ses_1' });
    render(<AgentPanel project={base} />);
    expect(screen.getByText('· $0.003').getAttribute('title')).toBe('Estimated by MobPilot at OpenAI’s API prices');
    const total = screen.getByText('1.4K tokens · $0.003');
    expect(total.getAttribute('title')).toContain('1 turn ran on a model MobPilot has no price for, so its cost is not included.');
    expect(screen.queryByText(/\$0\.000/)).toBeNull();
    cleanup();

    // No turn had a price: tokens only.
    items = [items[1]!];
    usage = { tokens: { input: 300, output: 20, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, turns: 1, unpriced: 1, uncounted: 0 };
    render(<AgentPanel project={base} />);
    expect(screen.getByText('320 tokens').getAttribute('title')).not.toMatch(/Cost estimated/);
    expect(screen.queryByText(/\$/)).toBeNull();
  });
});

describe('Studio → the account a conversation runs on', () => {
  it('says in one line which account reached its limit and which one carries on, by name only', () => {
    items = [{ t: 'account', key: 'a1', from: 'Personal', to: 'Work', why: 'limit', what: '5-hour limit' }];
    session = { id: 'ses_1', projectId: 'prj_1', mode: 'chat', title: 'Chat', status: 'running', live: true };
    useApp.setState({ deviceId: null, sessionId: 'ses_1' });
    render(<AgentPanel project={base} />);
    expect(screen.getByRole('note').textContent).toBe('Personal reached its 5-hour limit. Carrying on with Work.');
  });
});

describe('Studio → a conversation that moved to another model', () => {
  const GPT = { harness: 'codex', model: 'gpt-6.1-sol' };
  const OPUS = { harness: 'claude', model: 'claude-opus-5-5' };
  const show = (s: Record<string, unknown> = {}): void => {
    session = { id: 'ses_1', projectId: 'prj_1', mode: 'chat', title: 'Chat', status: 'done', live: false, harness: 'claude', model: 'claude-opus-5-5', ...s };
    useApp.setState({ deviceId: null, sessionId: 'ses_1' });
    render(<AgentPanel project={base} />);
  };

  it('says where it moved and what the new agent got, and shows what it was told on request', async () => {
    status = 'done';
    items = [{ t: 'handover', key: 'h1', from: GPT, to: OPUS, why: 'chosen', tokens: 22_000, note: true, brief: 1 }];
    get.mockResolvedValueOnce({ text: 'You are taking over this session from GPT-6.1 Sol on Codex.' });
    show();
    expect(screen.getByRole('note').textContent).toBe("Moved from GPT-6.1 Sol on Codex to Opus 5.5 on Claude Code. It got GPT-6.1 Sol's own note and a 22K-token summary and can look up the rest of the conversation. See what it got");
    expect(get).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'See what it got' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('What the new agent got');
    await waitFor(() => expect(within(dialog).getByText('You are taking over this session from GPT-6.1 Sol on Codex.')).toBeTruthy());
    expect(get).toHaveBeenCalledWith('/projects/prj_1/sessions/ses_1/handovers/1');
  });

  it('says why when the old program could not go on, and when the brief could not be loaded', async () => {
    status = 'done';
    items = [{ t: 'handover', key: 'h1', from: GPT, to: OPUS, why: 'limit', tokens: 18_000, brief: 2 }];
    get.mockRejectedValueOnce(new Error('No such hand-over.'));
    show();
    expect(screen.getByRole('note').textContent).toMatch(/^GPT-6\.1 Sol on Codex could not go on, so this conversation moved to Opus 5\.5 on Claude Code\. It got an 18K-token summary/);
    fireEvent.click(screen.getByRole('button', { name: 'See what it got' }));
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByText('No such hand-over.')).toBeTruthy());
  });

  it('shows the old model writing its note while the move waits for it, with nothing to see yet', () => {
    items = [{ t: 'handover', key: 'h1', from: GPT, to: OPUS, why: 'chosen', pending: true }];
    show({ harness: 'codex', model: 'gpt-6.1-sol', status: 'running', live: true });
    expect(screen.getByRole('note').textContent).toBe('Moving to Opus 5.5 on Claude Code. GPT-6.1 Sol writes its hand-over note first.');
    expect(screen.queryByRole('button', { name: 'See what it got' })).toBeNull();
  });

  it('notes where the conversation was shrunk to fit its context window', () => {
    status = 'done';
    items = [{ t: 'compacted', key: 'c1', before: 1_100_000, after: 31_000, auto: true }];
    show({ harness: 'codex', model: 'gpt-6.1-sol' });
    expect(screen.getByRole('note').textContent).toBe("Codex shrank the conversation to fit the model's context window (about 1.1M tokens to 31K).");
  });
});

describe('Studio → a stop no account could carry on from', () => {
  const stop = { t: 'account', key: 'a1', from: 'Personal', why: 'limit', what: '5-hour limit' };
  const turnEnd = { t: 'result', key: 'r1', isError: true, summary: 'Usage limit reached' };
  const show = (s: Record<string, unknown> = {}): void => {
    session = { id: 'ses_1', projectId: 'prj_1', mode: 'chat', title: 'Chat', status: 'done', live: false, harness: 'codex', model: 'gpt-6.1-sol', ...s };
    useApp.setState({ deviceId: null, sessionId: 'ses_1' });
    render(<AgentPanel project={base} />);
  };
  const carryOn = () => screen.queryByRole('button', { name: 'Carry on with another model' });

  it('offers to carry on with another model, or to wait, once the agent has stopped', () => {
    status = 'done';
    items = [stop, turnEnd];
    show();
    expect(screen.getByRole('note').textContent).toBe('Personal reached its 5-hour limit. No other account is free now.');
    expect(carryOn()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Wait' }));
    expect(carryOn()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Wait' })).toBeNull();
    // The note itself stays.
    expect(screen.getByRole('note').textContent).toBe('Personal reached its 5-hour limit. No other account is free now.');
  });

  it('offers nothing while the agent works, after something else happened, or when another account carried on', () => {
    items = [stop, turnEnd];
    show({ status: 'running', live: true });
    expect(carryOn()).toBeNull();
    cleanup();

    status = 'done';
    items = [stop, turnEnd, { t: 'user', key: 'u1', text: 'Try again', ts: '' }];
    show();
    expect(carryOn()).toBeNull();
    cleanup();

    items = [{ ...stop, to: 'Work' }, turnEnd];
    show();
    expect(carryOn()).toBeNull();
  });

  it("offers a team run's lead to move the whole run", () => {
    status = 'done';
    items = [stop, turnEnd];
    show({ role: 'lead', parentId: 'team_1' });
    expect(screen.getByRole('button', { name: 'Move the whole run' })).toBeTruthy();
    expect(carryOn()).toBeNull();
  });
});

describe('Studio → the session from last time', () => {
  it('opens it again while it exists', () => {
    sessionRows = [{ id: 'ses_1', projectId: 'prj_1', mode: 'chat', title: 'Checkout', status: 'done', live: false, createdAt: '', updatedAt: '' }];
    session = { id: 'ses_1', projectId: 'prj_1', mode: 'chat', title: 'Checkout', status: 'done', live: false };
    status = 'done';
    useApp.setState({ sessionId: 'ses_1', restoredSessionId: 'ses_1' });
    render(<AgentPanel project={base} />);
    expect(useApp.getState().sessionId).toBe('ses_1');
  });

  it('shows the new-session form when it was deleted since', async () => {
    sessionRows = [{ id: 'ses_2', projectId: 'prj_1', mode: 'chat', title: 'Login', status: 'done', live: false, createdAt: '', updatedAt: '' }];
    useApp.setState({ sessionId: 'ses_gone', restoredSessionId: 'ses_gone' });
    render(<AgentPanel project={base} />);
    await waitFor(() => expect(useApp.getState().sessionId).toBeNull());
  });

  it('never closes a session just started that the list does not have yet', () => {
    sessionRows = [];
    session = { id: 'ses_new', projectId: 'prj_1', mode: 'chat', title: 'New', status: 'running', live: true };
    useApp.setState({ sessionId: 'ses_new', restoredSessionId: null });
    render(<AgentPanel project={base} />);
    expect(useApp.getState().sessionId).toBe('ses_new');
  });
});

describe('latestStop', () => {
  const stop = { t: 'account', key: 'a1', from: 'Personal', why: 'limit' } as const;
  it("is the last stop no account carried on from, when only the turn's end came after it", () => {
    expect(latestStop([stop])).toBe('a1');
    expect(latestStop([stop, { t: 'result', key: 'r1', isError: true, summary: 'Limit' }, { t: 'error', key: 'e1', message: 'Limit' }])).toBe('a1');
    expect(latestStop([{ ...stop, key: 'a0' }, { t: 'user', key: 'u1', text: 'Again', ts: '' }, stop])).toBe('a1');
    expect(latestStop([stop, { t: 'user', key: 'u1', text: 'Again', ts: '' }])).toBeUndefined();
    expect(latestStop([{ ...stop, to: 'Work' }])).toBeUndefined();
    expect(latestStop([])).toBeUndefined();
  });
});

describe('sessionTree', () => {
  const at = (min: number): string => new Date(Date.UTC(2026, 11, 14, 9, min)).toISOString();
  const ids = (tree: { session: { id: string }; members: { id: string }[] }[]) => tree.map((b) => [b.session.id, b.members.map((m) => m.id)]);

  it("puts a team run where its newest session is, with the lead on top and its agents in the order they started", () => {
    // Newest first, as the API gives them: an agent of team A was the last to change.
    const tree = sessionTree([
      { id: 'a2', parentId: 'A', role: 'member' as const, createdAt: at(3) },
      { id: 'solo', createdAt: at(5) },
      { id: 'a1', parentId: 'A', role: 'member' as const, createdAt: at(2) },
      { id: 'aL', parentId: 'A', role: 'lead' as const, createdAt: at(1) },
      { id: 'old', createdAt: at(0) },
    ]);
    expect(ids(tree)).toEqual([['aL', ['a1', 'a2']], ['solo', []], ['old', []]]);
  });

  it("keeps a team's agents on their own, in the list's order, when its lead was deleted", () => {
    const tree = sessionTree([
      { id: 'b2', parentId: 'B', role: 'member' as const, createdAt: at(3) },
      { id: 'solo', createdAt: at(5) },
      { id: 'b1', parentId: 'B', role: 'member' as const, createdAt: at(2) },
    ]);
    expect(ids(tree)).toEqual([['b2', []], ['b1', []], ['solo', []]]);
  });

  it('keeps two team runs apart', () => {
    const tree = sessionTree([
      { id: 'yL', parentId: 'Y', role: 'lead' as const, createdAt: at(10) },
      { id: 'xL', parentId: 'X', role: 'lead' as const, createdAt: at(1) },
      { id: 'y1', parentId: 'Y', role: 'member' as const, createdAt: at(11) },
      { id: 'x1', parentId: 'X', role: 'member' as const, createdAt: at(2) },
    ]);
    expect(ids(tree)).toEqual([['yL', ['y1']], ['xL', ['x1']]]);
  });
});

describe('Studio → session list', () => {
  // An admin panel, and a portal of type Other that the user named after its URL.
  const portals = {
    ...base, platform: 'web',
    webUrls: [{ kind: 'admin', url: 'https://admin.farm.example.com' }, { kind: 'other', url: 'https://portal.farm.example.com/', label: 'https://portal.farm.example.com/' }],
  } as Project;
  const ago = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();
  const row = (id: string, over: Record<string, unknown>) => ({ id, projectId: 'prj_1', mode: 'kickoff', status: 'done', live: false, createdAt: ago(30), updatedAt: ago(30), ...over });
  const lead = row('ses_lead', { title: 'Team kickoff', role: 'lead', parentId: 'team_1', status: 'running', createdAt: ago(10), updatedAt: ago(0) });
  const admin = row('ses_admin', { title: 'Admin panel · Team kickoff', role: 'member', parentId: 'team_1', surface: { kind: 'web', tab: 'admin-panel' }, createdAt: ago(9), updatedAt: ago(1) });
  const other = row('ses_other', { title: 'https://portal.farm.example.com/ · Team kickoff', role: 'member', parentId: 'team_1', surface: { kind: 'web', tab: 'https-portal-farm-example-com' }, createdAt: ago(8), updatedAt: ago(5) });
  const single = row('ses_single', { title: 'Explore the orders flow', mode: 'explore', createdAt: ago(60), updatedAt: ago(60) });
  const orphan = row('ses_orphan', { title: 'Admin panel · Old run', role: 'member', parentId: 'team_0', surface: { kind: 'web', tab: 'admin-panel' }, createdAt: ago(120), updatedAt: ago(120) });
  const top = (): HTMLElement[] => Array.from(screen.getByRole('list', { name: 'Sessions' }).children) as HTMLElement[];
  const agents = () => screen.queryByRole('list', { name: 'Agents of Team kickoff' });

  it("shows a team run's agents under its lead, as a tree, and every other session on its own", () => {
    sessionRows = [lead, other, admin, single, orphan];
    render(<AgentPanel project={portals} />);
    expect(top()).toHaveLength(3);
    const [team, alone, orphaned] = top() as [HTMLElement, HTMLElement, HTMLElement];
    expect(team.textContent).toContain('Team lead · Kickoff');
    // Its agents, in the order they started, inside the lead's own item.
    const list = within(team).getByRole('list', { name: 'Agents of Team kickoff' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(list.textContent!.indexOf('Admin panel agent')).toBeLessThan(list.textContent!.indexOf('https://portal.farm.example.com/ agent'));
    // A portal named after its URL keeps the word "agent": an agent's name wraps instead of being cut off.
    expect(within(list).getByText('https://portal.farm.example.com/ agent').className).not.toMatch(/line-clamp/);
    expect(within(team).getByRole('button', { name: 'Hide its agents' }).getAttribute('aria-expanded')).toBe('true');
    // Only a lead has the switch.
    expect(within(alone).queryByRole('button', { name: /its .*agents?$/ })).toBeNull();
    // An agent whose lead was deleted stands on its own, under its full title.
    expect(within(orphaned).getByText('Admin panel · Old run')).toBeTruthy();
    expect(within(orphaned).queryByRole('list')).toBeNull();
  });

  it("hides and shows a team's agents without opening the lead, and shows them again when one is opened", () => {
    sessionRows = [lead, admin, other, single];
    session = { id: 'ses_admin', projectId: 'prj_1', mode: 'kickoff', title: 'Admin panel · Team kickoff', status: 'done', live: false };
    render(<AgentPanel project={portals} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide its agents' }));
    expect(agents()).toBeNull();
    const show = screen.getByRole('button', { name: 'Show its 2 agents' });
    expect(show.getAttribute('aria-expanded')).toBe('false');
    // Hidden, the lead says how many agents it has.
    expect(top()[0]!.textContent).toContain('Team lead · Kickoff · 2 agents');
    expect(useApp.getState().sessionId).toBeNull();
    fireEvent.click(show);
    expect(agents()).toBeTruthy();

    // Hidden again, then one of its agents is opened from elsewhere (the Orchestrator): the team shows again.
    fireEvent.click(screen.getByRole('button', { name: 'Hide its agents' }));
    act(() => { useApp.setState({ sessionId: 'ses_admin' }); });
    expect(agents()).toBeTruthy();
  });

  it("opens an agent's conversation from its row", () => {
    sessionRows = [lead, admin, other];
    session = { id: 'ses_admin', projectId: 'prj_1', mode: 'kickoff', title: 'Admin panel · Team kickoff', status: 'done', live: false };
    render(<AgentPanel project={portals} />);
    fireEvent.click(screen.getByText('Admin panel agent'));
    expect(useApp.getState().sessionId).toBe('ses_admin');
  });
});

describe('Studio → Start testing on web', () => {
  it('is not offered when the project has no web URL', () => {
    useApp.setState({ deviceId: null, sessionId: null });
    render(<AgentPanel project={base} />);
    expect(webButton()).toBeNull();
    expect(screen.getByText(/No phone selected/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /start session/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends how many test cases to write, only for the sessions that write them', async () => {
    render(<AgentPanel project={withWeb} />);
    expect((screen.getByRole('radio', { name: /^Standard/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /^Smoke/ }));
    fireEvent.click(webButton()!);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/sessions', { mode: 'kickoff', goal: '', depth: 'smoke', target: 'web' }));
    cleanup(); post.mockClear(); useApp.setState({ deviceId: null, sessionId: null });

    render(<AgentPanel project={withWeb} />);
    fireEvent.click(screen.getByRole('button', { name: /security testing/i }));
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(webButton()!);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/sessions', { mode: 'security', goal: '', target: 'web' }));
  });

  it('with no device but a web URL, starts a web-only session and shows the browser', async () => {
    useApp.setState({ deviceId: null, sessionId: null });
    render(<AgentPanel project={withWeb} />);
    expect(screen.getByText(/or test the web now/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /start on device/i }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(webButton()!);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/sessions', { mode: 'kickoff', goal: '', depth: 'standard', target: 'web' }));
    expect(useStudio.getState().surface).toBe('web');
  });

  it('with a device connected, tests the phone and the web in parallel by default, one agent each', async () => {
    useApp.setState({ deviceId: 'emulator-5554', sessionId: null });
    render(<AgentPanel project={withWeb} />);
    expect((screen.getByRole('switch', { name: 'Test portals in parallel' }) as HTMLElement).getAttribute('aria-checked')).toBe('true');
    expect(webButton()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start team run' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/sessions', { mode: 'kickoff', goal: '', depth: 'standard', deviceId: 'emulator-5554', team: { surfaces: ['app', 'web-app'] } }));
  });

  it('with parallel testing off, still offers the web as a second option', async () => {
    useApp.setState({ deviceId: 'emulator-5554', sessionId: null });
    render(<AgentPanel project={withWeb} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Test portals in parallel' }));
    expect(webButton()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /start on device/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/sessions', { mode: 'kickoff', goal: '', depth: 'standard', deviceId: 'emulator-5554' }));
  });

  it('needs two surfaces for a team run', async () => {
    useApp.setState({ deviceId: 'emulator-5554', sessionId: null });
    render(<AgentPanel project={withWeb} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /Phone/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start team run' }));
    expect(await screen.findByText('Pick two or more surfaces, or switch parallel testing off.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
});

describe('Studio → Regression testing', () => {
  const tc = (code: string, module: string, priority: TestCase['priority'], extra: Partial<TestCase> = {}): TestCase =>
    ({ id: code, projectId: 'prj_1', code, module, priority, title: code, steps: [], expected: '', status: 'passed', ...extra }) as TestCase;
  const regressionCard = () => screen.getByRole('button', { name: /regression testing/i });
  const started = { pass: { id: 'pass_1' }, session: { id: 'ses_7', status: 'running', live: true }, summary: {} };

  it('needs test cases, scripts or open bugs first', () => {
    render(<AgentPanel project={base} />);
    expect((regressionCard() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Needs test cases, scripts or open bugs first.')).toBeTruthy();
  });

  it('covers everything by default, and sends only what the user narrowed', async () => {
    cases = [tc('TC_AUTH_001', 'AUTH', 'Critical'), tc('TC_AUTH_002', 'AUTH', 'Low'), tc('TC_PAY_001', 'PAY', 'High'), tc('TC_PAY_002', 'PAY', 'High', { status: 'draft' })];
    bugs = [
      { id: 'b1', status: 'open', severity: 'High', testCaseCode: 'TC_AUTH_001' } as Bug,
      { id: 'b2', status: 'open', severity: 'Low', testCaseCode: 'TC_PAY_001' } as Bug,
      { id: 'b3', status: 'closed', severity: 'High' } as Bug,
    ];
    scripts = [{ id: 's1', name: 'auth.spec', covers: ['TC_AUTH_001'] } as Script];
    useApp.setState({ deviceId: 'emulator-5554', sessionId: null });
    post.mockImplementationOnce(async () => started);
    render(<AgentPanel project={base} />);
    fireEvent.click(regressionCard());
    expect(screen.getByText('Retest open bugs first')).toBeTruthy();
    expect(screen.getByText(/This pass covers 3 test cases, 2 open bugs, 1 automation script/)).toBeTruthy();
    expect(screen.getByText(/1 case in scope is a draft/)).toBeTruthy();
    // Narrow to AUTH, without Low.
    fireEvent.click(screen.getByRole('checkbox', { name: /PAY/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Low/ }));
    expect(screen.getByText(/This pass covers 1 test case, 1 open bug, 1 automation script/)).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Build 2.3.1' } });
    fireEvent.click(screen.getByRole('button', { name: /start session/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/regressions', {
      modules: ['AUTH'], priorities: ['Critical', 'High', 'Medium'], retestBugs: true, runScripts: true, deviceId: 'emulator-5554', notes: 'Build 2.3.1',
    }));
    await waitFor(() => expect(useApp.getState().sessionId).toBe('ses_7'));
  });

  it('starts on the web without a device, and refuses an empty scope', async () => {
    cases = [tc('TC_WEB_001', 'WEB', 'High'), tc('TC_ADMIN_001', 'ADMIN', 'Medium')];
    post.mockImplementationOnce(async () => started);
    render(<AgentPanel project={withWeb} />);
    fireEvent.click(regressionCard());
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.click(webButton()!);
    expect(await screen.findByText('Pick at least one module.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    fireEvent.click(webButton()!);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/regressions', { retestBugs: true, runScripts: true, target: 'web', notes: undefined }));
    expect(useStudio.getState().surface).toBe('web');
  });

  it('says which session is in the way and can stop it', async () => {
    cases = [tc('TC_AUTH_001', 'AUTH', 'High')];
    useApp.setState({ deviceId: 'emulator-5554', sessionId: null });
    post.mockImplementationOnce(async () => { throw new ApiError(409, 'A bug retest is running in this project ("Retest 2 bugs").', { sessionId: 'ses_busy' }); });
    render(<AgentPanel project={base} />);
    fireEvent.click(regressionCard());
    fireEvent.click(screen.getByRole('button', { name: /start session/i }));
    expect(await screen.findByText(/A bug retest is running/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop it' }));
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/projects/prj_1/sessions/ses_busy/stop'));
  });
});

describe('Studio → conversation follows the latest message', () => {
  const tapRow = (n: number) => ({ t: 'tool', key: String(n), id: `t${n}`, name: 'mcp__mobpilot__tap', input: { x: 10, y: n }, ts: '' });
  const open = () => {
    items = [tapRow(1), tapRow(2)];
    session = { id: 'ses_1', projectId: 'prj_1', mode: 'kickoff', title: 'Kickoff', status: 'running', live: true };
    useApp.setState({ deviceId: null, sessionId: 'ses_1' });
    const view = render(<AgentPanel project={base} />);
    // jsdom has no layout: give the conversation a 400 px window onto `height` px of content.
    const box = screen.getByRole('region', { name: 'Conversation' });
    const geo = { height: 1000, top: 0 };
    Object.defineProperty(box, 'clientHeight', { configurable: true, get: () => 400 });
    Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => geo.height });
    Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => geo.top, set: (v: number) => { geo.top = Math.max(0, Math.min(v, geo.height - 400)); } });
    const more = () => { items = [...items, tapRow(items.length + 1)]; view.rerender(<AgentPanel project={base} />); };
    return { box, geo, more };
  };

  it('keeps following when new rows land before the scroll event of the last jump', () => {
    const { box, geo, more } = open();
    more();
    expect(geo.top).toBe(600); // at the bottom
    // The agent adds rows faster than the screen draws: the scroll event of that jump arrives after
    // 200 px more rows were added. It is not the person scrolling up.
    geo.height = 1200;
    fireEvent.scroll(box);
    more();
    expect(geo.top).toBe(800);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });

  it('stops when the person scrolls up and offers a jump back', () => {
    const { box, geo, more } = open();
    more();
    fireEvent.wheel(box, { deltaY: -120 });
    geo.top = 300;
    fireEvent.scroll(box);
    more();
    expect(geo.top).toBe(300); // reading older rows is not interrupted
    fireEvent.click(screen.getByRole('button', { name: 'Jump to latest' }));
    expect(geo.top).toBe(600);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    geo.height = 1100;
    more();
    expect(geo.top).toBe(700);
  });

  it('follows again once the person scrolls back to the bottom', () => {
    const { box, geo, more } = open();
    more();
    fireEvent.wheel(box, { deltaY: -120 });
    geo.top = 300;
    fireEvent.scroll(box);
    geo.top = 600;
    fireEvent.scroll(box);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    geo.height = 1100;
    more();
    expect(geo.top).toBe(700);
  });
});

describe('Studio → a long conversation', () => {
  const open = (n: number, status = 'running') => {
    items = Array.from({ length: n }, (_, i) => ({ t: 'tool', key: String(i + 1), id: `t${i + 1}`, name: 'mcp__mobpilot__press_key', input: { key: `KEY_${i + 1}` }, ts: '', result: { isError: false, text: '' } }));
    session = { id: 'ses_1', projectId: 'prj_1', mode: 'kickoff', title: 'Kickoff', status, live: status === 'running' };
    useApp.setState({ deviceId: null, sessionId: 'ses_1' });
    const view = render(<AgentPanel project={base} />);
    return () => view.rerender(<AgentPanel project={base} />);
  };
  const drawn = () => screen.queryAllByText(/^KEY_\d+$/).map((x) => x.textContent);

  it('should draw its latest steps, and the earlier ones on request', () => {
    open(220);
    expect(drawn()).toHaveLength(95);
    expect(drawn().at(-1)).toBe('KEY_220');

    fireEvent.click(screen.getByText('Show earlier steps (125)'));
    expect(drawn()).toHaveLength(195);
    expect(drawn()[0]).toBe('KEY_26');
    // Nothing jumps back down while the person reads up there.
    fireEvent.click(screen.getByText('Jump to latest'));
    expect(drawn()).toHaveLength(95);
  });

  it('should draw a short conversation whole', () => {
    open(60);
    expect(drawn()).toHaveLength(60);
    expect(screen.queryByText(/Show earlier/)).toBeNull();
  });

  it('should always draw the question the agent waits on', () => {
    const again = open(0);
    items = [
      { t: 'question', key: 'q', q: { id: 'q1', kind: 'question', header: 'Sign-in', question: 'Which password?', options: [], multiSelect: false, allowFreeText: true } },
      ...Array.from({ length: 160 }, (_, i) => ({ t: 'tool', key: String(i), id: `t${i}`, name: 'mcp__mobpilot__press_key', input: { key: `KEY_${i}` }, ts: '' })),
    ];
    again();
    expect(screen.getByText('Which password?')).toBeTruthy();
  });
});

describe('Studio → new session on an iPhone', () => {
  const udid = '00008030-0006142A3AF9402E';
  it('names the iOS bundle ID, never the Android package', () => {
    devicePlatform = 'ios';
    useApp.setState({ deviceId: udid, sessionId: null });
    render(<AgentPanel project={{ ...base, iosBundleId: 'com.farm.ios' } as Project} />);
    expect(screen.getByText(/The agent works on com\.farm\.ios on 00008030-0006142A3AF9402E/)).toBeTruthy();
    expect(screen.queryByText(/com\.farm\.app/)).toBeNull();
  });

  it('asks for the bundle ID when the project has only the Android package', () => {
    devicePlatform = 'ios';
    useApp.setState({ deviceId: udid, sessionId: null });
    render(<AgentPanel project={base} />);
    expect(screen.getByText(/the iPhone app \(add its iOS bundle ID in the project settings\)/)).toBeTruthy();
    expect(screen.queryByText(/com\.farm\.app/)).toBeNull();
  });

  it('keeps the Android package on an Android device', () => {
    devicePlatform = 'android';
    useApp.setState({ deviceId: 'emulator-5554', sessionId: null });
    render(<AgentPanel project={{ ...base, iosBundleId: 'com.farm.ios' } as Project} />);
    expect(screen.getByText(/The agent works on com\.farm\.app on emulator-5554/)).toBeTruthy();
  });
});
