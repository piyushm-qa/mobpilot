import { useState, useMemo } from 'react';
import { X, ChevronRight, Copy, Bug, Search, Image as ImageIcon, Plus, Trash2 } from 'lucide-react';
import type { ParsedBug } from '../lib/parseBugs';
import { api } from '../api';

/**
 * Bug attachment preview.
 *
 * Try in order:
 *   1. If path is an http URL or data URI → render directly.
 *   2. If path has an image extension → fetch via MobPilot's /files endpoint.
 *   3. If both fail and the agent captured screenshots during the run, use the
 *      LAST captured screenshot as a fallback (better than just showing a broken
 *      path that the user can't act on).
 */
function AttachmentPreview({
  path,
  fallbackScreenshots = [],
}: {
  path: string;
  fallbackScreenshots?: { data: string; mimeType: string }[];
}): JSX.Element {
  const [zoomed, setZoomed] = useState(false);
  const [errored, setErrored] = useState(false);

  const looksImage = /\.(png|jpe?g|gif|webp)$/i.test(path);
  const directSrc = looksImage
    ? (path.startsWith('http') || path.startsWith('data:')
        ? path
        : api.fileUrl(path))
    : null;

  // Fallback to the last captured screenshot when the path doesn't resolve.
  const fallback = fallbackScreenshots.length > 0
    ? `data:${fallbackScreenshots[fallbackScreenshots.length - 1]!.mimeType};base64,${fallbackScreenshots[fallbackScreenshots.length - 1]!.data}`
    : null;

  const src = (errored || !directSrc) ? fallback : directSrc;
  const usingFallback = src === fallback && fallback !== null;

  if (!src) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-300">
        <ImageIcon size={10} className="text-zinc-500" />
        <span className="break-all">{path}</span>
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setZoomed(true)}
        className="block overflow-hidden rounded-md border border-zinc-700 bg-black transition hover:border-emerald-500/40"
        title={path}
      >
        <img
          src={src}
          alt="bug attachment"
          onError={() => setErrored(true)}
          className="max-h-56 w-auto object-contain"
        />
      </button>
      <div className="mt-1 break-all font-mono text-[9px] text-zinc-600">
        {usingFallback
          ? <span className="text-amber-500/80">last captured screenshot · agent path: {path}</span>
          : path}
      </div>
      {zoomed && (
        <div
          onClick={() => setZoomed(false)}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-8 animate-[fadeIn_0.15s_ease-out]"
        >
          <img src={src} alt={path} className="max-h-full max-w-full rounded-lg shadow-2xl" />
        </div>
      )}
    </>
  );
}

