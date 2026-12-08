import { isInsightsReview } from '@mobpilot/shared';
import { useState } from 'react';
import { FolderPlus, Globe, MoreHorizontal, Pencil, Smartphone, Trash2, FileText } from 'lucide-react';
import { projectUrls, type Project } from '@mobpilot/shared';
import { del } from '../../lib/api';
import { keys, useProjects, useSummary } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx, timeAgo, plural } from '../../lib/format';
import { useApp } from '../../store/app';
import { Badge, Button, Card, Dialog, EmptyState, IconButton, PageHeader, ProgressBar, Skeleton, confirmDialog, toast } from '../../ui';
import { LogoMark } from '../../brand/Logo';
import { ProjectForm } from './ProjectForm';
import { DocsPanel } from './DocsPanel';

/** The Android package and the iOS bundle ID, when they differ; one ID when both apps share it. */
const appIds = (p: Pick<Project, 'appPackage' | 'iosBundleId'>): string =>
  [...new Set([p.appPackage, p.iosBundleId].filter(Boolean))].join(' · ');

/** "+ web" / "+ 3 web URLs" after the app IDs. */
export const webCount = (p: Project): string => { const n = projectUrls(p).length; return n === 0 ? '' : n === 1 ? ' + web' : ` + ${n} web URLs`; };

export function ProjectsView() {
  const projects = useProjects();
  const go = useApp((s) => s.go);
  const [editing, setEditing] = useState<Project | 'new' | null>(null);
  const [docsFor, setDocsFor] = useState<Project | null>(null);

  const remove = async (p: Project) => {
    if (!(await confirmDialog({ title: `Delete “${p.name}”?`, body: 'Test cases, scripts, runs, bugs, sessions and documents of this project are deleted permanently.', danger: true, confirmLabel: 'Delete project' }))) return;
    try {
      await del(`/projects/${p.id}`);
      if (useApp.getState().projectId === p.id) useApp.getState().setProject(null);
      invalidate(keys.projects);
      toast('success', 'Project deleted');
    } catch (e) { toast.error(e); }
  };

  // Product insights reviews are listed under Product insights, not here.
  const list = (projects.data ?? []).filter((p) => !isInsightsReview(p));
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Projects" subtitle="Each project is one mobile app (Android, iPhone or both) or one website under test."
        actions={<Button variant="primary" icon={<FolderPlus size={15} />} onClick={() => setEditing('new')}>New project</Button>} />
      <div className="min-h-0 flex-1 overflow-y-auto p-8">
        {projects.loading && !projects.data && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40 rounded-card" />)}</div>
        )}
        {projects.data && list.length === 0 && (
          <EmptyState icon={<LogoMark size={26} />} title="Create your first project"
            body="Point MobPilot at a mobile app (its Android package or iOS bundle ID) or a website URL. Upload your SOW or requirements, and the agent plans, explores, writes test cases and generates Appium or Playwright scripts."
            action={<Button variant="primary" icon={<FolderPlus size={15} />} onClick={() => setEditing('new')}>New project</Button>} />
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-6">
          {list.map((p) => <ProjectCard key={p.id} p={p} onOpen={() => go('studio', { projectId: p.id })} onEdit={() => setEditing(p)} onDocs={() => setDocsFor(p)} onDelete={() => void remove(p)} />)}
        </div>
      </div>

      <Dialog open={!!editing} onClose={() => setEditing(null)} width={760}
        title={editing === 'new' ? 'New project' : 'Edit project'}
        description={editing === 'new' ? 'You can add documents (SOW, PRD) right after creating it.' : undefined}>
        {editing && (
          <ProjectForm project={editing === 'new' ? undefined : editing} onCancel={() => setEditing(null)}
            onSaved={(p) => {
              const created = editing === 'new';
              setEditing(null);
              toast('success', created ? 'Project created' : 'Project saved');
              if (created) { useApp.getState().setProject(p.id); setDocsFor(p); }
            }} />
        )}
      </Dialog>

      <Dialog open={!!docsFor} onClose={() => setDocsFor(null)} width={760} title={`Documents — ${docsFor?.name ?? ''}`}
        description="SOW, PRD, specs, test plans or test accounts. The agent reads these at kickoff and asks you about gaps."
        footer={<>
          <Button variant="ghost" onClick={() => setDocsFor(null)}>Close</Button>
          {docsFor && <Button variant="primary" onClick={() => { const id = docsFor.id; setDocsFor(null); go('studio', { projectId: id }); }}>Open Studio</Button>}
        </>}>
        {docsFor && <DocsPanel projectId={docsFor.id} />}
      </Dialog>
    </div>
  );
}

