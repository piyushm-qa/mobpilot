// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Project, ProjectDoc, RegenerationView, TestCase } from '@mobpilot/shared';

const download = vi.fn(async () => {});
const post = vi.fn(async (..._a: unknown[]) => ({}));
const put = vi.fn(async (..._a: unknown[]) => ({}));
const get = vi.fn(async (..._a: unknown[]): Promise<unknown> => []);
vi.mock('../../lib/api', () => ({
  download: (...a: unknown[]) => download(...(a as [])),
  apiUrl: (p: string) => `http://127.0.0.1:8686/api/v1${p}?token=t`,
  ApiError: class extends Error {}, del: vi.fn(), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a), get: (...a: unknown[]) => get(...a),
}));
const confirm = vi.fn(async () => true);
vi.mock('../../ui', async (orig) => ({ ...(await orig<typeof import('../../ui')>()), confirmDialog: () => confirm() }));

const tc = (code: string, module: string, title: string, extra: Partial<TestCase> = {}): TestCase => ({
  id: `id_${code}`, projectId: 'prj_1', code, title, module, type: 'Functional', priority: 'High',
  preconditions: '', steps: ['Open app'], expected: 'Home shown', status: 'pending', createdAt: '', updatedAt: '', ...extra,
});
let cases = [tc('TC_LOGIN_001', 'LOGIN', 'Login works', { status: 'passed' }), tc('TC_LOGIN_002', 'LOGIN', 'Remember me'), tc('TC_CART_001', 'CART', 'Add to cart')];
let regen: RegenerationView | null = null;
let docs: Partial<ProjectDoc>[] = [];
let generation: { session: { id: string; status: string; live: boolean }; saved: number } | null = null;
vi.mock('./AgentConsole', () => ({ AgentConsole: () => null }));
vi.mock('../../lib/data', () => ({
  // The agent model picker reads the settings.
  useSettings: () => ({ data: {} }),
  keys: {
    testCases: (id: string) => `p/${id}/testcases`, regeneration: (id: string) => `p/${id}/regen`, generation: (id: string) => `p/${id}/gen`,
    summary: (id: string) => `p/${id}/s`, sessions: (id: string) => `p/${id}/ss`, passes: (id: string) => `p/${id}/passes`, bugs: (id: string) => `p/${id}/bugs`, project: (id: string) => `p/${id}`, projects: 'projects',
  },
  useTestCases: () => ({ data: cases, loading: false, error: undefined }),
  useRegeneration: () => ({ data: regen, loading: false, error: undefined }),
  useDocs: () => ({ data: docs, loading: false, error: undefined }),
  useGeneration: () => ({ data: generation, loading: false, error: undefined }),
}));

const { TestCasesView } = await import('./TestCasesView');
const project = { id: 'prj_1', name: 'Shop', platform: 'android', env: 'Dev', module: 'GEN' } as Project;

const baseCases = cases;
afterEach(() => { cleanup(); regen = null; docs = []; generation = null; cases = baseCases; post.mockClear(); put.mockClear(); confirm.mockClear(); localStorage.clear(); });

