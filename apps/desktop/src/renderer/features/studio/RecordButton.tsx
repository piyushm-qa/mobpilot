import { useEffect, useState } from 'react';
import { Circle, Square } from 'lucide-react';
import type { Artifact, Bug, RecordingState } from '@mobpilot/shared';
import { apiUrl, del, get, post, put } from '../../lib/api';
import { keys, useBugs } from '../../lib/data';
import { useLiveEvents } from '../../lib/live';
import { invalidate, useQuery } from '../../lib/query';
import { cx } from '../../lib/format';
import { Button, Dialog, IconButton, toast } from '../../ui';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Screen recording for bug evidence (Android MP4 / browser WebM). Shows a live
 * REC timer — also when the agent started the recording — and offers to attach
 * the finished video to a bug.
 */
export function RecordButton({ projectId, base, liveTarget }: { projectId: string; base: string | null; liveTarget: string | null }) {
  const state = useQuery(base ? `${base}/recording` : null, () => get<RecordingState>(`${base}/recording`));
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [saved, setSaved] = useState<Artifact | null>(null);
  const rec = state.data?.recording ?? false;

  useLiveEvents((e) => { if (e.type === 'recording.changed' && e.target === liveTarget) void state.refetch(); });
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [rec]);

  if (!base) return null;
  const elapsed = rec && state.data?.startedAt ? (now - Date.parse(state.data.startedAt)) / 1000 : 0;

  const toggle = async () => {
    setBusy(true);
    try {
      if (rec) {
        const r = await del<{ artifact: Artifact }>(`${base}/recording`);
        invalidate(keys.artifacts(projectId));
        setSaved(r.artifact);
      } else {
        await post(`${base}/recording`, { projectId, label: 'Manual recording' });
      }
    } catch (e) { toast.error(e, rec ? 'Could not save the recording' : 'Could not start recording'); }
    finally { setBusy(false); void state.refetch(); }
  };

  return (
    <>
      {rec ? (
        <Button size="sm" variant="danger" loading={busy} icon={<Square size={11} className="fill-current" />} onClick={() => void toggle()}
          title="Stop and save the recording">
          <span className="rec-blink mr-0.5 inline-block h-1.5 w-1.5 rounded-full bg-white" />REC {clock(elapsed)} / {clock(state.data?.maxSeconds ?? 180)}
        </Button>
      ) : (
        <IconButton label="Record screen (for bugs that need motion)" disabled={busy} onClick={() => void toggle()}>
          <Circle size={13} className={cx('fill-danger text-danger', busy && 'opacity-50')} />
        </IconButton>
      )}
      <AttachDialog projectId={projectId} video={saved} onClose={() => setSaved(null)} />
    </>
  );
}

function AttachDialog({ projectId, video, onClose }: { projectId: string; video: Artifact | null; onClose: () => void }) {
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
    <Dialog open={!!video} onClose={onClose} title="Recording saved" description="Attach it to a bug as evidence, or keep it in the project's artifacts." width={560}
      footer={<Button onClick={onClose}>Keep in project only</Button>}>
      {video && <video src={apiUrl(`/projects/${projectId}/artifacts/${video.id}/file`)} controls autoPlay muted className="mb-3 max-h-64 w-full rounded-lg bg-black" />}
      <div className="max-h-56 space-y-1 overflow-y-auto">
        {open.length === 0 && <div className="py-3 text-center text-[12.5px] text-fg-3">No open bugs yet. The agent can attach this when it reports one.</div>}
        {open.map((b) => (
          <button key={b.id} type="button" onClick={() => void attach(b)} className="flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2 text-left hover:border-accent hover:bg-surface-2">
            <span className="min-w-0 flex-1 truncate text-[13px]">{b.title}</span>
            <span className="text-[11.5px] text-fg-3">{b.severity}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}
