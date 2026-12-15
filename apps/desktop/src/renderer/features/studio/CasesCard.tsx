import { useMemo, useState } from 'react';
import { Check, ListChecks, ListX } from 'lucide-react';
import { TEST_DEPTH_LABEL, type AgentQuestion, type QuestionAnswer } from '@mobpilot/shared';
import { post } from '../../lib/api';
import { cx, plural } from '../../lib/format';
import { Badge, Button, Textarea, toast } from '../../ui';
import { Markdown } from '../../ui/Markdown';
import { isNotPending } from './answer';

/** One line the user ticks: a title the agent wants to write, or a test case it wants to remove. */
interface Row {
  id: string;
  module: string;
  title: string;
  code?: string;
  facts?: string;
  /** Why it starts unticked. */
  doubt?: string;
  /** Why it can't be ticked (a clean-up case an open bug or a script uses). */
  stays?: string;
}

function rowsOf(q: AgentQuestion): Row[] {
  if (q.kind === 'cleanup') {
    return (q.cleanup?.items ?? []).map((i) => ({
      id: i.id, module: i.module, title: i.title, code: i.code, stays: i.kept,
      facts: [i.reason, i.into ? `Covered by ${i.into.code}: ${i.into.title}` : ''].filter(Boolean).join(' · '),
    }));
  }
  return (q.cases?.cases ?? []).map((c) => ({
    id: c.id, module: c.module, title: c.title,
    facts: [c.priority, c.type, c.covers].filter(Boolean).join(' · '),
    doubt: !c.like ? undefined : c.like === 'already approved' ? 'Already approved earlier' : `Looks the same as ${c.like}`,
  }));
}

/**
 * The agent's list of test cases, to approve before it goes on: the titles it wants to write, or the cases a
 * clean-up would remove. The user unticks what they don't want, and nothing is written or removed before that.
 */