function ProjectCard({ p, onOpen, onEdit, onDocs, onDelete }: { p: Project; onOpen: () => void; onEdit: () => void; onDocs: () => void; onDelete: () => void }) {
  const s = useSummary(p.id).data;
  const [menu, setMenu] = useState(false);
  const pct = s && s.testCases ? Math.round((s.passed / s.testCases) * 100) : 0;
  return (
    <Card className="group relative flex cursor-default flex-col p-6 transition-[border-color,box-shadow] hover:border-line-strong hover:shadow-raise" onClick={onOpen}>
      <div className="flex items-start gap-3">
        <span className={cx('flex h-11 w-11 shrink-0 items-center justify-center rounded-tile', p.platform === 'web' ? 'bg-info-soft text-info' : 'bg-success-soft text-success')}>
          {p.platform === 'web' ? <Globe size={20} /> : <Smartphone size={20} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-title font-bold">{p.name}</div>
          <div title={p.platform === 'web' ? p.startUrl : appIds(p) || undefined} className="truncate font-mono text-caption text-fg-3">{p.platform === 'web' ? p.startUrl : `${appIds(p)}${webCount(p)}`}</div>
        </div>
        <div className="relative" onClick={(e) => e.stopPropagation()}>
          <IconButton label="Project actions" size="sm" onClick={() => setMenu(!menu)}><MoreHorizontal size={18} /></IconButton>
          {menu && (
            <div role="menu" className="absolute right-0 z-20 mt-1 w-44 rounded-tile border border-line bg-surface-1 p-1.5 shadow-pop animate-pop-in" onMouseLeave={() => setMenu(false)}>
              {[['Edit', <Pencil key="e" size={16} />, onEdit], ['Documents', <FileText key="d" size={16} />, onDocs], ['Delete', <Trash2 key="x" size={16} />, onDelete]].map(([l, i, fn]) => (
                <button key={l as string} type="button" role="menuitem" onClick={() => { setMenu(false); (fn as () => void)(); }}
                  className={cx('flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-body-s font-semibold hover:bg-surface-3', l === 'Delete' ? 'text-danger' : 'text-fg')}>{i as React.ReactNode}{l as string}</button>
              ))}
            </div>
          )}
        </div>
      </div>
      {p.description && <p className="mt-3 line-clamp-2 text-body-s text-fg-2">{p.description}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        <Badge>{p.env}</Badge>
        <Badge>{plural(s?.testCases ?? 0, 'case')}</Badge>
        {!!s?.docs && <Badge tone="info">{plural(s.docs, 'doc')}</Badge>}
        {!!s?.openBugs && <Badge tone="warning">{plural(s.openBugs, 'bug')}</Badge>}
        {s?.lastRun && <Badge tone={s.lastRun.status === 'passed' ? 'success' : s.lastRun.status === 'running' ? 'running' : 'danger'} dot>last run {s.lastRun.status}</Badge>}
      </div>
      <div className="mt-5 flex items-center gap-3">
        <ProgressBar value={pct} tone="success" label={`${pct}% passing`} className="flex-1" />
        <span className="shrink-0 text-caption font-semibold text-fg-3">{pct}% passing · {timeAgo(p.updatedAt)}</span>
      </div>
    </Card>
  );
}
