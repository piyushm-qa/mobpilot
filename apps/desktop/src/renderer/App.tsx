import { isInsightsReview } from '@mobpilot/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Bug, ChevronRight, ChevronsUpDown, FileCode2, FolderKanban, Globe, History, Lightbulb, ListChecks, PanelLeftClose, PanelLeftOpen, Search, Settings, ShieldCheck, Smartphone, Sparkles } from 'lucide-react';
import { LogoLockup, LogoMark } from './brand/Logo';
import { BrandLoader } from './brand/Loader';
import { useApp, type View } from './store/app';
import { useDoctor, useOrchestrator, useProject, useProjects, useServerEvents, useSettings, useSummary } from './lib/data';
import { Badge, ConfirmHost, Kbd, Spinner, ToastHost, invalidateAll } from './ui';
import { cx, plural } from './lib/format';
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
import { AccessContext, initials, useAccess, useAccessView, viewOpen } from './lib/access';
import { AccessScreen } from './features/access/AccessScreen';
import { RequiredUpdate, UpdateRow, useUpdateOutcome } from './features/updates/Updates';
import { useUpdates } from './lib/updates';

const PROJECT_NAV: { view: View; label: string; icon: ReactNode }[] = [
  { view: 'studio', label: 'Studio', icon: <Sparkles size={20} /> },
  { view: 'audit', label: 'Build audit', icon: <ShieldCheck size={20} /> },
  { view: 'testcases', label: 'Test cases', icon: <ListChecks size={20} /> },
  { view: 'bugs', label: 'Bugs', icon: <Bug size={20} /> },
  { view: 'scripts', label: 'Scripts', icon: <FileCode2 size={20} /> },
  { view: 'runs', label: 'Runs', icon: <History size={20} /> },
];

const VIEW_LABEL: Record<View, string> = {
  projects: 'Projects', insights: 'Product insights', devices: 'Devices', settings: 'Settings',
  studio: 'Studio', audit: 'Build audit', testcases: 'Test cases', bugs: 'Bugs', scripts: 'Scripts', runs: 'Runs',
};

/**
 * Signing in comes first: until MobPilot is open, only the access screens show and nothing calls the local API.
 * The app is keyed by the person, and the cached data goes when they sign out.
 */
export function App() {
  const view = useAccess();
  const updates = useUpdates();
  const open = viewOpen(view);
  const person = view.state.kind === 'signed_in' || view.state.kind === 'locked' ? view.state.account.userId : 'local';
  const wasOpen = useRef(open);
  useEffect(() => {
    // Closed: the app has unmounted, so this drops everything it had loaded.
    if (wasOpen.current && !open) invalidateAll();
    wasOpen.current = open;
  }, [open]);
  useUpdateOutcome(updates);
  if (!open) {
    return (
      <>
        <AccessScreen view={view} updates={updates} />
        <ConfirmHost />
        <ToastHost />
      </>
    );
  }
  // A required update blocks MobPilot until it is installed; running work goes on until then.
  if (updates?.offer?.required && updates.status !== 'idle') {
    return (
      <>
        <RequiredUpdate view={updates} />
        <ConfirmHost />
        <ToastHost />
      </>
    );
  }
  return (
    <AccessContext.Provider value={view}>
      {view.graceUntil !== undefined && <GraceBanner until={view.graceUntil} />}
      <Workspace key={person} />
    </AccessContext.Provider>
  );
}

function Workspace() {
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
      <div className="flex h-full items-center justify-center">
        <BrandLoader size={88} label={settings.error ? 'Connecting to the MobPilot service…' : 'Starting MobPilot…'} />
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
      <Sidebar active={active} onPalette={() => palette.setOpen(true)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar active={active} onPalette={() => palette.setOpen(true)} />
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
          {needsProject && projectId && !project.data && <div className="flex h-full items-center justify-center"><BrandLoader size={64} label="Opening project…" /></div>}
        </main>
      </div>
      <CommandPalette state={palette} projects={(projects.data ?? []).filter((p) => !isInsightsReview(p))} onGo={go} />
    </div>
  );
}

const SIDEBAR_KEY = 'mobpilot.sidebar';

