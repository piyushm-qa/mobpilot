// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Bug, Project } from '@mobpilot/shared';

const post = vi.fn(async (..._a: unknown[]) => ({ id: 'bug_new' }));
const download = vi.fn(async (..._a: unknown[]) => {});
vi.mock('../../lib/api', () => ({
  apiUrl: (p: string) => `http://127.0.0.1:8686/api/v1${p}?token=t`,
  del: vi.fn(), download: (...a: unknown[]) => download(...a), post: (...a: unknown[]) => post(...a), put: vi.fn(),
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
vi.mock('../../lib/data', () => ({
  keys: { bugs: (id: string) => `p/${id}/bugs`, summary: (id: string) => `p/${id}/s` },
  useBugs: () => ({ data: bugs, loading: false, error: undefined }),
  useSettings: () => ({ data: undefined, loading: false, error: undefined }),
}));
vi.mock('./Evidence', () => ({ EvidenceStrip: () => null }));

const { BugsView } = await import('./BugsView');
const android = { id: 'prj_1', name: 'Farm', platform: 'android', env: 'Dev', module: 'GEN', appPackage: 'com.farm' } as Project;
const withWeb = { ...android, webUrls: [{ kind: 'admin', url: 'https://admin.example.com' }] } as Project;
const titles = () => screen.getAllByRole('button').map((b) => b.querySelector('.line-clamp-2')?.textContent).filter(Boolean);

afterEach(() => { cleanup(); post.mockClear(); });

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
