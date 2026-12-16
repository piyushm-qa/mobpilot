import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Circle, Film, Square } from 'lucide-react';
import type { Artifact, Bug, RecordingEnd, RecordingState } from '@mobpilot/shared';
import { apiUrl, del, get, post, put } from '../../lib/api';
import { keys, useArtifacts, useBugs } from '../../lib/data';
import { useLiveEvents } from '../../lib/live';
import { invalidate, useQuery } from '../../lib/query';
import { cx, timeAgo } from '../../lib/format';
import { Button, Dialog, EmptyState, IconButton, toast } from '../../ui';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Why a recording nobody stopped is over. */
const ENDED: Record<RecordingEnd, string> = {
  agent: 'The agent stopped, so its recording was ended.',
  limit: 'It reached the 3-minute limit.',
  phone: 'The phone ended it.',
  browser: 'Its browser was closed.',
  closed: 'MobPilot was closed.',
  signed_out: 'MobPilot was signed out.',
  later: 'It was still on the phone.',
};

/** Recordings made by hand or by an agent; script runs keep their own videos (named "Video · …") on the Runs page. */
const isRecording = (a: Artifact): boolean => a.kind === 'video' && !a.label?.startsWith('Video ·');

/**
 * Screen recording for bug evidence (Android MP4 / browser WebM). Shows a live REC timer, also when the agent started
 * the recording, says when MobPilot ended and saved one by itself, and lists the saved ones to attach to a bug.
 */
export function RecordButton({ projectId, base, liveTarget, tab }: { projectId: string; base: string | null; liveTarget: string | null; tab?: string }) {
  const path = base ? `${base}/recording${tab ? `?tab=${encodeURIComponent(tab)}` : ''}` : null;
  const [poll, setPoll] = useState(false);
  const state = useQuery(path, () => get<RecordingState>(path!), poll ? { pollMs: 3000 } : {});
  const [busy, setBusy] = useState(false);
  const stopping = useRef(false);
  const [now, setNow] = useState(Date.now());
  const [video, setVideo] = useState<{ artifact: Artifact; title: string } | null>(null);
  const [listing, setListing] = useState(false);
  const rec = state.data?.recording ?? false;
  const saving = state.data?.saving ?? false;
  const unsaved = state.data?.unsaved;

  useLiveEvents((e) => {
    if (e.type !== 'recording.changed' || e.target !== liveTarget || (tab && e.tab !== tab)) return;
    void state.refetch();
    if (e.artifactId) invalidate(keys.artifacts(e.projectId));
    if (stopping.current) return; // the Stop pressed here says it itself
    if (e.artifactId && e.end) toast('success', 'Recording saved', `${ENDED[e.end]} Find it under Saved recordings, next to Record.`);
    else if (e.error) toast('warning', 'Recording not saved', e.error);
  });
  // A recording or a copy that ends while an answer is on its way must not leave an old state on screen.
  useEffect(() => { setPoll(rec || saving); }, [rec, saving]);
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [rec]);

  if (!path) return null;
  const elapsed = rec && state.data?.startedAt ? Math.max(0, (now - Date.parse(state.data.startedAt)) / 1000) : 0;

  const record = async () => {
    setBusy(true);
    try { await post(path, { projectId, label: 'Manual recording' }); } catch (e) { toast.error(e, 'Could not start recording'); }
    finally { setBusy(false); void state.refetch(); }
  };
  const save = async () => {
    setBusy(true);
    stopping.current = true;
    try {
      const r = await del<{ artifact: Artifact }>(path);
      invalidate(keys.artifacts(projectId));
      setVideo({ artifact: r.artifact, title: 'Recording saved' });
    } catch (e) { toast.error(e, 'Could not save the recording'); }
    finally { setBusy(false); stopping.current = false; void state.refetch(); }
  };

  return (
    <>
      {saving ? (
        <Button size="sm" loading>Saving video…</Button>
      ) : rec ? (
        <Button size="sm" variant="danger" loading={busy} icon={<Square size={11} className="fill-current" />} onClick={() => void save()}
          title="Stop and save the recording">
          <span className="rec-blink mr-0.5 inline-block h-1.5 w-1.5 rounded-full bg-white" />REC {clock(elapsed)}/{clock(state.data?.maxSeconds ?? 180)}
        </Button>
      ) : unsaved ? (
        <Button size="sm" loading={busy} icon={<AlertTriangle size={14} className="text-warning" />} onClick={() => void save()} title={unsaved}>Save recording</Button>
      ) : (
        <>
          <IconButton size="sm" label="Record screen (for bugs that need motion)" disabled={busy} onClick={() => void record()}>
            <Circle size={13} className={cx('fill-danger text-danger', busy && 'opacity-50')} />
          </IconButton>
          <IconButton size="sm" label="Saved recordings" onClick={() => setListing(true)}><Film size={14} /></IconButton>
        </>
      )}
      {listing && <RecordingsDialog projectId={projectId} onClose={() => setListing(false)} onOpen={(artifact) => { setListing(false); setVideo({ artifact, title: artifact.label ?? 'Recording' }); }} />}
      <AttachDialog projectId={projectId} video={video?.artifact ?? null} title={video?.title ?? ''} onClose={() => setVideo(null)} />
    </>
  );
}