/**
 * The design system's sidebar: lockup, WORKSPACE / PROJECT / SETTINGS sections, 40px items with an
 * icon, a label and a count. It collapses to a 64px icon rail (remembered), where each item shows
 * its label as a tooltip. The project pages only appear once a project is open.
 */
function Sidebar({ active, onPalette }: { active: View; onPalette: () => void }) {
  const { projectId, go } = useApp();
  const project = useProject(projectId);
  const summary = useSummary(projectId);
  const doctor = useDoctor();
  const problems = (doctor.data ?? []).filter((c) => c.required && c.status === 'error').length;
  // An agent that needs the user or has a problem (Settings → Orchestrator). Agent events refresh it at once.
  const agents = useOrchestrator('attention', 60_000).data?.counts;
  const agentAlert = !!agents && agents.waiting + agents.problems > 0;
  const updates = useUpdates();
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(SIDEBAR_KEY) === 'collapsed'; } catch { return false; } });
  const toggle = () => setCollapsed((c) => { try { localStorage.setItem(SIDEBAR_KEY, c ? 'open' : 'collapsed'); } catch { /* private mode */ } return !c; });

  const item = (view: View, label: string, icon: ReactNode, opts: { count?: number; alert?: boolean } = {}) => {
    const on = active === view;
    return (
      <button key={view} type="button" aria-label={label} aria-current={on ? 'page' : undefined} onClick={() => go(view)}
        className={cx('group relative flex h-10 shrink-0 items-center gap-3 rounded-control text-body-s font-semibold transition-colors',
          collapsed ? 'w-10 justify-center' : 'w-full px-3',
          on ? 'bg-accent-soft text-accent-text' : 'text-fg-2 hover:bg-surface-3 hover:text-fg')}>
        <span className="flex shrink-0">{icon}</span>
        {!collapsed && <span className="min-w-0 flex-1 truncate text-left">{label}</span>}
        {!collapsed && !!opts.count && (
          <span className={cx('rounded-full px-2 text-caption font-bold tabular-nums', on ? 'bg-surface-1 text-accent-text' : 'bg-neutral-soft text-fg-2')}>{opts.count}</span>
        )}
        {opts.alert && <span aria-hidden="true" className={cx('h-2 w-2 rounded-full bg-danger-solid ring-2 ring-surface-1', collapsed && 'absolute top-1.5 right-1.5')} />}
        {collapsed && <Tip>{label}{opts.alert && <span className="mt-0.5 block font-medium opacity-80">Setup needs attention</span>}</Tip>}
      </button>
    );
  };
  const section = (label: string) => collapsed
    ? <div className="mx-auto my-2 h-px w-6 bg-line" />
    : <div className="mp-overline px-3 pt-6 pb-2">{label}</div>;

  return (
    <nav aria-label="Main" className={cx('relative z-30 flex shrink-0 flex-col border-r border-line bg-surface-1 pb-3', collapsed ? 'w-16 items-center px-3' : 'w-64 px-4')}>
      <div className={cx('flex h-16 shrink-0 items-center', collapsed ? 'justify-center' : 'px-2')}>
        <button type="button" onClick={() => go('projects')} aria-label="MobPilot: all projects" className="rounded-control">
          {collapsed ? <LogoMark size={30} /> : <LogoLockup height={28} />}
        </button>
      </div>
      {/* Collapsed, the icons fit at the minimum window height; a scroll box here would clip the tooltips. */}
      <div className={cx('flex min-h-0 flex-1 flex-col gap-1', collapsed ? 'items-center' : 'overflow-y-auto')}>
        {section('Workspace')}
        {item('projects', 'Projects', <FolderKanban size={20} />)}
        {item('devices', 'Devices', <Smartphone size={20} />)}
        {item('insights', 'Product insights', <Lightbulb size={20} />)}
        {section('Project')}
        {project.data ? (
          <>
            <button type="button" onClick={onPalette} aria-label={`Project: ${project.data.name}. Switch project`}
              className={cx('group relative mb-1 flex shrink-0 items-center gap-3 rounded-control border border-line text-left transition-colors hover:border-line-strong',
                collapsed ? 'h-10 w-10 justify-center' : 'h-12 w-full px-2.5')}>
              <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-tag', project.data.platform === 'web' ? 'bg-info-soft text-info' : 'bg-success-soft text-success')}>
                {project.data.platform === 'web' ? <Globe size={16} /> : <Smartphone size={16} />}
              </span>
              {!collapsed && (
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-label font-bold">{project.data.name}</span>
                  <span title={project.data.platform === 'web' ? project.data.startUrl : project.data.appPackage ?? undefined} className="block truncate font-mono text-[11px] text-fg-3">{project.data.platform === 'web' ? project.data.startUrl : `${project.data.appPackage ?? ''}${webCount(project.data)}`}</span>
                </span>
              )}
              {!collapsed && <ChevronsUpDown size={16} className="shrink-0 text-fg-3" />}
              {collapsed && <Tip>{project.data.name}<span className="mt-0.5 block font-medium opacity-80">Switch project</span></Tip>}
            </button>
            {PROJECT_NAV.map((n) => item(n.view, n.label, n.icon, { count: n.view === 'bugs' ? summary.data?.openBugs : n.view === 'testcases' ? summary.data?.testCases : undefined }))}
          </>
        ) : !collapsed ? (
          <p className="px-3 pb-1 text-caption text-fg-3">Open a project to see its studio, test cases, bugs, scripts and runs.</p>
        ) : null}
        {section('Settings')}
        {item('settings', 'Settings', <Settings size={20} />, { alert: problems > 0 || agentAlert })}
      </div>
      <button type="button" onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}
        className={cx('group relative mt-2 flex h-10 shrink-0 items-center gap-3 rounded-control text-body-s font-semibold text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg',
          collapsed ? 'w-10 justify-center' : 'w-full px-3')}>
        {collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
        {!collapsed && 'Collapse'}
        {collapsed && <Tip>Expand sidebar</Tip>}
      </button>
      <UpdateRow view={updates} collapsed={collapsed} tip={(c) => <Tip>{c}</Tip>} />
      <AccountRow collapsed={collapsed} />
    </nav>
  );
}

