import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronRight, Copy, Crosshair, MousePointerClick, RefreshCw, ScanSearch, FlaskConical } from 'lucide-react';
import type { InspectedNode, Project, UiNode } from '@mobpilot/shared';
import { get, post } from '../../lib/api';
import { useQuery } from '../../lib/query';
import { cx } from '../../lib/format';
import { useApp } from '../../store/app';
import { useDevicePlatform } from '../../lib/data';
import { Badge, Button, EmptyState, IconButton, Input, SectionTitle, toast } from '../../ui';
import { BrandLoader } from '../../brand/Loader';
import { useShowsWeb, useStudio } from './state';

const copy = (s: string) => { void navigator.clipboard.writeText(s); toast('success', 'Copied', s.length > 80 ? `${s.slice(0, 80)}…` : s); };

export function Inspector({ project }: { project: Project }) {
  return useShowsWeb(project) ? <WebInspector projectId={project.id} /> : <DeviceInspector />;
}

// ─── Phone (Android or iPhone) ──────────────────────────────────────────────

const shortClass = (c: string) => c.split('.').pop() ?? c;
const label = (n: UiNode) => n.contentDesc || n.text || (n.resourceId ? n.resourceId.split('/').pop() : '');

function DeviceInspector() {
  const deviceId = useApp((s) => s.deviceId);
  const iphone = useDevicePlatform(deviceId) === 'ios';
  const { inspected, inspect, setHover, setMode, mode, poke } = useStudio();
  const [tree, setTree] = useState<UiNode | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('');

  const capture = async () => {
    if (!deviceId) return;
    setLoading(true);
    try { setTree(await get<UiNode>(`/devices/${deviceId}/ui-tree`)); inspect(null); }
    catch (e) { toast.error(e, 'Could not read the UI hierarchy'); }
    finally { setLoading(false); }
  };

  const pick = async (path: string) => {
    if (!deviceId) return;
    try { inspect(await post<InspectedNode>(`/devices/${deviceId}/inspect`, { path })); }
    catch (e) { toast.error(e); }
  };

  if (!deviceId) return <EmptyState icon={<ScanSearch size={20} />} title="Connect a device to inspect" />;

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(260px,1fr)_minmax(300px,1.1fr)]">
      <div className="flex min-h-0 flex-col border-r border-line">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <Button size="sm" variant="primary" loading={loading} icon={<RefreshCw size={13} />} onClick={() => void capture()}>{tree ? 'Refresh' : 'Capture screen'}</Button>
          <Button size="sm" variant={mode === 'inspect' ? 'secondary' : 'ghost'} icon={<Crosshair size={13} />} onClick={() => setMode(mode === 'inspect' ? 'interact' : 'inspect')}>
            {mode === 'inspect' ? 'Picking on mirror' : 'Pick on mirror'}
          </Button>
          <Input compact value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter…" className="ml-auto w-32" />
        </div>
        <div className="min-h-0 flex-1 overflow-auto py-1 font-mono text-caption" onMouseLeave={() => setHover(null)}>
          {!tree ? (
            <EmptyState icon={<ScanSearch size={20} />} title="Inspect the current screen" body="Capture the UI hierarchy, or click “Pick on mirror” and click an element on the device." />
          ) : tree.children.map((c, i) => <TreeNode key={i} node={c} path={String(i)} depth={0} filter={filter.toLowerCase()} selected={inspected?.path} onPick={pick} />)}
        </div>
      </div>
      <div className="min-h-0 overflow-y-auto">
        {inspected ? <NodeDetails n={inspected} deviceId={deviceId} iphone={iphone} onAfterTap={poke} /> : (
          <EmptyState icon={<MousePointerClick size={20} />} title="Select an element"
            body={iphone
              ? 'MobPilot ranks locators the way an automation engineer would: accessibility id → iOS predicate string → class chain → XPath, and checks each one is unique.'
              : 'MobPilot ranks locators the way an automation engineer would: accessibility id → resource-id → UiSelector → XPath, and checks each one is unique.'} />
        )}
      </div>
    </div>
  );
}

function matchesFilter(n: UiNode, f: string): boolean {
  if (!f) return true;
  if (`${n.className} ${n.text} ${n.contentDesc} ${n.resourceId}`.toLowerCase().includes(f)) return true;
  return n.children.some((c) => matchesFilter(c, f));
}

