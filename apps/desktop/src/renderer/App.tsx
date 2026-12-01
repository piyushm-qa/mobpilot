import { isInsightsReview } from '@mobpilot/shared';
import { useEffect, type ReactNode } from 'react';
import { Bug, Lightbulb, ChevronsUpDown, ShieldCheck, FileCode2, FolderKanban, History, ListChecks, Settings, Smartphone, Sparkles, Globe, Plus } from 'lucide-react';
import { LogoMark } from './brand/Logo';
import { useApp, type View } from './store/app';
import { useDoctor, useProject, useProjects, useServerEvents, useSettings, useSummary } from './lib/data';
import { ConfirmHost, Spinner, ToastHost, Kbd } from './ui';
import { cx } from './lib/format';
import { SetupWizard } from './features/setup/SetupWizard';
import { ProjectsView, webCount } from './features/projects/ProjectsView';
import { InsightsView } from './features/insights/InsightsView';
import { StudioView } from './features/studio/StudioView';
import { BuildAuditView } from './features/audit/BuildAuditView';
import { TestCasesView } from './features/qa/TestCasesView';
import { BugsView } from './features/qa/BugsView';
import { ScriptsView } from './features/qa/ScriptsView';
import { RunsView } from './features/runs/RunsView';
import { DevicesView } from './features/devices/DevicesView';
import { SettingsView } from './features/settings/SettingsView';
import { CommandPalette, useCommandPalette } from './features/CommandPalette';
import { useServiceHealth } from './lib/health';

const PROJECT_NAV: { view: View; label: string; icon: ReactNode }[] = [
  { view: 'studio', label: 'Studio', icon: <Sparkles size={18} /> },
  { view: 'audit', label: 'Build audit', icon: <ShieldCheck size={18} /> },
  { view: 'testcases', label: 'Test cases', icon: <ListChecks size={18} /> },
  { view: 'bugs', label: 'Bugs', icon: <Bug size={18} /> },
  { view: 'scripts', label: 'Scripts', icon: <FileCode2 size={18} /> },
  { view: 'runs', label: 'Runs', icon: <History size={18} /> },
];

export function App() {
  const bridgeError = window.mobpilot?.serverError;
  const settings = useSettings();
  const setupOpen = useApp((s) => s.setupOpen);
  const openSetup = useApp((s) => s.openSetup);
  const health = useServiceHealth();
  useServerEvents();

  useEffect(() => {
    if (settings.data && !settings.data.onboardingDone) openSetup(true);
  }, [settings.data, openSetup]);

  if (bridgeError) return <Fatal title="MobPilot service failed to start" body={bridgeError} />;
  if (!settings.data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-[13px] text-fg-3">
        <Spinner size={22} />
        {settings.error ? 'Connecting to the MobPilot service…' : 'Starting MobPilot…'}
      </div>
    );
  }

  return (
    <>
      {!health.online && <ReconnectBanner />}
      {setupOpen ? <SetupWizard /> : <Shell />}
      <ConfirmHost />
      <ToastHost />
    </>
  );
}

function Shell() {
  const { view, projectId, go } = useApp();
  const project = useProject(projectId);
  const projects = useProjects();
  const palette = useCommandPalette();

  // A remembered project that was deleted elsewhere → back to the list.
  useEffect(() => {
    if (projectId && project.error) useApp.getState().setProject(null);
  }, [projectId, project.error]);

  const needsProject = PROJECT_NAV.some((n) => n.view === view);
  const active = needsProject && !projectId ? 'projects' : view;

  return (
    <div className="flex h-full">
      <NavRail active={active} hasProject={!!projectId} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onPalette={() => palette.setOpen(true)} />
        <main className="min-h-0 flex-1 overflow-hidden bg-bg">
          {active === 'projects' && <ProjectsView />}
          {active === 'insights' && <InsightsView />}
          {active === 'devices' && <DevicesView />}
          {active === 'settings' && <SettingsView />}
          {projectId && project.data && (
            <>
              {active === 'studio' && <StudioView project={project.data} />}
              {active === 'audit' && <BuildAuditView project={project.data} />}
              {active === 'testcases' && <TestCasesView project={project.data} />}
              {active === 'bugs' && <BugsView project={project.data} />}
              {active === 'scripts' && <ScriptsView project={project.data} />}
              {active === 'runs' && <RunsView project={project.data} />}
            </>
          )}
          {needsProject && projectId && !project.data && <div className="flex h-full items-center justify-center"><Spinner /></div>}
        </main>
      </div>
      <CommandPalette state={palette} projects={(projects.data ?? []).filter((p) => !isInsightsReview(p))} onGo={go} />
    </div>
  );
}

