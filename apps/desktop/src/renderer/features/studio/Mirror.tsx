import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import {
  ArrowLeft, ArrowRight, Circle, Crosshair, Hand, Keyboard, Lock, MessageSquareWarning, Pause, Play, Power, RotateCw, Smartphone, Square, Triangle, Camera,
} from 'lucide-react';
import { appIdFor, type Bounds, type DevicePlatform, type InspectedNode, type Project } from '@mobpilot/shared';
import { del, get, post } from '../../lib/api';
import { useDevices } from '../../lib/data';
import { useQuery } from '../../lib/query';
import { cx } from '../../lib/format';
import { useApp } from '../../store/app';
import { Badge, Button, EmptyState, IconButton, Input, RefreshButton, Select, StatusDot, toast } from '../../ui';
import { BrandLoader } from '../../brand/Loader';
import { pickPhone, useStudio } from './state';
import { useFrames } from './useFrames';
import { ActionOverlay } from './ActionOverlay';
import { RecordButton } from './RecordButton';
import { IphoneFrame } from './IphoneFrame';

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

/** The largest size with the screenshot's proportions that fits inside `box`, in CSS pixels. */
export function fitScreen(screen: { w: number; h: number }, box: { w: number; h: number }): { w: number; h: number } {
  if (screen.w <= 0 || screen.h <= 0) return { w: 0, h: 0 };
  const s = Math.max(0, Math.min(box.w / screen.w, box.h / screen.h));
  // The small allowance keeps a rounding error such as 179.99999 from losing a whole pixel.
  return { w: Math.floor(screen.w * s + 1e-6), h: Math.floor(screen.h * s + 1e-6) };
}

const ANDROID_BEZEL = 5;

/**
 * The Android phone around the mirror. It is sized from both the width and the height of the space, so a
 * phone turned on its side (a wide screenshot) shrinks to the column instead of spilling over the panels
 * next to it.
 */