function TreeNode({ node, path, depth, filter, selected, onPick }: { node: UiNode; path: string; depth: number; filter: string; selected?: string; onPick: (p: string) => void }) {
  const [open, setOpen] = useState(depth < 6);
  const setHover = useStudio((s) => s.setHover);
  if (!matchesFilter(node, filter)) return null;
  const l = label(node);
  const isSel = selected === path;
  return (
    <div>
      <div onMouseEnter={() => setHover(node.bounds)} onClick={() => onPick(path)}
        className={cx('flex cursor-default items-center gap-1 py-[3px] pr-2 whitespace-nowrap', isSel ? 'bg-accent-soft text-fg' : 'hover:bg-surface-2')}
        style={{ paddingLeft: 6 + depth * 12 }}>
        {node.children.length ? (
          <button type="button" className="text-fg-3" onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
            <ChevronRight size={12} className={cx('transition-transform', open && 'rotate-90')} />
          </button>
        ) : <span className="w-3" />}
        <span className={cx(node.clickable ? 'text-accent' : 'text-fg-2')}>{shortClass(node.className)}</span>
        {l && <span className="truncate text-fg-3">“{l.length > 40 ? `${l.slice(0, 40)}…` : l}”</span>}
      </div>
      {open && node.children.map((c, i) => <TreeNode key={i} node={c} path={`${path}.${i}`} depth={depth + 1} filter={filter} selected={selected} onPick={onPick} />)}
    </div>
  );
}

function NodeDetails({ n, deviceId, iphone, onAfterTap }: { n: InspectedNode; deviceId: string; iphone: boolean; onAfterTap: () => void }) {
  const [custom, setCustom] = useState('');
  const [result, setResult] = useState<{ verdict: string; matches: number | null } | null>(null);
  const test = async (selector: string) => {
    try { setResult(await post(`/devices/${deviceId}/check-locator`, { selector })); }
    catch (e) { toast.error(e); }
  };
  const tap = async (selector: string) => {
    try { await post(`/devices/${deviceId}/tap-element`, { selector }); setTimeout(onAfterTap, 250); }
    catch (e) { toast.error(e); }
  };
  // An iPhone element's type, name (accessibility identifier), label and value fill the same fields.
  const attrs: [string, string][] = [
    ...(iphone
      ? [['type', n.node.className], ['name', n.node.resourceId], ['label', n.node.contentDesc], ['value', n.node.text]] as [string, string][]
      : [['class', n.node.className], ['resource-id', n.node.resourceId], ['text', n.node.text], ['content-desc', n.node.contentDesc]] as [string, string][]),
    ['bounds', `[${n.node.bounds.x},${n.node.bounds.y}] ${n.node.bounds.width}×${n.node.bounds.height}`],
    ['flags', [n.node.clickable && 'clickable', n.node.enabled ? 'enabled' : 'disabled', n.node.scrollable && 'scrollable', n.node.checkable && (n.node.checked ? 'checked' : 'unchecked'), n.node.password && 'password', n.node.focused && 'focused'].filter(Boolean).join(' · ')],
  ];
  return (
    <div className="space-y-5 p-4 animate-fade-in">
      <section>
        <SectionTitle>Ranked locators</SectionTitle>
        {n.locators.length === 0 && <div className="text-label text-fg-3">No stable locator for this element. Prefer a parent with an id, or ask the developers to add {iphone ? 'an accessibilityIdentifier' : 'a content-description'}.</div>}
        <div className="space-y-1.5">
          {n.locators.map((l, i) => (
            <div key={l.wdio} className={cx('rounded-control border px-3 py-2', i === 0 ? 'border-accent/40 bg-accent-soft' : 'border-line bg-surface-1')}>
              <div className="mb-1 flex items-center gap-2">
                <span className="text-caption font-medium text-fg-2">{l.strategy}</span>
                {i === 0 && <Badge tone="accent">recommended</Badge>}
                <Badge tone={l.matches === 1 ? 'success' : l.matches === 0 ? 'danger' : 'warning'}>{l.matches === 1 ? 'unique' : `${l.matches} matches`}</Badge>
                <div className="flex-1" />
                <IconButton size="sm" label="Copy WebdriverIO selector" onClick={() => copy(l.wdio)}><Copy size={12} /></IconButton>
                <IconButton size="sm" label="Tap via this locator" onClick={() => void tap(l.wdio)}><MousePointerClick size={12} /></IconButton>
              </div>
              <code className="block font-mono text-caption break-all text-fg">$('{l.wdio}')</code>
            </div>
          ))}
        </div>
      </section>
      {n.a11y.length > 0 && (
        <section>
          <SectionTitle>Accessibility</SectionTitle>
          {n.a11y.map((f) => <div key={f} className="flex items-start gap-2 text-label text-warning"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{f}</div>)}
        </section>
      )}
      <section>
        <SectionTitle>Attributes</SectionTitle>
        <div className="overflow-hidden rounded-control border border-line">
          {attrs.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[110px_1fr] border-b border-line text-caption last:border-0">
              <div className="bg-surface-2 px-2.5 py-1.5 text-fg-3">{k}</div>
              <div className="cursor-text px-2.5 py-1.5 font-mono break-all select-text" onDoubleClick={() => v && copy(v)}>{v || <span className="text-fg-3">—</span>}</div>
            </div>
          ))}
        </div>
      </section>
      <section>
        <SectionTitle>Test a selector</SectionTitle>
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (custom) void test(custom); }}>
          <Input compact value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="~Login · id=com.app:id/btn · android=new UiSelector().text(&quot;OK&quot;)" className="font-mono" />
          <Button size="sm" type="submit" icon={<FlaskConical size={13} />}>Test</Button>
        </form>
        {result && <div className={cx('mt-2 text-label', result.matches === 1 ? 'text-success' : 'text-warning')}>{result.verdict}</div>}
      </section>
    </div>
  );
}