/** Who is signed in, at the foot of the sidebar; it opens Settings → Your account. Builds without sign-in show nothing. */
function AccountRow({ collapsed }: { collapsed: boolean }) {
  const go = useApp((s) => s.go);
  const view = useAccessView();
  const state = view?.state;
  if (!state || (state.kind !== 'signed_in' && state.kind !== 'locked')) return null;
  const { name, email } = state.account;
  const online = state.kind === 'signed_in' && state.online;
  const status = online ? 'Connected' : 'Offline';
  return (
    <button type="button" onClick={() => go('settings', { settingsSection: 'account' })} aria-label={`${name || email}, ${status.toLowerCase()}. Your account`}
      className={cx('group relative mt-1 flex shrink-0 items-center gap-3 rounded-control border-t border-line pt-3 text-left transition-colors hover:text-fg',
        collapsed ? 'w-10 justify-center' : 'w-full px-2')}>
      <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-caption font-bold text-accent-text">
        {initials(name, email)}
        <span aria-hidden="true" className={cx('absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface-1', online ? 'bg-success-solid' : 'bg-warning-solid')} />
      </span>
      {!collapsed && (
        <span className="min-w-0 flex-1">
          <span title={name || email} className="block truncate text-label font-bold text-fg">{name || email}</span>
          <span className="block text-caption text-fg-3">{status}</span>
        </span>
      )}
      {collapsed && <Tip>{name || email}<span className="mt-0.5 block font-medium opacity-80">{status}</span></Tip>}
    </button>
  );
}

/** Tooltip for the collapsed rail: Midnight Ink, to the right of its button, above the page. */
function Tip({ children }: { children: ReactNode }) {
  return (
    <span role="tooltip" className="pointer-events-none absolute top-1/2 left-[calc(100%+12px)] z-40 hidden -translate-y-1/2 rounded-tag bg-surface-inverse px-3 py-2 text-left text-caption font-bold whitespace-nowrap text-fg-inverse shadow-pop group-hover:block group-focus-visible:block">
      <span aria-hidden="true" className="absolute top-1/2 -left-1 h-2 w-2 -translate-y-1/2 rotate-45 rounded-[1px] bg-surface-inverse" />
      {children}
    </span>
  );
}

/** Pages that show their own title, so the top bar does not repeat it. Studio has none. */
const OWN_TITLE = new Set<View>(['projects', 'devices', 'insights', 'settings', 'audit', 'testcases', 'bugs', 'scripts', 'runs']);

