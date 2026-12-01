import { isInsightsReview } from '@mobpilot/shared';
import { useState } from 'react';
import { FolderPlus, Globe, MoreHorizontal, Pencil, Smartphone, Trash2, FileText } from 'lucide-react';
import { projectUrls, type Project } from '@mobpilot/shared';
import { del } from '../../lib/api';
import { keys, useProjects, useSummary } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx, timeAgo } from '../../lib/format';
import { useApp } from '../../store/app';
import { Badge, Button, Card, Dialog, EmptyState, IconButton, PageHeader, Skeleton, confirmDialog, toast } from '../../ui';
import { LogoMark } from '../../brand/Logo';
import { ProjectForm } from './ProjectForm';
import { DocsPanel } from './DocsPanel';

/** "+ web" / "+ 3 web URLs" after an Android package name. */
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
      <PageHeader title="Projects" subtitle="Each project is one Android app or website under test."
        actions={<Button variant="primary" icon={<FolderPlus size={15} />} onClick={() => setEditing('new')}>New project</Button>} />
      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        {projects.loading && !projects.data && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>
        )}
        {projects.data && list.length === 0 && (
          <EmptyState icon={<LogoMark size={26} />} title="Create your first project"
            body="Point MobPilot at an Android app package or a website URL. Upload your SOW or requirements, and the agent plans, explores, writes test cases and generates Appium or Playwright scripts."
            action={<Button variant="primary" icon={<FolderPlus size={15} />} onClick={() => setEditing('new')}>New project</Button>} />
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
          {list.map((p) => <ProjectCard key={p.id} p={p} onOpen={() => go('studio', { projectId: p.id })} onEdit={() => setEditing(p)} onDocs={() => setDocsFor(p)} onDelete={() => void remove(p)} />)}
        </div>
      </div>

      <Dialog open={!!editing} onClose={() => setEditing(null)} width={620}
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

      <Dialog open={!!docsFor} onClose={() => setDocsFor(null)} width={640} title={`Documents — ${docsFor?.name ?? ''}`}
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
    <Card className="group relative flex cursor-default flex-col p-4 transition-colors hover:border-line-strong" onClick={onOpen}>
      <div className="flex items-start gap-3">
        <span className={cx('flex h-10 w-10 items-center justify-center rounded-xl', p.platform === 'web' ? 'bg-info-soft text-info' : 'bg-success-soft text-success')}>
          {p.platform === 'web' ? <Globe size={19} /> : <Smartphone size={19} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold">{p.name}</div>
          <div className="truncate font-mono text-[12px] text-fg-3">{p.platform === 'web' ? p.startUrl : `${p.appPackage ?? ''}${webCount(p)}`}</div>
        </div>
        <div className="relative" onClick={(e) => e.stopPropagation()}>
          <IconButton label="Project actions" size="sm" onClick={() => setMenu(!menu)}><MoreHorizontal size={15} /></IconButton>
          {menu && (
            <div className="absolute right-0 z-20 mt-1 w-40 rounded-lg border border-line-strong bg-surface-2 p-1 shadow-pop animate-pop-in" onMouseLeave={() => setMenu(false)}>
              {[['Edit', <Pencil key="e" size={13} />, onEdit], ['Documents', <FileText key="d" size={13} />, onDocs], ['Delete', <Trash2 key="x" size={13} />, onDelete]].map(([l, i, fn]) => (
                <button key={l as string} type="button" onClick={() => { setMenu(false); (fn as () => void)(); }}
                  className={cx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] hover:bg-surface-4', l === 'Delete' && 'text-danger')}>{i as React.ReactNode}{l as string}</button>
              ))}
            </div>
          )}
        </div>
      </div>
      {p.description && <p className="mt-3 line-clamp-2 text-[12.5px] text-fg-2">{p.description}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        <Badge>{p.env}</Badge>
        <Badge>{s?.testCases ?? 0} cases</Badge>
        {!!s?.docs && <Badge tone="info">{s.docs} docs</Badge>}
        {!!s?.openBugs && <Badge tone="warning">{s.openBugs} bugs</Badge>}
        {s?.lastRun && <Badge tone={s.lastRun.status === 'passed' ? 'success' : s.lastRun.status === 'running' ? 'accent' : 'danger'} dot>last run {s.lastRun.status}</Badge>}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-success transition-all" style={{ width: `${pct}%` }} /></div>
        <span className="text-[11.5px] text-fg-3">{pct}% passing · {timeAgo(p.updatedAt)}</span>
      </div>
    </Card>
  );
}