// ─── Web ────────────────────────────────────────────────────────────────────

function WebInspector({ projectId }: { projectId: string }) {
  const webTab = useStudio((s) => s.webTab);
  const tq = webTab ? `?tab=${encodeURIComponent(webTab)}` : '';
  const snap = useQuery(`web/${projectId}/snapshot${tq}`, () => get<{ url: string; title: string; snapshot: string }>(`/web/${projectId}/snapshot${tq}`));
  const lines = useMemo(() => (snap.data?.snapshot ?? '').split('\n'), [snap.data]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Button size="sm" variant="primary" icon={<RefreshCw size={13} />} loading={snap.loading} onClick={() => void snap.refetch()}>Refresh snapshot</Button>
        <span className="truncate text-caption text-fg-3">{snap.data?.title} — {snap.data?.url}</span>
      </div>
      <div className="border-b border-line bg-surface-2/50 px-3 py-2 text-caption text-fg-3">
        Accessibility tree as Playwright sees it. Generated scripts use these roles and names: <code className="font-mono text-fg-2">getByRole('button', {'{'} name: 'Sign in' {'}'})</code>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-caption leading-[1.7]">
        {snap.loading && !snap.data ? <div className="flex justify-center py-10 font-sans"><BrandLoader size={48} label="Reading the page…" /></div> : snap.error ? <div className="text-danger">{snap.error.message}</div> : lines.map((l, i) => (
          <div key={i} className="group flex whitespace-pre hover:bg-surface-2">
            <span className="flex-1"><AriaLine line={l} /></span>
            {/- (\w+) "/.test(l) && <button type="button" className="invisible px-1 text-fg-3 group-hover:visible" onClick={() => {
              const m = /- (\w+) "([^"]+)"/.exec(l);
              if (m) copy(`page.getByRole('${m[1]}', { name: '${m[2]!.replace(/'/g, "\\'")}' })`);
            }}><Copy size={12} /></button>}
          </div>
        ))}
      </div>
    </div>
  );
}

function AriaLine({ line }: { line: string }) {
  const m = /^(\s*- )(\w+)( "[^"]*")?(.*)$/.exec(line);
  if (!m) return <span className="text-fg-3">{line}</span>;
  return <><span className="text-fg-3">{m[1]}</span><span className="text-accent">{m[2]}</span><span className="text-success">{m[3]}</span><span className="text-fg-3">{m[4]}</span></>;
}
