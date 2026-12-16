import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  ArrowDown, ArrowRightLeft, ArrowUp, Bot, Brain, Bug, BugPlay, Camera, Check, CheckCircle2, ChevronRight, Circle, CircleSlash, ClipboardList, Code2, Compass, FileText, Hand, Keyboard, ListChecks,
  Gauge, ListRestart, Loader2, MessageSquare, MousePointerClick, Play, Plus, ScanSearch, Smartphone, Sparkles, Square, Trash2, Wand2, XCircle, Globe, HelpCircle, ShieldCheck, Users,
} from 'lucide-react';
import {
  APP_SURFACE, BUG_ACTIONS, BUG_RETEST_LABEL, COMMON_BUG, DEFAULT_DEPTH, LIMITS, agentModelLabel, appIdFor, canTestOnWeb, orchestratorSettings, projectUrlName, projectUrls, sessionSurfaceKey, surfaceName, teamSurfaces, totalTokens,
  type AgentHarness, type AgentQuestion, type BugRetestResult, type Handoff, type PassView, type Project, type QuestionAnswer, type Session, type SessionMode, type SessionStatus, type TestDepth, type ToolImage,
} from '@mobpilot/shared';
import { apiUrl, del, get, post } from '../../lib/api';
import { keys, useBugs, useDevicePlatform, useDocs, useProject, useScripts, useSessions, useSettings, useTestCases, type SessionRow } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { clockTime, cx, duration, plural, timeAgo, tokenBreakdown, tokenCount, usd } from '../../lib/format';
import { useApp } from '../../store/app';
import { Badge, Button, Dialog, EmptyState, FieldError, IconButton, StatusDot, Switch, Textarea, confirmDialog, toast, type Tone } from '../../ui';
import { BrandLoader } from '../../brand/Loader';
import { Markdown } from '../../ui/Markdown';
import { DocsPanel } from '../projects/DocsPanel';
import { DepthField } from '../qa/DepthField';
import { EvidenceStrip, HighlightedShot, ShotLightbox, bugRegions } from '../qa/Evidence';
import { RETEST_TONE, StartError, refreshPasses } from '../qa/Retest';
import { isNotPending } from './answer';
import { CasesCard } from './CasesCard';
import { Composer, SESSION_STATUS_LABEL as STATUS_LABEL, SESSION_STATUS_TONE as STATUS_TONE } from './Composer';
import { EVERYTHING, PassStrip, RegressionScope, regressionPlan, type RegressionChoice } from './Regression';
import { AgentModelPicker, CarryOnMenu, SessionModelPicker } from './ModelPicker';
import { useSession, type HelperView, type Item, type SessionUsage } from './useSession';
import { useFollowBottom } from './useFollowBottom';
import { accountNote } from './accountNote';
import { compactedNote, handoverNote } from './handoverNote';
import { useStudio } from './state';


/** Which session the panel shows. Studio uses the app-wide one; a page hosting its own Studio (a review) passes its own. */
export interface SessionChoice { id: string | null; set: (id: string | null) => void }

export function AgentPanel({ project, session }: { project: Project; session?: SessionChoice }) {
  const app = useApp();
  const sessionId = session ? session.id : app.sessionId;
  const setSession = session ? session.set : app.setSession;
  const sessions = useSessions(project.id);
  const [creating, setCreating] = useState(false);
  const showNew = creating || !sessionId;
  // The session reopened from last time was deleted since: the new-session form instead of an error.
  const restored = session ? null : app.restoredSessionId;
  useEffect(() => {
    if (!restored || app.sessionId !== restored || !sessions.data) return;
    if (!sessions.data.some((s) => s.id === restored)) app.setSession(null);
  }, [restored, app.sessionId, sessions.data]);

  return (
    <div className="grid h-full min-h-0 grid-cols-[220px_1fr]">
      <SessionList project={project} sessions={sessions.data ?? []} loading={sessions.loading} activeId={showNew ? null : sessionId}
        onNew={() => setCreating(true)} onPick={(id) => { setCreating(false); setSession(id); }} onCleared={() => setSession(null)} />
      <div className="min-h-0 min-w-0">
        {showNew
          ? <NewSession project={project} hasSessions={(sessions.data ?? []).length > 0} onCancel={sessionId ? () => setCreating(false) : undefined}
            onStarted={(id) => { setCreating(false); setSession(id); invalidate(keys.sessions(project.id)); }} />
          : <Conversation key={sessionId} project={project} sessionId={sessionId!} />}
      </div>
    </div>
  );
}

// ─── Session list ───────────────────────────────────────────────────────────

/** Where the tree's lines run, in px from a row's left edge: under a lead's dot, then across to its agents' dots. */
const TREE = { line: 21, dot: 34 } as const;

