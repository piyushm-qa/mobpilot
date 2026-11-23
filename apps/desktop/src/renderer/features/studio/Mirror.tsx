import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import {
  ArrowLeft, ArrowRight, Circle, Crosshair, Hand, Keyboard, Pause, Play, Power, RotateCw, Smartphone, Square, Triangle, Camera,
} from 'lucide-react';
import { projectUrlName, projectUrls, type Bounds, type InspectedNode, type Project } from '@mobpilot/shared';
import { del, get, post } from '../../lib/api';
import { useDevices } from '../../lib/data';
import { useQuery } from '../../lib/query';
import { cx } from '../../lib/format';
import { useApp } from '../../store/app';
import { Badge, Button, EmptyState, IconButton, Input, RefreshButton, Select, Spinner, StatusDot, toast } from '../../ui';
import { useStudio } from './state';
import { useFrames } from './useFrames';
import { ActionOverlay } from './ActionOverlay';
import { RecordButton } from './RecordButton';

interface Gesture { x: number; y: number; t: number }

/** Maps a pointer position on the rendered image to source-pixel coordinates. */
function toSource(img: HTMLImageElement, clientX: number, clientY: number) {
  const r = img.getBoundingClientRect();
  return {
    x: Math.round(((clientX - r.left) / r.width) * img.naturalWidth),
    y: Math.round(((clientY - r.top) / r.height) * img.naturalHeight),
  };
}

function Overlay({ b, img, tone }: { b: Bounds; img: HTMLImageElement | null; tone: 'accent' | 'hover' }) {
  if (!img?.naturalWidth) return null;
  const s = { left: `${(b.x / img.naturalWidth) * 100}%`, top: `${(b.y / img.naturalHeight) * 100}%`, width: `${(b.width / img.naturalWidth) * 100}%`, height: `${(b.height / img.naturalHeight) * 100}%` };
  return <div className={cx('pointer-events-none absolute rounded-[3px]', tone === 'accent' ? 'border-2 border-accent bg-accent/15' : 'border border-info bg-info/10')} style={s} />;
}

// ─── Android ────────────────────────────────────────────────────────────────

