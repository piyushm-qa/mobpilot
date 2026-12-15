// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { PassView, Project } from '@mobpilot/shared';

const refetch = vi.fn(async () => {});
let list: PassView[] = [];
let detail: PassView | undefined;
vi.mock('../../lib/api', () => ({ download: vi.fn(), post: vi.fn(), get: vi.fn() }));
vi.mock('../../lib/query', () => ({ invalidate: vi.fn(), useQuery: () => ({ data: undefined }) }));
vi.mock('../../lib/data', () => ({
  // The agent model picker reads the settings.
  useSettings: () => ({ data: {} }),
  keys: { passes: (id: string) => `p/${id}/passes`, sessions: (id: string) => `p/${id}/ss` },
  usePasses: () => ({ data: list, loading: false }),
  usePass: () => ({ data: detail, loading: false, refetch }),
  usePassCases: () => ({ data: { total: 0, items: [] }, loading: false }),
  useBugs: () => ({ data: [] }),
  useRuns: () => ({ data: [] }),
  useScripts: () => ({ data: [] }),
}));
vi.mock('../qa/ScriptsView', () => ({ RunBadge: () => null }));
vi.mock('../qa/TestCasesView', () => ({ PRIORITY_TONE: {} }));
vi.mock('../qa/Retest', () => ({ RETEST_TONE: { fixed: 'success', 'still-failing': 'danger', blocked: 'warning' } }));
vi.mock('../studio/Regression', () => ({ passProgress: () => 100, passProgressText: () => '1 fixed · 1 still failing' }));

const { PassesTab } = await import('./PassReport');

const project = { id: 'prj_1', name: 'Shop', platform: 'web' } as Project;
const counts = { total: 0, passed: 0, failed: 0, blocked: 0, notRun: 0, regressions: 0, excluded: 0 };
const view = (live: boolean): PassView => ({
  pass: { id: 'pass_1', projectId: 'prj_1', sessionId: 'ses_1', kind: 'retest', scope: { retestBugs: true, runScripts: false }, bugIds: ['b1', 'b2'], scriptIds: [], environment: 'Web · Chromium', counts, createdAt: '2026-12-07T06:31:28.000Z', updatedAt: '2026-12-07T06:32:45.000Z' },
  session: { id: 'ses_1', status: live ? 'running' : 'done', live },
  summary: { cases: counts, bugs: { total: 2, fixed: 1, stillFailing: 1, blocked: 0, notRetested: 0, reported: 0 }, scripts: { total: 0, run: 0, passed: 0, failed: 0 } },
} as unknown as PassView);

afterEach(() => { cleanup(); refetch.mockClear(); list = []; detail = undefined; });

describe('Runs → Retests and regression', () => {
  it('fetches the report again when the list already shows the pass ended but its copy still says running', async () => {
    list = [view(false)];
    detail = view(true); // the detail's last poll, from before the end
    render(<PassesTab project={project} passId={null} onOpenRun={() => {}} />);
    await waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
  });

  it('leaves a running pass to its poll', async () => {
    list = [view(true)];
    detail = view(true);
    render(<PassesTab project={project} passId={null} onOpenRun={() => {}} />);
    expect(await screen.findByText('Running')).toBeTruthy();
    expect(refetch).not.toHaveBeenCalled();
  });
});
