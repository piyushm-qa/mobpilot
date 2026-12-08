// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Bug, Project, Script, TestCase } from '@mobpilot/shared';

const post = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ id: 'ses_1' }));
class ApiError extends Error {
  constructor(public status: number, message: string, public data: Record<string, string> = {}) { super(message); }
}
vi.mock('../../lib/api', () => ({ post: (...a: unknown[]) => post(...a), del: vi.fn(), get: vi.fn(), ApiError }));
let cases: TestCase[] = [];
let bugs: Bug[] = [];
let scripts: Script[] = [];
let devicePlatform: 'android' | 'ios' | undefined;
vi.mock('../../lib/data', () => ({
  keys: {
    sessions: (id: string) => `p/${id}/ss`, passes: (id: string) => `p/${id}/passes`, bugs: (id: string) => `p/${id}/bugs`, summary: (id: string) => `p/${id}/s`,
  },
  useDocs: () => ({ data: [{ id: 'd', name: 'SOW.pdf', kind: 'sow' }] }),
  useTestCases: () => ({ data: cases }),
  useBugs: () => ({ data: bugs }),
  useScripts: () => ({ data: scripts }),
  useSessions: () => ({ data: [], loading: false }),
  useActivePass: () => ({ data: null }),
  usePass: () => ({ data: undefined }),
  useDevicePlatform: (id: string | null) => (id ? devicePlatform : undefined),
}));
vi.mock('../projects/DocsPanel', () => ({ DocsPanel: () => null }));
vi.mock('../qa/Evidence', () => ({ EvidenceStrip: () => null, HighlightedShot: () => null, ShotLightbox: () => null }));
// After a start the panel opens the conversation: an empty, running one is enough here.
let items: unknown[] = [];
let session: unknown;
vi.mock('./useSession', () => ({ useSession: () => ({ items, todos: [], status: 'running', liveText: '', session, error: undefined }) }));

const { AgentPanel } = await import('./AgentPanel');
const { useApp } = await import('../../store/app');
const { useStudio } = await import('./state');

const base = {
  id: 'prj_1', name: 'Farm', platform: 'android', appPackage: 'com.farm.app', env: 'Dev', module: 'GEN',
  description: '', agentInstructions: '', createdAt: '', updatedAt: '',
} as Project;
const withWeb = { ...base, startUrl: 'https://app.farm.example.com', webUrls: [{ kind: 'web', url: 'https://app.farm.example.com' }] } as Project;
const webButton = () => screen.queryByRole('button', { name: /start testing on web/i });

afterEach(() => {
  cleanup(); post.mockReset(); post.mockImplementation(async () => ({ id: 'ses_1' }));
  cases = []; bugs = []; scripts = []; items = []; session = undefined; devicePlatform = undefined;
  useApp.setState({ deviceId: null, sessionId: null }); useStudio.setState({ surface: 'app' });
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

describe('Studio → Start testing on web', () => {
  it('is not offered when the project has no web URL', () => {
    useApp.setState({ deviceId: null, sessionId: null });
    render(<AgentPanel project={base} />);
    expect(webButton()).toBeNull();
    expect(screen.getByText(/No phone selected/)).toBeTruthy();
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