function SessionList({ project, sessions, loading, activeId, onNew, onPick, onCleared }: { project: Project; sessions: SessionRow[]; loading: boolean; activeId: string | null; onNew: () => void; onPick: (id: string) => void; onCleared: () => void }) {
  /** Team runs whose agents the user hid, by their lead. */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const tree = sessionTree(sessions);
  // Opening one of a hidden team's agents (from the Orchestrator, say) shows the team again.
  const activeLead = tree.find((b) => b.members.some((m) => m.id === activeId))?.session.id;
  useEffect(() => {
    if (activeLead) setHidden((h) => (h.has(activeLead) ? new Set([...h].filter((id) => id !== activeLead)) : h));
  }, [activeLead, activeId]);
  const toggle = (lead: string): void => setHidden((h) => (h.has(lead) ? new Set([...h].filter((id) => id !== lead)) : new Set([...h, lead])));
  const remove = async (s: SessionRow) => {
    if (!(await confirmDialog({ title: 'Delete this session?', body: 'The conversation is removed. Test cases, scripts and bugs it created are kept.', danger: true, confirmLabel: 'Delete' }))) return;
    await del(`/projects/${project.id}/sessions/${s.id}`).catch((e) => toast.error(e));
    if (activeId === s.id) onCleared();
    invalidate(keys.sessions(project.id));
  };
  return (
    <div className="flex min-h-0 flex-col border-r border-line bg-surface-1/60">
      <div className="p-2"><Button className="w-full" variant="primary" size="sm" icon={<Plus size={14} />} onClick={onNew}>New session</Button></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {loading && !sessions.length && <div className="flex justify-center py-6"><BrandLoader size={36} /></div>}
        <ul aria-label="Sessions">
          {tree.map(({ session: s, members }) => {
            const open = members.length > 0 && !hidden.has(s.id);
            const group = `agents-${s.id}`;
            return (
              <li key={s.id}>
                <SessionItem s={s} name={s.title} active={activeId === s.id} onPick={onPick} onRemove={(x) => void remove(x)}
                  team={members.length ? { open, group, count: members.length, toggle: () => toggle(s.id) } : undefined} />
                {members.length > 0 && (
                  <ul id={group} hidden={!open} aria-label={`Agents of ${s.title}`}>
                    {members.map((m, i) => (
                      <li key={m.id}>
                        <SessionItem s={m} name={m.surface ? `${surfaceName(project, sessionSurfaceKey(m.surface))} agent` : m.title}
                          active={activeId === m.id} onPick={onPick} onRemove={(x) => void remove(x)} under={{ last: i === members.length - 1 }} />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/**
 * One session in the list. A team run's lead (`team`) has the switch that shows or hides its agents; an agent
 * (`under`) hangs from its lead's line. An agent's name is short, so it wraps in full: a portal named after its URL
 * would otherwise lose the word "agent".
 */
function SessionItem({ s, name, active, team, under, onPick, onRemove }: {
  s: SessionRow; name: string; active: boolean;
  team?: { open: boolean; group: string; count: number; toggle: () => void };
  under?: { last: boolean };
  onPick: (id: string) => void; onRemove: (s: SessionRow) => void;
}) {
  const mode = MODES.find((m) => m.mode === s.mode)?.short ?? OTHER_MODES[s.mode];
  const switchLabel = team && (team.open ? 'Hide its agents' : `Show its ${plural(team.count, 'agent')}`);
  return (
    <div onClick={() => onPick(s.id)} title={s.title} style={under ? { paddingLeft: TREE.dot } : undefined}
      className={cx('group relative mb-0.5 flex cursor-default items-start rounded-control py-2 pr-2.5', active ? 'bg-surface-3' : 'hover:bg-surface-2')}>
      {under && <TreeLines last={under.last} />}
      {team?.open && <span aria-hidden="true" className="absolute w-px bg-line-strong" style={{ left: TREE.line, top: 23, bottom: -2 }} />}
      {!under && (
        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
          {team && (
            <button type="button" aria-expanded={team.open} aria-controls={team.group} aria-label={switchLabel} title={switchLabel}
              onClick={(e) => { e.stopPropagation(); team.toggle(); }} className="rounded-tag text-fg-3 hover:text-fg">
              <ChevronRight size={13} className={cx('transition-transform', team.open && 'rotate-90')} />
            </button>
          )}
        </span>
      )}
      <span className={cx('flex h-4 shrink-0 items-center', !under && 'ml-0.5')}><StatusDot tone={STATUS_TONE[s.status]} pulse={s.status === 'running' || s.status === 'waiting'} /></span>
      <div className="ml-2 min-w-0 flex-1">
        <div className={cx('text-label font-medium break-words', !under && 'line-clamp-2')}>{name}</div>
        <div className="text-caption text-fg-3">
          {s.role === 'lead' ? 'Team lead · ' : ''}{mode}{s.target === 'web' && !s.role ? ' · Web only' : ''}{team && !team.open ? ` · ${plural(team.count, 'agent')}` : ''} · {timeAgo(s.updatedAt)}
        </div>
      </div>
      <button type="button" aria-label="Delete this session" title="Delete" className="invisible mt-0.5 ml-2 text-fg-3 hover:text-danger group-hover:visible"
        onClick={(e) => { e.stopPropagation(); onRemove(s); }}><Trash2 size={13} /></button>
    </div>
  );
}

/** The line from a lead down to its agents: ├ for an agent with more below it, └ for the last one. */
function TreeLines({ last }: { last: boolean }) {
  const elbow = TREE.dot - TREE.line - 2;
  if (last) return <span aria-hidden="true" className="absolute rounded-bl-md border-b border-l border-line-strong" style={{ left: TREE.line, top: 0, height: 17, width: elbow }} />;
  return (
    <>
      <span aria-hidden="true" className="absolute w-px bg-line-strong" style={{ left: TREE.line, top: 0, bottom: -2 }} />
      <span aria-hidden="true" className="absolute h-px bg-line-strong" style={{ left: TREE.line, top: 16, width: elbow }} />
    </>
  );
}

/** A row of the session list: a session, with its team run's agents when it is the run's lead. */
export interface SessionBranch<T> { session: T; members: T[] }

/**
 * The session list as a tree: newest first, each team run's agents under its lead in the order they started. Agents
 * whose lead was deleted stand on their own, under their full title.
 */
export function sessionTree<T extends Pick<SessionRow, 'id' | 'parentId' | 'role' | 'createdAt'>>(sessions: T[]): SessionBranch<T>[] {
  const out: SessionBranch<T>[] = [];
  const done = new Set<string>();
  for (const s of sessions) {
    if (!s.parentId) { out.push({ session: s, members: [] }); continue; }
    if (done.has(s.parentId)) continue;
    done.add(s.parentId);
    const team = sessions.filter((x) => x.parentId === s.parentId);
    const lead = team.find((x) => x.role === 'lead');
    const members = team.filter((x) => x !== lead).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (lead) out.push({ session: lead, members });
    else out.push(...team.map((m) => ({ session: m, members: [] })));
  }
  return out;
}

// ─── New session ────────────────────────────────────────────────────────────

/** Sessions started from other pages (Test cases, Bugs), not offered in the new-session picker. */
const OTHER_MODES: Partial<Record<SessionMode, string>> = { testcases: 'Test cases', regenerate: 'Regenerate', cleanup: 'Clean-up', insights: 'Product insights', retest: 'Bug retest' };
/** The modes a team run can split by surface. */
const TEAM_MODES = new Set<SessionMode>(['kickoff', 'explore', 'generate', 'security', 'regression']);
/** The modes that write test cases: there the user chooses how many. */
const DEPTH_MODES = new Set<SessionMode>(['kickoff', 'explore']);
const MODES: { mode: SessionMode; title: string; short: string; body: string; icon: ReactNode }[] = [
  { mode: 'kickoff', title: 'Kickoff & test plan', short: 'Kickoff', icon: <ClipboardList size={17} />, body: 'Reads your documents, asks clarifying questions, shows you the test cases it wants to write, then writes and runs the ones you approve.' },
  { mode: 'explore', title: 'Explore & generate', short: 'Explore', icon: <Compass size={17} />, body: 'Explores the app, shows you the test cases it wants to write, then runs them, writes automation scripts and reports bugs.' },
  { mode: 'generate', title: 'Automate test cases', short: 'Automate', icon: <Code2 size={17} />, body: 'Turns existing test cases into Appium/Playwright scripts and runs them.' },
  { mode: 'regression', title: 'Regression testing', short: 'Regression', icon: <ListRestart size={17} />, body: 'Retests the open bugs, runs every automation script, then re-runs the test cases module by module, Critical first. Reports what broke.' },
  { mode: 'security', title: 'Security testing', short: 'Security', icon: <ShieldCheck size={17} />, body: 'Checks login, sessions, access between roles, data in screens and logs, input handling and the app build. Proof before every bug.' },
  { mode: 'chat', title: 'Ask the agent', short: 'Chat', icon: <MessageSquare size={17} />, body: 'Free-form: check one flow, reproduce a bug, write a specific script…' },
];

function NewSession({ project, hasSessions, onCancel, onStarted }: { project: Project; hasSessions: boolean; onCancel?: () => void; onStarted: (id: string) => void }) {
  const docs = useDocs(project.id);
  const cases = useTestCases(project.id);
  const deviceId = useApp((s) => s.deviceId);
  // The app on the selected device: the iOS bundle ID on an iPhone, the Android package otherwise.
  const devicePlatform = useDevicePlatform(deviceId);
  const appUnderTest = appIdFor(project, devicePlatform ?? 'android')
    ?? (devicePlatform === 'ios' ? 'the iPhone app (add its iOS bundle ID in the project settings)' : 'the app');
  const docCount = docs.data?.length ?? 0;
  const [mode, setMode] = useState<SessionMode>('kickoff');
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const [skipDocs, setSkipDocs] = useState(false);
  const [depth, setDepth] = useState<TestDepth>(DEFAULT_DEPTH);
  const depthBody = DEPTH_MODES.has(mode) ? { depth } : {};

  const needDevice = project.platform === 'android' && !deviceId;
  // Android project with web URLs: it can be tested on the web without a device.
  const webOk = canTestOnWeb(project);
  const setSurface = useStudio((st) => st.setSurface);
  const [busyWeb, setBusyWeb] = useState(false);
  const askDocs = mode === 'kickoff' && docs.data && docCount === 0 && !skipDocs;

  // Regression testing: what it covers (everything unless the user narrows it), and why a start was refused.
  const bugs = useBugs(project.id);
  const scripts = useScripts(project.id);
  const regression = mode === 'regression';
  const [choice, setChoice] = useState<RegressionChoice>(EVERYTHING);
  const plan = useMemo(() => regressionPlan(choice, cases.data ?? [], bugs.data ?? [], scripts.data ?? []), [choice, cases.data, bugs.data, scripts.data]);
  const nothingToRegress = (cases.data?.length ?? 0) === 0 && (scripts.data?.length ?? 0) === 0 && !(bugs.data ?? []).some((b) => b.status !== 'closed');
  const [startError, setStartError] = useState<unknown>(null);
  useEffect(() => setStartError(null), [mode]);

  // Team runs: one agent per portal (and the phone, when one is selected) at the same time, planned by a lead.
  const surfaces = teamSurfaces(project, deviceId);
  const splittable = TEAM_MODES.has(mode) && surfaces.length >= 2;
  const parallelDefault = orchestratorSettings(useSettings().data).parallelByDefault;
  const [parallelChoice, setParallel] = useState<boolean | null>(null);
  const parallel = splittable && (parallelChoice ?? parallelDefault);
  const [unpicked, setUnpicked] = useState<Set<string>>(() => new Set());
  const chosen = surfaces.filter((s) => !unpicked.has(s.key)).map((s) => s.key);
  const teamError = parallel && chosen.length < 2 ? 'Pick two or more surfaces, or switch parallel testing off.' : undefined;

  const goalError = mode === 'chat' && !goal.trim() ? 'Tell the agent what to do'
    : regression && goal.length > 4000 ? 'Too long: max 4,000 characters.'
      : goal.length > LIMITS.sessionGoal ? `Too long: max ${LIMITS.sessionGoal.toLocaleString()} characters. Upload long specs under Documents instead.` : undefined;
  const [tried, setTried] = useState(false);
  /** A regression pass, on the selected device or on the project's web URLs only. */
  const startRegression = async (web: boolean, team?: string[]) => {
    const set = web ? setBusyWeb : setBusy;
    set(true); setStartError(null);
    try {
      const where = project.platform !== 'android' ? {} : team ? { ...(team.includes(APP_SURFACE) ? { deviceId: deviceId ?? undefined } : { target: 'web' }) } : web ? { target: 'web' } : { deviceId: deviceId ?? undefined };
      const v = await post<PassView>(`/projects/${project.id}/regressions`, { ...plan.body, ...where, notes: goal.trim() || undefined, ...(team ? { team: { surfaces: team } } : {}) });
      refreshPasses(project.id);
      if (web) setSurface('web');
      onStarted(v.session.id);
    } catch (e) { setStartError(e); } finally { set(false); }
  };
  /** A team run: the lead starts now and starts one agent per chosen surface once the plan is set. */
  const startTeam = async () => {
    setTried(true);
    if (goalError || teamError || (regression && plan.error)) return;
    if (regression) return startRegression(!chosen.includes(APP_SURFACE), chosen);
    setBusy(true);
    try {
      const s = await post<{ id: string }>(`/projects/${project.id}/sessions`, { mode, goal, ...depthBody, ...(chosen.includes(APP_SURFACE) ? { deviceId: deviceId ?? undefined } : {}), team: { surfaces: chosen } });
      onStarted(s.id);
    } catch (e) { toast.error(e, 'Could not start the team run'); } finally { setBusy(false); }
  };
  const start = async () => {
    setTried(true);
    if (goalError || needDevice || (regression && plan.error)) return;
    if (regression) return startRegression(false);
    setBusy(true);
    try {
      const s = await post<{ id: string }>(`/projects/${project.id}/sessions`, { mode, goal, ...depthBody, deviceId: project.platform === 'android' ? deviceId ?? undefined : undefined });
      onStarted(s.id);
    } catch (e) { toast.error(e, 'Could not start the agent'); } finally { setBusy(false); }
  };
  /** Same session, on the project's web URLs only: no device needed. */
  const startWeb = async () => {
    setTried(true);
    if (goalError || (regression && plan.error)) return;
    if (regression) return startRegression(true);
    setBusyWeb(true);
    try {
      const s = await post<{ id: string }>(`/projects/${project.id}/sessions`, { mode, goal, ...depthBody, target: 'web' });
      setSurface('web');
      onStarted(s.id);
    } catch (e) { toast.error(e, 'Could not start the agent'); } finally { setBusyWeb(false); }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[720px] px-8 py-8 animate-fade-in">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-tile bg-accent-soft text-accent-text"><Sparkles size={20} /></div>
          <div className="flex-1">
            <h2 className="text-h4 font-bold tracking-[-0.01em]">{hasSessions ? 'Start a new session' : 'Start testing with the agent'}</h2>
            <p className="text-label text-fg-3">The agent works on {project.platform === 'web' ? project.startUrl : `${appUnderTest}${deviceId ? ` on ${deviceId}` : ''}${projectUrls(project).length ? ` and ${projectUrls(project).map((u) => projectUrlName(u).toLowerCase()).join(', ')}` : ''}`} and asks you whenever something is unclear.</p>
          </div>
          {onCancel && <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>}
        </div>

        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
          {MODES.map((m) => {
            const disabled = (m.mode === 'generate' && (cases.data?.length ?? 0) === 0) || (m.mode === 'regression' && nothingToRegress);
            return (
              <button key={m.mode} type="button" disabled={disabled} onClick={() => setMode(m.mode)}
                className={cx('rounded-tile border p-4 text-left transition-colors disabled:opacity-40',
                  mode === m.mode ? 'border-accent bg-accent-soft' : 'border-line bg-surface-1 hover:border-line-strong')}>
                <div className="flex items-start gap-2">
                  <span className={cx('mt-0.5 shrink-0', mode === m.mode ? 'text-accent-text' : 'text-fg-2')}>{m.icon}</span>
                  <span className="min-w-0 flex-1 text-body-s font-bold">{m.title}</span>
                  {m.mode === 'kickoff' && <Badge tone="accent" className="shrink-0">Recommended</Badge>}
                </div>
                <p className="mt-1.5 text-caption text-fg-3">{disabled ? (m.mode === 'regression' ? 'Needs test cases, scripts or open bugs first.' : 'Needs test cases first.') : m.body}</p>
              </button>
            );
          })}
        </div>
        {regression && <RegressionScope project={project} plan={plan} choice={choice} onChange={setChoice} showError={tried} />}

        {askDocs ? (
          <div className="mt-5 rounded-tile border border-warning/30 bg-warning-soft/40 p-4">
            <div className="mb-1 flex items-center gap-2 text-body-s font-semibold"><FileText size={15} className="text-warning" /> Do you have project documents?</div>
            <p className="mb-3 text-label text-fg-2">An SOW, PRD, user stories, specs or a test plan let the agent test what was actually agreed, not guess. Upload them now, or continue and the agent asks you about scope instead.</p>
            <DocsPanel projectId={project.id} compact />
            <div className="mt-3 flex justify-end"><Button size="sm" variant="ghost" onClick={() => setSkipDocs(true)}>Continue without documents</Button></div>
          </div>
        ) : (
          <>
            <div className="mt-5">
              <div className="mb-1.5 flex items-center gap-2 text-caption font-medium text-fg-2">
                Documents
                {docCount > 0 && (
                  <span className="flex items-center gap-1 font-normal text-fg-3">
                    <CheckCircle2 size={13} className="text-success" />
                    {mode === 'kickoff' ? `The agent reads ${docCount} document${docCount > 1 ? 's' : ''} before asking you questions.` : `The agent can read ${docCount} document${docCount > 1 ? 's' : ''}.`}
                  </span>
                )}
              </div>
              <DocsPanel projectId={project.id} compact />
            </div>
            {DEPTH_MODES.has(mode) && <DepthField small className="mt-5" value={depth} onChange={setDepth} />}
            <div className={cx('mt-5', tried && goalError && 'mp-invalid')}>
              <label className="mb-1.5 flex items-center gap-0.5 text-caption font-medium text-fg-2">{mode === 'chat' ? <>What should the agent do?<span className="text-danger">*</span></> : <>{regression ? 'Notes for the agent' : 'Focus'} <span className="ml-1 font-normal text-fg-3">(optional)</span></>}</label>
              <Textarea rows={3} value={goal} onChange={(e) => setGoal(e.target.value)}
 onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void (parallel ? startTeam() : start()); }}
 placeholder={mode === 'chat' ? 'e.g. Reproduce the crash when applying a coupon at checkout'
   : regression ? 'e.g. Build 2.3.1 fixes the login and checkout bugs. Test OTP is 123456.' : 'e.g. Only the login and sign-up modules. Test OTP is 123456.'} />
              {tried && goalError && <FieldError>{goalError}</FieldError>}
            </div>
            {regression && <div className="mt-3"><StartError project={project} error={startError} onCleared={() => setStartError(null)} /></div>}
            {splittable && (
              <div className="mt-5 rounded-tile border border-line bg-surface-1 p-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-body-s font-medium">Test portals in parallel</div>
                    <div className="text-caption text-fg-3">
                      {regression ? 'One agent per surface, each running its share of the pass at the same time.' : 'One agent per surface at the same time, plus a lead that plans the work and hands it out.'} They finish sooner and use more tokens. Follow them in Settings → Orchestrator.
                    </div>
                  </div>
                  <Switch label="Test portals in parallel" checked={parallel} onChange={setParallel} />
                </div>
                {parallel && (
                  // relative keeps the sr-only legend inside the panel instead of stretching the page below the window.
                  <fieldset className="relative mt-3 border-t border-line pt-3">
                    <legend className="sr-only">Surfaces in this run</legend>
                    <div className="grid gap-2 @lg:grid-cols-2">
                      {surfaces.map((x) => (
                        <label key={x.key} className="flex cursor-pointer items-start gap-2.5 rounded-control px-2 py-1.5 hover:bg-surface-2">
                          <input type="checkbox" className="mt-1 accent-[var(--accent)]" checked={!unpicked.has(x.key)}
                            onChange={(e) => setUnpicked((cur) => { const n = new Set(cur); if (e.target.checked) n.delete(x.key); else n.add(x.key); return n; })} />
                          <span className="min-w-0">
                            <span className="block text-label font-medium">{x.name}{x.kind === 'app' ? ` (${deviceId})` : ''}</span>
                            {x.url && <span className="block text-caption break-all text-fg-3">{x.url}</span>}
                          </span>
                        </label>
                      ))}
                    </div>
                    {tried && teamError && <FieldError>{teamError}</FieldError>}
                  </fieldset>
                )}
              </div>
            )}
            {needDevice && !parallel && (
              <div className="mt-3 flex items-center gap-2 text-label text-warning">
                <Smartphone size={14} className="shrink-0" />
                {webOk
                  ? 'No phone connected. Connect an Android phone or an iPhone to test the app, or test the web now.'
                  : 'No phone selected. Connect an Android phone or an iPhone, or start an emulator first.'}
              </div>
            )}
            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              {/* The model each agent of this run starts on: a team run's lead and its agents, else this kind of session's. */}
              <div className="mr-auto flex flex-wrap items-center gap-1">
                {parallel ? <>
                  {!regression && <AgentModelPicker agent="lead" up align="left" prefix="Lead" />}
                  <AgentModelPicker agent="member" up align="left" prefix="Agents" />
                </> : <AgentModelPicker agent={mode} up align="left" prefix="Model" />}
              </div>
              <span className="text-caption text-fg-3">Ctrl+Enter</span>
              {parallel ? (
                <Button variant="primary" size="lg" loading={busy || busyWeb} icon={<Play size={14} />} onClick={() => void startTeam()}>
                  Start team run
                </Button>
              ) : <>
              {webOk && (
                <Button variant={needDevice ? 'primary' : 'secondary'} size="lg" loading={busyWeb} disabled={busy} icon={<Globe size={14} />} onClick={() => void startWeb()}
 title={`Test ${projectUrls(project).map((u) => projectUrlName(u).toLowerCase()).join(', ')} in the browser, without a device`}>
                  Start testing on web
                </Button>
              )}
              <Button variant={needDevice && webOk ? 'secondary' : 'primary'} size="lg" loading={busy} disabled={needDevice || busyWeb} icon={<Play size={14} />} onClick={() => void start()}>
                {webOk ? 'Start on device' : 'Start session'}
              </Button>
              </>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Conversation ───────────────────────────────────────────────────────────

/** Rows of the conversation drawn at first, and how many more each "Show earlier" brings. */
const ROWS = 100;
/** The first drawn row moves down in steps, so rows don't leave the top one by one while the agent works. */
const ROWS_STEP = 25;

/** Rows with nothing to draw: they must not count towards the rows on screen. A reported bug has its own card. */
const isDrawn = (it: Item): boolean => it.t !== 'entity' && !(it.t === 'tool' && /^(mcp__mobpilot__)?report_bug$/.test(it.name) && !it.result?.isError);

/**
 * The part of a long conversation to draw: its latest rows. A day's testing is thousands of rows, and drawing
 * them all took most of a minute to open and kept the window busy. "Show earlier" brings the rest back; while the
 * person reads up there, the first row stays put.
 */
function useLatestRows(items: Item[], live: boolean, box: RefObject<HTMLElement | null>, follow: ReturnType<typeof useFollowBottom>) {
  const rows = useMemo(() => items.filter(isDrawn), [items]);
  const [from, setFrom] = useState<number | null>(null);
  const tail = Math.max(0, Math.ceil((rows.length - ROWS) / ROWS_STEP) * ROWS_STEP);
  const { away, hold } = follow;
  useEffect(() => setFrom((cur) => (away ? cur ?? tail : null)), [away]); // eslint-disable-line react-hooks/exhaustive-deps -- fixed where reading started
  // A question the agent still waits on is always drawn.
  const open = live ? rows.findIndex((it) => it.t === 'question' && !it.answer) : -1;
  const first = Math.min(from ?? tail, rows.length, open < 0 ? Infinity : open);

  // Rows added above push the rest down: keep the row being read where it is.
  const below = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && below.current !== null) el.scrollTop = el.scrollHeight - below.current;
    below.current = null;
  }, [first, box]);
  const showEarlier = (): void => {
    const el = box.current;
    if (el) below.current = el.scrollHeight - el.scrollTop;
    hold();
    setFrom(Math.max(0, first - ROWS));
  };
  return { rows: first ? rows.slice(first) : rows, hidden: first, showEarlier };
}

function Conversation({ project, sessionId }: { project: Project; sessionId: string }) {
  const s = useSession(project.id, sessionId);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const follow = useFollowBottom(scroller, content, !!s.session);
  const busy = s.status === 'running';
  const live = s.status === 'running' || s.status === 'waiting';
  const { rows, hidden, showEarlier } = useLatestRows(s.items, live, scroller, follow);
  // The stop that offers to carry on with another model: the last thing that happened, while nothing works.
  const stopKey = useMemo(() => (live ? undefined : latestStop(s.items)), [s.items, live]);

  const { pin } = follow;
  useEffect(() => { pin(); }, [pin, s.items.length, s.liveText, s.todos]);

  const stop = async () => { await post(`/projects/${project.id}/sessions/${sessionId}/stop`).catch((e) => toast.error(e)); };

  if (s.error) return <EmptyState icon={<XCircle size={20} />} title="Couldn't load this session" body={s.error} />;
  if (!s.session) return <div className="flex h-full items-center justify-center"><BrandLoader size={64} label="Loading session…" /></div>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2.5 border-b border-line px-4 py-2.5">
        <Bot size={16} className="text-accent" />
        <div className="min-w-0 flex-1 truncate text-body-s font-semibold">{s.session.title}</div>
        <SessionModelPicker projectId={project.id} session={s.session} running={s.model} />
        {s.usage && <SessionUsageLine usage={s.usage} harness={s.session.harness ?? 'claude'} />}
        {s.status && <Badge tone={STATUS_TONE[s.status]} dot>{STATUS_LABEL[s.status]}</Badge>}
        {live && <Button size="sm" variant="ghost" icon={<Square size={11} className="fill-current" />} onClick={() => void stop()}>Stop</Button>}
      </div>
      {s.session.passId && <PassStrip project={project} passId={s.session.passId} live={live} />}

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={scroller} role="region" aria-label="Conversation" className="min-h-0 flex-1 overflow-y-auto" onScroll={follow.onScroll} onWheel={follow.onWheel}>
          <div ref={content} className="mx-auto max-w-[820px] space-y-3 px-5 py-5">
            {hidden > 0 && (
              <div className="flex justify-center">
                <Button size="sm" variant="ghost" icon={<ArrowUp size={14} />} onClick={showEarlier}>Show earlier steps ({hidden.toLocaleString()})</Button>
              </div>
            )}
            {rows.map((it) => <ItemView key={it.key} it={it} projectId={project.id} sessionId={sessionId} sessionLive={live} harness={s.session!.harness ?? 'claude'} stop={it.key === stopKey ? s.session! : undefined} />)}
            {s.liveText && <div className="prose-mp typing-caret animate-fade-in"><Markdown>{s.liveText}</Markdown></div>}
            {busy && !s.liveText && (
              <div className="flex items-center gap-2 py-1 text-label text-fg-3"><Loader2 size={14} className="animate-spin text-accent" /> Working…</div>
            )}
          </div>
        </div>
        {follow.away && (
          <Button size="sm" variant="outline" icon={<ArrowDown size={14} />} onClick={follow.toLatest}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 shadow-pop animate-fade-in">Jump to latest</Button>
        )}
      </div>

      {s.todos.length > 0 && <TodoStrip todos={s.todos} />}
      <Composer projectId={project.id} sessionId={sessionId} status={s.status} onSent={follow.toLatest} />
    </div>
  );
}

/** At a stop no account could carry on from: carry on now with another model, or wait for the limit to reset. */
function StopChoices({ projectId, session }: { projectId: string; session: Session }) {
  const [waiting, setWaiting] = useState(false);
  if (waiting) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <CarryOnMenu projectId={projectId} session={session} />
      <Button size="sm" variant="ghost" onClick={() => setWaiting(true)}>Wait</Button>
    </div>
  );
}

/** Where the conversation moved to a new one, and what the new agent was given ("See what it got"). */
function HandoverLine({ it, projectId, sessionId }: { it: Extract<Item, { t: 'handover' }>; projectId: string; sessionId: string }) {
  const [open, setOpen] = useState(false);
  const [brief, setBrief] = useState<{ text?: string; error?: string }>({});
  const show = (): void => {
    setOpen(true);
    if (brief.text === undefined && it.brief) {
      get<{ text: string }>(`/projects/${projectId}/sessions/${sessionId}/handovers/${it.brief}`)
        .then((r) => setBrief({ text: r.text }), (e: unknown) => setBrief({ error: e instanceof Error ? e.message : String(e) }));
    }
  };
  return (
    <div role="note" className="flex items-center gap-3 py-0.5 text-caption text-fg-3">
      <span className="h-px min-w-6 flex-1 bg-line" />
      <span className="max-w-[85%] text-center break-words">
        {it.pending && <Loader2 size={12} className="mr-1 inline animate-spin text-accent" aria-hidden />}
        {handoverNote(it)}
        {it.brief !== undefined && <>{' '}<button type="button" onClick={show} className="font-medium text-accent-text hover:underline">See what it got</button></>}
      </span>
      <span className="h-px min-w-6 flex-1 bg-line" />
      <Dialog open={open} onClose={() => setOpen(false)} width={760} title="What the new agent got"
        description="This followed the session's opening brief. The whole conversation is in a file it can search.">
        {brief.error ? <FieldError>{brief.error}</FieldError>
          : brief.text === undefined ? <div className="flex items-center gap-2 text-label text-fg-3"><Loader2 size={14} className="animate-spin text-accent" /> Loading…</div>
            : <pre className="max-h-[60vh] overflow-auto rounded-control border border-line bg-surface-1 p-3 font-mono text-caption break-words whitespace-pre-wrap text-fg-2">{brief.text}</pre>}
      </Dialog>
    </div>
  );
}

/** Who works out a turn's cost: Claude Code reports its own; for Codex, which reports tokens only, MobPilot does. */
const COST_NOTE: Record<AgentHarness, string> = {
  claude: 'Estimated by Claude Code at Anthropic’s API prices',
  codex: 'Estimated by MobPilot at OpenAI’s API prices',
};

/** The tokens and cost of the session so far, with the breakdown on hover. Turns without a known price are never counted as free. */
function SessionUsageLine({ usage, harness }: { usage: SessionUsage; harness: AgentHarness }) {
  const left = usage.uncounted
    ? ` ${plural(usage.uncounted, 'earlier turn')} ran before MobPilot counted tokens and ${usage.uncounted === 1 ? 'is' : 'are'} not included.`
    : '';
  const priced = usage.turns - usage.unpriced;
  const unpriced = usage.unpriced
    ? ` ${plural(usage.unpriced, 'turn')} ran on a model MobPilot has no price for, so ${usage.unpriced === 1 ? 'its' : 'their'} cost is not included.`
    : '';
  const hover = `This session so far, ${plural(usage.turns, 'turn')}. ${tokenBreakdown(usage.tokens)}.${priced ? ` Cost ${COST_NOTE[harness].replace(/^E/, 'e')}.` : ''}${unpriced}${left}`;
  return (
    <span className="hidden shrink-0 text-caption whitespace-nowrap text-fg-3 lg:inline" title={hover}>
      {tokenCount(totalTokens(usage.tokens))} tokens{priced ? ` · ${usd(usage.costUsd)}` : ''}
    </span>
  );
}

/**
 * The key of the note that says no account could carry the conversation on, when nothing has happened since but the
 * turn ending: it offers to carry on with another model.
 */
export function latestStop(items: Item[]): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.t === 'result' || it.t === 'error' || it.t === 'model') continue;
    return it.t === 'account' && !it.to ? it.key : undefined;
  }
  return undefined;
}

/** Memoized: the streamed reply re-renders the conversation many times a second, the finished items don't change. */
const ItemView = memo(function ItemView({ it, projectId, sessionId, sessionLive, harness = 'claude', stop }: { it: Item; projectId: string; sessionId: string; sessionLive: boolean; harness?: AgentHarness; stop?: Session }) {
  switch (it.t) {
    case 'user':
      return (
        <div className="flex justify-end animate-fade-in">
          <div className="max-w-[80%] rounded-tile rounded-br-tag bg-accent px-3.5 py-2 text-body-s whitespace-pre-wrap text-accent-fg shadow-sm">{it.text}<div className="mt-0.5 text-right text-caption opacity-60">{clockTime(it.ts)}</div></div>
        </div>
      );
    case 'text':
      return <div className="animate-fade-in"><Markdown>{it.text}</Markdown></div>;
    case 'thinking':
      return <Collapsible icon={<Brain size={13} />} title="Thinking" tone="muted"><div className="text-label whitespace-pre-wrap text-fg-3">{it.text}</div></Collapsible>;
    case 'tool':
      return <ToolCard it={it} projectId={projectId} sessionId={sessionId} live={sessionLive} />;
    case 'question':
      if (it.q.kind === 'bug') return <BugCard q={it.q} answer={it.answer} projectId={projectId} expired={!it.answer && !sessionLive} />;
      if (it.q.kind === 'cases' || it.q.kind === 'cleanup') return <CasesCard q={it.q} answer={it.answer} expired={!it.answer && !sessionLive} />;
      return <QuestionCard q={it.q} answer={it.answer} expired={!it.answer && !sessionLive} />;
    case 'result':
      return (
        <div className={cx('flex items-center gap-2 rounded-control border px-3 py-2 text-caption', it.isError ? 'border-danger/30 bg-danger-soft text-danger' : 'border-line bg-surface-1 text-fg-3')}>
          {it.isError ? <XCircle size={14} /> : <CheckCircle2 size={14} className="text-success" />}
          <span>{it.isError ? 'Turn ended with an error' : 'Turn complete'}</span>
          {it.durationMs !== undefined && <span>· {duration(it.durationMs)}</span>}
          {it.tokens && <span title={tokenBreakdown(it.tokens)}>· {tokenCount(totalTokens(it.tokens))} tokens</span>}
          {it.turnCostUsd !== undefined && <span title={COST_NOTE[harness]}>· {usd(it.turnCostUsd)}</span>}
          {it.isError && it.summary && <span className="truncate">· {it.summary}</span>}
        </div>
      );
    case 'error':
      return <div className="flex items-start gap-2 rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-label text-danger"><XCircle size={14} className="mt-0.5 shrink-0" /><span className="break-words whitespace-pre-wrap">{it.message}</span></div>;
    case 'model':
      return (
        <div className="flex items-center gap-3 py-0.5 text-caption text-fg-3" title={it.model}>
          <span className="h-px flex-1 bg-line" />The agent now runs on {agentModelLabel(it.model)}<span className="h-px flex-1 bg-line" />
        </div>
      );
    case 'account':
      return (
        <div className="space-y-2 py-0.5">
          <div role="note" className="flex items-center gap-3 text-caption text-fg-3">
            <span className="h-px min-w-6 flex-1 bg-line" /><span className="max-w-[85%] text-center break-words">{accountNote(it)}</span><span className="h-px min-w-6 flex-1 bg-line" />
          </div>
          {stop && <StopChoices projectId={projectId} session={stop} />}
        </div>
      );
    case 'handover':
      return <HandoverLine it={it} projectId={projectId} sessionId={sessionId} />;
    case 'compacted':
      return (
        <div role="note" className="flex items-center gap-3 py-0.5 text-caption text-fg-3">
          <span className="h-px min-w-6 flex-1 bg-line" /><span className="max-w-[85%] text-center break-words">{compactedNote(it, harness)}</span><span className="h-px min-w-6 flex-1 bg-line" />
        </div>
      );
    case 'entity':
      return null;
    case 'handoff':
      return <HandoffCard h={it.handoff} projectId={projectId} sessionId={sessionId} />;
  }
});

const HANDOFF_STATE: Record<Handoff['status'], { label: string; tone: Tone }> = {
  open: { label: 'Waiting', tone: 'queued' }, taken: { label: 'Being checked', tone: 'running' }, passed: { label: 'Passed', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' }, blocked: { label: 'Blocked', tone: 'warning' }, cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** A check handed between the agents of a team run: who to whom, what to check, and the answer. */
function HandoffCard({ h, projectId, sessionId }: { h: Handoff; projectId: string; sessionId: string }) {
  const project = useProject(projectId).data;
  const name = (key: string) => (project ? surfaceName(project, key) : key);
  const sent = h.fromSession === sessionId;
  const st = HANDOFF_STATE[h.status];
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface-1 animate-fade-in">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/60 px-4 py-2">
        <ArrowRightLeft size={14} className="text-accent" />
        <span className="text-caption font-bold">{sent ? `Hand-off to ${name(h.toSurface)}` : `Hand-off from ${name(h.fromSurface)}`}</span>
        <div className="flex-1" />
        <Badge tone={st.tone} dot>{st.label}</Badge>
      </div>
      <div className="space-y-1.5 px-4 py-3">
        <div className="text-body-s font-medium break-words">{h.title}</div>
        <p className="text-label whitespace-pre-wrap text-fg-2">{h.check}</p>
        {h.data && <p className="text-caption whitespace-pre-wrap text-fg-3">{h.data}</p>}
        {h.note && <p className="border-t border-line pt-1.5 text-label whitespace-pre-wrap">{h.note}{h.bugId ? ` · bug ${h.bugId}` : ''}</p>}
      </div>
    </div>
  );
}

function Collapsible({ icon, title, meta, children, tone, defaultOpen }: { icon: ReactNode; title: ReactNode; meta?: ReactNode; children: ReactNode; tone?: 'muted' | 'error'; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <div className={cx('overflow-hidden rounded-control border animate-fade-in', tone === 'error' ? 'border-danger/30' : 'border-line', 'bg-surface-1')}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface-2">
        <ChevronRight size={12} className={cx('shrink-0 text-fg-3 transition-transform', open && 'rotate-90')} />
        <span className={cx('shrink-0', tone === 'error' ? 'text-danger' : 'text-fg-3')}>{icon}</span>
        <span className="min-w-0 flex-1 truncate text-label">{title}</span>
        {meta}
      </button>
      {open && <div className="border-t border-line px-3 py-2.5">{children}</div>}
    </div>
  );
}

// ─── Tool cards ─────────────────────────────────────────────────────────────
/** A tool result's picture: a screenshot file the API serves, or inline data in an event streamed before it was saved. */
function imageSrc(projectId: string, sessionId: string, img: ToolImage | undefined): string | undefined {
  if (img?.file) return apiUrl(`/projects/${projectId}/sessions/${sessionId}/images/${encodeURIComponent(img.file)}`);
  return img?.data ? `data:${img.mimeType};base64,${img.data}` : undefined;
}


const TOOL_META: Record<string, { label: string; icon: ReactNode }> = {
  get_context: { label: 'Read project context', icon: <ClipboardList size={13} /> },
  // Codex agents only: how they open the guides and the project's document copies.
  read_file: { label: 'Read a guide or document', icon: <FileText size={13} /> },
  get_build_audit: { label: 'Reviewed the build audit', icon: <ShieldCheck size={13} /> },
  resolve_audit_finding: { label: 'Recorded your answer on the audit', icon: <ShieldCheck size={13} /> },
  ask_user: { label: 'Asked you', icon: <HelpCircle size={13} /> },
  request_approval: { label: 'Requested approval', icon: <ShieldCheck size={13} /> },
  propose_test_cases: { label: 'Proposed test cases', icon: <ListChecks size={13} /> },
  propose_cleanup: { label: 'Proposed a clean-up', icon: <ListChecks size={13} /> },
  save_test_cases: { label: 'Saved test cases', icon: <ListChecks size={13} /> },
  update_test_case: { label: 'Updated test case', icon: <ListChecks size={13} /> },
  get_test_cases: { label: 'Read test cases', icon: <ListChecks size={13} /> },
  suggest_test_case_removal: { label: 'Suggested removing test cases', icon: <ListChecks size={13} /> },
  report_bug: { label: 'Reported bug', icon: <Bug size={13} /> },
  get_bugs: { label: 'Read bugs', icon: <Bug size={13} /> },
  record_retest: { label: 'Recorded a retest', icon: <BugPlay size={13} /> },
  next_regression_batch: { label: 'Took the next regression batch', icon: <ListRestart size={13} /> },
  start_recording: { label: 'Started screen recording', icon: <Circle size={12} className="fill-danger text-danger" /> },
  stop_recording: { label: 'Saved screen recording', icon: <Square size={11} /> },
  write_script: { label: 'Wrote script', icon: <Code2 size={13} /> },
  run_script: { label: 'Ran script', icon: <Play size={13} /> },
  screenshot: { label: 'Screenshot', icon: <Camera size={13} /> },
  view_screenshot: { label: 'Viewed a saved screenshot', icon: <Camera size={13} /> },
  get_logs: { label: 'Read logs', icon: <FileText size={13} /> },
  check_layout: { label: 'Checked the layout', icon: <ScanSearch size={13} /> },
  measure_performance: { label: 'Measured performance', icon: <Gauge size={13} /> },
  get_ui_tree: { label: 'Read UI hierarchy', icon: <ScanSearch size={13} /> },
  check_locator: { label: 'Checked locator', icon: <ScanSearch size={13} /> },
  tap: { label: 'Tap', icon: <MousePointerClick size={13} /> },
  type_text: { label: 'Type', icon: <Keyboard size={13} /> },
  press_key: { label: 'Press key', icon: <Keyboard size={13} /> },
  swipe: { label: 'Swipe', icon: <Hand size={13} /> },
  launch_app: { label: 'Launch app', icon: <Smartphone size={13} /> },
  install_app: { label: 'Install app', icon: <Smartphone size={13} /> },
  list_devices: { label: 'List devices', icon: <Smartphone size={13} /> },
  select_device: { label: 'Select device', icon: <Smartphone size={13} /> },
  start_emulator: { label: 'Start emulator', icon: <Smartphone size={13} /> },
  list_emulators: { label: 'List emulators', icon: <Smartphone size={13} /> },
  web_snapshot: { label: 'Read page structure', icon: <Globe size={13} /> },
  web_goto: { label: 'Navigate', icon: <Globe size={13} /> },
  web_act: { label: 'Browser action', icon: <MousePointerClick size={13} /> },
  web_nav: { label: 'Browser navigation', icon: <Globe size={13} /> },
  Read: { label: 'Read file', icon: <FileText size={13} /> },
  Skill: { label: 'Loaded skill', icon: <Wand2 size={13} /> },
};

function summarizeInput(name: string, input: unknown): string {
  const a = (input ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v));
  switch (name) {
    case 'Read': return s(a['file_path']).split(/[\\/]/).pop() ?? '';
    case 'Skill': return s(a['skill'] ?? a['name']);
    case 'tap': return a['ref'] ? s(a['ref']) : a['selector'] ? s(a['selector']) : `${s(a['x'])}, ${s(a['y'])}`;
    case 'type_text': return `“${s(a['text'])}”`;
    case 'press_key': return s(a['key']);
    case 'web_goto': return s(a['url']);
    case 'web_act': return `${s(a['action'])} ${s(a['name'] ?? a['label'] ?? a['text'] ?? a['placeholder'] ?? a['testId'] ?? a['css'] ?? a['ref'] ?? '')}`;
    case 'measure_performance': return a['on'] === 'web' ? 'web page' : s(a['package']);
    case 'swipe': return s(a['direction']);
    case 'save_test_cases': return `${(a['cases'] as unknown[] | undefined)?.length ?? 0} cases`;
    case 'propose_test_cases': return plural((a['cases'] as unknown[] | undefined)?.length ?? 0, 'title');
    case 'propose_cleanup': return plural((a['remove'] as unknown[] | undefined)?.length ?? 0, 'test case');
    case 'update_test_case': return `${s(a['code'])} → ${s(a['status'])}`;
    case 'get_test_cases': return s(a['module'] ?? (a['codes'] as unknown[] | undefined)?.length ?? '');
    case 'suggest_test_case_removal': return ((a['cases'] as { code?: string }[] | undefined) ?? []).map((c) => c.code).join(', ');
    case 'report_bug': return s(a['title']);
    // Bug ids are internal ("bug_mxcx60os_0f932dc8") and pushed the result out of the one-line row: counts and results only.
    case 'get_bugs': return Array.isArray(a['ids']) && a['ids'].length ? plural(a['ids'].length, 'bug') : a['status'] ? `${s(a['status'])} bugs` : '';
    case 'record_retest': return (BUG_RETEST_LABEL[a['result'] as BugRetestResult] ?? s(a['result'])).toLowerCase();
    case 'write_script': return s(a['name']);
    case 'check_locator': return s(a['selector']);
    case 'launch_app': return s(a['packageName'] ?? a['package']);
    case 'screenshot': return s(a['label']);
    default: return '';
  }
}

/** A Claude Code helper (sub-agent): what it was asked, how it ended, and the steps it took. */
function HelperCard({ it, projectId, sessionId, live }: { it: Extract<Item, { t: 'tool' }> & { helper: HelperView }; projectId: string; sessionId: string; live: boolean }) {
  const h = it.helper;
  const err = h.status === 'error';
  const steps = h.steps.filter((s) => s.t !== 'entity');
  return (
    <Collapsible tone={err ? 'error' : undefined} icon={<Users size={13} />}
      title={<><span className="font-medium">Helper</span>{h.description && <span className="ml-1.5 text-fg-3">{h.description}</span>}</>}
      meta={<span className="flex shrink-0 items-center gap-1.5 text-caption text-fg-3">
        {h.background && <span>in the background</span>}
        {h.status === 'running' ? <Unfinished live={live} /> : err ? <XCircle size={13} className="text-danger" /> : <Check size={13} className="text-success" />}
      </span>}>
      <div className="space-y-2">
        {h.type && <div className="text-caption text-fg-3">Claude Code {h.type} helper · {plural(steps.filter((s) => s.t === 'tool').length, 'step')}</div>}
        {h.summary && <p className="text-label whitespace-pre-wrap">{h.summary}</p>}
        {steps.length > 0 && (
          <div className="space-y-1.5 border-l-2 border-line pl-3">
            {steps.map((s) => <ItemView key={s.key} it={s} projectId={projectId} sessionId={sessionId} sessionLive={live} />)}
          </div>
        )}
        {!h.summary && !steps.length && <p className="text-caption text-fg-3">{h.status === 'running' && live ? 'Working…' : 'No steps recorded.'}</p>}
      </div>
    </Collapsible>
  );
}

/** A step with no result yet: at work, or cut short when its session ended. */
function Unfinished({ live }: { live: boolean }) {
  return live ? <Loader2 size={12} className="animate-spin text-accent" />
    : <span title="Not finished: the session ended"><CircleSlash size={13} className="text-fg-3" aria-label="Not finished" /></span>;
}

function ToolCard({ it, projectId, sessionId, live }: { it: Extract<Item, { t: 'tool' }>; projectId: string; sessionId: string; live: boolean }) {
  if (it.helper) return <HelperCard it={{ ...it, helper: it.helper }} projectId={projectId} sessionId={sessionId} live={live} />;
  const short = it.name.replace(/^mcp__mobpilot__/, '');
  const meta = TOOL_META[short] ?? { label: short.replace(/^mcp__\w+__/, ''), icon: <Wand2 size={13} /> };
  const pending = !it.result;
  const err = it.result?.isError;
  const summary = summarizeInput(short, it.input);
  const image = imageSrc(projectId, sessionId, it.result?.images?.[0]);
  // A reported bug is shown as its own card; only surface the call when it failed.
  if (short === 'report_bug' && !err) return null;
  // A recorded retest gets its own card with the outcome and the screenshot taken when it was recorded.
  if (short === 'record_retest' && it.result && !err) return <RetestCard it={it} projectId={projectId} />;
  return (
    <Collapsible tone={err ? 'error' : undefined} icon={meta.icon}
      title={<><span className="font-medium">{meta.label}</span>{summary && <span className="ml-1.5 text-fg-3">{summary}</span>}</>}
      meta={pending ? <Unfinished live={live} /> : err ? <XCircle size={13} className="text-danger" /> : <Check size={13} className="text-success" />}>
      <div className="space-y-2">
        <div>
          <div className="mb-1 text-caption font-bold text-fg-3">Input</div>
          <pre className="max-h-48 overflow-auto rounded-tag bg-surface-2 p-2 font-mono text-caption whitespace-pre-wrap text-fg-2">{JSON.stringify(it.input, null, 2)}</pre>
        </div>
        {it.result && (
          <div>
            <div className="mb-1 text-caption font-bold text-fg-3">Result</div>
            {image && <img src={image} alt="" className="mb-2 max-h-72 rounded-tag border border-line" />}
            {it.result.text && <pre className={cx('max-h-64 overflow-auto rounded-tag bg-surface-2 p-2 font-mono text-caption whitespace-pre-wrap', err ? 'text-danger' : 'text-fg-2')}>{it.result.text.slice(0, 20_000)}</pre>}
          </div>
        )}
      </div>
    </Collapsible>
  );
}

/** A bug retest the agent recorded: the outcome, what it saw and the screenshot MobPilot took at that moment. */
function RetestCard({ it, projectId }: { it: Extract<Item, { t: 'tool' }>; projectId: string }) {
  const go = useApp((st) => st.go);
  const a = (it.input ?? {}) as { bugId?: string; result?: BugRetestResult; note?: string; attempts?: number };
  const text = it.result?.text ?? '';
  const shot = /Screenshot ([\w-]+)\./.exec(text)?.[1];
  const result = a.result && BUG_RETEST_LABEL[a.result] ? a.result : undefined;
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface-1 animate-fade-in">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/60 px-4 py-2">
        <BugPlay size={15} className="text-accent" />
        <span className="text-caption font-bold">Bug retested</span>
        {typeof a.attempts === 'number' && <span className="text-caption text-fg-3">· checked {plural(a.attempts, 'time')}</span>}
        <div className="flex-1" />
        {result && <Badge tone={RETEST_TONE[result]} dot>{BUG_RETEST_LABEL[result]}</Badge>}
      </div>
      <div className="space-y-2.5 p-4">
        {a.note && <p className="text-body-s whitespace-pre-wrap">{a.note}</p>}
        <p className="text-caption text-fg-3">{text}</p>
        {shot && <EvidenceStrip projectId={projectId} ids={[shot]} />}
        {a.bugId && <div className="flex justify-end"><Button size="sm" variant="ghost" onClick={() => go('bugs', { bugId: a.bugId })}>Open in Bugs</Button></div>}
      </div>
    </div>
  );
}

// ─── Questions & approvals ──────────────────────────────────────────────────

function QuestionCard({ q, answer: streamed, expired: streamExpired }: { q: AgentQuestion; answer?: QuestionAnswer; expired: boolean }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState(false);
  // Shown until the stream delivers the answer event, so the card never looks open after a successful submit.
  const [sent, setSent] = useState<QuestionAnswer>();
  const [gone, setGone] = useState(false);
  const answer = streamed ?? sent;
  const expired = streamExpired || (gone && !answer);

  const send = async (a: { selected?: string[]; text?: string; approved?: boolean }) => {
    setBusy(true);
    const body = { selected: a.selected ?? [], text: a.text || undefined, approved: a.approved };
    try {
      await post(`/questions/${q.id}/answer`, body);
      setSent({ ...body, answeredAt: new Date().toISOString() });
    } catch (e) {
      if (isNotPending(e)) { setGone(true); toast('info', 'Already answered', 'This question was already answered or the run ended. Reply to the latest question below.'); }
      else toast.error(e, 'Could not send your answer');
    } finally { setBusy(false); }
  };
  const answered = !!answer;
  const isApproval = q.kind === 'approval';

  return (
    <div className={cx('overflow-hidden rounded-card border animate-pop-in', answered || expired ? 'border-line bg-surface-1' : 'border-accent/50 bg-surface-1 shadow-[0_0_0_3px_var(--accent-soft)]')}>
      <div className="flex items-center gap-2 border-b border-line bg-surface-2/60 px-4 py-2">
        {isApproval ? <ShieldCheck size={14} className="text-accent" /> : <HelpCircle size={14} className="text-accent" />}
        <span className="text-caption font-bold text-fg-2">{q.header || (isApproval ? 'Approval needed' : 'Question')}</span>
        <div className="flex-1" />
        {answered && <Badge tone={answer.approved === false ? 'warning' : 'success'}>{isApproval ? (answer.approved ? 'Approved' : 'Changes requested') : 'Answered'}</Badge>}
        {!answered && expired && <Badge>Expired</Badge>}
      </div>
      <div className="px-4 py-3">
        <div className="text-body-s font-medium">{q.question}</div>
        {q.body && <div className="mt-3 max-h-[420px] overflow-y-auto rounded-control border border-line bg-bg/60 px-3.5 py-3"><Markdown>{q.body}</Markdown></div>}

        {answered ? (
          <div className="mt-3 rounded-control bg-surface-2 px-3 py-2 text-label text-fg-2">
            {answer.selected.length > 0 && <div>{answer.selected.join(', ')}</div>}
            {answer.text && <div className="whitespace-pre-wrap">{answer.text}</div>}
            {!answer.selected.length && !answer.text && <div>{answer.approved ? 'Approved' : '—'}</div>}
          </div>
        ) : expired ? (
          <div className="mt-3 text-caption text-fg-3">The session ended before this was answered. Send a message below to continue.</div>
        ) : isApproval ? (
          <div className="mt-3 space-y-2">
            {changes && <Textarea autoFocus rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="What should change?" />}
            <div className="flex justify-end gap-2">
              {changes
                ? <><Button variant="ghost" onClick={() => setChanges(false)}>Back</Button><Button variant="primary" loading={busy} disabled={!text.trim()} onClick={() => void send({ approved: false, text })}>Send feedback</Button></>
                : <><Button variant="outline" onClick={() => setChanges(true)}>Request changes</Button><Button variant="primary" loading={busy} icon={<Check size={14} />} onClick={() => void send({ approved: true, selected: ['Approve'] })}>Approve</Button></>}
            </div>
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            {q.options.length > 0 && (
              <div className="grid gap-1.5">
                {q.options.map((o) => {
                  const on = selected.includes(o.label);
                  return (
                    <button key={o.label} type="button" disabled={busy}
                      onClick={() => {
                        if (q.multiSelect) setSelected((s) => (on ? s.filter((x) => x !== o.label) : [...s, o.label]));
                        else if (!q.allowFreeText) void send({ selected: [o.label] });
                        else setSelected(on ? [] : [o.label]);
                      }}
                      className={cx('flex items-start gap-2.5 rounded-control border px-3 py-2 text-left transition-colors',
                        on ? 'border-accent bg-accent-soft' : 'border-line hover:border-line-strong hover:bg-surface-2')}>
                      <span className={cx('mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border', q.multiSelect ? 'rounded-kbd' : 'rounded-full', on ? 'border-accent bg-accent text-white' : 'border-line-strong')}>
                        {on && (q.multiSelect ? <Check size={11} strokeWidth={3} /> : <Circle size={6} className="fill-current" />)}
                      </span>
                      <span><span className="block text-body-s">{o.label}</span>{o.description && <span className="block text-caption text-fg-3">{o.description}</span>}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {(q.allowFreeText || q.options.length === 0) && (
              <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={q.options.length ? 'Other / add details (optional)' : 'Your answer'}
 onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && (text.trim() || selected.length)) { e.preventDefault(); void send({ selected, text }); } }} />
            )}
            {(q.multiSelect || q.allowFreeText || q.options.length === 0) && (
              <div className="flex justify-end"><Button variant="primary" loading={busy} disabled={!selected.length && !text.trim()} onClick={() => void send({ selected, text })}>Submit answer</Button></div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Bug found (agent paused for review) ────────────────────────────────────

const SEVERITY_TONE: Record<string, Tone> = { Critical: 'danger', High: 'danger', Medium: 'warning', Low: 'neutral' };

function BugCard({ q, answer: streamed, projectId, expired: streamExpired }: { q: AgentQuestion; answer?: QuestionAnswer; projectId: string; expired: boolean }) {
  const b = q.bug!;
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [sent, setSent] = useState<QuestionAnswer>();
  const [gone, setGone] = useState(false);
  const go = useApp((st) => st.go);
  const answer = streamed ?? sent;
  const expired = streamExpired || (gone && !answer);
  const choice = answer?.selected[0];
  const pending = !answer && !expired;

  const decide = async (label: string) => {
    setBusy(label);
    const body = { selected: [label], text: note.trim() || undefined };
    try {
      await post(`/questions/${q.id}/answer`, body);
      setSent({ ...body, answeredAt: new Date().toISOString() });
    } catch (e) {
      if (isNotPending(e)) { setGone(true); toast('info', 'Already decided', 'This bug was already reviewed or the run ended.'); }
      else toast.error(e, 'Could not send your decision');
    } finally { setBusy(null); }
  };

  return (
    <div className={cx('overflow-hidden rounded-card border animate-pop-in', pending ? 'border-danger/60 shadow-[0_0_0_3px_rgb(239_68_68/0.15)]' : 'border-line', 'bg-surface-1')}>
      <div className={cx('flex items-center gap-2 border-b px-4 py-2', pending ? 'border-danger/30 bg-danger-soft' : 'border-line bg-surface-2/60')}>
        <Bug size={15} className="text-danger" />
        <span className="text-caption font-bold text-danger">{b.sameAs ? `${COMMON_BUG}: found in another place` : `${b.category} bug found`}</span>
        {pending && <span className="text-caption text-fg-3">· agent paused, waiting for you</span>}
        <div className="flex-1" />
        <Badge tone={SEVERITY_TONE[b.severity] ?? 'neutral'}>{b.severity}</Badge>
        {b.reproducibility && <Badge>{b.reproducibility}</Badge>}
        {answer && <Badge tone={choice === BUG_ACTIONS.discard ? 'neutral' : 'success'}>{choice === BUG_ACTIONS.discard ? 'Not a bug' : b.sameAs ? 'Place added' : 'Saved'}</Badge>}
        {expired && <Badge>Expired</Badge>}
      </div>

      <div className="flex flex-wrap gap-4 p-4">
        {b.screenshot && (
          <div className="max-w-full shrink-0">
            {/* Phones: tall thumbnail beside the text. Web: wide thumbnail, text wraps below when narrow. */}
            <HighlightedShot projectId={projectId} artifactId={b.screenshot} regions={bugRegions(b)} imgClassName="h-auto w-auto max-h-[240px] max-w-full" onOpen={() => setZoom(true)} />
          </div>
        )}
        <div className="min-w-[260px] flex-1">
          <div className="text-body-s leading-snug font-semibold">{b.title}</div>
          {b.sameAs && <p className="mt-1 text-label text-fg-2">{choice === BUG_ACTIONS.discard || expired ? 'Same problem as' : pending ? 'Will be added to' : 'Added to'} “{b.sameAs.title}”, {plural(answer?.places ?? b.sameAs.places, 'place')} so far.</p>}
          {b.description && <p className="mt-1.5 text-body-s text-fg-2">{b.description}</p>}
          <div className="mt-3 grid gap-2 text-label">
            <div className="rounded-control border border-success/25 bg-success-soft/40 px-3 py-2"><span className="font-semibold text-success">Expected · </span>{b.expected || '—'}</div>
            <div className="rounded-control border border-danger/25 bg-danger-soft/40 px-3 py-2"><span className="font-semibold text-danger">Actual · </span>{b.actual || '—'}</div>
          </div>
          <button type="button" onClick={() => setDetails(!details)} className="mt-2.5 flex items-center gap-1 text-caption text-fg-3 hover:text-fg-2">
            <ChevronRight size={12} className={cx('transition-transform', details && 'rotate-90')} />{b.steps.length} steps to reproduce{b.video ? ' · video' : ''}{b.testCaseCode ? ` · ${b.testCaseCode}` : ''}
          </button>
          {details && (
            <div className="mt-2 space-y-2">
              {b.preconditions && <div className="text-caption text-fg-3"><b className="text-fg-2">Preconditions:</b> {b.preconditions}</div>}
              <ol className="space-y-1">{b.steps.map((st, i) => <li key={i} className="flex gap-2 text-label"><span className="w-4 shrink-0 text-right font-mono text-fg-3">{i + 1}.</span>{st}</li>)}</ol>
              {b.testData && <pre className="rounded-tag bg-surface-2 p-2 font-mono text-caption whitespace-pre-wrap">{b.testData}</pre>}
            </div>
          )}
          {b.video && <div className="mt-3"><EvidenceStrip projectId={projectId} ids={[b.video]} /></div>}
        </div>
      </div>

      {pending ? (
        <div className="space-y-2 border-t border-line px-4 py-3">
          <Textarea rows={1} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the bug or the agent (optional) — e.g. “expected per SOW §4.2”" />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="ghost" loading={busy === BUG_ACTIONS.discard} disabled={!!busy} onClick={() => void decide(BUG_ACTIONS.discard)}>Not a bug</Button>
            <Button variant="outline" loading={busy === BUG_ACTIONS.stop} disabled={!!busy} icon={<Square size={11} className="fill-current" />} onClick={() => void decide(BUG_ACTIONS.stop)}>Save & stop testing</Button>
            <Button variant="danger" loading={busy === BUG_ACTIONS.save} disabled={!!busy} icon={<Bug size={14} />} onClick={() => void decide(BUG_ACTIONS.save)}>{b.sameAs ? 'Add place & continue' : 'Save bug & continue'}</Button>
          </div>
        </div>
      ) : answer && choice !== BUG_ACTIONS.discard ? (
        <div className="flex items-center gap-2 border-t border-line px-4 py-2 text-label text-fg-3">
          <CheckCircle2 size={14} className="text-success" />{b.sameAs ? 'Place added' : 'Saved to Bugs'}{choice === BUG_ACTIONS.stop ? ' · testing stopped' : ''}{answer.text ? ` · “${answer.text}”` : ''}
          <div className="flex-1" /><Button size="sm" variant="ghost" onClick={() => go('bugs', answer.bugId ? { bugId: answer.bugId } : undefined)}>Open in Bugs</Button>
        </div>
      ) : answer ? (
        <div className="border-t border-line px-4 py-2 text-label text-fg-3">Discarded — the agent continues.{answer.text ? ` “${answer.text}”` : ''}</div>
      ) : null}

      {zoom && b.screenshot && <ShotLightbox projectId={projectId} artifactId={b.screenshot} regions={bugRegions(b)} onClose={() => setZoom(false)} />}
    </div>
  );
}

// ─── Todos & composer ───────────────────────────────────────────────────────

function TodoStrip({ todos }: { todos: { content: string; status: string; activeForm?: string }[] }) {
  const [open, setOpen] = useState(false);
  const done = todos.filter((t) => t.status === 'completed').length;
  const current = todos.find((t) => t.status === 'in_progress');
  return (
    <div className="border-t border-line bg-surface-1">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2.5 px-4 py-2 text-left">
        <ListChecks size={14} className="text-accent" />
        <span className="text-label font-medium">Plan {done}/{todos.length}</span>
        <div className="h-1 w-24 overflow-hidden rounded-full bg-surface-3"><div className="h-full bg-accent transition-all" style={{ width: `${(done / todos.length) * 100}%` }} /></div>
        {current && <span className="truncate text-caption text-fg-3">{current.activeForm ?? current.content}</span>}
        <ChevronRight size={13} className={cx('ml-auto text-fg-3 transition-transform', open ? 'rotate-90' : '-rotate-90')} />
      </button>
      {open && (
        <div className="max-h-52 space-y-1 overflow-y-auto px-4 pb-3">
          {todos.map((t, i) => (
            <div key={i} className="flex items-start gap-2 text-label">
              {t.status === 'completed' ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-success" /> : t.status === 'in_progress' ? <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin text-accent" /> : <Circle size={14} className="mt-0.5 shrink-0 text-fg-3" />}
              <span className={cx(t.status === 'completed' && 'text-fg-3 line-through')}>{t.content}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

