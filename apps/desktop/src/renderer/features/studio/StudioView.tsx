import { useEffect, useRef, useState } from 'react';
import { Bot, ScanSearch, ScrollText } from 'lucide-react';
import type { Project } from '@mobpilot/shared';
import { Tabs } from '../../ui';
import { useStudio, type StudioTab } from './state';
import { AndroidMirror, WebMirror } from './Mirror';
import { Inspector } from './Inspector';
import { LogsPanel } from './LogsPanel';
import { AgentPanel } from './AgentPanel';

const MIRROR_KEY = 'mobpilot.mirrorWidth';

export function StudioView({ project }: { project: Project }) {
  const { tab, setTab, inspect, setHover } = useStudio();
  const [width, setWidth] = useState(() => {
    try { return Number(localStorage.getItem(MIRROR_KEY)) || (project.platform === 'web' ? 560 : 380); } catch { return 380; }
  });
  const drag = useRef<{ x: number; w: number } | null>(null);

  // Inspector selection belongs to one screen of one project.
  useEffect(() => { inspect(null); setHover(null); }, [project.id, inspect, setHover]);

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
      <div className="shrink-0 border-r border-line bg-surface-1" style={{ width }}>
        {project.platform === 'web' ? <WebMirror project={project} /> : <AndroidMirror project={project} />}
      </div>
      <div className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-accent/40"
        onPointerDown={(e) => { drag.current = { x: e.clientX, w: width }; document.body.style.cursor = 'col-resize'; }} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 items-center border-b border-line px-3">
          <Tabs<StudioTab> value={tab} onChange={setTab} items={[
            { value: 'agent', label: 'Agent', icon: <Bot size={14} /> },
            { value: 'inspector', label: 'Inspector', icon: <ScanSearch size={14} /> },
            { value: 'logs', label: project.platform === 'web' ? 'Console' : 'Logcat', icon: <ScrollText size={14} /> },
          ]} />
        </div>
        <div className="min-h-0 flex-1">
          {/* Agent stays mounted so its live stream survives tab switches. */}
          <div className={tab === 'agent' ? 'h-full' : 'hidden'}><AgentPanel project={project} /></div>
          {tab === 'inspector' && <Inspector project={project} />}
          {tab === 'logs' && <LogsPanel project={project} />}
        </div>
      </div>
    </div>
  );
}
