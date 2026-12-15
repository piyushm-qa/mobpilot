// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AgentDetails, AgentNode, OrchestratorTree, OrchestratorView, TeamNode } from '@mobpilot/shared';

const at = new Date().toISOString();
const agent = (over: Partial<AgentNode>): AgentNode => ({
  kind: 'agent', id: 'ses_x', projectId: 'prj_1', title: 'Agent', mode: 'kickoff', status: 'done', live: false,
  createdAt: at, updatedAt: at, issues: [], ...over,
});
const lead = agent({ id: 'ses_lead', title: 'Release 2.3', role: 'lead', status: 'running', teamId: 'team_1', stats: { lastActivityAt: at, step: 'wait_for_team', costUsd: 0.12, tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, turns: 1, toolCalls: 4, toolErrors: 0, errorStreak: 0, helpers: [] } });
const admin = agent({
  id: 'ses_admin', title: 'Admin panel · Release 2.3', role: 'member', status: 'running', teamId: 'team_1', surface: { key: 'admin-panel', name: 'Admin panel' }, account: 'Work',
  issues: [{ kind: 'tool-errors', message: '3 tool calls failed in a row. The last one: web_act: Unknown ref: e7', at }],
  stats: { lastActivityAt: at, step: 'web_act · admin-panel', costUsd: 0.4, tokens: { input: 100, output: 40, cacheRead: 0, cacheWrite: 0 }, turns: 2, toolCalls: 30, toolErrors: 3, errorStreak: 3, helpers: [{ id: 'ag1', description: 'Read the release notes', status: 'done', startedAt: at, steps: 2 }] },
});
const user = agent({ id: 'ses_user', title: 'Web app · Release 2.3', role: 'member', status: 'waiting', teamId: 'team_1', surface: { key: 'web-app', name: 'Web app' }, issues: [{ kind: 'waiting', message: 'Needs you to answer a question: Login', at }] });
const team: TeamNode = {
  kind: 'team', id: 'team_1', projectId: 'prj_1', title: 'Release 2.3', mode: 'kickoff', status: 'running',
  surfaces: [{ key: 'web-app', name: 'Web app' }, { key: 'admin-panel', name: 'Admin panel' }], createdAt: at, updatedAt: at, lastActivityAt: at,
  costUsd: 0.52, handoffs: { open: 1, passed: 2, failed: 0, blocked: 0 }, issues: 2, children: [lead, admin, user],
};
const single = agent({ id: 'ses_old', title: 'Explore login', mode: 'explore', status: 'interrupted', issues: [{ kind: 'interrupted', message: 'MobPilot closed while this agent was working.', at }] });
const fullTree: OrchestratorTree = {
  limits: { maxAgents: 6, maxPerProject: 4, parallelByDefault: true, stalledMinutes: 10 },
  counts: { working: 3, waiting: 1, problems: 2, queued: 0 },
  projects: [{ id: 'prj_1', name: 'Leaders100', nodes: [team, single] }],
};
const details = (node: AgentNode): AgentDetails => ({
  node, problems: node.id === 'ses_admin' ? [{ seq: 41, at, kind: 'tool', tool: 'web_act', message: 'Unknown ref: e7' }] : [],
  handoffs: [{ id: 'h1', teamId: 'team_1', fromSession: 'ses_admin', fromSurface: 'admin-panel', toSurface: 'web-app', title: 'Member QA Tester approved', check: 'Sign in as the member', status: 'passed', note: 'Dashboard shows Active', createdAt: at, answeredAt: at }],
});

const views: OrchestratorView[] = [];
const post = vi.fn(async (_path: string, _body?: unknown) => ({}));
const go = vi.fn();
vi.mock('../../lib/api', () => ({ post: (p: string, b?: unknown) => post(p, b) }));
vi.mock('../../lib/query', () => ({ invalidate: vi.fn() }));
vi.mock('../../store/app', () => ({ useApp: (sel: (s: { go: typeof go }) => unknown) => sel({ go }) }));
vi.mock('../../lib/data', () => ({
  keys: { orchestrator: 'orchestrator', sessions: (id: string) => `p/${id}/sessions` },
  useSettings: () => ({ data: { orchestrator: { maxAgents: 6 } } }),
  useOrchestrator: (view: OrchestratorView) => {
    views.push(view);
    return { data: view === 'working' ? { ...fullTree, projects: [] } : fullTree, loading: false };
  },
  useAgentDetails: (_pid: string | null, sid: string | null) => {
    const node = [lead, admin, user, single].find((n) => n.id === sid);
    return { data: node ? details(node) : undefined, loading: false };
  },
}));

const { OrchestratorSection } = await import('./OrchestratorSection');
const save = vi.fn(async () => true);

afterEach(() => { cleanup(); post.mockClear(); go.mockClear(); save.mockClear(); views.length = 0; localStorage.clear(); });

const rowOf = (name: RegExp) => screen.getAllByRole('treeitem').find((r) => name.test(r.textContent ?? ''))!;

