// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Project } from '@mobpilot/shared';

const post = vi.fn(async (..._a: unknown[]) => ({ id: 'ses_1' }));
vi.mock('../../lib/api', () => ({ post: (...a: unknown[]) => post(...a), del: vi.fn(), get: vi.fn() }));
vi.mock('../../lib/data', () => ({
  keys: { sessions: (id: string) => `p/${id}/ss` },
  useDocs: () => ({ data: [{ id: 'd', name: 'SOW.pdf', kind: 'sow' }] }),
  useTestCases: () => ({ data: [] }),
  useSessions: () => ({ data: [], loading: false }),
}));
vi.mock('../projects/DocsPanel', () => ({ DocsPanel: () => null }));
vi.mock('../qa/Evidence', () => ({ EvidenceStrip: () => null, HighlightedShot: () => null, ShotLightbox: () => null }));
// After a start the panel opens the conversation: an empty, running one is enough here.
vi.mock('./useSession', () => ({ useSession: () => ({ items: [], todos: [], status: 'running', liveText: '', session: undefined, error: undefined }) }));

const { AgentPanel } = await import('./AgentPanel');
const { useApp } = await import('../../store/app');
const { useStudio } = await import('./state');

const base = {
  id: 'prj_1', name: 'Farm', platform: 'android', appPackage: 'com.farm.app', env: 'Dev', module: 'GEN',
  description: '', agentInstructions: '', createdAt: '', updatedAt: '',
} as Project;
const withWeb = { ...base, startUrl: 'https://app.farm.example.com', webUrls: [{ kind: 'web', url: 'https://app.farm.example.com' }] } as Project;
const webButton = () => screen.queryByRole('button', { name: /start testing on web/i });

afterEach(() => { cleanup(); post.mockClear(); useApp.setState({ deviceId: null, sessionId: null }); useStudio.setState({ surface: 'app' }); });

describe('Studio → Start testing on web', () => {
  it('is not offered when the project has no web URL', () => {
    useApp.setState({ deviceId: null, sessionId: null });
    render(<AgentPanel project={base} />);
    expect(webButton()).toBeNull();
    expect(screen.getByText(/No Android device selected/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /start session/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('with no device but a web URL, starts a web-only session and shows the browser', async () => {
    useApp.setState({ deviceId: null, sessionId: null });
    render(<AgentPanel project={withWeb} />);
    expect(screen.getByText(/or test the web now/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /start on device/i }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(webButton()!);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/sessions', { mode: 'kickoff', goal: '', target: 'web' }));
    expect(useStudio.getState().surface).toBe('web');
  });

  it('with a device connected, still offers the web as a second option', async () => {
    useApp.setState({ deviceId: 'emulator-5554', sessionId: null });
    render(<AgentPanel project={withWeb} />);
    expect(webButton()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /start on device/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/sessions', { mode: 'kickoff', goal: '', deviceId: 'emulator-5554' }));
  });
});
