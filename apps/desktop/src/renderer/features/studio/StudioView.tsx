import { useEffect, useRef, useState } from 'react';
import { Bot, Globe, ScanSearch, ScrollText, Smartphone } from 'lucide-react';
import { hasCompanionWeb, projectWebTabs, resolveWebTab, type Device, type DevicePlatform, type Project } from '@mobpilot/shared';
import { post } from '../../lib/api';
import { useDevices } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { useApp } from '../../store/app';
import { Tabs, toast } from '../../ui';
import { pickPhone, rememberPhone, useShowsWeb, useStudio, type StudioTab } from './state';
import { DeviceMirror, WebMirror } from './Mirror';
import { Inspector } from './Inspector';
import { LogsPanel } from './LogsPanel';
import { AgentPanel, type SessionChoice } from './AgentPanel';

const MIRROR_KEY = 'mobpilot.mirrorWidth';

const PHONE_NAMES: Record<DevicePlatform, string> = { android: 'Android', ios: 'iOS' };

/**
 * The phone tabs of a mobile project: Android when it has an Android package or an Android phone is
 * connected, iOS when it has an iOS bundle ID or an iPhone is connected, and both when neither says which.
 */
export function phoneTabs(project: Pick<Project, 'platform' | 'appPackage' | 'iosBundleId'>, devices: Device[]): DevicePlatform[] {
  if (project.platform === 'web') return [];
  const connected = (p: DevicePlatform): boolean => devices.some((d) => d.state === 'device' && d.platform === p);
  const tabs = (['android', 'ios'] as const).filter((p) => !!(p === 'android' ? project.appPackage : project.iosBundleId) || connected(p));
  return tabs.length ? tabs : ['android', 'ios'];
}

/** The web tabs the Studio shows: one per project URL, for web projects and mobile projects with a web side. */
function studioWebTabs(project: Project) {
  return project.platform === 'web' || hasCompanionWeb(project) ? projectWebTabs(project) : [];
}

/**
 * One tab per phone platform and one per web URL, in place of a mixed phone list and an "Open…" list.
 * A web tab switches the browser's tab, so each URL stays signed in and on the page it was left on.
 */
function SurfaceTabs({ project, platform }: { project: Project; platform: DevicePlatform }) {
  const { setSurface, phone, setPhone, webTab, setWebTab, poke } = useStudio();
  const { deviceId, setDevice } = useApp();
  const devices = useDevices(5000);
  const list = devices.data ?? [];
  const phones = phoneTabs(project, list);
  const webTabs = studioWebTabs(project);
  const web = useShowsWeb(project);
  const front = (webTab ? resolveWebTab(project, webTab) : undefined) ?? webTabs[0];
  const current = list.find((d) => d.id === deviceId && d.state === 'device');

  // The tab follows a phone picked anywhere else (the Devices page, the agent), and remembers it.
  useEffect(() => {
    if (!current) return;
    rememberPhone(current.platform, current.id);
    if (current.platform !== useStudio.getState().phone) setPhone(current.platform);
  }, [current?.id, current?.platform]); // eslint-disable-line react-hooks/exhaustive-deps

  // A tab that is no longer shown (its only phone was unplugged) hands over to the first one shown.
  const shown = phones.join();
  useEffect(() => {
    if (devices.data && phones.length && !phones.includes(phone)) setPhone(phones[0]!);
  }, [shown, phone, !!devices.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (value: string): void => {
    const [kind, id] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)];
    if (kind === 'phone') {
      const p = id as DevicePlatform;
      setSurface('app');
      setPhone(p);
      if (current?.platform !== p) setDevice(pickPhone(list, p));
      return;
    }
    setSurface('web');
    setWebTab(id);
    void post(`/web/${project.id}/tab`, { tab: id })
      .then(() => { invalidate(`web/${project.id}`); setTimeout(poke, 150); })
      .catch((e) => toast.error(e, 'Could not switch the browser tab'));
  };

  return (
    // Many URLs wrap onto a second line rather than being cut off. The tabs overlap the row's border by
    // 1 px, as the panel tabs on the right do, so the selected tab's underline sits on the border.
    <div className="flex min-h-10 shrink-0 items-center border-b border-line px-3">
      <Tabs<string> className="-mb-px flex-wrap" value={web ? `web:${front?.key}` : `phone:${platform}`} onChange={choose} items={[
        ...phones.map((p) => ({ value: `phone:${p}`, label: PHONE_NAMES[p], icon: <Smartphone size={14} /> })),
        ...webTabs.map((t) => ({ value: `web:${t.key}`, label: t.name, title: t.url, icon: <Globe size={14} /> })),
      ]} />
    </div>
  );
}

export function StudioView({ project, session }: { project: Project; session?: SessionChoice }) {
  const { tab, setTab, inspect, setHover, setSurface, setWebTab, phone } = useStudio();
  const web = useShowsWeb(project);
  // The phone tab is the platform of the phone in use; with none connected, the tab picked last.
  const devices = useDevices(5000);
  const deviceId = useApp((s) => s.deviceId);
  const platform = devices.data?.find((d) => d.id === deviceId && d.state === 'device')?.platform ?? phone;
  // Mobile projects always name the phone platform; a web project only needs tabs for two URLs or more.
  const bar = project.platform !== 'web' || studioWebTabs(project).length > 1;
  const [width, setWidth] = useState(() => {
    try { return Number(localStorage.getItem(MIRROR_KEY)) || (project.platform === 'web' ? 560 : 380); } catch { return 380; }
  });
  const drag = useRef<{ x: number; w: number } | null>(null);

  // Inspector selection belongs to one screen of one project.
  useEffect(() => { inspect(null); setHover(null); setSurface('app'); setWebTab(undefined); }, [project.id, inspect, setHover, setSurface, setWebTab]);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!drag.current) return;
      setWidth(Math.max(300, Math.min(900, drag.current.w + e.clientX - drag.current.x)));
    };
    const up = () => {
      if (!drag.current) return;
      drag.current = null;
      document.body.style.cursor = '';
      try { localStorage.setItem(MIRROR_KEY, String(width)); } catch { /* ignore */ }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [width]);

  return (
    <div className="flex h-full min-h-0">
      <div className="flex shrink-0 flex-col border-r border-line bg-surface-1" style={{ width }}>
        {/* One mirror at a time; it follows the agent's last action. */}
        {bar && <SurfaceTabs project={project} platform={platform} />}
        <div className="min-h-0 flex-1">
          {web ? <WebMirror project={project} /> : <DeviceMirror project={project} platform={platform} />}
        </div>
      </div>
      <div className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-accent/40"
        onPointerDown={(e) => { drag.current = { x: e.clientX, w: width }; document.body.style.cursor = 'col-resize'; }} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 items-center border-b border-line px-3">
          <Tabs<StudioTab> value={tab} onChange={setTab} items={[
            { value: 'agent', label: 'Agent', icon: <Bot size={14} /> },
            { value: 'inspector', label: 'Inspector', icon: <ScanSearch size={14} /> },
            { value: 'logs', label: web ? 'Console' : 'Device logs', icon: <ScrollText size={14} /> },
          ]} />
        </div>
        <div className="min-h-0 flex-1">
          {/* Agent stays mounted so its live stream survives tab switches. */}
          <div className={tab === 'agent' ? 'h-full' : 'hidden'}><AgentPanel project={project} session={session} /></div>
          {tab === 'inspector' && <Inspector project={project} />}
          {tab === 'logs' && <LogsPanel project={project} />}
        </div>
      </div>
    </div>
  );
}
