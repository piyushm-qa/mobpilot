// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Insight, InsightReport, Project } from '@mobpilot/shared';
import type { ReviewRow } from '../../lib/data';

const post = vi.fn(async (..._a: unknown[]) => ({ project: { id: 'prj_new' } }));
const patch = vi.fn(async (..._a: unknown[]) => ({}));
const download = vi.fn(async (..._a: unknown[]) => {});
vi.mock('../../lib/api', () => ({ post: (...a: unknown[]) => post(...a), patch: (...a: unknown[]) => patch(...a), del: vi.fn(), download: (...a: unknown[]) => download(...a) }));

const review = { id: 'prj_r', name: 'Shop', platform: 'web', startUrl: 'https://shop.example.com', webUrls: [{ kind: 'web', url: 'https://shop.example.com' }], env: 'Dev', module: 'GEN', description: '', agentInstructions: '', purpose: 'insights', insightsVersion: 2, createdAt: '', updatedAt: '2026-11-24T10:00:00Z' } as Project;
let reviews: ReviewRow[] = [];
const ins = (code: string, extra: Partial<Insight> = {}): Insight => ({
  id: `id_${code}_${extra.version ?? 2}`, projectId: 'prj_r', code, kind: 'recommendation', title: `Title ${code}`, currentBehavior: 'Seen', decision: 'open', version: 2, createdAt: '', updatedAt: '', ...extra,
});
let insights: Insight[] = [];
let report: InsightReport | null = null;
let sessions: { id: string; status: string }[] = [];
let versions = { current: 2, versions: [2, 1] };
const reportFor = vi.fn();
vi.mock('../../lib/data', () => ({
  // The agent model picker reads the settings.
  useSettings: () => ({ data: {} }),
  keys: { reviews: 'insights/reviews', insights: (id: string) => `p/${id}/insights`, sessions: (id: string) => `p/${id}/ss` },
  useReviews: () => ({ data: reviews, loading: false, error: undefined }),
  useInsights: () => ({ data: insights, loading: false, error: undefined }),
  useInsightReport: (_id: string, version?: number) => { reportFor(version); return { data: report, loading: false, error: undefined }; },
  useInsightVersions: () => ({ data: versions, loading: false, error: undefined }),
  useProject: () => ({ data: review, loading: false, error: undefined }),
  useDevices: () => ({ data: [], loading: false, error: undefined }),
  useSessions: () => ({ data: sessions, loading: false, error: undefined }),
}));
vi.mock('../projects/AppPicker', () => ({ AppPicker: () => null }));
vi.mock('../qa/Evidence', () => ({ EvidenceStrip: ({ ids }: { ids: string[] }) => <div>evidence {ids.join(',')}</div> }));
vi.mock('../qa/AgentConsole', () => ({ AgentConsole: () => <div>agent box</div> }));
vi.mock('../studio/StudioView', () => ({ StudioView: ({ project, session }: { project: Project; session: { id: string | null } }) => <div>studio of {project.id} on {String(session.id)}</div> }));

const { InsightsView, suggestReviewName } = await import('./InsightsView');
const { useApp } = await import('../../store/app');

afterEach(() => {
  cleanup(); reviews = []; insights = []; report = null; sessions = []; versions = { current: 2, versions: [2, 1] };
  post.mockClear(); patch.mockClear(); download.mockClear(); reportFor.mockClear(); useApp.setState({ reviewId: null });
});

