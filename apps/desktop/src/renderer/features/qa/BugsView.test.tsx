// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Bug, BugPlace, BugRetest, PassView, Project } from '@mobpilot/shared';

const post = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ id: 'bug_new' }));
const download = vi.fn(async (..._a: unknown[]) => {});
class ApiError extends Error {
  constructor(public status: number, message: string, public data: Record<string, string> = {}) { super(message); }
}
vi.mock('../../lib/api', () => ({
  apiUrl: (p: string) => `http://127.0.0.1:8686/api/v1${p}?token=t`, ApiError, get: vi.fn(async () => []),
  del: vi.fn(), download: (...a: unknown[]) => download(...a), post: (...a: unknown[]) => post(...a), put: vi.fn(async () => ({})),
}));

const bug = (id: string, title: string, extra: Partial<Bug> = {}): Bug => ({
  id, projectId: 'prj_1', title, severity: 'Medium', steps: ['Open'], expected: 'Works', actual: 'Broken',
  environment: 'OnePlus · Android 15 · Dev', attachments: [], status: 'open', createdAt: '2026-11-20T10:00:00Z', updatedAt: '', ...extra,
});
// Older bugs: no `surface`, the side is in the title or the environment line.
const bugs: Bug[] = [
  bug('b1', 'Buyer Demands – Mobile – Dev – Quantity has no upper limit'),
  bug('b2', 'Admin Orders – Web – Dev – Export ignores the date filter', { environment: 'Web · https://admin.example.com · Chromium (Playwright) · Dev' }),
  bug('b3', 'Login shows no error', { environment: 'Web · https://app.example.com · Chromium (Playwright) · Dev', status: 'closed' }),
  bug('b4', 'Profile – Mobile – Dev – Photo is cropped', { surface: 'app' }),
];
/** The retest or regression pass the agent is working through (null: none). */
let active: PassView | null = null;
let list: Bug[] = bugs;
vi.mock('../../lib/data', () => ({
  keys: {
    bugs: (id: string) => `p/${id}/bugs`, summary: (id: string) => `p/${id}/s`, passes: (id: string) => `p/${id}/passes`,
    sessions: (id: string) => `p/${id}/sessions`, artifacts: (id: string) => `p/${id}/artifacts`,
  },
  useBugs: () => ({ data: list, loading: false, error: undefined }),
  useSettings: () => ({ data: undefined, loading: false, error: undefined }),
  useActivePass: () => ({ data: active, loading: false, error: undefined }),
  usePass: () => ({ data: undefined, loading: false, error: undefined }),
}));
vi.mock('./Evidence', () => ({ EvidenceStrip: () => null, bugRegions: () => [] }));

const { BugsView } = await import('./BugsView');
const { useApp } = await import('../../store/app');
const android = { id: 'prj_1', name: 'Farm', platform: 'android', env: 'Dev', module: 'GEN', appPackage: 'com.farm' } as Project;
const withWeb = { ...android, webUrls: [{ kind: 'admin', url: 'https://admin.example.com' }] } as Project;
const titles = () => screen.getAllByRole('button').map((b) => b.querySelector('.line-clamp-2')?.textContent).filter(Boolean);
const view = (over: Partial<PassView['summary']['bugs']> = {}): PassView => ({
  pass: {
    id: 'pass_1', projectId: 'prj_1', sessionId: 'ses_9', kind: 'retest', scope: { retestBugs: true, runScripts: false }, bugIds: ['b1', 'b4'], scriptIds: [],
    counts: { total: 0, passed: 0, failed: 0, blocked: 0, notRun: 0, regressions: 0, excluded: 0 }, environment: 'Pixel', createdAt: '', updatedAt: '',
  },
  session: { id: 'ses_9', status: 'running', live: true },
  summary: {
    cases: { total: 0, passed: 0, failed: 0, blocked: 0, notRun: 0, regressions: 0, excluded: 0 },
    bugs: { total: 2, fixed: 0, stillFailing: 0, blocked: 0, notRetested: 2, reported: 0, ...over }, scripts: { total: 0, run: 0, passed: 0, failed: 0 },
  },
});

