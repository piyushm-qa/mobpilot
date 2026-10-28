import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Package, Search, Smartphone } from 'lucide-react';
import type { AppInfo } from '@mobpilot/shared';
import { get } from '../../lib/api';
import { keys, useDevices } from '../../lib/data';
import { invalidate, useQuery } from '../../lib/query';
import { cx } from '../../lib/format';
import { useApp } from '../../store/app';
import { Badge, RefreshButton, Select, Skeleton, Switch } from '../../ui';

/**
 * Picks the app under test from the packages installed on a connected device.
 * User-installed apps are listed first; system packages are behind a toggle.
 * A package can still be typed when it isn't installed yet.
 */
export function AppPicker({ value, onChange }: { value: string; onChange: (pkg: string) => void }) {
  const devices = useDevices(4000);
  const online = (devices.data ?? []).filter((d) => d.state === 'device');
  const { deviceId, setDevice } = useApp();
  const device = online.find((d) => d.id === deviceId) ?? online[0];
  const apps = useQuery(device ? `devices/${device.id}/apps` : null, () => get<AppInfo[]>(`/devices/${device!.id}/apps`));
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [showSystem, setShowSystem] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => search.current?.focus(), 0);
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const list = useMemo(() => {
    const f = q.trim().toLowerCase();
    return (apps.data ?? []).filter((a) => (showSystem || !a.system || a.packageName === value) && (!f || a.packageName.toLowerCase().includes(f)));
  }, [apps.data, q, showSystem, value]);
  const userCount = (apps.data ?? []).filter((a) => !a.system).length;
  const typed = q.trim();
  const typedValid = /^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/.test(typed) && !list.some((a) => a.packageName === typed);

  const refresh = async () => {
    invalidate(keys.devices);
    await devices.refetch();
    if (device) await apps.refetch();
  };
  const pick = (pkg: string) => { onChange(pkg); setOpen(false); setQ(''); };

  return (
    <div ref={box} className="relative">
      <div className="mb-1.5 flex items-center gap-2">
        <Smartphone size={13} className="text-fg-3" />
        {online.length > 1 ? (
          <Select value={device?.id ?? ''} onChange={(e) => setDevice(e.target.value)} className="h-7 flex-1 text-[12px]">
            {online.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.id}</option>)}
          </Select>
        ) : (
          <span className="flex-1 truncate text-[12px] text-fg-3">{device ? `${device.name} · ${device.id}` : devices.error ? `ADB error: ${devices.error.message}` : !devices.data ? 'Looking for devices…' : 'No device connected. Connect one to pick from installed apps.'}</span>
        )}
        <RefreshButton iconOnly label="Refresh devices & apps" onRefresh={refresh} />
      </div>

      <button type="button" data-field onClick={() => setOpen(!open)}
        className={cx('flex h-9 w-full items-center gap-2.5 rounded-lg border bg-surface-1 px-3 text-left transition-colors', open ? 'border-accent ring-2 ring-[var(--ring)]' : 'border-line hover:border-line-strong')}>
        <Package size={15} className={value ? 'text-accent' : 'text-fg-3'} />
        <span className={cx('min-w-0 flex-1 truncate font-mono text-[13px]', !value && 'font-sans text-fg-3')}>{value || 'Select the app under test…'}</span>
        {value && (apps.data ?? []).some((a) => a.packageName === value) && <Badge tone="success">installed</Badge>}
        <ChevronDown size={14} className={cx('text-fg-3 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-xl border border-line-strong bg-surface-2 shadow-pop animate-pop-in">
          <div className="flex items-center gap-2 border-b border-line px-3">
            <Search size={14} className="text-fg-3" />
            <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search installed apps or type a package…"
              onKeyDown={(e) => {
                if (e.key === 'Escape') setOpen(false);
                if (e.key === 'Enter') { e.preventDefault(); if (list[0] && !typedValid) pick(list[0].packageName); else if (typedValid) pick(typed); }
              }}
              className="h-10 flex-1 bg-transparent font-mono text-[12.5px] outline-none placeholder:font-sans placeholder:text-fg-3" />
          </div>
          <div className="max-h-[280px] overflow-y-auto p-1">
            {typedValid && (
              <button type="button" onClick={() => pick(typed)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-4">
                <Package size={14} className="text-fg-3" /><span className="font-mono text-[12.5px]">{typed}</span><span className="ml-auto text-[11.5px] text-fg-3">use this package</span>
              </button>
            )}
            {device && apps.loading && !apps.data && <div className="space-y-1.5 p-1.5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-7" />)}</div>}
            {apps.error && <div className="px-3 py-3 text-[12px] text-danger">{apps.error.message}</div>}
            {!device && <div className="px-3 py-4 text-center text-[12px] text-fg-3">Connect a device (USB debugging on), then press refresh. You can also type a package name above.</div>}
            {apps.data && list.length === 0 && !typedValid && <div className="px-3 py-4 text-center text-[12px] text-fg-3">No matching apps{!showSystem ? ' (system apps hidden)' : ''}.</div>}
            {list.map((a) => (
              <button key={a.packageName} type="button" onClick={() => pick(a.packageName)}
                className={cx('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-surface-4', a.packageName === value && 'bg-accent-soft')}>
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-4 text-[10px] font-semibold text-fg-2 uppercase">{a.packageName.split('.').pop()?.slice(0, 2)}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{a.packageName}</span>
                {a.system && <span className="text-[11px] text-fg-3">system</span>}
                {a.packageName === value && <Check size={14} className="text-accent" />}
              </button>
            ))}
          </div>
          {apps.data && (
            <div className="flex items-center gap-2 border-t border-line px-3 py-2 text-[12px] text-fg-3">
              <span>{userCount} installed apps · {apps.data.length - userCount} system</span>
              <div className="flex-1" />
              <span>Show system apps</span>
              <Switch checked={showSystem} onChange={setShowSystem} label="Show system apps" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