describe('Product insights', () => {
  it('explains the feature when there are no reviews and starts one from a URL', async () => {
    render(<InsightsView />);
    expect(screen.getByText('No reviews yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New review' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Start review' }));
    expect(dialog.getByText('Enter the website address')).toBeTruthy();
    fireEvent.change(dialog.getByPlaceholderText('https://www.example.com'), { target: { value: 'https://www.shop.example.com/home' } });
    expect(dialog.getByText('Leave empty to use "shop.example.com"')).toBeTruthy();
    fireEvent.change(dialog.getByPlaceholderText(/First-time buyers and sellers/), { target: { value: 'Buyers only' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Start review' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/insights/reviews', { name: 'shop.example.com', platform: 'web', env: 'Dev', focus: 'Buyers only', url: 'https://www.shop.example.com/home' }));
    await waitFor(() => expect(useApp.getState().reviewId).toBe('prj_new'));
  });

  it('lists reviews with their version and counts and opens one', () => {
    reviews = [{ project: review, version: 2, counts: { recommendations: 12, byPriority: { P1: 3 }, quickWins: 4, defects: 2, clarifications: 1 }, session: { id: 's', status: 'running', live: true, updatedAt: '2026-11-24T10:00:00Z' } }];
    render(<InsightsView />);
    const card = screen.getByRole('button', { name: /Shop/ });
    expect(within(card).getByText('v2')).toBeTruthy();
    for (const [n, label] of [['12', 'Suggestions'], ['3', 'P1'], ['4', 'Quick wins'], ['2', 'Defects']] as const) expect(within(card).getByText(label).previousSibling?.textContent).toBe(n);
    fireEvent.click(card);
    expect(useApp.getState().reviewId).toBe('prj_r');
  });

  it('shows each suggestion simply: why, the improvement, now and after, and records the team decision', async () => {
    useApp.setState({ reviewId: 'prj_r' });
    insights = [
      ins('IMP-001', {
        priority: 'P1', quickWin: true, title: 'Show the delivery fee on the cart page', userProblem: 'Buyers see the real total late.', currentBehavior: 'Fee only on payment.',
        suggestion: 'Add an estimated fee line', expectedResult: 'Cart shows Subtotal, Delivery (est.), Total', evidence: ['art_now'], conceptEvidence: ['art_after'], risks: 'Fee varies by distance',
      }),
      ins('IMP-002', { priority: 'P3' }),
      ins('IMP-001', { version: 1, title: 'Old suggestion from version 1' }),
      ins('BUG-C-001', { kind: 'defect', steps: ['Open search'] }),
    ];
    render(<InsightsView />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Studio', 'Suggestions2', 'Defect candidates1', 'Clarifications', 'Report']);
    expect(screen.queryByText('Old suggestion from version 1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^P1/ }));
    expect(screen.getByText(/1 component · 1 of 2/)).toBeTruthy();
    const card = within(screen.getByText('Show the delivery fee on the cart page').closest('article')!);
    for (const t of ['Buyers see the real total late.', 'Add an estimated fee line', 'Fee only on payment.', 'Cart shows Subtotal, Delivery (est.), Total', 'evidence art_now', 'evidence art_after', 'Proposed concept, not implemented']) expect(card.getByText(t)).toBeTruthy();
    expect(card.queryByText('Fee varies by distance')).toBeNull();
    fireEvent.click(card.getByRole('button', { name: /More details/ }));
    expect(card.getByText('Fee varies by distance')).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/projects/prj_r/insights/id_IMP-001_2', { decision: 'rejected' }));
  });

  it('groups suggestions by component, shows the proposed layout and flags a missing after picture', () => {
    useApp.setState({ reviewId: 'prj_r' });
    insights = [
      ins('IMP-001', { component: 'Hero', title: 'Add an estimate button to the hero', conceptEvidence: ['art_after'], proposedFlow: '1. Headline\n2. Two buttons', createdAt: '2026-11-26T10:01:00Z' }),
      ins('IMP-002', { component: 'Testimonials', title: 'Name real farm clients', createdAt: '2026-11-26T10:03:00Z' }),
      ins('IMP-003', { component: 'Hero', title: 'Add a proof line', conceptEvidence: ['art_after'], createdAt: '2026-11-26T10:02:00Z' }),
    ];
    render(<InsightsView />);
    fireEvent.click(screen.getByRole('tab', { name: /Suggestions/ }));
    const sections = screen.getAllByRole('region').filter((r) => ['Hero', 'Testimonials'].includes(r.getAttribute('aria-label') ?? ''));
    expect(sections.map((s) => s.getAttribute('aria-label'))).toEqual(['Hero', 'Testimonials']);
    expect(within(sections[0]!).getByText('Add an estimate button to the hero')).toBeTruthy();
    expect(within(sections[0]!).getByText('Add a proof line')).toBeTruthy();
    expect(within(sections[0]!).getByText(/1\. Headline/)).toBeTruthy();
    expect(within(sections[1]!).getByText('No after picture yet.')).toBeTruthy();
    expect(screen.getByText(/2 components · 3 of 3/)).toBeTruthy();
    expect(screen.getByText(/1 without an after picture/)).toBeTruthy();
  });

  it('switches versions, exports the shown version and regenerates a new one', async () => {
    useApp.setState({ reviewId: 'prj_r' });
    insights = [ins('IMP-001'), ins('IMP-001', { version: 1, title: 'Old suggestion from version 1' })];
    render(<InsightsView />);
    fireEvent.click(screen.getByRole('tab', { name: /Suggestions/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Version' }), { target: { value: '1' } });
    expect(screen.getByText('Old suggestion from version 1')).toBeTruthy();
    expect(screen.getByText(/Showing version 1/)).toBeTruthy();
    expect(reportFor).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));
    await waitFor(() => expect(download).toHaveBeenCalledWith('/projects/prj_r/insights/report.pdf?version=1', 'Shop-product-insights-v1.pdf'));
    fireEvent.click(screen.getByRole('button', { name: 'Export Markdown' }));
    await waitFor(() => expect(download).toHaveBeenLastCalledWith('/projects/prj_r/insights/report.md?version=1', 'Shop-product-insights-v1.md'));
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Regenerate as version 3')).toBeTruthy();
    fireEvent.change(dialog.getByPlaceholderText(/redesigned search/), { target: { value: 'Search only' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Start version 3' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/insights/reviews/prj_r/regenerate', { focus: 'Search only' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Studio', selected: true })).toBeTruthy());
  });

  it('opens on Studio while the agent works, with the live screen and the review session; no regenerating then', () => {
    useApp.setState({ reviewId: 'prj_r' });
    sessions = [{ id: 'ses_r', status: 'waiting' }];
    insights = [ins('IMP-001')];
    render(<InsightsView />);
    expect(screen.getByRole('tab', { name: 'Studio', selected: true })).toBeTruthy();
    expect(screen.getByText('studio of prj_r on ses_r')).toBeTruthy();
    expect(screen.queryByText('agent box')).toBeNull();
    expect((screen.getByRole('button', { name: 'Regenerate' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: /Suggestions/ }));
    expect(screen.queryByText(/studio of/)).toBeNull();
    expect(screen.getByText('agent box')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'The agent needs your answer' }));
    expect(screen.getByText('studio of prj_r on ses_r')).toBeTruthy();
  });

  it('shows the report the agent wrote', () => {
    useApp.setState({ reviewId: 'prj_r' });
    report = { id: 'v2', projectId: 'prj_r', version: 2, summary: 'Clear shop, unclear fees.', method: 'Web, desktop', strengths: ['Fast search'], coverage: [{ area: 'Search', status: 'Blocked', note: 'Login needed' }], sequence: [], limitations: ['No buyer account'], createdAt: '', updatedAt: '2026-11-24T10:00:00Z' };
    render(<InsightsView />);
    fireEvent.click(screen.getByRole('tab', { name: 'Report' }));
    for (const t of ['Clear shop, unclear fees.', 'Fast search', 'Blocked', 'Login needed', 'No buyer account']) expect(screen.getByText(t)).toBeTruthy();
  });

  it('suggests a name from the URL or the app package', () => {
    expect(suggestReviewName('web', 'https://www.farm.example.com/x', '')).toBe('farm.example.com');
    expect(suggestReviewName('android', '', 'com.agro.buyer')).toBe('Buyer');
    expect(suggestReviewName('web', 'not a url', '')).toBe('');
  });
});
