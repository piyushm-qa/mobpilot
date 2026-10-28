import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bug, FileCode2, FolderKanban, Globe, History, ListChecks, Search, Settings, Smartphone, Sparkles, Wrench, ShieldCheck } from 'lucide-react';
import type { Project } from '@mobpilot/shared';
import { useApp, type View } from '../store/app';
import { cx } from '../lib/format';

export function useCommandPalette() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return { open, setOpen };
}

interface Cmd { id: string; label: string; hint?: string; icon: React.ReactNode; run: () => void }

export function CommandPalette({ state, projects, onGo }: { state: { open: boolean; setOpen: (v: boolean) => void }; projects: Project[]; onGo: (v: View, extra?: { projectId?: string }) => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const hasProject = !!useApp((s) => s.projectId);

  const cmds = useMemo<Cmd[]>(() => {
    const nav = (view: View, label: string, icon: React.ReactNode, needs = false): Cmd | null =>
      needs && !hasProject ? null : { id: `nav:${view}`, label, hint: 'Go to', icon, run: () => onGo(view) };
    return [
      ...projects.map((p) => ({
        id: `p:${p.id}`, label: p.name, hint: p.platform === 'web' ? p.startUrl : p.appPackage,
        icon: p.platform === 'web' ? <Globe size={15} /> : <Smartphone size={15} />, run: () => onGo('studio', { projectId: p.id }),
      })),
      nav('studio', 'Studio', <Sparkles size={15} />, true),
      nav('audit', 'Build audit', <ShieldCheck size={15} />, true),
      nav('testcases', 'Test cases', <ListChecks size={15} />, true),
      nav('bugs', 'Bugs', <Bug size={15} />, true),
      nav('scripts', 'Scripts', <FileCode2 size={15} />, true),
      nav('runs', 'Runs', <History size={15} />, true),
      nav('projects', 'All projects', <FolderKanban size={15} />),
      nav('devices', 'Devices & emulators', <Smartphone size={15} />),
      nav('settings', 'Settings', <Settings size={15} />),
      { id: 'setup', label: 'Run setup guide', hint: 'Environment', icon: <Wrench size={15} />, run: () => useApp.getState().openSetup(true) },
    ].filter((c): c is Cmd => !!c);
  }, [projects, hasProject, onGo]);

  const list = cmds.filter((c) => `${c.label} ${c.hint ?? ''}`.toLowerCase().includes(q.toLowerCase()));

  useEffect(() => { if (state.open) { setQ(''); setSel(0); setTimeout(() => input.current?.focus(), 0); } }, [state.open]);
  useEffect(() => setSel(0), [q]);
  if (!state.open) return null;

  const run = (c?: Cmd) => { if (!c) return; state.setOpen(false); c.run(); };
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-center bg-black/45 pt-[14vh] animate-fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) state.setOpen(false); }}>
      <div className="h-fit w-full max-w-[560px] overflow-hidden rounded-2xl border border-line-strong bg-surface-1 shadow-pop animate-pop-in">
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Search size={16} className="text-fg-3" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Jump to a project or page…"
            className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-fg-3"
            onKeyDown={(e) => {
              if (e.key === 'Escape') state.setOpen(false);
              else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, list.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
              else if (e.key === 'Enter') run(list[sel]);
            }} />
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-1.5">
          {list.length === 0 && <div className="px-3 py-6 text-center text-[13px] text-fg-3">No matches</div>}
          {list.map((c, i) => (
            <button key={c.id} type="button" onMouseEnter={() => setSel(i)} onClick={() => run(c)}
              className={cx('flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left', i === sel ? 'bg-surface-3' : '')}>
              <span className="text-fg-3">{c.icon}</span>
              <span className="text-[13px]">{c.label}</span>
              {c.hint && <span className="ml-auto truncate text-[12px] text-fg-3">{c.hint}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
