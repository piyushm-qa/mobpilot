// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Project } from '@mobpilot/shared';
import type { SessionRow } from '../../lib/data';

const post = vi.fn(async (..._a: unknown[]) => ({ delivered: true }));
vi.mock('../../lib/api', () => ({ post: (...a: unknown[]) => post(...a), get: vi.fn(), subscribe: vi.fn() }));
let sessions: SessionRow[] = [];
vi.mock('../../lib/data', () => ({
  // The agent model picker reads the settings.
  useSettings: () => ({ data: {} }),
  // Both programs as the server reports them: Claude Code ready, Codex not installed.
  useAgentHarnesses: () => ({ data: { claude: { ready: true, detail: 'Ready' }, codex: { ready: false, detail: 'Codex not found.', models: [] } } }),
  isOlderApi: () => false,
  keys: { sessions: (id: string) => `p/${id}/ss` },
  useSessions: () => ({ data: sessions, loading: false, error: undefined }),
}));
let items: unknown[] = [];
vi.mock('../studio/useSession', () => ({ useSession: (_p: string, id: string | null) => ({ items: id ? items : [], todos: [], status: undefined, liveText: '', session: undefined, error: null }) }));
const go = vi.fn();
vi.mock('../../store/app', () => ({ useApp: (sel: (s: { go: typeof go }) => unknown) => sel({ go }) }));

const { AgentConsole, pickSession, plainLine } = await import('./AgentConsole');
const project = { id: 'prj_1', name: 'Farm', platform: 'android' } as Project;
const row = (id: string, title: string, status: SessionRow['status'], updatedAt: string): SessionRow =>
  ({ id, projectId: 'prj_1', title, mode: 'testcases', status, live: status === 'running' || status === 'waiting', createdAt: updatedAt, updatedAt });

afterEach(() => { cleanup(); sessions = []; items = []; post.mockClear(); go.mockClear(); localStorage.clear(); });

describe('Test cases → agent console', () => {
  it('talks to the session writing cases here, else a live one, else the latest', () => {
    const old = row('s1', 'Explore', 'done', '2026-11-20T10:00:00Z');
    const live = row('s2', 'Generate test cases', 'running', '2026-11-19T10:00:00Z');
    const recent = row('s3', 'Security', 'stopped', '2026-11-23T10:00:00Z');
    expect(pickSession([old, live, recent])?.id).toBe('s2');
    expect(pickSession([old, recent])?.id).toBe('s3');
    expect(pickSession([old, live, recent], null, 's1')?.id).toBe('s1');
    expect(pickSession([old, live, recent], 's3', 's1')?.id).toBe('s3');
    expect(pickSession([])).toBeUndefined();
  });

  it('sends an instruction to the running session and shows what the agent is doing', async () => {
    sessions = [row('s2', 'Generate test cases', 'running', '2026-11-23T10:00:00Z')];
    items = [{ t: 'tool', key: '1', id: 't1', name: 'mcp__mobpilot__save_test_cases', input: {}, ts: '' }];
    render(<AgentConsole project={project} />);
    // Only the pill shows in the box; the agent's latest line is in its list.
    expect(screen.queryByText('Using save test cases')).toBeNull();
    expect(screen.queryByText(/Enter to send/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '1 agent' }));
    expect(screen.getByText('Using save test cases')).toBeTruthy();
    const box = screen.getByRole('textbox', { name: 'Message to the agent' }) as HTMLTextAreaElement;
    expect(box.placeholder).toMatch(/while it works/);
    fireEvent.change(box, { target: { value: 'Add negative cases for OTP' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/sessions/s2/messages', { text: 'Add negative cases for OTP' }));
  });

  it('shows the agents in a pill; picking one there switches the box to it', () => {
    sessions = [row('s2', 'Generate test cases', 'running', '2026-11-23T10:00:00Z'), row('s1', 'Explore', 'done', '2026-11-20T10:00:00Z')];
    render(<AgentConsole project={project} />);
    fireEvent.click(screen.getByRole('button', { name: '1 agent' }));
    const menu = screen.getByRole('menu', { name: 'Agents' });
    expect(within(menu).getAllByRole('menuitemradio').map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /Explore/ }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect((screen.getByRole('textbox', { name: 'Message to the agent' }) as HTMLTextAreaElement).placeholder).toMatch(/Continue this session/);
  });

  it('counts only working agents and opens the picked conversation in Studio', () => {
    sessions = [row('s1', 'Explore', 'done', '2026-11-20T10:00:00Z')];
    render(<AgentConsole project={project} />);
    fireEvent.click(screen.getByRole('button', { name: '0 agents' }));
    fireEvent.click(screen.getByRole('button', { name: /Open this conversation in Studio/ }));
    expect(go).toHaveBeenCalledWith('studio', { sessionId: 's1' });
  });

  it('shows the latest agent line without markdown marks', () => {
    expect(plainLine("I've saved **882 test cases** across 49 modules, see [the list](x).")).toBe("I've saved 882 test cases across 49 modules, see the list.");
    expect(plainLine('Intro\n\n- Ran `TC_LOGIN_001`')).toBe('Ran TC_LOGIN_001');
  });

  it('points to Studio when the project has no session yet', () => {
    render(<AgentConsole project={project} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '0 agents' }));
    fireEvent.click(screen.getByRole('button', { name: /Start or manage agents in Studio/ }));
    expect(go).toHaveBeenCalledWith('studio', {});
  });
});