export function AndroidMirror({ project }: { project: Project }) {
  const { deviceId, setDevice } = useApp();
  const devices = useDevices(5000);
  const online = (devices.data ?? []).filter((d) => d.state === 'device');
  const { mode, setMode, inspect, inspected, hover, nudge, poke, setTab } = useStudio();
  const [paused, setPaused] = useState(false);
  const [typing, setTyping] = useState('');
  const img = useRef<HTMLImageElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const start = useRef<Gesture | null>(null);

  // Keep a valid selected device.
  useEffect(() => {
    if (!devices.data) return;
    if (!deviceId || !online.some((d) => d.id === deviceId)) setDevice(online[0]?.id ?? null);
  }, [devices.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const frames = useFrames(deviceId ? `/devices/${deviceId}/screenshot` : null, { paused, nudge, minIntervalMs: 300 });

  const send = async (body: unknown) => {
    if (!deviceId) return;
    try { await post(`/devices/${deviceId}/input`, body); } catch (e) { toast.error(e, 'Input failed'); }
    setTimeout(poke, 250);
  };

  const onDown = (e: RPointerEvent) => { start.current = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  const onUp = async (e: RPointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s || !img.current || !deviceId) return;
    const from = toSource(img.current, s.x, s.y);
    const to = toSource(img.current, e.clientX, e.clientY);
    const moved = Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8;
    if (mode === 'inspect' && !moved) {
      try {
        const n = await post<InspectedNode>(`/devices/${deviceId}/inspect`, { x: from.x, y: from.y, refresh: true });
        inspect(n);
        setTab('inspector');
      } catch (err) { toast.error(err, 'Nothing to inspect there'); }
      return;
    }
    if (moved) await send({ action: 'swipe', from, to, durationMs: Math.min(2000, Math.max(120, Math.round(performance.now() - s.t))) });
    else await send({ action: 'tap', x: from.x, y: from.y });
  };

  const launch = async () => {
    if (!deviceId || !project.appPackage) return;
    try { await post(`/devices/${deviceId}/apps/${project.appPackage}/launch`); toast('success', `Launched ${project.appPackage}`); }
    catch (e) { toast.error(e, 'Launch failed'); }
    setTimeout(poke, 800);
  };
  const stopApp = async () => {
    if (!deviceId || !project.appPackage) return;
    await post(`/devices/${deviceId}/apps/${project.appPackage}/stop`).catch((e) => toast.error(e));
    setTimeout(poke, 400);
  };
  const snap = async () => {
    if (!deviceId) return;
    try { await post(`/devices/${deviceId}/screenshot`, { projectId: project.id, label: 'Manual capture' }); toast('success', 'Screenshot saved to project artefacts'); }
    catch (e) { toast.error(e); }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Select value={deviceId ?? ''} onChange={(e) => setDevice(e.target.value || null)} className="h-7 min-w-0 flex-1 text-[12px]">
          {online.length === 0 && <option value="">No device connected</option>}
          {online.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.id}</option>)}
        </Select>
        <RefreshButton iconOnly label="Refresh devices" onRefresh={() => devices.refetch()} />
        <div className="flex rounded-lg border border-line bg-surface-2 p-0.5">
          <IconButton size="sm" label="Interact (tap & swipe)" active={mode === 'interact'} onClick={() => setMode('interact')}><Hand size={13} /></IconButton>
          <IconButton size="sm" label="Inspect element" active={mode === 'inspect'} onClick={() => setMode('inspect')}><Crosshair size={13} /></IconButton>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[radial-gradient(circle_at_50%_30%,var(--surface-2),var(--bg))] p-4">
        {!deviceId ? (
          <EmptyState icon={<Smartphone size={20} />} title="No Android device" body="Connect a phone with USB debugging, or start an emulator from Devices."
            action={<RefreshButton size="md" label="Scan for devices" onRefresh={() => devices.refetch()} />} />
        ) : !frames.src ? (
          <div className="flex flex-col items-center gap-2 text-[12px] text-fg-3">{frames.error ? <span className="max-w-[260px] text-center text-danger">{frames.error}</span> : <><Spinner />Connecting to {deviceId}…</>}</div>
        ) : (
          <div className="relative h-full max-h-full">
            <div className="relative h-full rounded-[26px] border-[5px] border-[#1c1f27] bg-black shadow-[0_20px_60px_rgb(0_0_0/0.5)] ring-1 ring-white/5">
              <div className="relative h-full overflow-hidden rounded-[21px]">
                <img ref={img} src={frames.src} alt="Device screen" draggable={false}
                  onLoad={(e) => { const t = e.currentTarget; if (t.naturalWidth !== natural?.w || t.naturalHeight !== natural?.h) setNatural({ w: t.naturalWidth, h: t.naturalHeight }); }}
                  onPointerDown={onDown} onPointerUp={(e) => void onUp(e)}
                  className={cx('block h-full w-auto max-w-none select-none', mode === 'inspect' ? 'cursor-crosshair' : 'cursor-pointer')} />
                {hover && <Overlay b={hover} img={img.current} tone="hover" />}
                {inspected && <Overlay b={inspected.node.bounds} img={img.current} tone="accent" />}
                <ActionOverlay kind="device.action" target={deviceId} size={natural} />
              </div>
            </div>
          </div>
        )}
        {frames.src && (
          <div className="absolute top-3 right-3 flex items-center gap-1.5">
            {frames.error && <Badge tone="warning">reconnecting</Badge>}
            <Badge><StatusDot tone={paused ? 'neutral' : 'success'} pulse={!paused} />{paused ? 'paused' : `${frames.fps.toFixed(1)} fps`}</Badge>
          </div>
        )}
      </div>

      <div className="space-y-2 border-t border-line px-3 py-2.5">
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-0.5">
            <IconButton label="Back" onClick={() => void send({ action: 'key', key: 'BACK' })}><Triangle size={13} className="-rotate-90" /></IconButton>
            <IconButton label="Home" onClick={() => void send({ action: 'key', key: 'HOME' })}><Circle size={13} /></IconButton>
            <IconButton label="Recent apps" onClick={() => void send({ action: 'key', key: 'APP_SWITCH' })}><Square size={12} /></IconButton>
            <IconButton label="Power" onClick={() => void send({ action: 'key', key: 'POWER' })}><Power size={14} /></IconButton>
          </div>
          <div className="flex items-center gap-0.5">
            <IconButton label="Save screenshot to project" onClick={() => void snap()}><Camera size={14} /></IconButton>
            <RecordButton projectId={project.id} base={deviceId ? `/devices/${deviceId}` : null} liveTarget={deviceId} />
            <IconButton label={paused ? 'Resume mirror' : 'Pause mirror'} onClick={() => setPaused(!paused)}>{paused ? <Play size={14} /> : <Pause size={14} />}</IconButton>
          </div>
        </div>
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (typing) { void send({ action: 'text', text: typing }); setTyping(''); } }}>
          <div className="relative flex-1">
            <Keyboard size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-3" />
            <Input value={typing} onChange={(e) => setTyping(e.target.value)} placeholder="Type into focused field…" className="h-7 pl-8 text-[12px]" disabled={!deviceId} />
          </div>
          <Button size="sm" type="submit" disabled={!deviceId || !typing}>Send</Button>
        </form>
        {project.appPackage && (
          <div className="flex gap-1.5">
            <Button size="sm" className="flex-1" icon={<Play size={12} />} disabled={!deviceId} onClick={() => void launch()}>Launch app</Button>
            <Button size="sm" variant="ghost" disabled={!deviceId} onClick={() => void stopApp()}>Force stop</Button>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Web ────────────────────────────────────────────────────────────────────

interface WebState { running: boolean; url: string; title: string; viewport: { width: number; height: number } }

export function WebMirror({ project }: { project: Project }) {
  const pid = project.id;
  const { nudge, poke } = useStudio();
  const [paused, setPaused] = useState(false);
  const [addr, setAddr] = useState(project.startUrl ?? '');
  const urls = projectUrls(project);
  const [typing, setTyping] = useState('');
  const img = useRef<HTMLImageElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const state = useQuery(`web/${pid}`, () => get<WebState>(`/web/${pid}`), { pollMs: 2500 });
  const frames = useFrames(`/web/${pid}/screenshot`, { paused, nudge, minIntervalMs: 350 });

  useEffect(() => { if (state.data?.url) setAddr(state.data.url); }, [state.data?.url]);

  const act = async (path: string, body: unknown = {}) => {
    try { await post(`/web/${pid}${path}`, body); } catch (e) { toast.error(e); }
    void state.refetch();
    setTimeout(poke, 200);
  };

  const click = (e: React.MouseEvent) => {
    if (!img.current) return;
    const p = toSource(img.current, e.clientX, e.clientY);
    // Screenshots are captured at device-scale 1 → viewport pixels.
    void act('/input', { action: 'click', x: p.x, y: p.y });
  };

  return (
    <div className="flex h-full flex-col">
      <form className="flex items-center gap-1 border-b border-line px-2 py-2" onSubmit={(e) => { e.preventDefault(); void act('/goto', { url: addr }); }}>
        <IconButton size="sm" label="Back" onClick={() => void act('/nav/back')}><ArrowLeft size={14} /></IconButton>
        <IconButton size="sm" label="Forward" onClick={() => void act('/nav/forward')}><ArrowRight size={14} /></IconButton>
        <IconButton size="sm" label="Reload" onClick={() => void act('/nav/reload')}><RotateCw size={13} /></IconButton>
        <Input value={addr} onChange={(e) => setAddr(e.target.value)} className="h-7 min-w-0 flex-1 font-mono text-[12px]" />
        {urls.length > 1 && (
          // Jump between the project's URLs (web version, admin panel, other portals).
          <Select value="" aria-label="Open a project URL" className="h-7 w-40 shrink-0 text-[12px]"
            onChange={(e) => { const u = e.target.value; if (u) { setAddr(u); void act('/goto', { url: u }); } }}>
            <option value="">Open…</option>
            {urls.map((u) => <option key={u.url} value={u.url}>{projectUrlName(u)}</option>)}
          </Select>
        )}
      </form>
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[radial-gradient(circle_at_50%_30%,var(--surface-2),var(--bg))] p-3">
        {!frames.src ? (
          <div className="flex flex-col items-center gap-2 text-[12px] text-fg-3">{frames.error ? <span className="max-w-[280px] text-center text-danger">{frames.error}</span> : <><Spinner />Starting headless Chromium…</>}</div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-line-strong shadow-[0_16px_50px_rgb(0_0_0/0.45)]">
            <div className="flex h-6 items-center gap-1.5 bg-surface-3 px-2.5">
              <span className="h-2 w-2 rounded-full bg-danger/70" /><span className="h-2 w-2 rounded-full bg-warning/70" /><span className="h-2 w-2 rounded-full bg-success/70" />
              <span className="ml-2 truncate text-[11px] text-fg-3">{state.data?.title}</span>
            </div>
            <div className="relative">
              <img ref={img} src={frames.src} alt="Browser" draggable={false} onClick={click}
                onLoad={(e) => { const t = e.currentTarget; if (t.naturalWidth !== natural?.w || t.naturalHeight !== natural?.h) setNatural({ w: t.naturalWidth, h: t.naturalHeight }); }}
                onWheel={(e) => void act('/input', { action: 'scroll', dy: Math.round(e.deltaY) })}
                className="block max-h-[calc(100vh-260px)] w-auto max-w-full cursor-pointer select-none" />
              <ActionOverlay kind="web.action" target={pid} size={natural} />
            </div>
          </div>
        )}
        {frames.src && <div className="absolute top-3 right-3"><Badge><StatusDot tone={paused ? 'neutral' : 'success'} pulse={!paused} />{paused ? 'paused' : `${frames.fps.toFixed(1)} fps`}</Badge></div>}
      </div>
      <div className="space-y-2 border-t border-line px-3 py-2.5">
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (typing) { void act('/input', { action: 'type', text: typing }); setTyping(''); } }}>
          <div className="relative flex-1">
            <Keyboard size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-3" />
            <Input value={typing} onChange={(e) => setTyping(e.target.value)} placeholder="Type into focused element…" className="h-7 pl-8 text-[12px]" />
          </div>
          <Button size="sm" type="submit" disabled={!typing}>Type</Button>
          <Button size="sm" variant="ghost" onClick={() => void act('/input', { action: 'press', key: 'Enter' })}>Enter</Button>
        </form>
        <div className="flex items-center justify-between">
          <span className="text-[11.5px] text-fg-3">{state.data ? `${state.data.viewport.width}×${state.data.viewport.height} viewport` : ''}</span>
          <div className="flex gap-0.5">
            <RecordButton projectId={pid} base={`/web/${pid}`} liveTarget={pid} />
            <IconButton size="sm" label="Save screenshot to project" onClick={() => void post(`/web/${pid}/screenshot`, { label: 'Manual capture' }).then(() => toast('success', 'Screenshot saved')).catch((e) => toast.error(e))}><Camera size={13} /></IconButton>
            <IconButton size="sm" label={paused ? 'Resume' : 'Pause'} onClick={() => setPaused(!paused)}>{paused ? <Play size={13} /> : <Pause size={13} />}</IconButton>
            <IconButton size="sm" label="Close browser (frees memory)" onClick={() => void del(`/web/${pid}`).then(() => setPaused(true))}><Power size={13} /></IconButton>
          </div>
        </div>
      </div>
    </div>
  );
}