/** The project switcher (and the page name where the page has no title), the project's summary, and search. */
function TopBar({ active, onPalette }: { active: View; onPalette: () => void }) {
  const { projectId } = useApp();
  const project = useProject(projectId);
  const inProject = PROJECT_NAV.some((n) => n.view === active) && !!project.data;
  const summary = useSummary(inProject ? projectId : null);
  // The page name is shown once: pages with their own title (PageHeader) leave it out of the top bar.
  const showPage = !OWN_TITLE.has(active);
  return (
    <header className="flex h-16 shrink-0 items-center gap-4 border-b border-line bg-surface-1 px-8">
      {(inProject || showPage) && (
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-body-s">
          {inProject && (
            <button type="button" onClick={onPalette} title="Switch project"
              className="flex min-w-0 items-center gap-1.5 rounded-tag font-bold text-fg hover:text-accent-text">
              <span className="truncate">{project.data!.name}</span>
              <ChevronsUpDown size={15} aria-hidden="true" className="shrink-0 text-fg-3" />
            </button>
          )}
          {inProject && showPage && <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-fg-3" />}
          {showPage && <span aria-current="page" className="shrink-0 font-bold text-fg">{VIEW_LABEL[active]}</span>}
        </nav>
      )}
      {inProject && summary.data && (
        <div className="hidden items-center gap-1.5 xl:flex">
          <Badge>{plural(summary.data.testCases, 'case')}</Badge>
          <Badge tone="success" dot>{summary.data.passed} passed</Badge>
          {summary.data.failed > 0 && <Badge tone="danger" dot>{summary.data.failed} failed</Badge>}
          {summary.data.openBugs > 0 && <Badge tone="warning" dot>{plural(summary.data.openBugs, 'open bug')}</Badge>}
        </div>
      )}
      <div className="flex-1" />
      <button type="button" onClick={onPalette} aria-label="Search projects and pages (Ctrl+K)"
        className="flex h-10 w-[300px] min-w-0 items-center gap-2.5 rounded-control border border-line-strong bg-surface-1 px-3 text-body-s font-medium text-fg-3 transition-colors hover:border-fg-3">
        <Search size={16} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">Search projects and pages</span>
        <Kbd>Ctrl K</Kbd>
      </button>
    </header>
  );
}

/** Offline too long while work runs: it may finish, then MobPilot locks. */
function GraceBanner({ until }: { until: number }) {
  const time = new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="fixed inset-x-0 bottom-0 z-[70] flex justify-center p-3 animate-fade-in">
      <div role="status" className="flex max-w-3xl items-start gap-2.5 rounded-tile border border-line bg-surface-1 px-4 py-3 text-body-s shadow-pop">
        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-warning-solid" aria-hidden="true" />
        <span><b className="font-bold">MobPilot can't reach the MobPilot server.</b> <span className="text-fg-2">The work running now may finish, then MobPilot locks, by {time} at the latest. Connect this computer to the internet to carry on.</span></span>
      </div>
    </div>
  );
}

function ReconnectBanner() {
  return (
    <div className="fixed inset-x-0 top-0 z-[70] flex justify-center p-2 animate-fade-in">
      <div className="flex items-center gap-2.5 rounded-tile border border-line bg-surface-1 px-4 py-2.5 text-body-s shadow-pop">
        <Spinner size={16} className="text-warning" />
        <span><b className="font-bold">Reconnecting to the MobPilot service…</b> <span className="text-fg-2">Your work is saved. This resolves on its own; if it doesn't, restart MobPilot.</span></span>
      </div>
    </div>
  );
}

function Fatal({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-lg rounded-card border border-line bg-surface-1 p-8 text-center shadow-card">
        <div className="mx-auto mb-4 w-fit"><LogoMark size={48} /></div>
        <h1 className="text-h4 font-bold">{title}</h1>
        <pre className="mt-3 max-h-60 overflow-auto rounded-control bg-surface-2 p-3 text-left font-mono text-code whitespace-pre-wrap text-fg-2">{body}</pre>
        <p className="mt-3 text-body-s text-fg-2">Restart MobPilot. If it keeps happening, another app may be holding port 8686.</p>
      </div>
    </div>
  );
}