function NavRail({ active, hasProject }: { active: View; hasProject: boolean }) {
  const go = useApp((s) => s.go);
  const doctor = useDoctor();
  const problems = (doctor.data ?? []).filter((c) => c.required && c.status === 'error').length;
  const item = (view: View, label: string, icon: ReactNode, badge?: number, disabled?: boolean) => (
    <button key={view} type="button" title={label} aria-label={label} disabled={disabled} onClick={() => go(view)}
      className={cx('group relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors disabled:opacity-30',
        active === view ? 'bg-accent-soft text-accent' : 'text-fg-3 hover:bg-surface-3 hover:text-fg')}>
      {active === view && <span className="absolute top-2 -left-2.5 h-6 w-1 rounded-r bg-accent" />}
      {icon}
      {!!badge && <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-danger ring-2 ring-surface-1" />}
      <span className="pointer-events-none absolute left-12 z-40 hidden rounded-md border border-line bg-surface-3 px-2 py-1 text-[12px] whitespace-nowrap text-fg shadow-pop group-hover:block">{label}</span>
    </button>
  );
  return (
    <nav className="flex w-[60px] shrink-0 flex-col items-center gap-1 border-r border-line bg-surface-1 py-3">
      <button type="button" onClick={() => go('projects')} className="mb-3" title="MobPilot"><LogoMark size={30} /></button>
      {item('projects', 'Projects', <FolderKanban size={18} />)}
      {item('insights', 'Product insights', <Lightbulb size={18} />)}
      <div className="my-1.5 h-px w-6 bg-line" />
      {PROJECT_NAV.map((n) => item(n.view, n.label, n.icon, undefined, !hasProject))}
      <div className="flex-1" />
      {item('devices', 'Devices', <Smartphone size={18} />)}
      {item('settings', 'Settings', <Settings size={18} />, problems)}
    </nav>
  );
}

function TopBar({ onPalette }: { onPalette: () => void }) {
  const { projectId, go } = useApp();
  const project = useProject(projectId);
  const summary = useSummary(projectId);
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-surface-1 px-4">
      {project.data ? (
        <button type="button" onClick={onPalette} className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 hover:bg-surface-3">
          <span className={cx('flex h-6 w-6 items-center justify-center rounded-md', project.data.platform === 'web' ? 'bg-info-soft text-info' : 'bg-success-soft text-success')}>
            {project.data.platform === 'web' ? <Globe size={14} /> : <Smartphone size={14} />}
          </span>
          <span className="truncate text-[13px] font-semibold">{project.data.name}</span>
          <span className="truncate text-[12px] text-fg-3">{project.data.platform === 'web' ? project.data.startUrl : `${project.data.appPackage ?? ''}${webCount(project.data)}`}</span>
          <ChevronsUpDown size={13} className="text-fg-3" />
        </button>
      ) : (
        <span className="px-2 text-[13px] font-semibold">MobPilot</span>
      )}
      {summary.data && (
        <div className="hidden items-center gap-3 text-[12px] text-fg-3 lg:flex">
          <span>{summary.data.testCases} cases</span>
          <span className="text-success">{summary.data.passed} passed</span>
          {summary.data.failed > 0 && <span className="text-danger">{summary.data.failed} failed</span>}
          {summary.data.openBugs > 0 && <span className="text-warning">{summary.data.openBugs} open bugs</span>}
        </div>
      )}
      <div className="flex-1" />
      <button type="button" onClick={onPalette} className="flex h-7 items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 text-[12px] text-fg-3 hover:border-line-strong">
        Search & jump <Kbd>Ctrl</Kbd><Kbd>K</Kbd>
      </button>
      <button type="button" onClick={() => go('projects')} className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12px] text-fg-2 hover:bg-surface-3"><Plus size={14} />Project</button>
    </header>
  );
}

function ReconnectBanner() {
  return (
    <div className="fixed inset-x-0 top-0 z-[70] flex justify-center p-2 animate-fade-in">
      <div className="flex items-center gap-2.5 rounded-xl border border-warning/40 bg-surface-2 px-4 py-2 text-[12.5px] shadow-pop">
        <Spinner size={14} className="text-warning" />
        <span><b className="font-semibold">Reconnecting to the MobPilot service…</b> <span className="text-fg-3">Your work is saved. This resolves on its own; if it doesn't, restart MobPilot.</span></span>
      </div>
    </div>
  );
}

function Fatal({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-lg rounded-2xl border border-line bg-surface-1 p-8 text-center">
        <div className="mx-auto mb-4 w-fit"><LogoMark size={48} /></div>
        <h1 className="text-[16px] font-semibold">{title}</h1>
        <pre className="mt-3 max-h-60 overflow-auto rounded-lg bg-surface-2 p-3 text-left font-mono text-[12px] whitespace-pre-wrap text-fg-2">{body}</pre>
        <p className="mt-3 text-[12.5px] text-fg-3">Restart MobPilot. If it keeps happening, another app may be holding port 8686.</p>
      </div>
    </div>
  );
}