afterEach(() => { cleanup(); post.mockReset(); post.mockImplementation(async () => ({ id: 'bug_new' })); active = null; list = bugs; localStorage.clear(); useApp.setState({ deviceId: null, view: 'bugs', sessionId: null }); });

describe('Bugs → App and Web tabs', () => {
  it('splits bugs into App and Web, reading older bugs from their title or environment', () => {
    render(<BugsView project={withWeb} />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['All4', 'App2', 'Web2']);
    fireEvent.click(screen.getByRole('tab', { name: /web/i }));
    expect(titles()).toEqual(['Admin Orders – Web – Dev – Export ignores the date filter', 'Login shows no error']);
    // Status counts follow the tab.
    expect(screen.getByRole('button', { name: /closed 1/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /app/i }));
    expect(titles()).toEqual(['Buyer Demands – Mobile – Dev – Quantity has no upper limit', 'Profile – Mobile – Dev – Photo is cropped']);
    expect(screen.getByRole('button', { name: /closed 0/i })).toBeTruthy();
  });

  it('has no tabs when the project has no web side', () => {
    render(<BugsView project={android} />);
    expect(screen.queryByRole('tab')).toBeNull();
    expect(titles()).toHaveLength(4);
  });

  it('reports a bug by hand on the side of the open tab', async () => {
    render(<BugsView project={withWeb} />);
    fireEvent.click(screen.getByRole('tab', { name: /web/i }));
    fireEvent.click(screen.getByRole('button', { name: /report bug/i }));
    const dialog = within(screen.getByRole('dialog'));
    const where = dialog.getByRole('combobox', { name: 'Where is the bug?' }) as HTMLSelectElement;
    expect(where.value).toBe('web');
    const boxes = dialog.getAllByRole('textbox');
    fireEvent.change(boxes[0]!, { target: { value: 'Admin – Web – Dev – Logout keeps the session' } });
    fireEvent.change(dialog.getByText('Steps to reproduce').closest('label')!.querySelector('textarea')!, { target: { value: 'Log in\nLog out\nPress Back' } });
    fireEvent.change(dialog.getByText('Expected').closest('label')!.querySelector('textarea')!, { target: { value: 'Login page' } });
    fireEvent.change(dialog.getByText('Actual').closest('label')!.querySelector('textarea')!, { target: { value: 'Dashboard' } });
    fireEvent.click(dialog.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]![1]).toMatchObject({ surface: 'web' });
  });

  it('exports a PDF of the open tab only', async () => {
    render(<BugsView project={withWeb} />);
    fireEvent.click(screen.getByRole('tab', { name: /web/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Export Web PDF report' }));
    await waitFor(() => expect(download).toHaveBeenCalledWith('/projects/prj_1/reports/bugs.pdf?surface=web', 'Farm-Web-bug-report.pdf'));
    fireEvent.click(screen.getByRole('tab', { name: /all/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF report' }));
    await waitFor(() => expect(download).toHaveBeenLastCalledWith('/projects/prj_1/reports/bugs.pdf', 'Farm-bug-report.pdf'));
  });
});

describe('Bugs → Retest', () => {
  it('retests the open bugs of the Web tab in the browser, without a device, and opens Studio', async () => {
    post.mockImplementationOnce(async () => ({ ...view(), session: { id: 'ses_9', status: 'running', live: true } }));
    render(<BugsView project={withWeb} />);
    fireEvent.click(screen.getByRole('tab', { name: /web/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Retest open bugs' }));
    const dialog = within(screen.getByRole('dialog'));
    // The closed web bug is not offered; the open one is.
    expect(dialog.getByText('Admin Orders – Web – Dev – Export ignores the date filter')).toBeTruthy();
    expect(dialog.queryByText('Login shows no error')).toBeNull();
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Build 2.3.1 has the fixes' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Start retest' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/bugs/retest', { bugIds: ['b2'], target: 'web', notes: 'Build 2.3.1 has the fixes' }));
    await waitFor(() => expect(useApp.getState().view).toBe('studio'));
    expect(useApp.getState().sessionId).toBe('ses_9');
  });

  it('needs a device for an app bug, and retests it on the selected device', async () => {
    render(<BugsView project={android} />);
    fireEvent.click(screen.getByRole('button', { name: 'Retest bug' }));
    let dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/1 app bug needs a device/)).toBeTruthy();
    expect((dialog.getByRole('button', { name: 'Start retest' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    useApp.setState({ deviceId: 'emulator-5554' });
    post.mockImplementationOnce(async () => view());
    render(<BugsView project={android} />);
    fireEvent.click(screen.getByRole('button', { name: 'Retest bug' }));
    dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Start retest' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/bugs/retest', { bugIds: ['b1'], deviceId: 'emulator-5554', notes: undefined }));
  });

  it('names the session in the way when the start is refused, and can stop it', async () => {
    useApp.setState({ deviceId: 'emulator-5554' });
    post.mockImplementationOnce(async () => { throw new ApiError(409, 'The agent is working on "Explore checkout". Wait for it to finish or stop it first.', { sessionId: 'ses_busy', projectId: 'prj_1' }); });
    render(<BugsView project={android} />);
    fireEvent.click(screen.getByRole('button', { name: 'Retest bug' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Start retest' }));
    await waitFor(() => expect(dialog.getByText(/working on "Explore checkout"/)).toBeTruthy());
    fireEvent.click(dialog.getByRole('button', { name: 'Stop it' }));
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/projects/prj_1/sessions/ses_busy/stop'));
  });

  it('while a pass runs: shows its progress and does not start another one', () => {
    active = view({ fixed: 1, notRetested: 1 });
    render(<BugsView project={android} />);
    expect(screen.getByText('Retesting 2 bugs…')).toBeTruthy();
    expect(screen.getByText('1 fixed · 1 to go')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Retest open bugs' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Retest bug' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the retest history and the last retest on the row; reopening keeps a filed bug filed', async () => {
    const put = (await import('../../lib/api')).put as ReturnType<typeof vi.fn>;
    list = [bug('b9', 'Checkout total ignores the coupon', {
      status: 'closed', external: { system: 'jira', id: 'QA-12', url: 'https://jira.example.com/QA-12' },
      retests: [{ id: 'rt_1', sessionId: 'ses_9', passId: 'pass_1', result: 'fixed', note: 'Coupon applied, total correct', attempts: 2, environment: 'Pixel 8', attachments: [], at: '2026-12-07T09:00:00Z' }],
    })];
    render(<BugsView project={android} />);
    expect(screen.getByText('Retest passed')).toBeTruthy();
    expect(screen.getByText('Retest history')).toBeTruthy();
    expect(screen.getByText('Coupon applied, total correct')).toBeTruthy();
    expect(screen.getByText(/checked 2 times/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reopen bug' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/projects/prj_1/bugs/b9', { status: 'filed' }));
  });
});

describe('Bugs → common bugs', () => {
  const place = (id: string, module: string, extra: Partial<BugPlace> = {}): BugPlace => ({ id, module, attachments: [], foundAt: '2026-12-01T09:00:00Z', addedAt: '2026-12-01T09:00:00Z', ...extra });
  const common = (extra: Partial<Bug> = {}): Bug => bug('c1', 'Common bug – Mobile – Dev – Placeholder text is cropped', {
    surface: 'app', testCaseCode: 'TC_PROD_001',
    places: [place('p1', 'Add Produce', { testCaseCode: 'TC_PROD_001' }), place('p2', 'Edit Profile', { testCaseCode: 'TC_PROF_002', note: 'The Country field' }), place('p3', 'Reports')],
    ...extra,
  });
  const retest = (placeId: string, result: 'fixed' | 'still-failing'): BugRetest => ({ id: `rt_${placeId}`, sessionId: 's', passId: 'pass_1', placeId, result, note: 'Checked', attempts: 1, environment: 'Pixel', attachments: [], at: '2026-12-08T09:00:00Z' });

  it('labels the bug, lists every place with how its retest went, and says what the ticket is missing', () => {
    list = [common({
      status: 'filed', external: { system: 'jira', id: 'QA-7', url: 'https://jira.example.com/QA-7', places: 1 },
      retests: [retest('p1', 'fixed'), retest('p2', 'still-failing')],
    })];
    render(<BugsView project={android} />);
    // On the row and in the details.
    expect(screen.getAllByText('Common bug · 3 places')).toHaveLength(2);
    expect(screen.getByText('1 of 3 places still fail')).toBeTruthy();
    expect(screen.getByText('TC_PROD_001 +1')).toBeTruthy();
    const places = within(screen.getByText('Found in 3 places').closest('section')!);
    expect(places.getAllByRole('listitem').map((x) => x.textContent)).toEqual([
      expect.stringContaining('Add Produce'), expect.stringContaining('Edit Profile'), expect.stringContaining('Reports'),
    ]);
    expect(places.getByText('The Country field')).toBeTruthy();
    expect(screen.getByText('2 places added since it was filed. Update the ticket in Jira.')).toBeTruthy();
  });

  it('splits one place off', async () => {
    list = [common()];
    const { ConfirmHost } = await import('../../ui');
    render(<><BugsView project={android} /><ConfirmHost /></>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Make this place its own bug' })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Split it off' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/bugs/c1/split', { placeId: 'p2' }));
  });

  it('merges the bugs the user selects, under a title that fits every place', async () => {
    list = [bug('b1', 'Login – Mobile – Dev – Save button does nothing', { createdAt: '2026-11-21T10:00:00Z' }), bug('b2', 'Reports – Mobile – Dev – Export button is dead', { createdAt: '2026-11-20T10:00:00Z' }), bug('b3', 'Orders – Mobile – Dev – Total is wrong')];
    post.mockImplementationOnce(async () => common({ id: 'b2' }));
    render(<BugsView project={android} />);
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    const mergeButton = () => screen.getByRole('button', { name: 'Merge' }) as HTMLButtonElement;
    expect(mergeButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Save button does nothing/ }));
    fireEvent.click(screen.getByRole('button', { name: /Export button is dead/ }));
    fireEvent.click(mergeButton());
    const dialog = within(screen.getByRole('dialog'));
    // The oldest bug is the one that stays.
    const title = dialog.getByRole('textbox') as HTMLInputElement;
    expect(title.value).toBe('Export button is dead');
    fireEvent.change(title, { target: { value: 'Buttons do nothing when tapped' } });
    expect(dialog.getByText('Common bug – Mobile – Dev – Buttons do nothing when tapped')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Merge 2 bugs' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/bugs/merge', { bugIds: ['b1', 'b2'], title: 'Buttons do nothing when tapped' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('suggests the bugs that look like one problem, and keeps a group the user turned down away', () => {
    list = [
      bug('b1', 'Add Produce – Mobile – Dev – Placeholder text is cropped'), bug('b2', 'Profile – Mobile – Dev – Placeholder of the Country field is cut off'),
      bug('b3', 'Reports – Mobile – Dev – Placeholder is truncated'), bug('b4', 'Orders – Mobile – Dev – Total is wrong'),
    ];
    render(<BugsView project={android} />);
    expect(screen.getByText('3 bugs look like the same problem')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(within(screen.getByRole('dialog')).getAllByRole('checkbox')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Not the same' }));
    expect(screen.queryByText(/look like the same problem/)).toBeNull();
    cleanup();
    render(<BugsView project={android} />);
    expect(screen.queryByText(/look like the same problem/)).toBeNull();
  });

  it('does not merge app and web bugs, nor while a pass runs', () => {
    list = [bug('b1', 'Login – Mobile – Dev – Name is cut off', { surface: 'app' }), bug('b2', 'Login – Web – Dev – Name is cut off', { surface: 'web' })];
    const { unmount } = render(<BugsView project={withWeb} />);
    expect(screen.queryByText(/look like the same problem/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    fireEvent.click(screen.getByRole('button', { name: /Login – Mobile/ }));
    fireEvent.click(screen.getByRole('button', { name: /Login – Web/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    expect(within(screen.getByRole('dialog')).getByText(/merge the two sides separately/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Merge 2 bugs' }) as HTMLButtonElement).disabled).toBe(true);
    unmount();
    active = view();
    render(<BugsView project={withWeb} />);
    expect((screen.getByRole('button', { name: 'Merge' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
