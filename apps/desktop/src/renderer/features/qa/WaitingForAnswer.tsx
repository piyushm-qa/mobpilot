import { useState } from 'react';
import { ArrowRight, MessageCircleQuestion } from 'lucide-react';
import type { AgentQuestion, Project, SessionStatus } from '@mobpilot/shared';
import { get } from '../../lib/api';
import { useQuery } from '../../lib/query';
import { useApp } from '../../store/app';
import { Badge, Button, Dialog } from '../../ui';

/**
 * Pop-up on the Test cases page when the agent writing the cases stops to ask something:
 * shows the question and sends the user to Studio to answer it. Without it, a question could
 * sit unseen for a long time while the page only said "waiting".
 */
export function WaitingForAnswer({ project, session, work }: {
  project: Project;
  /** The generation or regeneration session shown on the page. */
  session: { id: string; status: SessionStatus } | null;
  /** What is paused, e.g. "Writing test cases". */
  work: string;
}) {
  const go = useApp((s) => s.go);
  const waiting = session?.status === 'waiting';
  const pending = useQuery(waiting ? `p/${project.id}/questions/${session.id}` : null,
    () => get<AgentQuestion[]>(`/projects/${project.id}/sessions/${session!.id}/questions`), { pollMs: waiting ? 4000 : undefined });
  // "Later" hides the pop-up for this question only; the next question opens it again.
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const q = waiting ? (pending.data ?? []).find((x) => !dismissed.has(x.id)) : undefined;
  if (!session || !q) return null;

  const later = (): void => setDismissed((d) => new Set(d).add(q.id));
  const answer = (): void => { later(); go('studio', { sessionId: session.id }); };
  const asks = q.kind === 'approval' ? 'asks you to approve' : q.kind === 'bug' ? 'wants you to review a bug'
    : q.kind === 'cases' ? 'shows you the test cases it wants to write' : q.kind === 'cleanup' ? 'shows you the test cases it would remove' : 'asks';

  return (
    <Dialog open onClose={later} width={680} title="Waiting for your response in Studio"
      description={`${work} is paused until you answer. The agent ${asks}:`}>
      <div className="space-y-3">
        <div className="rounded-control border border-warning/40 bg-warning/5 p-3">
          <div className="mb-1.5 flex items-center gap-2 text-caption text-fg-2">
            <MessageCircleQuestion size={14} className="text-warning" />
            {q.header && <Badge tone="warning">{q.header}</Badge>}
          </div>
          <p className="max-h-[40vh] overflow-y-auto text-body-s whitespace-pre-wrap">{q.question}</p>
          {q.options.length > 0 && (
            <ul className="mt-2.5 space-y-1 text-label text-fg-2" aria-label="Choices">
              {q.options.map((o) => (
                <li key={o.label}>• <span className="font-medium text-fg">{o.label}</span>{o.description ? ` — ${o.description}` : ''}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={later}>Later</Button>
          <Button variant="primary" icon={<ArrowRight size={14} />} onClick={answer}>Answer in Studio</Button>
        </div>
      </div>
    </Dialog>
  );
}
