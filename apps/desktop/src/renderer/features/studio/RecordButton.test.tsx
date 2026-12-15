// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Artifact, RecordingEvent, RecordingState } from '@mobpilot/shared';

const PHONE = 'R5CT1234';
const video = (id: string, label: string, createdAt = '2026-12-15T10:00:00Z'): Artifact => ({ id, projectId: 'prj_1', kind: 'video', file: `${id}.mp4`, mime: 'video/mp4', label, createdAt });

let state: RecordingState;
let artifacts: Artifact[];
let hear: (e: RecordingEvent) => void;
const get = vi.fn(async (_path: string) => state);
const post = vi.fn(async (..._a: unknown[]) => ({}));
const del = vi.fn(async (_path: string): Promise<unknown> => ({ artifact: video('art_1', 'Manual recording') }));
vi.mock('../../lib/api', () => ({ get: (p: string) => get(p), post: (...a: unknown[]) => post(...a), del: (p: string) => del(p), put: vi.fn(), apiUrl: (p: string) => p }));
vi.mock('../../lib/live', () => ({ useLiveEvents: (fn: (e: RecordingEvent) => void) => { hear = fn; } }));
vi.mock('../../lib/data', () => ({
  keys: { artifacts: (id: string) => `p/${id}/artifacts`, bugs: (id: string) => `p/${id}/bugs` },
  useArtifacts: () => ({ data: artifacts, loading: false }),
  useBugs: () => ({ data: [{ id: 'BUG-7', title: 'Spinner never ends', severity: 'High', status: 'open', attachments: ['art_old'] }] }),
}));

const { RecordButton } = await import('./RecordButton');
const { ToastHost } = await import('../../ui');
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const show = (props: Partial<Parameters<typeof RecordButton>[0]> = {}) =>
  render(<><RecordButton projectId="prj_1" base={`/devices/${PHONE}`} liveTarget={PHONE} {...props} /><ToastHost /></>);
const changed = (e: Partial<RecordingEvent>) => act(async () => hear({ type: 'recording.changed', timestamp: '', target: PHONE, targetKind: 'device', projectId: 'prj_1', recording: false, ...e }));

let n = 0;
beforeEach(() => {
  state = { recording: false, maxSeconds: 180 };
  artifacts = [];
  // The query cache outlives a test: each one has a phone of its own.
  n += 1;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Record button', () => {
  it('should say why MobPilot ended a recording, and stop showing REC', async () => {
    state = { recording: true, startedAt: new Date().toISOString(), maxSeconds: 180 };
    show({ base: `/devices/a${n}` });
    await button(/^REC/);

    state = { recording: false, maxSeconds: 180 };
    await changed({ artifactId: 'art_1', end: 'agent' });

    expect(await screen.findByText(/The agent stopped, so its recording was ended\./)).toBeTruthy();
    expect(await button(/Record screen/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^REC/ })).toBeNull();
  });

  it('should show that the video is being saved, with nothing to press', async () => {
    state = { recording: false, saving: true, maxSeconds: 180 };
    show({ base: `/devices/b${n}` });

    expect((await button('Saving video…') as HTMLButtonElement).disabled).toBe(true);
  });

  it('should offer to save a recording that is still on the phone, and open it once saved', async () => {
    state = { recording: false, maxSeconds: 180, unsaved: 'The recording is still on the phone (device not found).' };
    show({ base: `/devices/c${n}` });

    fireEvent.click(await button('Save recording'));

    expect(await screen.findByText('Recording saved')).toBeTruthy();
    expect(del).toHaveBeenCalledWith(`/devices/c${n}/recording`);
  });

  it('should record and stop the web portal on screen, not the one used last', async () => {
    state = { recording: true, startedAt: new Date().toISOString(), maxSeconds: 180 };
    show({ base: `/web/d${n}`, liveTarget: 'prj_1', tab: 'admin-panel' });

    fireEvent.click(await button(/^REC/));

    await waitFor(() => expect(del).toHaveBeenCalledWith(`/web/d${n}/recording?tab=admin-panel`));
  });

  it("should leave out another portal's recording", async () => {
    show({ base: `/web/e${n}`, liveTarget: 'prj_1', tab: 'admin-panel' });
    await button(/Record screen/);

    // Toasts outlive a test: this reason is used in no other one.
    await changed({ target: 'prj_1', targetKind: 'web', tab: 'web-app', artifactId: 'art_1', end: 'browser' });
    expect(screen.queryByText(/Its browser was closed\./)).toBeNull();

    await changed({ target: 'prj_1', targetKind: 'web', tab: 'admin-panel', artifactId: 'art_1', end: 'browser' });
    expect(screen.getByText(/Its browser was closed\./)).toBeTruthy();
  });
});

describe('Saved recordings', () => {
  it('should list the recordings newest first with the bug each is in, without the videos of script runs', async () => {
    artifacts = [video('art_old', 'Spinner', '2026-12-14T10:00:00Z'), video('art_run', 'Video · login test'), video('art_new', 'Menu flickers')];
    show({ base: `/devices/f${n}` });

    fireEvent.click(await button('Saved recordings'));

    const rows = (await screen.findAllByRole('listitem')).map((r) => r.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Menu flickers');
    expect(rows[1]).toContain('Attached to BUG-7: Spinner never ends');
  });

  it('should open a recording to play it or attach it to a bug', async () => {
    artifacts = [video('art_new', 'Menu flickers')];
    show({ base: `/devices/g${n}` });
    fireEvent.click(await button('Saved recordings'));

    fireEvent.click(await button(/Menu flickers/));

    await waitFor(() => expect(document.querySelector('video')?.getAttribute('src')).toBe('/projects/prj_1/artifacts/art_new/file'));
    expect(await button(/Spinner never ends/)).toBeTruthy();
  });
});
