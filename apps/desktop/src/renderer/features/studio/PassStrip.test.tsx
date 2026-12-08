// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { PassView, Project } from '@mobpilot/shared';

const invalidate = vi.fn();
vi.mock('../../lib/query', () => ({ invalidate: (k: string) => invalidate(k), useQuery: () => ({ data: undefined }) }));
let active: PassView | null = null;
let ended: PassView | undefined;
vi.mock('../../lib/data', () => ({
  keys: { passes: (id: string) => `p/${id}/passes` },
  useActivePass: () => ({ data: active }),
  usePass: (_pid: string, id: string | null) => ({ data: id ? ended : undefined }),
}));

const { PassStrip } = await import('./Regression');

const project = { id: 'prj_1', name: 'Shop', platform: 'web' } as Project;
const counts = { total: 0, passed: 0, failed: 0, blocked: 0, notRun: 0, regressions: 0, excluded: 0 };
const view = (live: boolean, bugs: Partial<PassView['summary']['bugs']>): PassView => ({
  pass: { id: 'pass_1', kind: 'retest' },
  session: { id: 'ses_1', status: live ? 'running' : 'done', live },
  summary: { cases: counts, bugs: { total: 2, fixed: 0, stillFailing: 0, blocked: 0, notRetested: 0, reported: 0, ...bugs }, scripts: { total: 0, run: 0, passed: 0, failed: 0 } },
} as unknown as PassView);

afterEach(() => { cleanup(); invalidate.mockReset(); active = null; ended = undefined; });

describe('Studio → pass progress strip', () => {
  it('shows the live progress while the session works', () => {
    active = view(true, { fixed: 1, notRetested: 1 });
    render(<PassStrip project={project} passId="pass_1" live />);
    expect(screen.getByText('1 fixed · 1 to go')).toBeTruthy();
    expect(screen.getByRole('button', { name: /view progress/i })).toBeTruthy();
  });

  it('when the session ends, shows the outcome and refreshes every cached copy of the pass', () => {
    active = view(true, { fixed: 1, notRetested: 1 });
    const { rerender } = render(<PassStrip project={project} passId="pass_1" live />);
    expect(invalidate).not.toHaveBeenCalled();
    // The active-pass copy is still the last poll (running); the strip must not show it as running.
    ended = view(false, { fixed: 1, stillFailing: 1 });
    rerender(<PassStrip project={project} passId="pass_1" live={false} />);
    expect(screen.getByText('1 fixed · 1 still failing')).toBeTruthy();
    expect(screen.getByRole('button', { name: /view report/i })).toBeTruthy();
    expect(invalidate).toHaveBeenCalledWith('p/prj_1/passes');
  });

  it('opening a finished session shows its report without refreshing anything', () => {
    ended = view(false, { fixed: 2 });
    render(<PassStrip project={project} passId="pass_1" live={false} />);
    expect(screen.getByText('2 fixed')).toBeTruthy();
    expect(invalidate).not.toHaveBeenCalled();
  });
});