/** Every recording of the project, newest first: also the ones MobPilot ended and saved by itself. */
function RecordingsDialog({ projectId, onClose, onOpen }: { projectId: string; onClose: () => void; onOpen: (a: Artifact) => void }) {
  const artifacts = useArtifacts(projectId);
  const bugs = useBugs(projectId);
  const list = (artifacts.data ?? []).filter(isRecording).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <Dialog open onClose={onClose} title="Saved recordings" description="Play a recording, or attach it to a bug as evidence." width={680} footer={<Button onClick={onClose}>Close</Button>}>
      {artifacts.loading && !artifacts.data ? <div className="py-6 text-center text-label text-fg-3">Loading…</div>
        : artifacts.error ? <div className="py-6 text-center text-label text-danger">{artifacts.error.message}</div>
          : list.length === 0 ? <EmptyState className="py-8" icon={<Film size={20} />} title="No recordings yet" body="Press Record to capture a bug that needs motion. Recordings the agent makes are listed here too." />
            : (
              <ul className="max-h-[60vh] space-y-1 overflow-y-auto">
                {list.map((a) => {
                  const bug = bugs.data?.find((b) => b.attachments.includes(a.id));
                  return (
                    <li key={a.id}>
                      <button type="button" onClick={() => onOpen(a)} className="flex w-full items-center gap-3 rounded-control border border-line px-3 py-2 text-left hover:border-accent hover:bg-surface-2">
                        <Film size={16} className="shrink-0 text-fg-3" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-body-s break-words">{a.label ?? 'Recording'}</span>
                          {bug && <span className="block text-caption break-words text-fg-3">Attached to {bug.id}: {bug.title}</span>}
                        </span>
                        <span className="shrink-0 text-caption text-fg-3" title={new Date(a.createdAt).toLocaleString()}>{timeAgo(a.createdAt)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
    </Dialog>
  );
}

function AttachDialog({ projectId, video, title, onClose }: { projectId: string; video: Artifact | null; title: string; onClose: () => void }) {
  const bugs = useBugs(video ? projectId : null);
  const open = (bugs.data ?? []).filter((b) => b.status !== 'closed');
  const attach = async (b: Bug) => {
    if (!video) return;
    try {
      await put(`/projects/${projectId}/bugs/${b.id}`, { attachments: [...b.attachments.filter((a) => a !== video.id), video.id].slice(0, 20) });
      invalidate(keys.bugs(projectId));
      toast('success', 'Recording attached', b.title);
      onClose();
    } catch (e) { toast.error(e); }
  };
  return (
    <Dialog open={!!video} onClose={onClose} title={title} description="Attach it to a bug as evidence, or keep it: it stays under Saved recordings, next to Record." width={680}
      footer={<Button onClick={onClose}>Keep in project only</Button>}>
      {video && <video src={apiUrl(`/projects/${projectId}/artifacts/${video.id}/file`)} controls autoPlay muted className="mb-3 max-h-64 w-full rounded-control bg-black" />}
      <div className="max-h-56 space-y-1 overflow-y-auto">
        {open.length === 0 && <div className="py-3 text-center text-label text-fg-3">No open bugs yet. The agent can attach this when it reports one.</div>}
        {open.map((b) => (
          <button key={b.id} type="button" onClick={() => void attach(b)} className="flex w-full items-center gap-2 rounded-control border border-line px-3 py-2 text-left hover:border-accent hover:bg-surface-2">
            <span className="min-w-0 flex-1 truncate text-body-s">{b.title}</span>
            <span className="text-caption text-fg-3">{b.severity}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}