function AndroidFrame({ natural, children }: { natural: { w: number; h: number } | null; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState({ w: 340, h: 600 });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = (): void => { if (el.clientWidth && el.clientHeight) setSpace({ w: el.clientWidth, h: el.clientHeight }); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Until the first frame arrives, assume an upright 20:9 phone.
  const screen = fitScreen(natural ?? { w: 1080, h: 2400 }, { w: space.w - 2 * ANDROID_BEZEL, h: space.h - 2 * ANDROID_BEZEL });
  return (
    <div ref={host} className="flex h-full w-full min-w-0 items-center justify-center">
      <div data-android-frame={natural && natural.w > natural.h ? 'landscape' : 'portrait'}
        className="relative shrink-0 rounded-[26px] border-[5px] border-[#1c1f27] bg-black shadow-[0_20px_60px_rgb(0_0_0/0.5)] ring-1 ring-white/5"
        style={{ width: `${screen.w + 2 * ANDROID_BEZEL}px`, height: `${screen.h + 2 * ANDROID_BEZEL}px` }}>
        <div className="relative h-full w-full overflow-hidden rounded-[21px]">{children}</div>
      </div>
    </div>
  );
}

interface DeviceAlert { text: string; buttons: string[] }

/**
 * iPhone permission requests and system alerts: read every few seconds and answered with one of their own
 * buttons. The text comes from the app and the system, so it is shown as plain text.
 */
function AlertBar({ deviceId, paused, onAnswered }: { deviceId: string; paused: boolean; onAnswered: () => void }) {
  const alert = useQuery(`devices/${deviceId}/alert`, () => get<{ alert: DeviceAlert | null }>(`/devices/${deviceId}/alert`), { pollMs: paused ? undefined : 2500 });
  const [busy, setBusy] = useState<string | null>(null);
  const a = alert.data?.alert;
  if (!a) return null;
  const answer = async (button: string | undefined, accept: boolean) => {
    setBusy(button ?? (accept ? 'accept' : 'dismiss'));
    try { await post(`/devices/${deviceId}/alert`, { accept, ...(button ? { button } : {}) }); }
    catch (e) { toast.error(e, 'Could not answer the pop-up'); }
    finally { setBusy(null); void alert.refetch(); onAnswered(); }
  };
  return (
    <div role="alert" className="flex items-start gap-2.5 border-b border-line bg-warning-soft px-3 py-2">
      <MessageSquareWarning size={15} className="mt-0.5 shrink-0 text-warning" />
      <div className="min-w-0 flex-1">
        <p className="text-label text-fg-1">{a.text || 'A pop-up is open on the iPhone.'}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {a.buttons.length
            ? a.buttons.map((b) => <Button key={b} size="sm" variant="secondary" loading={busy === b} disabled={!!busy} onClick={() => void answer(b, true)}>{b}</Button>)
            : <>
              <Button size="sm" variant="secondary" loading={busy === 'accept'} disabled={!!busy} onClick={() => void answer(undefined, true)}>Accept</Button>
              <Button size="sm" variant="ghost" loading={busy === 'dismiss'} disabled={!!busy} onClick={() => void answer(undefined, false)}>Dismiss</Button>
            </>}
        </div>
      </div>
    </div>
  );
}

// ─── Phone (Android or iPhone) ──────────────────────────────────────────────

/**
 * The mirror of one platform's tab: only its phones are listed, and a list appears only when two or more of
 * them are connected.
 */
export function DeviceMirror({ project, platform }: { project: Project; platform: DevicePlatform }) {
  const { deviceId: selected, setDevice } = useApp();
  const devices = useDevices(5000);
  const online = (devices.data ?? []).filter((d) => d.state === 'device' && d.platform === platform);
  const current = online.find((d) => d.id === selected);
  // Until the device list arrives, show the phone picked last; after that, only a phone of this tab.
  const deviceId = devices.data ? (current?.id ?? null) : selected;
  const iphone = platform === 'ios';
  // The app under test follows the phone: the Android package, or the bundle ID on an iPhone.
  const appId = appIdFor(project, platform);
  const { mode, setMode, inspect, inspected, hover, nudge, poke, setTab } = useStudio();
  const [paused, setPaused] = useState(false);
  const [typing, setTyping] = useState('');
  const img = useRef<HTMLImageElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const start = useRef<Gesture | null>(null);

  // Keep a valid selected device. A connected phone of the other platform is left alone: the Studio's
  // phone tab follows it to that platform.
  useEffect(() => {
    if (!devices.data) return;
    const picked = devices.data.find((d) => d.id === selected && d.state === 'device');
    if (!picked) setDevice(pickPhone(devices.data, platform));
  }, [devices.data, platform]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (!deviceId || !appId) return;
    try { await post(`/devices/${deviceId}/apps/${appId}/launch`); toast('success', `Launched ${appId}`); }
    catch (e) { toast.error(e, 'Launch failed'); }
    setTimeout(poke, 800);
  };
  const stopApp = async () => {
    if (!deviceId || !appId) return;
    await post(`/devices/${deviceId}/apps/${appId}/stop`).catch((e) => toast.error(e));
    setTimeout(poke, 400);
  };
  // The screenshot and what is drawn over it; `fit` sizes the image inside the phone's frame.
  const screenView = (fit: string) => (<>
    <img ref={img} src={frames.src ?? undefined} alt="Device screen" draggable={false}
      onLoad={(e) => { const t = e.currentTarget; if (t.naturalWidth !== natural?.w || t.naturalHeight !== natural?.h) setNatural({ w: t.naturalWidth, h: t.naturalHeight }); }}
      onPointerDown={onDown} onPointerUp={(e) => void onUp(e)}
      className={cx('block select-none', fit, mode === 'inspect' ? 'cursor-crosshair' : 'cursor-pointer')} />
    {hover && <Overlay b={hover} img={img.current} tone="hover" />}
    {inspected && <Overlay b={inspected.node.bounds} img={img.current} tone="accent" />}
    <ActionOverlay kind="device.action" target={deviceId} size={natural} onAction={poke} />
  </>);

  const snap = async () => {
    if (!deviceId) return;
    try { await post(`/devices/${deviceId}/screenshot`, { projectId: project.id, label: 'Manual capture' }); toast('success', 'Screenshot saved to project artefacts'); }
    catch (e) { toast.error(e); }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        {online.length > 1 ? (
          <Select compact value={deviceId ?? ''} onChange={(e) => setDevice(e.target.value || null)} aria-label={iphone ? 'iPhone' : 'Android phone'} className="min-w-0 flex-1">
            {online.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.id}</option>)}
          </Select>
        ) : (
          // One phone needs no list: its name, with the serial or UDID on hover.
          <span className="min-w-0 flex-1 break-words text-label font-semibold text-fg-1" title={online[0]?.id}>{online[0]?.name ?? ''}</span>
        )}
        <RefreshButton iconOnly label="Refresh devices" onRefresh={() => devices.refetch()} />
        <div className="flex rounded-control border border-line bg-surface-2 p-0.5">
          <IconButton size="sm" label="Interact (tap & swipe)" active={mode === 'interact'} onClick={() => setMode('interact')}><Hand size={13} /></IconButton>
          <IconButton size="sm" label="Inspect element" active={mode === 'inspect'} onClick={() => setMode('inspect')}><Crosshair size={13} /></IconButton>
        </div>
      </div>

      {iphone && deviceId && <AlertBar deviceId={deviceId} paused={paused} onAnswered={() => setTimeout(poke, 300)} />}

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_50%_30%,var(--surface-2),var(--bg))] p-4">
        {!deviceId ? (
          <EmptyState icon={<Smartphone size={20} />}
            title={iphone ? 'No iPhone connected' : 'No Android phone connected'}
            body={iphone ? 'Connect an iPhone with a USB cable and tap Trust on it.' : 'Connect an Android phone with USB debugging on, or start an emulator from Devices.'}
            action={<RefreshButton size="md" label="Scan for devices" onRefresh={() => devices.refetch()} />} />
        ) : !frames.src ? (
          frames.error ? <div className="max-w-[260px] text-center text-caption text-danger">{frames.error}</div>
            : <BrandLoader size={64} label={iphone ? 'Starting WebDriverAgent on the iPhone…' : `Connecting to ${deviceId}…`} />
        ) : iphone ? (
          // Drawn as the iPhone it is: Dynamic Island, notch or Home button, read from the model name.
          <IphoneFrame name={current?.name ?? ''} natural={natural}>{screenView('h-full w-full')}</IphoneFrame>
        ) : (
          <AndroidFrame natural={natural}>{screenView('h-full w-full')}</AndroidFrame>
        )}
        {frames.src && (
          <div className="absolute top-3 right-3 flex items-center gap-1.5">
            {frames.error && <Badge tone="warning">reconnecting</Badge>}
            <Badge><StatusDot tone={paused ? 'neutral' : 'success'} />{paused ? 'paused' : `${frames.fps.toFixed(1)} fps`}</Badge>
          </div>
        )}
      </div>

      <div className="space-y-2 border-t border-line px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          {iphone ? (
            // An iPhone has no Back or app-switch button: go back with the app's own back arrow or an edge swipe.
            <div className="flex items-center gap-0.5">
              <IconButton size="sm" label="Home" onClick={() => void send({ action: 'key', key: 'HOME' })}><Circle size={13} /></IconButton>
              <IconButton size="sm" label="Lock" onClick={() => void send({ action: 'key', key: 'POWER' })}><Lock size={13} /></IconButton>
            </div>
          ) : (
            <div className="flex items-center gap-0.5">
              <IconButton size="sm" label="Back" onClick={() => void send({ action: 'key', key: 'BACK' })}><Triangle size={13} className="-rotate-90" /></IconButton>
              <IconButton size="sm" label="Home" onClick={() => void send({ action: 'key', key: 'HOME' })}><Circle size={13} /></IconButton>
              <IconButton size="sm" label="Recent apps" onClick={() => void send({ action: 'key', key: 'APP_SWITCH' })}><Square size={12} /></IconButton>
              <IconButton size="sm" label="Power" onClick={() => void send({ action: 'key', key: 'POWER' })}><Power size={14} /></IconButton>
            </div>
          )}
          <div className="flex items-center gap-0.5">
            <IconButton size="sm" label="Save screenshot to project" onClick={() => void snap()}><Camera size={14} /></IconButton>
            {/* MobPilot can't record an iPhone screen yet; screenshots are the evidence there. */}
            {!iphone && <RecordButton projectId={project.id} base={deviceId ? `/devices/${deviceId}` : null} liveTarget={deviceId} />}
            <IconButton size="sm" label={paused ? 'Resume mirror' : 'Pause mirror'} onClick={() => setPaused(!paused)}>{paused ? <Play size={14} /> : <Pause size={14} />}</IconButton>
          </div>
        </div>
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (typing) { void send({ action: 'text', text: typing }); setTyping(''); } }}>
          <div className="relative flex-1">
            <Keyboard size={16} className="absolute top-1/2 left-3 -translate-y-1/2 text-fg-3" />
            <Input compact value={typing} onChange={(e) => setTyping(e.target.value)} placeholder="Type into focused field…" className="pl-9" disabled={!deviceId} />
          </div>
          <Button size="sm" type="submit" disabled={!deviceId || !typing}>Send</Button>
        </form>
        {appId && (
          <div className="flex gap-1.5">
            <Button size="sm" className="flex-1" icon={<Play size={12} />} disabled={!deviceId} onClick={() => void launch()}>Launch app</Button>
            <Button size="sm" variant="ghost" disabled={!deviceId} onClick={() => void stopApp()}>{iphone ? 'Close app' : 'Force stop'}</Button>
          </div>
        )}
        {!appId && deviceId && (
          <p className="text-caption text-fg-3">{iphone ? 'Add the iOS bundle ID in the project settings to launch the app from here.' : 'Add the Android package in the project settings to launch the app from here.'}</p>
        )}
      </div>
    </div>
  );
}

