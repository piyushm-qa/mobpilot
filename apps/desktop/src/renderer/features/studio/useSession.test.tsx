// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { StoredEvent } from '@mobpilot/shared';

// The session as GET /sessions/:id returns it at the start of a run: running, and no status event yet.
const detail = {
  session: { id: 'ses_1', projectId: 'prj_1', title: 'Retest 2 bugs', mode: 'retest', status: 'running', live: true, passId: 'pass_1', createdAt: '', updatedAt: '' },
  events: [{ kind: 'user', text: 'Retest these bugs', seq: 0, ts: '2026-12-07T06:31:28.000Z' }] as StoredEvent[],
  pending: [],
};
let push: ((e: StoredEvent) => void) | undefined;
vi.mock('../../lib/api', () => ({
  get: vi.fn(async () => detail),
  subscribe: vi.fn((_path: string, on: (e: StoredEvent) => void) => { push = on; return () => { push = undefined; }; }),
}));
vi.mock('../../lib/query', () => ({ invalidate: vi.fn() }));
vi.mock('../../lib/data', () => ({ keys: { sessions: (id: string) => `p/${id}/ss`, summary: (id: string) => `p/${id}/s` } }));

const { useSession } = await import('./useSession');

function Probe() {
  const s = useSession('prj_1', 'ses_1');
  return <span data-testid="status">{s.session ? String(s.status) : 'loading'}</span>;
}

afterEach(() => { cleanup(); push = undefined; });

describe('useSession status', () => {
  it('is the stored status during the first turn, before any status event', async () => {
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('running'));
  });

  it('follows the status events once they come', async () => {
    render(<Probe />);
    await waitFor(() => expect(push).toBeDefined());
    await act(async () => { push!({ kind: 'status', status: 'done', seq: 1, ts: '2026-12-07T06:32:45.000Z' } as StoredEvent); await new Promise((r) => setTimeout(r, 40)); });
    expect(screen.getByTestId('status').textContent).toBe('done');
  });
});