const PRIORITY_STYLES: Record<ParsedBug['priority'], { label: string; classes: string }> = {
  P0: { label: 'Urgent',  classes: 'bg-red-500/15 text-red-300 border-red-500/30' },
  P1: { label: 'High',    classes: 'bg-orange-500/15 text-orange-300 border-orange-500/30' },
  P2: { label: 'Normal',  classes: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  P3: { label: 'Low',     classes: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  P4: { label: 'Trivial', classes: 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30' },
};

const PRIORITY_ORDER: ParsedBug['priority'][] = ['P0', 'P1', 'P2', 'P3', 'P4'];

function PriorityPill({ priority }: { priority: ParsedBug['priority'] }): JSX.Element {
  const { label, classes } = PRIORITY_STYLES[priority];
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${classes}`}>
      <span className="font-mono">{priority}</span>
      <span className="font-normal">· {label}</span>
    </span>
  );
}

/**
 * ClickUp-style bug list. Filter, sort by priority, expandable rows showing the
 * full Steps / Expected / Actual / Attachment. Pure-frontend view of bugs that
 * the agent parsed out of the run transcript.
 */
export function BugListView({
  bugs,
  projectName,
  module,
  onClose,
  manualBugs,
  onAddManualBug,
  onRemoveManualBug,
  capturedScreenshots = [],
}: {
  bugs: ParsedBug[];
  projectName: string;
  module?: string;
  onClose: () => void;
  manualBugs: ParsedBug[];
  onAddManualBug: (bug: Omit<ParsedBug, 'id' | 'raw'>) => void;
  onRemoveManualBug: (id: string) => void;
  capturedScreenshots?: { data: string; mimeType: string }[];
}): JSX.Element {
  const [filter, setFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<ParsedBug['priority'] | 'all'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const allBugs = useMemo(() => [...manualBugs, ...bugs], [manualBugs, bugs]);
  const manualIds = useMemo(() => new Set(manualBugs.map((b) => b.id)), [manualBugs]);

  const filtered = useMemo(() => {
    const lower = filter.toLowerCase();
    return allBugs
      .filter((b) => (priorityFilter === 'all' || b.priority === priorityFilter))
      .filter((b) =>
        !lower
        || b.title.toLowerCase().includes(lower)
        || b.expected.toLowerCase().includes(lower)
        || b.actual.toLowerCase().includes(lower),
      )
      .sort((a, b) =>
        PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority),
      );
  }, [allBugs, filter, priorityFilter]);

  const counts: Record<ParsedBug['priority'] | 'all', number> = {
    all: allBugs.length,
    P0: 0, P1: 0, P2: 0, P3: 0, P4: 0,
  };
  for (const b of allBugs) counts[b.priority]++;

  const copyOne = async (b: ParsedBug): Promise<void> => {
    await navigator.clipboard.writeText(b.raw);
  };

  const copyAll = async (): Promise<void> => {
    await navigator.clipboard.writeText(filtered.map((b) => b.raw).join('\n\n---\n\n'));
  };

  return (
    <div className="flex h-full flex-col bg-[#0a0a0b] text-zinc-200">
      {/* ─── Header bar ───────────────────────────────────────────────── */}
      <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/80 px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-500/15">
            <Bug size={16} className="text-red-300" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Bugs · {projectName}</h2>
            <p className="text-[11px] text-zinc-500">
              {allBugs.length === 0
                ? 'No bugs yet — click "New bug" to add one, or run an agent to auto-parse them.'
                : `${allBugs.length} total · ${bugs.length} from agent · ${manualBugs.length} added manually${module ? ` · ${module}` : ''}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/20"
            title="Add a bug manually"
          >
            <Plus size={11} />
            New bug
          </button>
          {allBugs.length > 0 && (
            <button
              type="button"
              onClick={() => { void copyAll(); }}
              className="flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800/60 px-2.5 py-1 text-[11px] text-zinc-300 transition hover:bg-zinc-800"
              title="Copy all visible bugs to clipboard (ClickUp-paste ready)"
            >
              <Copy size={11} />
              Copy all
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* ─── Priority tab bar ─────────────────────────────────────────── */}
      <div className="flex items-center gap-1 border-b border-zinc-800 bg-zinc-900/40 px-5 py-2">
        {(['all', 'P0', 'P1', 'P2', 'P3', 'P4'] as const).map((p) => {
          const active = priorityFilter === p;
          const count = counts[p];
          return (
            <button
              key={p}
              type="button"
              onClick={() => setPriorityFilter(p)}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                active
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-500 hover:bg-zinc-800/60 hover:text-zinc-300'
              }`}
            >
              {p === 'all' ? 'All' : p}
              <span className={`rounded-full px-1.5 text-[9px] ${
                active ? 'bg-zinc-700 text-zinc-300' : 'bg-zinc-900 text-zinc-600'
              }`}>{count}</span>
            </button>
          );
        })}

        <div className="ml-auto flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-950/60 px-2 py-1">
          <Search size={11} className="text-zinc-500" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter bugs…"
            className="w-48 bg-transparent text-[11px] text-zinc-100 placeholder-zinc-600 focus:outline-none"
          />
        </div>
      </div>

      {/* ─── Table body ───────────────────────────────────────────────── */}
      <div className="flex-1 overflow-auto">
        {filtered.length === 0 ? (
          <EmptyState message={bugs.length === 0 ? 'No bugs in this run.' : 'No bugs match the current filter.'} />
        ) : (
          <table className="w-full text-left">
            <thead className="sticky top-0 z-10 bg-zinc-900/95 backdrop-blur">
              <tr className="border-b border-zinc-800">
                <th className="w-6 px-4 py-2"></th>
                <th className="px-2 py-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Bug</th>
                <th className="w-32 px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Priority</th>
                <th className="w-32 px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Steps</th>
                <th className="w-16 px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((b) => (
                <BugRow
                  key={b.id}
                  bug={b}
                  isManual={manualIds.has(b.id)}
                  expanded={expandedId === b.id}
                  onToggle={() => setExpandedId(expandedId === b.id ? null : b.id)}
                  onCopy={() => void copyOne(b)}
                  onDelete={() => onRemoveManualBug(b.id)}
                  fallbackScreenshots={capturedScreenshots}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>

      {addOpen && (
        <AddBugModal
          onClose={() => setAddOpen(false)}
          onSubmit={(b) => { onAddManualBug(b); setAddOpen(false); }}
        />
      )}
    </div>
  );
}

function BugRow({
  bug,
  isManual,
  expanded,
  onToggle,
  onCopy,
  onDelete,
  fallbackScreenshots,
}: {
  bug: ParsedBug;
  isManual: boolean;
  expanded: boolean;
  onToggle: () => void;
  onCopy: () => void;
  onDelete: () => void;
  fallbackScreenshots: { data: string; mimeType: string }[];
}): JSX.Element {
  return (
    <>
      <tr
        onClick={onToggle}
        className={`cursor-pointer border-b border-zinc-800/60 transition hover:bg-zinc-900/60 ${
          expanded ? 'bg-zinc-900/80' : ''
        }`}
      >
        <td className="px-4 py-2.5 text-zinc-600">
          <ChevronRight
            size={12}
            className={`transition-transform ${expanded ? 'rotate-90' : ''}`}
          />
        </td>
        <td className="px-2 py-2.5">
          <div className="flex items-center gap-2">
            <div className="text-xs font-medium text-zinc-100 line-clamp-2">{bug.title}</div>
            {isManual && (
              <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[9px] font-medium text-emerald-300">
                manual
              </span>
            )}
          </div>
        </td>
        <td className="px-3 py-2.5">
          <PriorityPill priority={bug.priority} />
        </td>
        <td className="px-3 py-2.5 text-[11px] text-zinc-500">
          {bug.steps.length} {bug.steps.length === 1 ? 'step' : 'steps'}
        </td>
        <td className="px-3 py-2.5 text-right">
          <div className="flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onCopy(); }}
              className="rounded p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
              title="Copy bug as text (ClickUp-paste ready)"
            >
              <Copy size={11} />
            </button>
            {isManual && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (confirm(`Delete bug: "${bug.title.slice(0, 60)}"?`)) onDelete();
                }}
                className="rounded p-1 text-zinc-500 transition hover:bg-red-900/40 hover:text-red-300"
                title="Delete this manual bug"
              >
                <Trash2 size={11} />
              </button>
            )}
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-zinc-800/60 bg-zinc-950/60">
          <td></td>
          <td colSpan={4} className="px-2 py-3 pr-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {bug.steps.length > 0 && (
                <FieldBlock label="Steps to reproduce">
                  <ol className="ml-4 list-decimal space-y-1 text-[11px] text-zinc-300">
                    {bug.steps.map((s, i) => <li key={i}>{s}</li>)}
                  </ol>
                </FieldBlock>
              )}
              {bug.expected && (
                <FieldBlock label="Expected result">
                  <p className="whitespace-pre-wrap text-[11px] text-emerald-300/90">{bug.expected}</p>
                </FieldBlock>
              )}
              {bug.actual && (
                <FieldBlock label="Actual result">
                  <p className="whitespace-pre-wrap text-[11px] text-red-300/90">{bug.actual}</p>
                </FieldBlock>
              )}
              {(bug.attachment || fallbackScreenshots.length > 0) && (
                <FieldBlock label="Attachment">
                  <AttachmentPreview
                    path={bug.attachment ?? '(no path)'}
                    fallbackScreenshots={fallbackScreenshots}
                  />
                </FieldBlock>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function FieldBlock({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  return (
    <div>
      <div className="mb-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-600">{label}</div>
      {children}
    </div>
  );
}

function EmptyState({ message }: { message: string }): JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
      <Bug size={32} className="text-zinc-700" />
      <p className="text-xs text-zinc-500">{message}</p>
    </div>
  );
}

function AddBugModal({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: (bug: Omit<ParsedBug, 'id' | 'raw'>) => void;
}): JSX.Element {
  const [title, setTitle] = useState('');
  const [stepsText, setStepsText] = useState('');
  const [expected, setExpected] = useState('');
  const [actual, setActual] = useState('');
  const [priority, setPriority] = useState<ParsedBug['priority']>('P2');
  const [attachment, setAttachment] = useState('');

  const canSubmit = title.trim().length > 0;

  const submit = (): void => {
    if (!canSubmit) return;
    const steps = stepsText
      .split(/\n+/)
      .map((s) => s.replace(/^\s*\d*[.)]?\s*/, '').trim())
      .filter(Boolean);
    onSubmit({
      title: title.trim(),
      steps,
      expected: expected.trim(),
      actual: actual.trim(),
      priority,
      attachment: attachment.trim() || undefined,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm animate-[fadeIn_0.15s_ease-out]">
      <div className="w-full max-w-xl rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3">
          <h2 className="text-sm font-semibold text-zinc-100">New bug</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X size={14} />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          <Field label="Title *" hint="ClickUp format: Module - Env/Platform - Bug Title">
            <input
              autoFocus
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Property Management - Dev/Mob - Duplicate user validation triggers too early"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
            />
          </Field>

          <Field label="Steps to reproduce" hint="One step per line; numbering is optional">
            <textarea
              value={stepsText}
              onChange={(e) => setStepsText(e.target.value)}
              rows={4}
              placeholder={'1. Login to the app\n2. Navigate to Property Management\n3. Add user X as Property Master'}
              className="w-full resize-y rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Expected result">
              <textarea
                value={expected}
                onChange={(e) => setExpected(e.target.value)}
                rows={3}
                className="w-full resize-y rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
              />
            </Field>
            <Field label="Actual result">
              <textarea
                value={actual}
                onChange={(e) => setActual(e.target.value)}
                rows={3}
                className="w-full resize-y rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:ring-1 focus:ring-red-500/50"
              />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Priority">
              <div className="flex gap-1 rounded-lg border border-zinc-800 bg-zinc-950/60 p-1">
                {PRIORITY_ORDER.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPriority(p)}
                    className={`flex-1 rounded px-1.5 py-1 text-[10px] font-medium transition ${
                      priority === p
                        ? PRIORITY_STYLES[p].classes
                        : 'text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Attachment" hint="Path to a screenshot or video (optional)">
              <input
                type="text"
                value={attachment}
                onChange={(e) => setAttachment(e.target.value)}
                placeholder="/path/to/screenshot.png"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
              />
            </Field>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-zinc-800 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Add bug
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <div>
      <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
        {label}
      </label>
      {children}
      {hint && <p className="mt-0.5 text-[10px] text-zinc-600">{hint}</p>}
    </div>
  );
}
