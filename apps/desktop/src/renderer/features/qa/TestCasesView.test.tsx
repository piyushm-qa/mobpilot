// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Project, ProjectDoc, RegenerationView, TestCase } from '@mobpilot/shared';

const download = vi.fn(async () => {});
const post = vi.fn(async (..._a: unknown[]) => ({}));
const put = vi.fn(async (..._a: unknown[]) => ({}));
vi.mock('../../lib/api', () => ({
  download: (...a: unknown[]) => download(...(a as [])),
  apiUrl: (p: string) => `http://127.0.0.1:8686/api/v1${p}?token=t`,
  del: vi.fn(), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a),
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
vi.mock('../../lib/data', () => ({
  keys: {
    testCases: (id: string) => `p/${id}/testcases`, regeneration: (id: string) => `p/${id}/regen`, generation: (id: string) => `p/${id}/gen`,
    summary: (id: string) => `p/${id}/s`, sessions: (id: string) => `p/${id}/ss`, project: (id: string) => `p/${id}`, projects: 'projects',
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
  it('starts a regeneration for the chosen module with what changed', async () => {
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByRole('button', { name: /^regenerate$/i }));
    const scope = screen.getByRole('combobox', { name: /which test cases/i });
    expect(within(scope).getAllByRole('option').map((o) => o.textContent)).toEqual(['All modules (3 cases)', 'CART (1 case)', 'LOGIN (2 cases)']);
    fireEvent.change(scope, { target: { value: 'LOGIN' } });
    // The user is told up front that results on changed cases are reset.
    expect(screen.getByText(/1 of these have a pass\/fail result today/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/OTP instead of a password/), { target: { value: 'OTP login' } });
    fireEvent.click(screen.getByRole('button', { name: /start regeneration/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/regenerate', { module: 'LOGIN', instructions: 'OTP login', deviceId: undefined }));
  });

  const reviewView = (): RegenerationView => ({
    regeneration: { id: 'rgn_1', projectId: 'prj_1', sessionId: 'ses_1', module: 'LOGIN', state: 'review', obsolete: [{ code: 'TC_LOGIN_002', reason: 'Feature removed' }], createdAt: '', updatedAt: '', total: 2 },
    session: { id: 'ses_1', status: 'done', live: false },
    diff: {
      added: [tc('TC_LOGIN_003', 'LOGIN', 'Wrong OTP rejected')],
      updated: [{ before: cases[0]!, after: { ...cases[0]!, title: 'Login with OTP', status: 'pending' }, fields: ['title'] }],
      removed: [], obsolete: [{ testCase: cases[1]!, reason: 'Feature removed' }], unchanged: 0,
    },
  });

  it('shows the finished regeneration, disables a second one and keeps changes with the ticked removals', async () => {
    regen = reviewView();
    render(<TestCasesView project={project} />);
    expect((screen.getByRole('button', { name: /^regenerate$/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('1 updated · 1 added · 1 suggested for removal · 0 unchanged');
    fireEvent.click(screen.getByRole('button', { name: /review changes/i }));
    expect(screen.getByText('Feature removed')).toBeTruthy();
    // The new title shows in the case heading and as the "after" side of the title change, old title struck through.
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getAllByText('Login with OTP')).toHaveLength(2);
    expect(dialog.getByText('Login works').className).toContain('line-through');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Delete TC_LOGIN_002' }));
    fireEvent.click(screen.getByRole('button', { name: /keep changes, delete 1/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/regeneration/rgn_1/keep', { remove: ['TC_LOGIN_002'] }));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('restores the previous version only after confirmation', async () => {
    regen = reviewView();
    render(<TestCasesView project={project} />);
    fireEvent.click(screen.getByRole('button', { name: /review changes/i }));
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: /restore previous version/i }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /restore previous version/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/regeneration/rgn_1/restore'));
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
    fireEvent.click(dialog.getByRole('button', { name: /^generate$/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/generate', { instructions: 'Login first' }));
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

describe('Test cases → sorting', () => {
  const codes = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('td')!.textContent);

  it('sorts by a column header, reverses on a second click, and keeps code order for ties', () => {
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

  it('splits cases into App and Web tabs; cross-platform modules show on both', () => {
    cases = appWeb();
    render(<TestCasesView project={split} />);
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs).toEqual(['All3', 'App2', 'Web2']);
    expect(screen.getByText('3 modules sorted into App or Web by a guess.')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /web/i }));
    expect(codes()).toEqual(['TC_AAUTH_001', 'TC_PARITY_001']);
    fireEvent.click(screen.getByRole('tab', { name: /app/i }));
    expect(codes()).toEqual(['TC_FAUTH_001', 'TC_PARITY_001']);
  });

  it('has no tabs for an Android project without a web URL', () => {
    cases = appWeb();
    render(<TestCasesView project={project} />);
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('shows module names in their own column and filters by module from the column header', () => {
    cases = appWeb();
    render(<TestCasesView project={{ ...split, modules: { AAUTH: { name: 'Admin panel – Login', platform: 'web' } } }} />);
    expect(screen.getByText('Admin panel – Login')).toBeTruthy();
    expect(screen.getByText('2 modules sorted into App or Web by a guess.')).toBeTruthy();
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
    for (const [name, w] of [['Module', 'w-48'], ['Priority', 'w-32'], ['Type', 'w-36']] as const) {
      expect(screen.getByRole('combobox', { name }).parentElement!.className).toContain(w);
    }
  });

  it('lets the user choose the columns, and remembers the choice', () => {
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

  it('generates web cases from the Web tab', async () => {
    cases = appWeb();
    docs = [{ id: 'doc_1', name: 'SOW.pdf', kind: 'sow' }];
    render(<TestCasesView project={split} />);
    fireEvent.click(screen.getByRole('tab', { name: /web/i }));
    fireEvent.click(screen.getByRole('button', { name: /^generate test cases$/i }));
    const dialog = within(screen.getByRole('dialog'));
    expect((dialog.getByRole('combobox', { name: 'Write cases for' }) as HTMLSelectElement).value).toBe('web');
    fireEvent.click(dialog.getByRole('button', { name: /^generate$/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/testcases/generate', { instructions: undefined, platform: 'web' }));
  });
});
