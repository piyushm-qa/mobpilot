import { useMemo, useState } from 'react';
import { Combine, ExternalLink, Split } from 'lucide-react';
import {
  BUG_RETEST_LABEL, LIMITS, bugSurface, bugTitleParts, commonBugTitle, isCommonBug, placeLabel, platformLabel, similarGroups,
  type Bug, type BugPlace, type BugRetest, type Project,
} from '@mobpilot/shared';
import { post } from '../../lib/api';
import { plural } from '../../lib/format';
import { Badge, Button, Dialog, ErrorNote, Field, IconButton, Input, SectionTitle, confirmDialog, toast, type Tone } from '../../ui';
import { EvidenceStrip } from './Evidence';
import { RETEST_TONE } from './Retest';
import { PRIORITY_TONE } from './TestCasesView';

/** The last retest of one place of a common bug, in any pass. */
export function lastPlaceRetest(bug: Pick<Bug, 'places' | 'retests'>, placeId: string): BugRetest | undefined {
  const first = bug.places?.[0]?.id;
  return (bug.retests ?? []).filter((r) => (r.placeId ?? first) === placeId).at(-1);
}

/** How the retests of a common bug stand, in a few words; nothing when none of its places was retested. */
export function placesOutcome(bug: Pick<Bug, 'places' | 'retests'>): { tone: Tone; text: string } | undefined {
  const all = bug.places ?? [];
  const last = all.map((x) => lastPlaceRetest(bug, x.id)?.result);
  const failing = last.filter((x) => x === 'still-failing').length;
  const fixed = last.filter((x) => x === 'fixed').length;
  if (failing) return { tone: 'danger', text: `${failing} of ${all.length} places still fail` };
  if (fixed === all.length) return { tone: 'success', text: 'Retest passed' };
  return fixed ? { tone: 'warning', text: `${fixed} of ${all.length} places fixed` } : undefined;
}

