import { useEffect, useState, useRef } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { api } from '../api';

interface Frame {
  id: string;
  name: string;
  page: string;
  type: string;
}

/**
 * Once a fileKey is set, fetches every top-level frame in the file and lets
 * the user pick one without copy-pasting node IDs out of Figma manually.
 *
 * The picker is a button + searchable popover, not a native <select>, so we can
 * group frames by page name and show counts.
 */
export function FigmaFramePicker({
  fileKey,
  value,
  onChange,
  disabled,
}: {
  fileKey: string;
  value: string;
  onChange: (nodeId: string) => void;
  disabled?: boolean;
}): JSX.Element {
  const [frames, setFrames] = useState<Frame[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const popRef = useRef<HTMLDivElement>(null);

  // Fetch when fileKey changes
  useEffect(() => {
    if (!fileKey || fileKey.trim().length < 4) {
      setFrames([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    let cancelled = false;
    api.listFigmaFrames(fileKey.trim())
      .then((r) => { if (!cancelled) setFrames(r.frames); })
      .catch((e: unknown) => {
        if (!cancelled) {
          setFrames([]);
          setError(e instanceof Error ? e.message : 'Failed to load frames');
        }
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [fileKey]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent): void => {
      if (!popRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const selected = frames.find((f) => f.id === value);
  const grouped: Record<string, Frame[]> = {};
  for (const f of frames) {
    if (filter && !f.name.toLowerCase().includes(filter.toLowerCase())
        && !f.page.toLowerCase().includes(filter.toLowerCase())) continue;
    (grouped[f.page] ??= []).push(f);
  }

  const triggerLabel = !fileKey
    ? 'Set fileKey →'
    : loading
    ? 'Loading frames…'
    : error
    ? 'Failed to load'
    : selected
    ? selected.name
    : frames.length > 0
    ? `Pick a frame (${frames.length})`
    : 'No frames found';

  return (
    <div ref={popRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled || !fileKey || loading || frames.length === 0}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-zinc-700 bg-zinc-800/60 px-2.5 py-1.5 text-[11px] text-zinc-200 transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
        title={selected ? `${selected.page} / ${selected.name}` : undefined}
      >
        <span className="truncate text-left">{triggerLabel}</span>
        <ChevronDown size={12} className="shrink-0 text-zinc-500" />
      </button>

      {open && frames.length > 0 && (
        <div className="absolute bottom-full left-0 z-50 mb-1 w-72 max-h-72 overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl">
          <div className="flex items-center gap-1.5 border-b border-zinc-800 px-2.5 py-1.5">
            <Search size={12} className="text-zinc-500" />
            <input
              autoFocus
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter frames…"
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
                    {page} <span className="text-zinc-700">· {list.length}</span>
                  </div>
                  {list.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => { onChange(f.id); setOpen(false); }}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] transition hover:bg-zinc-800 ${
                        f.id === value ? 'bg-emerald-500/10 text-emerald-300' : 'text-zinc-300'
                      }`}
                    >
                      <span className="truncate">{f.name}</span>
                      <span className="shrink-0 font-mono text-[9px] text-zinc-600">{f.id}</span>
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