describe('Test cases → Export CSV', () => {
  it('downloads through the API helper instead of navigating the app window to the API', async () => {
    const { container } = render(<TestCasesView project={project} />);
    // A cross-origin <a download> makes Electron navigate the window, which the app (rightly) blocks.
    expect(container.querySelector('a[href*="testcases.csv"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    await waitFor(() => expect(download).toHaveBeenCalledWith('/projects/prj_1/testcases.csv', expect.stringMatching(/\.csv$/)));
  });
});

describe('Test cases → Regenerate', () => {
  it('warns that the chosen cases are deleted and starts the regeneration with what changed', async () => {
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByRole('button', { name: /^regenerate$/i }));
    const scope = screen.getByRole('combobox', { name: /which test cases/i });
    expect(within(scope).getAllByRole('option').map((o) => o.textContent)).toEqual(['All modules (3 cases)', 'CART (1 case)', 'LOGIN (2 cases)']);
    fireEvent.change(scope, { target: { value: 'LOGIN' } });
    // The user is told up front that the cases (and their results) are deleted and numbering restarts.
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/1 have a pass\/fail result today/)).toBeTruthy();
    expect(dialog.getByText(/numbered from 001 again \(TC_LOGIN_001/)).toBeTruthy();
    expect(dialog.getByText(/Restore/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/OTP instead of a password/), { target: { value: 'OTP login' } });
    fireEvent.click(screen.getByRole('button', { name: /delete 2 and regenerate/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/regenerate', { module: 'LOGIN', instructions: 'OTP login', depth: 'standard', deviceId: undefined }));
  });

  /** LOGIN regenerated: both old cases deleted, two new ones written (numbered from 001 again). */
  const reviewView = (added = [tc('TC_LOGIN_001', 'LOGIN', 'Login with OTP', { id: 'id_new_1' }), tc('TC_LOGIN_002', 'LOGIN', 'Wrong OTP rejected', { id: 'id_new_2' })]): RegenerationView => ({
    regeneration: { id: 'rgn_1', projectId: 'prj_1', sessionId: 'ses_1', module: 'LOGIN', state: 'review', createdAt: '', updatedAt: '', total: 2 },
    session: { id: 'ses_1', status: 'done', live: false },
    diff: { added, deleted: [cases[0]!, cases[1]!] },
  });

  it('shows the new set and the deleted old cases, disables a second regeneration, and keeps the new set after confirming', async () => {
    regen = reviewView();
    render(<TestCasesView project={project} />);
    expect((screen.getByRole('button', { name: /^regenerate$/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('2 new written · 2 old deleted');
    fireEvent.click(screen.getByRole('button', { name: /^review$/i }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Login with OTP')).toBeTruthy();
    expect(dialog.getByText('Wrong OTP rejected')).toBeTruthy();
    // The old cases are listed only on request.
    expect(dialog.queryByText('Remember me')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: /show old cases/i }));
    expect(dialog.getByText('Remember me')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: /keep new test cases/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/regeneration/rgn_1/keep', {}));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('cannot keep an empty new set: only Restore is offered', () => {
    regen = reviewView([]);
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByRole('button', { name: /^review$/i }));
    expect(screen.getByText(/did not write any test case/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /keep new test cases/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /restore previous version/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('restores the previous version only after confirmation', async () => {
    regen = reviewView();
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByRole('button', { name: /^review$/i }));
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: /restore previous version/i }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /restore previous version/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/regeneration/rgn_1/restore'));
  });
});

describe('Test cases → Clean up', () => {
  it('starts with the depth and what to keep, and says that nothing is removed before approval', async () => {
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByRole('button', { name: /^clean up$/i }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Nothing is removed before that.')).toBeTruthy();
    fireEvent.change(dialog.getByPlaceholderText(/Keep every payment case/), { target: { value: 'Keep LOGIN' } });
    fireEvent.click(dialog.getByRole('button', { name: /start clean-up/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/cleanup', { depth: 'standard', instructions: 'Keep LOGIN' }));
  });

  /** Remember me merged into Login works. */
  const cleanUp = (state: 'running' | 'review', status: 'waiting' | 'done'): RegenerationView => ({
    regeneration: { id: 'rgn_2', projectId: 'prj_1', sessionId: 'ses_2', kind: 'cleanup', state, createdAt: '', updatedAt: '', total: 3 },
    session: { id: 'ses_2', status, live: state === 'running' },
    diff: { added: [], deleted: state === 'review' ? [baseCases[1]!] : [], ...(state === 'review' ? { changed: [baseCases[0]!] } : {}) },
  });

  it('says what it waits for while the user decides, and blocks a second clean-up', () => {
    regen = cleanUp('running', 'waiting');
    render(<TestCasesView project={project} />);
    const status = screen.getByRole('status').textContent!;
    expect(status).toContain('the clean-up is paused until you answer');
    expect(status).toContain('Nothing is removed before you approve it');
    expect((screen.getByRole('button', { name: /^clean up$/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows what was removed and updated, and keeps or restores it after confirming', async () => {
    regen = cleanUp('review', 'done');
    cases = [baseCases[0]!, baseCases[2]!];
    render(<TestCasesView project={project} />);
    expect(screen.getByRole('status').textContent).toContain('1 of 3 removed · 1 updated');
    fireEvent.click(screen.getByRole('button', { name: /^review$/i }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('1 test case removed, 1 updated. 2 test cases left.')).toBeTruthy();
    expect(dialog.getByText('Remember me')).toBeTruthy();
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(dialog.getByRole('button', { name: /^restore$/i }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: /^restore$/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/regeneration/rgn_2/restore'));
    post.mockClear();
    fireEvent.click(await screen.findByRole('button', { name: /^review$/i }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /keep the clean-up/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/regeneration/rgn_2/keep', {}));
  });
});

describe('Test cases → blocked', () => {
  const blocked = () => [
    tc('TC_LOGIN_001', 'LOGIN', 'Login works', { status: 'blocked', blockedReason: 'sign-in', actual: 'No admin account' }),
    tc('TC_LOGIN_002', 'LOGIN', 'Remember me', { status: 'blocked', blockedReason: 'sign-in' }),
    tc('TC_CART_001', 'CART', 'Add to cart', { status: 'blocked' }),
    tc('TC_CART_002', 'CART', 'Empty cart', { status: 'passed' }),
  ];

  it('shows nothing while no case is blocked', () => {
    render(<TestCasesView project={project} />);
    expect(screen.queryByRole('button', { name: /run blocked again/i })).toBeNull();
  });

  it('says why cases are blocked and runs just those again, with what the agent needs', async () => {
    cases = blocked();
    const { useApp } = await import('../../store/app');
    useApp.setState({ deviceId: 'emulator-5554' });
    post.mockResolvedValueOnce({ session: { id: 'ses_7' } });
    render(<TestCasesView project={project} />);
    expect(screen.getByText('3 test cases blocked')).toBeTruthy();
    expect(screen.getByText('Sign-in needed 2 · No reason given 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /run blocked again/i }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Admin: qa.admin' } });
    fireEvent.click(dialog.getByRole('button', { name: /run 3 test cases/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/regressions', { onlyBlocked: true, deviceId: 'emulator-5554', notes: 'Admin: qa.admin' }));
    await waitFor(() => expect(useApp.getState()).toMatchObject({ view: 'studio', sessionId: 'ses_7' }));
    useApp.setState({ deviceId: null });
  });

  it('cannot run app cases without a phone', async () => {
    cases = blocked();
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByRole('button', { name: /run blocked again/i }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('3 test cases left out: they need a phone. Connect one, or start an emulator.')).toBeTruthy();
    expect((dialog.getByRole('button', { name: /run 0 test cases/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('runs what it can on the web without a phone, and says what is left out', async () => {
    cases = [...blocked(), tc('TC_ADMIN_001', 'ADMIN', 'Admin sees the order', { status: 'blocked', blockedReason: 'data' })];
    post.mockResolvedValueOnce({ session: { id: 'ses_8' } });
    render(<TestCasesView project={{ ...project, webUrls: [{ kind: 'admin', url: 'https://admin.shop.example.com' }], modules: { LOGIN: { platform: 'app' }, CART: { platform: 'app' }, ADMIN: { platform: 'web' } } } as Project} />);
    fireEvent.click(screen.getByRole('button', { name: /run blocked again/i }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/^3 test cases left out: they need a phone/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: /run 1 test case$/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/regressions', { onlyBlocked: true, target: 'web', notes: undefined }));
  });

  it('lets the user say why a case is blocked', async () => {
    cases = [tc('TC_LOGIN_001', 'LOGIN', 'Login works', { status: 'blocked' })];
    localStorage.setItem('mp.testcases.view', 'list');
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByText('Login works'));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('combobox', { name: /why it is blocked/i }), { target: { value: 'data' } });
    fireEvent.click(dialog.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0]![1]).toMatchObject({ status: 'blocked', blockedReason: 'data' });
  });
});

describe('Test cases → agent waiting for an answer', () => {
  const question = {
    id: 'q_1', sessionId: 'ses_gen', kind: 'question', header: 'Mobile phase', question: 'Do the mobile apps ship in Phase 1 or Phase 3?',
    options: [{ label: 'Phase 1', description: 'Follow §4.3' }, { label: 'Phase 3' }], multiSelect: false, allowFreeText: true, createdAt: '',
  };

  it('pops up the question with a way to answer it in Studio, and says so in the banner', async () => {
    docs = [{ id: 'd1', name: 'SOW.md', kind: 'sow' }];
    generation = { session: { id: 'ses_gen', status: 'waiting', live: true }, saved: 0 };
    get.mockResolvedValue([question]);
    const { useApp } = await import('../../store/app');
    render(<TestCasesView project={project} />);
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Waiting for your response in Studio')).toBeTruthy();
    expect(dialog.getByText('Do the mobile apps ship in Phase 1 or Phase 3?')).toBeTruthy();
    expect(dialog.getByText('Mobile phase')).toBeTruthy();
    expect(within(dialog.getByRole('list', { name: 'Choices' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['• Phase 1 — Follow §4.3', '• Phase 3']);
    expect(get).toHaveBeenCalledWith('/projects/prj_1/sessions/ses_gen/questions');
    expect(screen.getByRole('status').textContent).toContain('Waiting for your response in Studio');
    fireEvent.click(dialog.getByRole('button', { name: /answer in studio/i }));
    expect(useApp.getState()).toMatchObject({ view: 'studio', sessionId: 'ses_gen' });
    get.mockReset(); get.mockResolvedValue([]);
  });

  it('"Later" hides the pop-up for that question; nothing pops up while the agent is just working', async () => {
    docs = [{ id: 'd1', name: 'SOW.md', kind: 'sow' }];
    generation = { session: { id: 'ses_gen', status: 'waiting', live: true }, saved: 0 };
    get.mockResolvedValue([question]);
    render(<TestCasesView project={project} />);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /later/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    cleanup(); get.mockClear();

    generation = { session: { id: 'ses_gen', status: 'running', live: true }, saved: 3 };
    render(<TestCasesView project={project} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(get).not.toHaveBeenCalled();
    get.mockReset(); get.mockResolvedValue([]);
  });
});

describe('Test cases → Coverage', () => {
  it('shows cases per module and category, marks gaps, and filters the list from a cell', () => {
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByRole('button', { name: /^coverage$/i }));
    const dialog = within(screen.getByRole('dialog'));
    const login = dialog.getByRole('button', { name: 'LOGIN' }).closest('tr')!;
    expect(login.textContent).toContain('–'); // e.g. no Security case yet
    expect(login.lastElementChild!.textContent).toBe('2');
    fireEvent.click(dialog.getByRole('button', { name: 'LOGIN Functional: 2' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((screen.getByRole('combobox', { name: 'Type' }) as HTMLSelectElement).value).toBe('Functional');
    expect(screen.getByText('Login works')).toBeTruthy();
    expect(screen.queryByText('Add to cart')).toBeNull();
  });
});

describe('Test cases → Generate test cases', () => {
  const generateButton = () => screen.queryByRole('button', { name: /^generate test cases$/i });

  it('is offered only when a scope document (not just credentials) is uploaded', () => {
    render(<TestCasesView project={project} />);
    expect(generateButton()).toBeNull();
    cleanup();
    docs = [{ id: 'd1', name: 'accounts.md', kind: 'credentials' }];
    render(<TestCasesView project={project} />);
    expect(generateButton()).toBeNull();
    cleanup();
    docs = [{ id: 'd2', name: 'SOW.pdf', kind: 'sow' }];
    render(<TestCasesView project={project} />);
    expect(generateButton()).toBeTruthy();
  });

  it('shows which documents are used and starts the generation', async () => {
    docs = [{ id: 'd2', name: 'SOW.pdf', kind: 'sow' }];
    render(<TestCasesView project={project} />);
    fireEvent.click(generateButton()!);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('SOW.pdf')).toBeTruthy();
    expect(dialog.getByText(/Your 3 existing cases are kept/)).toBeTruthy();
    fireEvent.change(dialog.getByPlaceholderText(/Start with Login/), { target: { value: 'Login first' } });
    fireEvent.click(dialog.getByRole('radio', { name: /^Full/ }));
    fireEvent.click(dialog.getByRole('button', { name: /^generate$/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/generate', { instructions: 'Login first', depth: 'full' }));
  });

  it('shows progress while generating and blocks starting another run or a regeneration', () => {
    docs = [{ id: 'd2', name: 'SOW.pdf', kind: 'sow' }];
    generation = { session: { id: 'ses_9', status: 'running', live: true }, saved: 42 };
    render(<TestCasesView project={project} />);
    expect(screen.getByRole('status').textContent).toContain('42 saved so far');
    expect((generateButton() as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /^regenerate$/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});

/** The flat list (the page opens on module sections). */
const listView = (): void => { localStorage.setItem('mp.testcases.view', 'list'); };

describe('Test cases → sorting', () => {
  const codes = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('td')!.textContent);

  it('sorts by a column header, reverses on a second click, and keeps code order for ties', () => {
    listView();
    render(<TestCasesView project={project} />);
    expect(codes()).toEqual(['TC_CART_001', 'TC_LOGIN_001', 'TC_LOGIN_002']);
    const status = screen.getByRole('button', { name: 'Status' });
    fireEvent.click(status);
    // Workflow order: pending before passed; the two pending cases stay in code order.
    expect(codes()).toEqual(['TC_CART_001', 'TC_LOGIN_002', 'TC_LOGIN_001']);
    expect(status.closest('th')!.getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(status);
    expect(codes()).toEqual(['TC_LOGIN_001', 'TC_CART_001', 'TC_LOGIN_002']);
    expect(status.closest('th')!.getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(screen.getByRole('button', { name: 'Title' }));
    expect(codes()).toEqual(['TC_CART_001', 'TC_LOGIN_001', 'TC_LOGIN_002']); // Add to cart, Login works, Remember me
  });

  it('orders priority from Critical to Low, not alphabetically', async () => {
    const { sortCases } = await import('./TestCasesView');
    const mk = (code: string, priority: TestCase['priority']) => tc(code, 'X', code, { priority });
    const sorted = sortCases([mk('A', 'Low'), mk('B', 'Critical'), mk('C', 'Medium'), mk('D', 'High')], { key: 'priority', dir: 'asc' });
    expect(sorted.map((c) => c.priority)).toEqual(['Critical', 'High', 'Medium', 'Low']);
  });
});

describe('Test cases → App and Web tabs, module column, columns', () => {
  const split = { ...project, webUrls: [{ kind: 'admin', url: 'https://admin.shop.example.com' }] } as Project;
  const appWeb = () => [
    tc('TC_FAUTH_001', 'FAUTH', 'Verify farmer login', { steps: ['Open the app', 'Tap **Log in**'], preconditions: 'App installed' }),
    tc('TC_AAUTH_001', 'AAUTH', 'Verify admin login on the web panel', { steps: ['Click **Sign in**'], type: 'Security' }),
    tc('TC_PARITY_001', 'PARITY', 'Verify the same KPIs in the app and on the web', { steps: ['Tap Dashboard in the app', 'Click Dashboard in the browser'] }),
  ];
  const codes = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('td')!.textContent);

  it('splits cases into Mobile and Web tabs; cross-platform modules show on both', () => {
    cases = appWeb();
    listView();
    render(<TestCasesView project={split} />);
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs).toEqual(['All3', 'Mobile2', 'Web2']);
    expect(screen.getByText('3 modules sorted into Mobile or Web by a guess.')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /web/i }));
    expect(codes()).toEqual(['TC_AAUTH_001', 'TC_PARITY_001']);
    fireEvent.click(screen.getByRole('tab', { name: /mobile/i }));
    expect(codes()).toEqual(['TC_FAUTH_001', 'TC_PARITY_001']);
  });

  it('has no tabs when every case is on one side', () => {
    render(<TestCasesView project={project} />);
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('shows Mobile and Web tabs for a web project whose scope also has a mobile app', () => {
    cases = [
      tc('TC_YEAUTH_001', 'YEAUTH', 'Verify sign up in the app', { steps: ['Tap **Sign up**'] }),
      tc('TC_YEAUTH_002', 'YEAUTH', 'Verify OTP in the app'),
      tc('TC_WYEAUTH_001', 'WYEAUTH', 'Verify sign up on the web'),
      tc('TC_GEN_001', 'GEN', 'Verify required markers in the app', { platform: 'app' }),
    ];
    listView();
    const web = { ...project, platform: 'web', modules: { YEAUTH: { name: 'YE app – Sign in', platform: 'app' } } } as Project;
    render(<TestCasesView project={web} />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['All4', 'Mobile3', 'Web1']);
    fireEvent.click(screen.getByRole('tab', { name: /mobile/i }));
    expect(codes()).toEqual(['TC_GEN_001', 'TC_YEAUTH_001', 'TC_YEAUTH_002']);
  });

  it('shows module names in their own column and filters by module from the column header', () => {
    cases = appWeb();
    listView();
    render(<TestCasesView project={{ ...split, modules: { AAUTH: { name: 'Admin panel – Login', platform: 'web' } } }} />);
    expect(screen.getByText('Admin panel – Login')).toBeTruthy();
    expect(screen.getByText('2 modules sorted into Mobile or Web by a guess.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Filter by module' }));
    const menu = within(screen.getByRole('menu', { name: 'Filter by module' }));
    fireEvent.click(menu.getByRole('menuitemradio', { name: /Admin panel – Login/ }));
    expect(codes()).toEqual(['TC_AAUTH_001']);
    expect((screen.getByRole('combobox', { name: 'Module' }) as HTMLSelectElement).value).toBe('AAUTH');
    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    expect(codes()).toHaveLength(3);
  });

  it('puts the filters side by side at a fixed width instead of full-width rows', () => {
    render(<TestCasesView project={project} />);
    // Widths fit each filter's longest default label at the design system's 14px text.
    for (const [name, w] of [['Module', 'w-52'], ['Priority', 'w-40'], ['Type', 'w-40']] as const) {
      expect(screen.getByRole('combobox', { name }).parentElement!.className).toContain(w);
    }
  });

  it('lets the user choose the columns, and remembers the choice', () => {
    listView();
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Updated' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Platform' }));
    const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers()).toEqual(['Code', 'Title', 'Module', 'Platform', 'Type', 'Priority', 'Status']);
    cleanup();
    render(<TestCasesView project={project} />);
    expect(headers()).toEqual(['Code', 'Title', 'Module', 'Platform', 'Type', 'Priority', 'Status']);
  });

  it('names modules and confirms their platform in the Modules dialog', async () => {
    cases = appWeb();
    render(<TestCasesView project={split} />);
    fireEvent.click(screen.getByRole('button', { name: /review modules/i }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getAllByText('guessed')).toHaveLength(3);
    fireEvent.change(dialog.getByRole('textbox', { name: 'Name of FAUTH' }), { target: { value: 'Farmer app – Login' } });
    fireEvent.change(dialog.getByRole('combobox', { name: 'Platform of PARITY' }), { target: { value: 'web' } });
    fireEvent.click(dialog.getByRole('button', { name: /save 3 modules/i }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0]).toEqual(['/projects/prj_1/modules', { modules: {
      AAUTH: { name: '', platform: 'web' }, FAUTH: { name: 'Farmer app – Login', platform: 'app' }, PARITY: { name: '', platform: 'web' },
    } }]);
  });

  it('opens on module sections: click a module to see its cases, grouped by submodule', () => {
    cases = [
      tc('TC_LOGIN_001', 'LOGIN', 'Verify login with email', { submodule: 'Email sign in', status: 'passed', createdAt: '2026-11-26T10:00:00Z' }),
      tc('TC_LOGIN_002', 'LOGIN', 'Verify wrong password', { submodule: 'Email sign in', status: 'failed', createdAt: '2026-11-26T10:00:01Z' }),
      tc('TC_LOGIN_003', 'LOGIN', 'Verify Google sign in', { submodule: 'Social login', createdAt: '2026-11-26T10:00:02Z' }),
      tc('TC_REG_001', 'REG', 'Verify registration', { createdAt: '2026-11-26T09:00:00Z' }),
    ];
    render(<TestCasesView project={{ ...project, modules: { LOGIN: { name: 'Login' }, REG: { name: 'Registration' } } }} />);
    // Modules in the order they were written, closed, with their case and result counts.
    const modules = screen.getAllByRole('button', { expanded: false, name: /cases?$/ }).map((b) => b.getAttribute('aria-label'));
    expect(modules).toEqual(['Registration, 1 case', 'Login, 3 cases']);
    expect(screen.queryByText('Verify login with email')).toBeNull();
    const login = screen.getByRole('button', { name: 'Login, 3 cases' });
    expect(login.closest('tr')!.textContent).toContain('1 passed');
    expect(login.closest('tr')!.textContent).toContain('1 failed');
    fireEvent.click(login);
    expect(login.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Email sign in')).toBeTruthy();
    expect(screen.getByText('Social login')).toBeTruthy();
    expect(screen.getByText('Verify Google sign in')).toBeTruthy();
    expect(screen.queryByText('Verify registration')).toBeNull();
    // Searching opens every module with a match.
    fireEvent.change(screen.getByPlaceholderText(/search code/i), { target: { value: 'registration' } });
    expect(screen.getByText('Verify registration')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    fireEvent.click(screen.getByRole('button', { name: /expand all/i }));
    expect(screen.getAllByRole('button', { expanded: true, name: /cases?$/ })).toHaveLength(2);
    // The choice of view is remembered.
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(localStorage.getItem('mp.testcases.view')).toBe('list');
  });

  it('marks QA recommendations and open clarifications, and filters by requirement', () => {
    cases = [
      tc('TC_PAY_001', 'PAY', 'Verify payment shows on both surfaces', { basis: 'clarification', notes: 'Approved sync time?' }),
      tc('TC_PAY_002', 'PAY', 'Verify card payment', { basis: 'sow', sowRef: '§4.3', phase: 'Phase 1' }),
      tc('TC_PAY_003', 'PAY', 'Verify unsaved-changes warning', { basis: 'recommendation', phase: 'Phase 2' }),
    ];
    listView();
    render(<TestCasesView project={project} />);
    const table = within(screen.getByRole('table'));
    expect(table.getByText('Needs clarification')).toBeTruthy();
    expect(table.getByText('QA recommendation')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Requirement' }), { target: { value: 'clarification' } });
    expect(screen.getByText('Verify payment shows on both surfaces')).toBeTruthy();
    expect(screen.queryByText('Verify card payment')).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Requirement' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Phase' }), { target: { value: 'Phase 2' } });
    expect(screen.getByText('Verify unsaved-changes warning')).toBeTruthy();
    expect(screen.queryByText('Verify card payment')).toBeNull();
  });

  it('keeps the traceability fields it no longer shows, and still asks for the question on a clarification', async () => {
    // Submodule, role, platform, requirement, phase, release and SOW reference are set by the agent and not edited in the form.
    cases = [tc('TC_PAY_001', 'PAY', 'Verify card payment', { platform: 'web', sowRef: '§4.3', phase: 'Phase 2', role: 'Buyer', basis: 'clarification' })];
    listView();
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByText('Verify card payment'));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByPlaceholderText('§4.2.1 Step 2')).toBeNull();
    expect(dialog.queryByRole('combobox', { name: 'Requirement' })).toBeNull();
    expect(dialog.queryByRole('combobox', { name: 'Platform' })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: /^save$/i }));
    expect(dialog.getByText('Write the question to ask the PM/BA')).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByPlaceholderText(/approved time/), { target: { value: 'What is the approved sync time?' } });
    fireEvent.click(dialog.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0]![1]).toMatchObject({ basis: 'clarification', platform: 'web', phase: 'Phase 2', sowRef: '§4.3', role: 'Buyer', notes: 'What is the approved sync time?' });
  });

  it('generates web cases from the Web tab', async () => {
    cases = appWeb();
    docs = [{ id: 'doc_1', name: 'SOW.pdf', kind: 'sow' }];
    render(<TestCasesView project={split} />);
    fireEvent.click(screen.getByRole('tab', { name: /web/i }));
    fireEvent.click(screen.getByRole('button', { name: /^generate test cases$/i }));
    const dialog = within(screen.getByRole('dialog'));
    expect((dialog.getByRole('combobox', { name: 'Write cases for' }) as HTMLSelectElement).value).toBe('web');
    fireEvent.click(dialog.getByRole('button', { name: /^generate$/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/generate', { instructions: undefined, platform: 'web', depth: 'standard' }));
  });
});