/** The bug a merge keeps: the one with a ticket, else the one that is a common bug already, else the oldest. */
const keptBug = (bugs: Bug[]): Bug | undefined => {
  const byAge = [...bugs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return byAge.find((b) => b.external) ?? byAge.find(isCommonBug) ?? byAge[0];
};

// ─── Suggestions ────────────────────────────────────────────────────────────

const dismissedKey = (pid: string): string => `mobpilot.bugs.notSame.${pid}`;
const groupKey = (bugs: Bug[]): string => bugs.map((b) => b.id).sort().join(',');

/** Open bugs that look like one problem, so a project full of them can be cleaned up. Groups the user turned down stay away. */
export function useMergeSuggestions(project: Project, bugs: Bug[]): { groups: Bug[][]; dismiss: (group: Bug[]) => void } {
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try { const v = JSON.parse(localStorage.getItem(dismissedKey(project.id)) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
  });
  const groups = useMemo(() => {
    const open = bugs.filter((b) => b.status !== 'closed');
    return (['app', 'web'] as const).flatMap((side) => similarGroups(open.filter((b) => bugSurface(b, project) === side)))
      .sort((a, b) => b.length - a.length);
  }, [bugs, project]);
  return {
    groups: groups.filter((g) => !dismissed.includes(groupKey(g))),
    dismiss: (group) => {
      const next = [...dismissed, groupKey(group)].slice(-200);
      setDismissed(next);
      try { localStorage.setItem(dismissedKey(project.id), JSON.stringify(next)); } catch { /* not saved; still applies now */ }
    },
  };
}

/** Above the bug list: bugs that look like the same problem, to merge after a look. */
export function MergeSuggestion({ group, more, onReview, onDismiss }: { group: Bug[]; more: number; onReview: () => void; onDismiss: () => void }) {
  const kept = keptBug(group);
  return (
    <div className="border-b border-line bg-accent-soft px-4 py-3">
      <div className="text-label font-semibold">{group.length} bugs look like the same problem</div>
      {kept && <p className="mt-0.5 line-clamp-2 text-caption text-fg-2">Such as “{bugTitleParts(kept.title).summary}”. Merge them into one common bug.{more > 0 ? ` ${plural(more, 'more group')} after this one.` : ''}</p>}
      <div className="mt-2 flex gap-2">
        <Button size="sm" variant="primary" icon={<Combine size={13} />} onClick={onReview}>Review</Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>Not the same</Button>
      </div>
    </div>
  );
}

// ─── Merging ────────────────────────────────────────────────────────────────

/** Check the bugs that are one problem, say what it is, and merge them. */
export function MergeDialog({ project, bugs, onClose, onMerged }: { project: Project; bugs: Bug[] | null; onClose: () => void; onMerged: (bug: Bug) => void }) {
  return (
    <Dialog open={!!bugs} onClose={onClose} width={760} title="Merge into one common bug"
      description="Each bug becomes a place of the common bug, with its own screenshot. You can split it again later.">
      {bugs && <MergeForm key={groupKey(bugs)} project={project} bugs={bugs} onClose={onClose} onMerged={onMerged} />}
    </Dialog>
  );
}

function MergeForm({ project, bugs, onClose, onMerged }: { project: Project; bugs: Bug[]; onClose: () => void; onMerged: (bug: Bug) => void }) {
  const [off, setOff] = useState<Set<string>>(new Set());
  const picked = bugs.filter((b) => !off.has(b.id));
  const kept = keptBug(picked);
  const [typed, setTyped] = useState<string | null>(null);
  const what = typed ?? (kept ? bugTitleParts(kept.title).summary : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const mixed = new Set(picked.map((b) => bugSurface(b, project))).size > 1;
  const tickets = picked.filter((b) => b.external && b !== kept);
  const places = picked.reduce((n, b) => n + Math.max(1, b.places?.length ?? 1), 0);

  const merge = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      const merged = await post<Bug>(`/projects/${project.id}/bugs/merge`, { bugIds: picked.map((b) => b.id), title: what.trim() });
      toast('success', `${plural(picked.length, 'bug')} merged`, `One common bug with ${plural(places, 'place')}.`);
      onMerged(merged);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <Field label="What is wrong, in words that fit every place" required error={what.trim() ? undefined : 'Say what is wrong'}
        hint={kept && what.trim() ? commonBugTitle(kept.title, platformLabel(project, bugSurface(kept, project)), project.env, what) : undefined}>
        <Input value={what} maxLength={LIMITS.title} onChange={(e) => setTyped(e.target.value)} placeholder="Long text is cut off and cannot be read" />
      </Field>
      <div>
        <div className="mb-1.5 text-label font-semibold">{picked.length} of {plural(bugs.length, 'bug')} selected</div>
        <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-control border border-line">
          {bugs.map((b) => (
            <li key={b.id}>
              <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-surface-2">
                <input type="checkbox" className="mt-1 accent-[var(--accent)]" checked={!off.has(b.id)}
                  onChange={(e) => setOff((cur) => { const n = new Set(cur); if (e.target.checked) n.delete(b.id); else n.add(b.id); return n; })} />
                <span className="min-w-0 flex-1 pt-0.5 text-label">{b.title}</span>
                {isCommonBug(b) && <Badge className="shrink-0">{plural(b.places!.length, 'place')}</Badge>}
                {b.external && <Badge tone="info" className="shrink-0">{b.external.id}</Badge>}
                <Badge tone={PRIORITY_TONE[b.severity]} className="shrink-0">{b.severity}</Badge>
              </label>
            </li>
          ))}
        </ul>
      </div>
      {mixed && <p className="text-label text-warning">Some of these bugs are in the app and some on the web. They are different code, so merge the two sides separately.</p>}
      {tickets.length > 0 && <p className="text-label text-fg-2">{tickets.map((b) => b.external!.id).join(', ')} stay{tickets.length === 1 ? 's' : ''} open in {kept?.external?.system === 'clickup' ? 'ClickUp' : 'Jira'}: close {tickets.length === 1 ? 'it' : 'them'} there as a duplicate of {kept?.external?.id}.</p>}
      <ErrorNote error={error} />
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon={<Combine size={14} />} loading={busy} disabled={picked.length < 2 || mixed || !what.trim()} onClick={() => void merge()}>
          {picked.length < 2 ? 'Merge bugs' : `Merge ${picked.length} bugs`}
        </Button>
      </div>
    </div>
  );
}

// ─── The places of a common bug ─────────────────────────────────────────────

/** "Found in 12 places": each place with its screenshot and last retest, and a way to take it out again. */
export function BugPlaces({ project, bug, onChanged }: { project: Project; bug: Bug; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!isCommonBug(bug)) return null;
  const places = bug.places!;
  const split = async (place?: BugPlace): Promise<void> => {
    const ok = await confirmDialog(place
      ? { title: 'Make this place its own bug?', body: `“${placeLabel(place, project)}” leaves this common bug.`, confirmLabel: 'Split it off' }
      : { title: 'Split this common bug?', body: `Each of its ${places.length} places becomes a bug of its own again.`, confirmLabel: `Split into ${places.length} bugs` });
    if (!ok) return;
    setBusy(place?.id ?? 'all');
    try {
      await post(`/projects/${project.id}/bugs/${bug.id}/split`, place ? { placeId: place.id } : {});
      onChanged();
    } catch (e) { toast.error(e, 'Could not split the bug'); } finally { setBusy(null); }
  };
  return (
    <section className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle>Found in {places.length} places</SectionTitle>
        <Button size="sm" variant="ghost" icon={<Split size={13} />} loading={busy === 'all'} disabled={!!busy} onClick={() => void split()}>Split into {places.length} bugs</Button>
      </div>
      <p className="mb-3 text-caption text-fg-3">The same problem in each place. The bug closes when every place is fixed.</p>
      <ol className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-1">
        {places.map((x, i) => {
          const r = lastPlaceRetest(bug, x.id);
          return (
            <li key={x.id} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-caption text-fg-3 tabular-nums">{i + 1}.</span>
                <span className="min-w-0 text-body-s font-medium break-words">{placeLabel(x, project)}</span>
                {x.testCaseCode && <span className="font-mono text-caption text-fg-3">{x.testCaseCode}</span>}
                {r && <span title={r.note}><Badge tone={RETEST_TONE[r.result]} dot>{BUG_RETEST_LABEL[r.result]}</Badge></span>}
                {x.external && <Button size="sm" variant="ghost" icon={<ExternalLink size={13} />} onClick={() => void window.mobpilot.openExternal(x.external!.url)}>{x.external.id}</Button>}
                <div className="flex-1" />
                {i > 0 && <IconButton label="Make this place its own bug" size="sm" disabled={!!busy} onClick={() => void split(x)}><Split size={14} /></IconButton>}
              </div>
              {x.note && <p className="mt-1 text-label whitespace-pre-wrap text-fg-2">{x.note}</p>}
              {x.attachments.length > 0 && (
                <div className="mt-2.5"><EvidenceStrip projectId={project.id} ids={x.attachments} regions={x.regions ?? []} skipAnnotated={!!x.regions?.length} /></div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
