import { useState, useEffect, useRef, useCallback } from 'react';
import { Package, ChevronDown, X, Loader2 } from 'lucide-react';
import { api } from '../api';

interface AppEntry {
  packageName: string;
}

/** Push com.android.*, com.google.android.*, android.* to the bottom. */
function sortApps(apps: AppEntry[]): AppEntry[] {
  const isSystem = (pkg: string): boolean =>
    /^(com\.android\.|com\.google\.android\.|android\.)/.test(pkg);
  const user = apps.filter((a) => !isSystem(a.packageName));
  const system = apps.filter((a) => isSystem(a.packageName));
  return [...user, ...system];
}

interface Props {
  deviceId: string;
  value: string;
  onChange: (pkg: string) => void;
  disabled?: boolean;
}

export function AppCombobox({ deviceId, value, onChange, disabled }: Props): JSX.Element {
  const [apps, setApps] = useState<AppEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(false);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Fetch apps when deviceId changes
  useEffect(() => {
    if (!deviceId) {
      setApps([]);
      setFetchError(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFetchError(false);
    api.listApps(deviceId)
      .then((list) => {
        if (!cancelled) setApps(sortApps(list));
      })
      .catch(() => {
        if (!cancelled) setFetchError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [deviceId]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent): void => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // Focus search input when panel opens
  useEffect(() => {
    if (open) setTimeout(() => searchRef.current?.focus(), 10);
  }, [open]);

  const filtered = search
    ? apps.filter((a) => a.packageName.toLowerCase().includes(search.toLowerCase()))
    : apps;

  const handleSelect = useCallback((pkg: string): void => {
    onChange(pkg);
    setOpen(false);
    setSearch('');
  }, [onChange]);

  const handleClear = useCallback((e: React.MouseEvent): void => {
    e.stopPropagation();
    onChange('');
    setSearch('');
  }, [onChange]);

  const displayText = value || (loading ? 'Loading apps…' : 'Select package…');

  return (
    <div ref={containerRef} className="relative min-w-[200px]">
      {/* Trigger button */}
      <button
        type="button"
        disabled={disabled || loading}
        onClick={() => !disabled && !loading && setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 rounded-lg border border-slate-700/60 bg-slate-800/60 px-2.5 py-1.5 text-xs text-slate-200 transition hover:border-slate-600 focus:outline-none focus:ring-1 focus:ring-emerald-500/50 disabled:opacity-40"
      >
        {loading
          ? <Loader2 size={12} className="animate-spin text-slate-400 shrink-0" />
          : <Package size={12} className="text-emerald-400 shrink-0" />
        }
        <span className={`flex-1 truncate text-left ${!value ? 'text-slate-500' : ''}`}>
          {displayText}
        </span>
        {value && !disabled && (
          <X
            size={12}
            className="shrink-0 text-slate-400 hover:text-slate-200"
            onClick={handleClear}
          />
        )}
        {!value && <ChevronDown size={12} className="shrink-0 text-slate-400" />}
      </button>

      {/* Dropdown panel — opens upward since we're at the bottom of the viewport */}
      {open && (
        <div className="absolute bottom-full left-0 z-50 mb-1 w-full min-w-[260px] rounded-lg border border-slate-700/60 bg-slate-900 shadow-2xl animate-[fadeIn_0.15s_ease-out]">
          {/* Search */}
          <div className="border-b border-slate-800/80 p-1.5">
            <input
              ref={searchRef}
              type="text"
              placeholder="Search packages…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-md bg-slate-800 px-2 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
            />
          </div>

          {/* List */}
          <div className="max-h-72 overflow-y-auto">
            {fetchError ? (
              <p className="px-3 py-3 text-xs text-amber-400">
                No apps — start the bridge and reconnect
              </p>
            ) : apps.length === 0 && !loading ? (
              <p className="px-3 py-3 text-xs text-slate-500">
                No apps found — bridge may not be active
              </p>
            ) : filtered.length === 0 ? (
              <p className="px-3 py-3 text-xs text-slate-500">No matches</p>
            ) : (
              filtered.map((a) => (
                <button
                  key={a.packageName}
                  type="button"
                  onClick={() => handleSelect(a.packageName)}
                  className={`block w-full truncate px-3 py-1.5 text-left text-xs transition hover:bg-slate-800 ${
                    a.packageName === value
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-300'
                  }`}
                >
                  {a.packageName}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
