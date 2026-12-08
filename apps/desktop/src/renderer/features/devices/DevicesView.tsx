import { useState } from 'react';
import { Cpu, Play, Power, Smartphone, Square, Tablet } from 'lucide-react';
import type { Device } from '@mobpilot/shared';
import { del, post } from '../../lib/api';
import { keys, useDeviceDetail, useDevices, useEmulators } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx } from '../../lib/format';
import { useApp } from '../../store/app';
import { Badge, Button, Card, EmptyState, PageHeader, RefreshButton, SectionTitle, Skeleton, Spinner, StatusDot, toast } from '../../ui';

export function DevicesView() {
  const devices = useDevices(3000);
  const avds = useEmulators();
  const [starting, setStarting] = useState<string | null>(null);
  const list = devices.data ?? [];

  const start = async (name: string) => {
    setStarting(name);
    try { await post('/emulators', { name }); toast('info', `Booting ${name.replace(/_/g, ' ')}`, 'It shows up under Connected once Android has started.'); }
    catch (e) { toast.error(e); }
    finally { setTimeout(() => setStarting(null), 5000); }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader icon={<Smartphone size={17} />} title="Devices" subtitle="Android phones, emulators and iPhones connected to this computer"
        actions={<RefreshButton size="md" label="Refresh devices" onRefresh={() => Promise.all([devices.refetch(), avds.refetch()])} />} />
      <div className="min-h-0 flex-1 space-y-8 overflow-y-auto p-8">
        <section>
          <SectionTitle action={devices.loading && devices.data ? <span className="flex items-center gap-1.5 text-caption text-fg-3"><Spinner size={12} />Scanning…</span> : <span className="text-caption text-fg-3">{list.length} connected · checks every 3 s</span>}>Connected</SectionTitle>
          {devices.error && <div className="mb-3 rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-label text-danger">Couldn't list devices: {devices.error.message}</div>}
          {devices.loading && !devices.data ? <Skeleton className="h-24" /> : list.length === 0 ? (
            <Card><EmptyState icon={<Smartphone size={20} />} title="No devices connected"
              body="Plug in an Android phone with USB debugging on and accept the prompt on it, or an iPhone and tap Trust on it. You can also boot an emulator below."
              action={<RefreshButton size="md" label="Scan again" onRefresh={() => devices.refetch()} />} /></Card>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3">{list.map((d) => <DeviceCard key={d.id} d={d} />)}</div>
          )}
        </section>
        <section>
          <SectionTitle>Emulators (AVD)</SectionTitle>
          {(avds.data ?? []).length === 0 ? (
            <Card className="p-4 text-label text-fg-3">No AVDs found. Create one in Android Studio → Device Manager (Pixel, API 33+ recommended), or check the Android SDK path in Settings.</Card>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
              {(avds.data ?? []).map((a) => {
                const running = list.find((d) => d.isEmulator && d.name.replace(/\s/g, '_') === a.name);
                return (
                  <Card key={a.name} className="flex items-center gap-3 p-3.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-control bg-surface-3 text-fg-2"><Tablet size={17} /></div>
                    <div className="min-w-0 flex-1"><div className="truncate text-body-s font-medium">{a.name.replace(/_/g, ' ')}</div><div className="text-caption text-fg-3">{running ? `running · ${running.id}` : 'stopped'}</div></div>
                    {running
                      ? <Button size="sm" variant="ghost" icon={<Square size={11} />} onClick={() => void del(`/emulators/${running.id}`).then(() => invalidate(keys.devices)).catch((e) => toast.error(e))}>Stop</Button>
                      : <Button size="sm" icon={<Play size={12} />} loading={starting === a.name} onClick={() => void start(a.name)}>Boot</Button>}
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function DeviceCard({ d }: { d: Device }) {
  const detail = useDeviceDetail(d.state === 'device' ? d.id : null).data;
  const { deviceId, setDevice } = useApp();
  const selected = deviceId === d.id;
  const iphone = d.platform === 'ios';
  const screenKnown = !!detail && detail.screen.width > 0 && detail.screen.height > 0;
  return (
    <Card className={selected ? 'border-accent/60 p-4' : 'p-4'}>
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-tile bg-success-soft text-success">{d.isEmulator ? <Cpu size={18} /> : <Smartphone size={18} />}</div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2"><span className="truncate text-body-s font-semibold">{detail ? `${detail.manufacturer} ${detail.model}` : d.name}</span>{selected && <Badge tone="accent">selected</Badge>}</div>
          <div className="font-mono text-caption text-fg-3">{d.id}</div>
        </div>
        <Badge tone={d.state === 'device' ? 'success' : 'warning'}><StatusDot tone={d.state === 'device' ? 'success' : 'warning'} />{d.state === 'device' ? 'online' : d.state}</Badge>
      </div>
      {d.state === 'unauthorized' && (
        <p className="mt-3 text-label text-warning">
          {iphone ? 'Unlock the iPhone and tap Trust on “Trust This Computer?”, then enter the passcode.' : 'Unlock the phone and accept “Allow USB debugging?”.'}
        </p>
      )}
      {detail && (
        // An iPhone reports its screen size only once Studio has started WebDriverAgent on it.
        <div className={cx('mt-4 grid gap-2 text-caption', screenKnown ? 'grid-cols-3' : 'grid-cols-2')}>
          <div className="rounded-control bg-surface-2 px-2.5 py-1.5">
            <div className="text-fg-3">{iphone ? 'iOS' : 'Android'}</div>
            <div className="font-medium">{iphone ? detail.iosVersion ?? 'unknown' : `${detail.androidVersion} · API ${detail.apiLevel}`}</div>
          </div>
          {screenKnown && <div className="rounded-control bg-surface-2 px-2.5 py-1.5"><div className="text-fg-3">Screen</div><div className="font-medium">{detail.screen.width}×{detail.screen.height}</div></div>}
          <div className="rounded-control bg-surface-2 px-2.5 py-1.5"><div className="text-fg-3">Type</div><div className="font-medium">{d.isEmulator ? 'Emulator' : 'Physical'}</div></div>
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <Button size="sm" variant={selected ? 'secondary' : 'primary'} disabled={d.state !== 'device' || selected} onClick={() => setDevice(d.id)}>{selected ? 'In use by Studio' : 'Use in Studio'}</Button>
        {d.isEmulator && <Button size="sm" variant="ghost" icon={<Power size={12} />} onClick={() => void del(`/emulators/${d.id}`).then(() => invalidate(keys.devices)).catch((e) => toast.error(e))}>Shut down</Button>}
      </div>
    </Card>
  );
}