describe('Settings → Orchestrator', () => {
  it('should show every agent of a team run under its project, with a summary of what needs attention', () => {
    render(<OrchestratorSection save={save} />);

    expect(screen.getByText('3 working · 1 needs your input · 2 problems')).toBeTruthy();
    const rows = screen.getAllByRole('treeitem');
    expect(rows.map((r) => r.getAttribute('aria-level'))).toEqual(['1', '2', '3', '3', '3', '2']);
    expect(rowOf(/Team run/).textContent).toMatch(/2 agents · Web app, Admin panel/);
    expect(rowOf(/Admin panel agent/).textContent).toMatch(/1 problem/);
    // An agent's helpers stay hidden until it is opened.
    expect(screen.queryByText('Read the release notes')).toBeNull();
  });

  it('should review the agent picked: its problem, failed steps, helpers and hand-offs', () => {
    render(<OrchestratorSection save={save} />);

    fireEvent.click(rowOf(/Admin panel agent/));

    const pane = screen.getByRole('heading', { name: 'Admin panel · Release 2.3' }).closest('div')!.parentElement!;
    expect(within(pane).getByText('Tool calls failing')).toBeTruthy();
    expect(within(pane).getByText('3 tool calls failed in a row. The last one: web_act: Unknown ref: e7')).toBeTruthy();
    expect(within(pane).getByText('Unknown ref: e7')).toBeTruthy();
    expect(within(pane).getByText('Member QA Tester approved')).toBeTruthy();
    expect(within(pane).getByText('Read the release notes')).toBeTruthy();
    // The account it runs on, by its name in Settings → Agent.
    expect(within(pane).getByText('Account').nextElementSibling?.textContent).toBe('Work');

    fireEvent.click(within(pane).getByRole('button', { name: 'Open conversation' }));
    expect(go).toHaveBeenCalledWith('studio', { projectId: 'prj_1', sessionId: 'ses_admin' });
  });

  it('should move through the tree with the keyboard and close a team run', () => {
    render(<OrchestratorSection save={save} />);
    const teamRow = rowOf(/Team run/);

    fireEvent.keyDown(teamRow, { key: 'ArrowDown' });
    expect(rowOf(/Release 2\.3Lead/).getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(rowOf(/Release 2\.3Lead/), { key: 'ArrowLeft' });
    fireEvent.keyDown(teamRow, { key: 'ArrowLeft' });

    expect(teamRow.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getAllByRole('treeitem')).toHaveLength(3);
  });

  it('should dismiss an interrupted agent so it no longer needs attention', async () => {
    render(<OrchestratorSection save={save} />);
    fireEvent.click(rowOf(/Explore login/));

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/sessions/ses_old/stop', undefined));
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
  });

  it('should sum up the limits on one line, and open the form on request', () => {
    render(<OrchestratorSection save={save} />);
    expect(screen.getByText('Up to 6 agents at once, 4 per project · stuck after 10 minutes without activity · portals tested in parallel by default')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Agents at once' })).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Change limits' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Agents at once' })).toBeTruthy();
  });

  it('should save new limits and refuse a number out of range', () => {
    render(<OrchestratorSection save={save} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change limits' }));
    const atOnce = screen.getByRole('textbox', { name: 'Agents at once' });

    fireEvent.change(atOnce, { target: { value: '20' } });
    expect(screen.getByText('Enter a whole number from 1 to 12')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(atOnce, { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).toHaveBeenCalledWith({ orchestrator: { maxAgents: 8, maxPerProject: 4, stalledMinutes: 10 } }, 'Orchestrator limits saved');
  });

  it('should show the same agents as a tree of boxes, and remember that choice', () => {
    const { unmount } = render(<OrchestratorSection save={save} />);
    expect(screen.getByRole('tab', { name: 'List' }).getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByRole('tab', { name: 'Tree' }));

    expect(screen.getAllByRole('treeitem').map((r) => r.getAttribute('aria-level'))).toEqual(['1', '2', '3', '3', '3', '2']);
    // In a team run's branch an agent goes by its part in the run; the run's name is on the box before it.
    expect(rowOf(/^Admin panel agent/).textContent).toMatch(/Workingweb_act · admin-panel.*1 problem/);
    unmount();
    render(<OrchestratorSection save={save} />);
    expect(screen.getByRole('tab', { name: 'Tree' }).getAttribute('aria-selected')).toBe('true');
  });

  it('should review the box picked in the tree and open its helpers', () => {
    localStorage.setItem('mp.orchestrator.layout', 'tree');
    render(<OrchestratorSection save={save} />);

    fireEvent.click(rowOf(/^Admin panel agent/));
    expect(screen.getByRole('heading', { name: 'Admin panel · Release 2.3' })).toBeTruthy();

    fireEvent.click(within(rowOf(/^Admin panel agent/)).getByRole('button', { name: 'Open, 1 inside' }));
    expect(rowOf(/^Read the release notes/).getAttribute('aria-level')).toBe('4');

    fireEvent.click(rowOf(/^Leaders100/));
    expect(screen.getAllByRole('treeitem')).toHaveLength(1);
  });

  it('should filter to working agents and offer the way back when none work', () => {
    render(<OrchestratorSection save={save} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Working now' }));

    expect(views.at(-1)).toBe('working');
    expect(screen.getByText('No agents are working now')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all recent agents' }));
    expect(views.at(-1)).toBe('recent');
  });
});
