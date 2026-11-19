// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Project, TestCase } from '@mobpilot/shared';

const download = vi.fn(async () => {});
vi.mock('../../lib/api', () => ({
  download: (...a: unknown[]) => download(...(a as [])),
  apiUrl: (p: string) => `http://127.0.0.1:8686/api/v1${p}?token=t`,
  del: vi.fn(), post: vi.fn(), put: vi.fn(),
}));
const testCase = {
  id: 'tc_1', projectId: 'prj_1', code: 'TC_GEN_001', title: 'Login works', module: 'Login', type: 'Functional', priority: 'High',
  preconditions: '', steps: ['Open app'], expected: 'Home shown', status: 'pending', createdAt: '', updatedAt: '',
} as unknown as TestCase;
vi.mock('../../lib/data', () => ({
  keys: { testCases: (id: string) => `p/${id}/testcases` },
  useTestCases: () => ({ data: [testCase], loading: false, error: undefined }),
}));

const { TestCasesView } = await import('./TestCasesView');
const project = { id: 'prj_1', name: 'Shop', platform: 'android', env: 'Dev', module: 'GEN' } as Project;

describe('Test cases → Export CSV', () => {
  it('downloads through the API helper instead of navigating the app window to the API', async () => {
    const { container } = render(<TestCasesView project={project} />);
    // A cross-origin <a download> makes Electron navigate the window, which the app (rightly) blocks.
    expect(container.querySelector('a[href*="testcases.csv"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    await waitFor(() => expect(download).toHaveBeenCalledWith('/projects/prj_1/testcases.csv', expect.stringMatching(/\.csv$/)));
  });
});