// ─── Web ────────────────────────────────────────────────────────────────────

interface WebState {
  running: boolean; url: string; title: string; viewport: { width: number; height: number };
  /** The portal shown (each portal has its own browser), by key; the Studio's tabs start on it. */
  activeTab?: string;
}

export function WebMirror({ project }: { project: Project }) {
  const pid = project.id;
  const { nudge, poke, webTab, setWebTab } = useStudio();
  const [paused, setPaused] = useState(false);
  const [addr, setAddr] = useState(project.startUrl ?? '');
  const [typing, setTyping] = useState('');
  const img = useRef<HTMLImageElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  // Each portal has its own browser: the mirror shows the one picked in the Studio's tabs.
  const tq = webTab ? `?tab=${encodeURIComponent(webTab)}` : '';
  const state = useQuery(`web/${pid}${tq}`, () => get<WebState>(`/web/${pid}${tq}`), { pollMs: 2500 });
  const frames = useFrames(`/web/${pid}/screenshot${tq}`, { paused, nudge, minIntervalMs: 350 });

  useEffect(() => { if (state.data?.url) setAddr(state.data.url); }, [state.data?.url]);
  // Until a portal is picked, show the one used last.
  useEffect(() => { if (!webTab && state.data?.activeTab) setWebTab(state.data.activeTab); }, [webTab, state.data?.activeTab, setWebTab]);

  const act = async (path: string, body: unknown = {}) => {
    // A typed address opens in the portal it belongs to; the other controls act on the portal shown.
    const q = path === '/goto' ? '' : tq;
    try { await post(`/web/${pid}${path}${q}`, body); } catch (e) { toast.error(e); }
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
        {/* The project's other URLs are tabs above the mirror; each keeps its own page and sign-in. */}
        <Input compact value={addr} onChange={(e) => setAddr(e.target.value)} aria-label="Address" className="min-w-0 flex-1 font-mono" />
      </form>
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[radial-gradient(circle_at_50%_30%,var(--surface-2),var(--bg))] p-3">
        {!frames.src ? (
          frames.error ? <div className="max-w-[280px] text-center text-caption text-danger">{frames.error}</div> : <BrandLoader size={64} label="Starting headless Chromium…" />
        ) : (
          <div className="overflow-hidden rounded-control border border-line-strong shadow-[0_16px_50px_rgb(0_0_0/0.45)]">
            <div className="flex h-6 items-center gap-1.5 bg-surface-3 px-2.5">
              <span className="h-2 w-2 rounded-full bg-danger/70" /><span className="h-2 w-2 rounded-full bg-warning/70" /><span className="h-2 w-2 rounded-full bg-success/70" />
              <span className="ml-2 truncate text-caption text-fg-3">{state.data?.title}</span>
            </div>
            <div className="relative">
              <img ref={img} src={frames.src} alt="Browser" draggable={false} onClick={click}
                onLoad={(e) => { const t = e.currentTarget; if (t.naturalWidth !== natural?.w || t.naturalHeight !== natural?.h) setNatural({ w: t.naturalWidth, h: t.naturalHeight }); }}
                onWheel={(e) => void act('/input', { action: 'scroll', dy: Math.round(e.deltaY) })}
                className="block max-h-[calc(100vh-260px)] w-auto max-w-full cursor-pointer select-none" />
              <ActionOverlay kind="web.action" target={pid} size={natural} onAction={poke} />
            </div>
          </div>
        )}
        {frames.src && <div className="absolute top-3 right-3"><Badge><StatusDot tone={paused ? 'neutral' : 'success'} />{paused ? 'paused' : `${frames.fps.toFixed(1)} fps`}</Badge></div>}
      </div>
      <div className="space-y-2 border-t border-line px-3 py-2.5">
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (typing) { void act('/input', { action: 'type', text: typing }); setTyping(''); } }}>
          <div className="relative flex-1">
            <Keyboard size={16} className="absolute top-1/2 left-3 -translate-y-1/2 text-fg-3" />
            <Input compact value={typing} onChange={(e) => setTyping(e.target.value)} placeholder="Type into focused element…" className="pl-9" />
          </div>
          <Button size="sm" type="submit" disabled={!typing}>Type</Button>
          <Button size="sm" variant="ghost" onClick={() => void act('/input', { action: 'press', key: 'Enter' })}>Enter</Button>
        </form>
        <div className="flex items-center justify-between">
          <span className="text-caption text-fg-3">{state.data ? `${state.data.viewport.width}×${state.data.viewport.height} viewport` : ''}</span>
          <div className="flex gap-0.5">
            <RecordButton projectId={pid} base={`/web/${pid}`} liveTarget={pid} tab={webTab ?? undefined} />
            <IconButton size="sm" label="Save screenshot to project" onClick={() => void post(`/web/${pid}/screenshot`, { label: 'Manual capture' }).then(() => toast('success', 'Screenshot saved')).catch((e) => toast.error(e))}><Camera size={13} /></IconButton>
            <IconButton size="sm" label={paused ? 'Resume' : 'Pause'} onClick={() => setPaused(!paused)}>{paused ? <Play size={13} /> : <Pause size={13} />}</IconButton>
            <IconButton size="sm" label="Close browser (frees memory)" onClick={() => void del(`/web/${pid}`).then(() => setPaused(true))}><Power size={13} /></IconButton>
          </div>
        </div>
      </div>
    </div>
  );
}
