import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bug, CornerDownLeft, FileCode2, FolderKanban, Globe, History, Lightbulb, ListChecks, Search, Settings, ShieldCheck, Smartphone, Sparkles, Wrench } from 'lucide-react';
import type { Project } from '@mobpilot/shared';
import { useApp, type View } from '../store/app';
import { cx } from '../lib/format';
import { Badge, Kbd } from '../ui';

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

type Group = 'Projects' | 'Go to' | 'Actions';
const GROUPS: Group[] = ['Projects', 'Go to', 'Actions'];

interface Cmd {
  id: string;
  group: Group;
  label: string;
  /** Second line under the label (a project's URL or package). */
  sub?: string;
  icon: React.ReactNode;
  /** Icon tile colours. */
  tile: string;
  current?: boolean;
  run: () => void;
}

const PAGE_TILE = 'bg-surface-3 text-fg-2';

export function CommandPalette({ state, projects, onGo }: { state: { open: boolean; setOpen: (v: boolean) => void }; projects: Project[]; onGo: (v: View, extra?: { projectId?: string }) => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const projectId = useApp((s) => s.projectId);
  const hasProject = !!projectId;

  const cmds = useMemo<Cmd[]>(() => {
    const page = (view: View, label: string, icon: React.ReactNode, needsProject = false): Cmd | null =>
      needsProject && !hasProject ? null : { id: `nav:${view}`, group: 'Go to', label, icon, tile: PAGE_TILE, run: () => onGo(view) };
    return [
      ...projects.map((p): Cmd => ({
        id: `p:${p.id}`, group: 'Projects', label: p.name, sub: (p.platform === 'web' ? p.startUrl : p.appPackage) ?? undefined,
        icon: p.platform === 'web' ? <Globe size={15} /> : <Smartphone size={15} />,
        tile: p.platform === 'web' ? 'bg-info-soft text-info' : 'bg-success-soft text-success',
        current: p.id === projectId,
        run: () => onGo('studio', { projectId: p.id }),
      })),
      page('studio', 'Studio', <Sparkles size={15} />, true),
      page('audit', 'Build audit', <ShieldCheck size={15} />, true),
      page('testcases', 'Test cases', <ListChecks size={15} />, true),
      page('bugs', 'Bugs', <Bug size={15} />, true),
      page('scripts', 'Scripts', <FileCode2 size={15} />, true),
      page('runs', 'Runs', <History size={15} />, true),
      page('projects', 'All projects', <FolderKanban size={15} />),
      page('insights', 'Product insights', <Lightbulb size={15} />),
      page('devices', 'Devices & emulators', <Smartphone size={15} />),
      page('settings', 'Settings', <Settings size={15} />),
      { id: 'setup', group: 'Actions', label: 'Run the setup guide', sub: 'Check tools, connect a device, create a project', icon: <Wrench size={15} />, tile: PAGE_TILE, run: () => useApp.getState().openSetup(true) },
    ].filter((c): c is Cmd => !!c);
  }, [projects, projectId, hasProject, onGo]);

  // Filter, then order by group so the arrow keys follow what is on screen.
  const needle = q.trim().toLowerCase();
  const list = GROUPS.flatMap((g) => cmds.filter((c) => c.group === g && `${c.label} ${c.sub ?? ''}`.toLowerCase().includes(needle)));

  useEffect(() => { if (state.open) { setQ(''); setSel(0); setTimeout(() => input.current?.focus(), 0); } }, [state.open]);
  useEffect(() => setSel(0), [q]);
  useEffect(() => { rows.current[sel]?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  if (!state.open) return null;

  const close = () => state.setOpen(false);
  const run = (c?: Cmd) => { if (!c) return; close(); c.run(); };
  const move = (d: number) => setSel((s) => (list.length ? (s + d + list.length) % list.length : 0));

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-center bg-scrim px-4 pt-[12vh] backdrop-blur-[2px] animate-fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-label="Search and jump"
        className="flex h-fit max-h-[72vh] w-full max-w-[760px] flex-col overflow-hidden rounded-card border border-line bg-surface-1 shadow-modal animate-pop-in">
        <div className="flex items-center gap-3 border-b border-line px-5">
          <Search size={20} className="shrink-0 text-accent-text" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects and pages"
            role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-activedescendant={list[sel] ? `cmdk-${sel}` : undefined} aria-autocomplete="list"
            className="h-14 min-w-0 flex-1 bg-transparent text-body font-medium text-fg outline-none placeholder:text-fg-3"
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
              else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
              else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); run(list[sel]); }
              else if (e.key === 'Tab') e.preventDefault(); // the only control: keep focus here
            }} />
          <Kbd>Esc</Kbd>
        </div>

        <div id="cmdk-list" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-2">
          {list.length === 0 && (
            <div className="px-3 py-10 text-center">
              <div className="text-title font-bold text-fg">Nothing matches “{q.trim()}”</div>
              <div className="mt-1 text-body-s text-fg-2">Try a project name, a URL or a package, or a page such as Bugs.</div>
            </div>
          )}
          {list.map((c, i) => (
            <Fragment key={c.id}>
              {(i === 0 || list[i - 1]!.group !== c.group) && (
                <div role="presentation" className={cx('mp-overline px-2.5 pb-1.5', i === 0 ? 'pt-1.5' : 'pt-4')}>{c.group}</div>
              )}
              <button ref={(el) => { rows.current[i] = el; }} id={`cmdk-${i}`} role="option" aria-selected={i === sel} type="button" tabIndex={-1}
                onMouseMove={() => { if (sel !== i) setSel(i); }} onClick={() => run(c)}
                className={cx('flex w-full items-center gap-3 rounded-control px-2.5 py-2 text-left transition-colors', i === sel ? 'bg-accent-soft' : '')}>
                <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-control', c.tile)}>{c.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className={cx('block truncate text-body-s font-bold', i === sel ? 'text-accent-text' : 'text-fg')}>{c.label}</span>
                  {c.sub && <span title={c.sub} className={cx('mt-0.5 block truncate text-caption', i === sel ? 'text-fg-2' : 'text-fg-3', c.group === 'Projects' && 'font-mono')}>{c.sub}</span>}
                </span>
                {c.current && <Badge tone="running" dot>Open now</Badge>}
                <CornerDownLeft size={16} aria-hidden="true" className={cx('shrink-0 text-accent-text', i === sel ? 'visible' : 'invisible')} />
              </button>
            </Fragment>
          ))}
        </div>

        <div className="flex items-center gap-4 border-t border-line bg-surface-2 px-4 py-2.5 text-caption font-semibold text-fg-3">
          <span className="flex items-center gap-1.5"><Kbd>↑</Kbd><Kbd>↓</Kbd> Move</span>
          <span className="flex items-center gap-1.5"><Kbd>↵</Kbd> Open</span>
          <span className="flex items-center gap-1.5"><Kbd>Esc</Kbd> Close</span>
          <span className="ml-auto">{list.length} {list.length === 1 ? 'result' : 'results'}</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
