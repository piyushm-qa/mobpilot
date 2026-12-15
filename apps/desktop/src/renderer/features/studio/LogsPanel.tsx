import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Trash2, ArrowDownToLine } from 'lucide-react';
import type { LogLevel, LogLine, Project } from '@mobpilot/shared';
import { get, subscribe } from '../../lib/api';
import { useQuery } from '../../lib/query';
import { cx } from '../../lib/format';
import { useApp } from '../../store/app';
import { EmptyState, IconButton, Input, Select } from '../../ui';
import { useShowsWeb, useStudio } from './state';

const LEVEL_TONE: Record<string, string> = { V: 'text-fg-3', D: 'text-fg-3', I: 'text-info', W: 'text-warning', E: 'text-danger', F: 'text-danger font-semibold' };
const MAX = 2000;

export function LogsPanel({ project }: { project: Project }) {
  return useShowsWeb(project) ? <WebConsole projectId={project.id} /> : <DeviceLogs />;
}

/** Logcat on Android, the system log on an iPhone. */
function DeviceLogs() {
  const deviceId = useApp((s) => s.deviceId);
  const [level, setLevel] = useState<LogLevel>('I');
  const [lines, setLines] = useState<LogLine[]>([]);
  const [paused, setPaused] = useState(false);
  const [q, setQ] = useState('');
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const buffer = useRef<LogLine[]>([]);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    if (!deviceId) return;
    setLines([]);
    buffer.current = [];
    const flush = setInterval(() => {
      if (pausedRef.current || buffer.current.length === 0) return;
      const add = buffer.current;
      buffer.current = [];
      setLines((prev) => [...prev, ...add].slice(-MAX));
    }, 250);
    const off = subscribe<LogLine>(`/devices/${deviceId}/logs`, (l) => buffer.current.push(l), { query: { level } });
    return () => { off(); clearInterval(flush); };
  }, [deviceId, level]);

  useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight; }, [lines, follow]);

  const shown = useMemo(() => {
    const f = q.toLowerCase();
    return f ? lines.filter((l) => `${l.tag} ${l.message}`.toLowerCase().includes(f)) : lines;
  }, [lines, q]);

  if (!deviceId) return <EmptyState title="Connect a phone to see its logs" />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Select compact value={level} onChange={(e) => setLevel(e.target.value as LogLevel)} className="w-[130px]">
          {(['V', 'D', 'I', 'W', 'E'] as const).map((l) => <option key={l} value={l}>{({ V: 'Verbose', D: 'Debug', I: 'Info', W: 'Warning', E: 'Error' })[l]}+</option>)}
        </Select>
        <Input compact value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter tag or message…" className="flex-1" />
        <IconButton size="sm" label={follow ? 'Stop following' : 'Follow'} active={follow} onClick={() => setFollow(!follow)}><ArrowDownToLine size={13} /></IconButton>
        <IconButton size="sm" label={paused ? 'Resume' : 'Pause'} onClick={() => setPaused(!paused)}>{paused ? <Play size={13} /> : <Pause size={13} />}</IconButton>
        <IconButton size="sm" label="Clear" onClick={() => setLines([])}><Trash2 size={13} /></IconButton>
      </div>
      <div ref={box} className="min-h-0 flex-1 overflow-auto px-2 py-1 font-mono text-caption leading-[1.6]"
        onScroll={(e) => { const el = e.currentTarget; const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30; if (atBottom !== follow) setFollow(atBottom); }}>
        {shown.length === 0 && <div className="p-4 text-fg-3">Waiting for log lines…</div>}
        {shown.map((l, i) => (
          <div key={i} className="flex gap-2 whitespace-pre-wrap hover:bg-surface-2">
            <span className="shrink-0 text-fg-3">{l.timestamp.slice(6)}</span>
            <span className={cx('w-3 shrink-0', LEVEL_TONE[l.level])}>{l.level}</span>
            <span className="w-[140px] shrink-0 truncate text-fg-2" title={l.tag}>{l.tag}</span>
            <span className={cx('min-w-0 break-all', l.level === 'E' || l.level === 'F' ? 'text-danger' : '')}>{l.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function WebConsole({ projectId }: { projectId: string }) {
  const webTab = useStudio((s) => s.webTab);
  const tq = webTab ? `?tab=${encodeURIComponent(webTab)}` : '';
  const logs = useQuery(`web/${projectId}/console${tq}`, () => get<{ ts: string; type: string; text: string }[]>(`/web/${projectId}/console${tq}`), { pollMs: 2000 });
  const list = logs.data ?? [];
  return (
    <div className="h-full overflow-auto px-2 py-1 font-mono text-caption leading-[1.6]">
      {list.length === 0 && <div className="p-4 text-fg-3">No console messages yet.</div>}
      {list.map((l, i) => (
        <div key={i} className="flex gap-2 whitespace-pre-wrap hover:bg-surface-2">
          <span className="shrink-0 text-fg-3">{new Date(l.ts).toLocaleTimeString()}</span>
          <span className={cx('w-14 shrink-0', l.type === 'error' ? 'text-danger' : l.type === 'warning' ? 'text-warning' : 'text-fg-3')}>{l.type}</span>
          <span className="min-w-0 break-all">{l.text}</span>
        </div>
      ))}
    </div>
  );
}
