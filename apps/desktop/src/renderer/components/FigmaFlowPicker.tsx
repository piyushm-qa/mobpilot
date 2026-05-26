import { useEffect, useState, useRef } from 'react';
import { ChevronDown, Search, Layers } from 'lucide-react';
import { api } from '../api';

export interface Frame {
  id: string;
  name: string;
  page: string;
  type: string;
}

export interface Flow {
  id: string;
  name: string;
  page: string;
  frames: Frame[];
}

/**
 * Once a fileKey is set, fetches every Figma SECTION (a "flow" like
 * "Onboarding Screens") and surfaces them in a dropdown. Picking a flow
 * gives the caller back the whole frame list so the Studio can render
 * every screen in the flow side-by-side and the agent can test the
 * end-to-end sequence.
 *
 * Frames that aren't in any section get bucketed under their page name so
 * the picker never silently drops anything.
 */
export function FigmaFlowPicker({
  fileKey,
  value,
  onChange,
  disabled,
}: {
  fileKey: string;
  value: string;
  onChange: (flowId: string, flow: Flow | null) => void;
  disabled?: boolean;
}): JSX.Element {
  const [flows, setFlows] = useState<Flow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!fileKey || fileKey.trim().length < 4) {
      setFlows([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    let cancelled = false;
    api.listFigmaFlows(fileKey.trim())
      .then((r) => { if (!cancelled) setFlows(r.flows); })
      .catch((e: unknown) => {
        if (!cancelled) {
          setFlows([]);
          setError(e instanceof Error ? e.message : 'Failed to load flows');
        }
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [fileKey]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent): void => {
      if (!popRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const selected = flows.find((f) => f.id === value);
  const grouped: Record<string, Flow[]> = {};
  for (const f of flows) {
    if (filter && !f.name.toLowerCase().includes(filter.toLowerCase())
        && !f.page.toLowerCase().includes(filter.toLowerCase())) continue;
    (grouped[f.page] ??= []).push(f);
  }

  const triggerLabel = !fileKey
    ? 'Set fileKey →'
    : loading
    ? 'Loading flows…'
    : error
    ? 'Failed to load'
    : selected
    ? selected.name
    : flows.length > 0
    ? `Pick a flow (${flows.length})`
    : 'No flows found';

  return (
    <div ref={popRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled || !fileKey || loading || flows.length === 0}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-zinc-700 bg-zinc-800/60 px-2.5 py-1.5 text-[11px] text-zinc-200 transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
        title={selected ? `${selected.page} / ${selected.name} · ${selected.frames.length} screens` : undefined}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Layers size={11} className="shrink-0 text-zinc-500" />
          <span className="truncate text-left">{triggerLabel}</span>
        </span>
        {selected && (
          <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[9px] font-mono text-emerald-300">
            {selected.frames.length}
          </span>
        )}
        <ChevronDown size={12} className="shrink-0 text-zinc-500" />
      </button>

      {open && flows.length > 0 && (
        <div className="absolute bottom-full left-0 z-50 mb-1 w-72 max-h-72 overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl">
          <div className="flex items-center gap-1.5 border-b border-zinc-800 px-2.5 py-1.5">
            <Search size={12} className="text-zinc-500" />
            <input
              autoFocus
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter flows…"
              className="flex-1 bg-transparent text-[11px] text-zinc-100 placeholder-zinc-600 focus:outline-none"
            />
          </div>
          <div className="max-h-60 overflow-auto py-1">
            {Object.keys(grouped).length === 0 ? (
              <p className="px-3 py-2 text-[10px] text-zinc-600">No matches.</p>
            ) : (
              Object.entries(grouped).map(([page, list]) => (
                <div key={page} className="mb-1">
                  <div className="px-3 py-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-600">
                    {page}
                  </div>
                  {list.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => { onChange(f.id, f); setOpen(false); }}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] transition hover:bg-zinc-800 ${
                        f.id === value ? 'bg-emerald-500/10 text-emerald-300' : 'text-zinc-300'
                      }`}
                    >
                      <span className="truncate">{f.name}</span>
                      <span className="shrink-0 rounded-full border border-zinc-700 px-1.5 text-[9px] font-mono text-zinc-500">
                        {f.frames.length} screens
                      </span>
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="absolute left-0 top-full mt-1 text-[10px] text-amber-400">{error}</p>
      )}
    </div>
  );
}