export function CasesCard({ q, answer: streamed, expired: streamExpired }: { q: AgentQuestion; answer?: QuestionAnswer; expired: boolean }) {
  const cleanup = q.kind === 'cleanup';
  const rows = useMemo(() => rowsOf(q), [q]);
  const groups = useMemo(() => {
    const names = new Map((q.cases?.cases ?? []).filter((c) => c.moduleName).map((c) => [c.module, c.moduleName!]));
    const by = new Map<string, Row[]>();
    for (const r of rows) { const g = by.get(r.module); if (g) g.push(r); else by.set(r.module, [r]); }
    return [...by].map(([module, list]) => ({ module, name: names.get(module), rows: list }));
  }, [q, rows]);

  const [off, setOff] = useState<Set<string>>(() => new Set(rows.filter((r) => r.doubt).map((r) => r.id)));
  const [changes, setChanges] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  // Shown until the stream delivers the answer, so the card never looks open after a successful submit.
  const [sent, setSent] = useState<QuestionAnswer>();
  const [gone, setGone] = useState(false);
  const answer = streamed ?? sent;
  const expired = !answer && (streamExpired || gone);
  const pending = !answer && !expired;

  const open = rows.filter((r) => !r.stays);
  const removed = answer ? new Set(answer.removed ?? []) : off;
  const ticked = (r: Row): boolean => !r.stays && !removed.has(r.id);
  const count = rows.filter(ticked).length;
  const setTicked = (list: Row[], on: boolean): void => setOff((cur) => {
    const next = new Set(cur);
    for (const r of list) if (!r.stays) { if (on) next.delete(r.id); else next.add(r.id); }
    return next;
  });

  const send = async (a: { approved: boolean; text?: string }): Promise<void> => {
    setBusy(true);
    const body = a.approved ? { selected: ['Approve'], approved: true, removed: [...off] } : { selected: [], approved: false, text: a.text?.trim() || undefined };
    try {
      await post(`/questions/${q.id}/answer`, body);
      setSent({ ...body, answeredAt: new Date().toISOString() });
    } catch (e) {
      if (isNotPending(e)) { setGone(true); toast('info', 'Already answered', 'This list was already answered or the run ended. Reply to the latest question below.'); }
      else toast.error(e, 'Could not send your answer');
    } finally { setBusy(false); }
  };

  const approved = !!answer && (answer.approved ?? answer.selected.includes('Approve'));
  const what = cleanup ? 'test case' : 'title';
  const outcome = !answer ? '' : !approved ? (answer.text || (cleanup ? 'No test case was removed.' : 'Changes requested.'))
    : cleanup ? `${plural(count, 'test case')} removed${rows.length > count ? `, ${rows.length - count} kept` : ''}.`
      : `${plural(count, 'title')} approved${rows.length > count ? `, ${rows.length - count} taken off` : ''}.`;
  const note = q.cases?.note ?? q.cleanup?.note;
  const leftOut = q.cases?.leftOut ?? [];
  const depth = q.cases?.depth;

  return (
    <div className={cx('overflow-hidden rounded-card border bg-surface-1 animate-pop-in', pending ? 'border-accent/50 shadow-[0_0_0_3px_var(--accent-soft)]' : 'border-line')}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/60 px-4 py-2">
        {cleanup ? <ListX size={14} className="text-accent" /> : <ListChecks size={14} className="text-accent" />}
        <span className="text-caption font-bold text-fg-2">{q.header || (cleanup ? 'Test cases to remove' : 'Test cases to write')}</span>
        {depth && <span className="text-caption text-fg-3">{TEST_DEPTH_LABEL[depth]} depth</span>}
        <div className="flex-1" />
        {answer && <Badge tone={approved ? 'success' : 'warning'}>{approved ? 'Approved' : cleanup && !answer.text ? 'Nothing removed' : 'Changes requested'}</Badge>}
        {expired && <Badge>Expired</Badge>}
      </div>
      <div className="px-4 py-3">
        <div className="text-body-s font-medium whitespace-pre-wrap">{q.question}</div>
        {note && (pending || show) && <div className="mt-2 text-label text-fg-2"><Markdown>{note}</Markdown></div>}

        {answer && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-control bg-surface-2 px-3 py-2 text-label text-fg-2">
            <span className="min-w-0 flex-1 whitespace-pre-wrap">{outcome}</span>
            <Button size="sm" variant="ghost" onClick={() => setShow(!show)}>{show ? 'Hide the list' : 'Show the list'}</Button>
          </div>
        )}
        {expired && <div className="mt-3 text-caption text-fg-3">The session ended before this was answered. Send a message below to continue.</div>}

        {(pending || show) && (
          <>
            {pending && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-caption text-fg-3">
                <span className="min-w-0 flex-1">
                  {cleanup ? 'Ticked test cases are removed. You can restore them until you keep the clean-up.' : 'Untick what you don’t want. Only ticked titles are written.'} {count} of {open.length} ticked.
                </span>
                <Button size="sm" variant="ghost" onClick={() => setTicked(open, count < open.length)}>{count < open.length ? 'Tick all' : 'Untick all'}</Button>
              </div>
            )}
            <div className="mt-2 max-h-[460px] space-y-3 overflow-y-auto rounded-control border border-line bg-bg/60 p-2.5">
              {groups.map((g) => {
                const free = g.rows.filter((r) => !r.stays);
                const on = g.rows.filter(ticked).length;
                return (
                  <section key={g.module}>
                    <label className="flex items-center gap-2.5 px-1.5 py-1">
                      <input type="checkbox" className="accent-[var(--accent)]" aria-label={`All of ${g.name ?? g.module}`}
                        ref={(el) => { if (el) el.indeterminate = on > 0 && on < free.length; }}
                        checked={free.length > 0 && on === free.length} disabled={!pending || !free.length} onChange={(e) => setTicked(g.rows, e.target.checked)} />
                      <span className="text-label font-semibold">{g.name ?? g.module}</span>
                      {g.name && <span className="font-mono text-caption text-fg-3">{g.module}</span>}
                      <span className="ml-auto text-caption text-fg-3">{on} of {g.rows.length}</span>
                    </label>
                    <div>
                      {g.rows.map((r) => (
                        <label key={r.id} className={cx('flex items-start gap-2.5 rounded-control px-1.5 py-1', pending && !r.stays && 'cursor-pointer hover:bg-surface-2')}>
                          <input type="checkbox" className="mt-1 ml-5 shrink-0 accent-[var(--accent)]" checked={ticked(r)} disabled={!pending || !!r.stays} onChange={(e) => setTicked([r], e.target.checked)} />
                          <span className="min-w-0 flex-1">
                            <span className={cx('block text-label break-words', r.stays && 'text-fg-2')}>{r.code && <span className="mr-1.5 font-mono text-caption text-fg-2">{r.code}</span>}{r.title}</span>
                            {r.facts && <span className="block text-caption break-words text-fg-3">{r.facts}</span>}
                            {r.doubt && <span className="block text-caption break-words text-warning">{r.doubt}</span>}
                            {r.stays && <span className="block text-caption break-words text-warning">Stays: {r.stays}</span>}
                          </span>
                        </label>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
            {leftOut.length > 0 && (
              <div className="mt-3">
                <div className="mb-1 text-caption font-medium text-fg-2">Left out</div>
                <ul className="list-disc space-y-0.5 pl-5 text-caption text-fg-3">
                  {leftOut.map((x) => <li key={x.what}><span className="text-fg-2">{x.what}</span>{x.why ? `: ${x.why}` : ''}</li>)}
                </ul>
              </div>
            )}
          </>
        )}

        {pending && (
          <div className="mt-3 space-y-2">
            {changes && <Textarea autoFocus rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="What should change?" aria-label="What should change?" />}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {changes ? (
                <>
                  <Button variant="ghost" onClick={() => setChanges(false)}>Back</Button>
                  <Button variant="primary" loading={busy} disabled={!text.trim()} onClick={() => void send({ approved: false, text })}>Send feedback</Button>
                </>
              ) : (
                <>
                  <Button variant="outline" disabled={busy} onClick={() => setChanges(true)}>Request changes</Button>
                  {cleanup && count === 0
                    ? <Button variant="primary" loading={busy} onClick={() => void send({ approved: false })}>Keep all test cases</Button>
                    : (
                      <Button variant={cleanup ? 'danger' : 'primary'} loading={busy} disabled={count === 0} icon={<Check size={14} />} onClick={() => void send({ approved: true })}
                        title={count === 0 ? `Tick at least one ${what}, or request changes` : undefined}>
                        {cleanup ? `Remove ${plural(count, 'test case')}` : `Approve ${plural(count, 'title')}`}
                      </Button>
                    )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
