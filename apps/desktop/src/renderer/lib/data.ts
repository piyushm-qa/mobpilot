// Typed data hooks over the query cache, plus the live server-event bridge.
import { useEffect } from 'react';
import type {
  AgentAccountsView, AgentDetails, AgentHarnesses, SignInView, Artifact, Insight, InsightReport, OrchestratorTree, OrchestratorView, PassCaseResult, PassItem, PassView,
  AppSettings, Avd, Bug, Device, DeviceDetail, DevicePlatform, DoctorCheck, Project, ProjectDoc, RegenerationView, Run, Script, Session, TestCase, WebhookSubscription,
} from '@mobpilot/shared';
import type { Memory, MemoryChange, MemoryGraph, MemoryKind, MemoryScope, MemoryStats, MemoryTrust, TidyReport } from '@mobpilot/memory';
import { get, subscribe } from './api';
import { invalidate, setQueryData, useQuery } from './query';

export type SessionRow = Session & { live: boolean };
export interface ProjectSummary {
  testCases: number; passed: number; failed: number; openBugs: number; scripts: number; runs: number; docs: number; sessions: number;
  lastRun: { id: string; status: Run['status']; startedAt: string } | null;
}

export const keys = {
  projects: 'projects',
  project: (id: string) => `p/${id}`,
  summary: (id: string) => `p/${id}/summary`,
  docs: (id: string) => `p/${id}/docs`,
  testCases: (id: string) => `p/${id}/testcases`,
  reviews: 'insights/reviews',
  insights: (id: string) => `p/${id}/insights`,
  insightReport: (id: string) => `p/${id}/insights/report`,
  regeneration: (id: string) => `p/${id}/regeneration`,
  generation: (id: string) => `p/${id}/generation`,
  bugs: (id: string) => `p/${id}/bugs`,
  scripts: (id: string) => `p/${id}/scripts`,
  runs: (id: string) => `p/${id}/runs`,
  sessions: (id: string) => `p/${id}/sessions`,
  artifacts: (id: string) => `p/${id}/artifacts`,
  /** Retest and regression passes; the active pass and each pass's view live under it. */
  passes: (id: string) => `p/${id}/passes`,
  activePass: (id: string) => `p/${id}/passes/active`,
  pass: (id: string, passId: string) => `p/${id}/passes/${passId}`,
  devices: 'devices',
  emulators: 'emulators',
  settings: 'settings',
  /** Settings → Agent: whether Claude Code and Codex can run agents, and Codex's models. */
  agentModels: 'agents/models',
  /** Settings → Agent: the accounts agents run on, per program in fallback order; each sign-in under way lives under it. */
  agentAccounts: 'agents/accounts',
  signIn: (id: string) => `agents/accounts/sign-in/${id}`,
  doctor: 'doctor',
  webhooks: 'webhooks',
  /** Settings → Orchestrator: the tree (per view) and each agent's review pane live under it. */
  orchestrator: 'orchestrator',
  orchestratorView: (view: OrchestratorView) => `orchestrator/${view}`,
  agentDetails: (pid: string, sid: string) => `orchestrator/agent/${pid}/${sid}`,
  /** Settings → Memory: its status and figures, each filtered list, the graph and each memory with its history live under it. */
  memory: 'memory',
  memoryStatus: (pid?: string) => `memory/status${pid ? `/${pid}` : ''}`,
  memoryList: (qs: string) => `memory/list?${qs}`,
  memoryGraph: (pid?: string) => `memory/graph${pid ? `/${pid}` : ''}`,
  memoryItem: (id: string) => `memory/item/${id}`,
};

const opt = (id: string | null | undefined, key: (id: string) => string) => (id ? key(id) : null);

export const useProjects = () => useQuery(keys.projects, () => get<Project[]>('/projects'));
export const useProject = (id: string | null) => useQuery(opt(id, keys.project), () => get<Project>(`/projects/${id}`));
export const useSummary = (id: string | null) => useQuery(opt(id, keys.summary), () => get<ProjectSummary>(`/projects/${id}/summary`));
export const useDocs = (id: string | null) => useQuery(opt(id, keys.docs), () => get<ProjectDoc[]>(`/projects/${id}/docs`));
export const useTestCases = (id: string | null) => useQuery(opt(id, keys.testCases), () => get<TestCase[]>(`/projects/${id}/testcases`));
/** The test-case regeneration in progress or awaiting review (null when there is none). Polled while shown. */
export const useRegeneration = (id: string | null, pollMs?: number) =>
  useQuery(opt(id, keys.regeneration), () => get<RegenerationView | null>(`/projects/${id}/testcases/regeneration`), { pollMs });
export interface GenerationView { session: { id: string; status: Session['status']; live: boolean }; saved: number }
/** The live "generate test cases" session (null when none). Polled while shown. */
export const useGeneration = (id: string | null, pollMs?: number) =>
  useQuery(opt(id, keys.generation), () => get<GenerationView | null>(`/projects/${id}/testcases/generation`), { pollMs });
export const useBugs = (id: string | null) => useQuery(opt(id, keys.bugs), () => get<Bug[]>(`/projects/${id}/bugs`));
export const useArtifacts = (id: string | null) => useQuery(opt(id, keys.artifacts), () => get<Artifact[]>(`/projects/${id}/artifacts`));
export const useScripts = (id: string | null) => useQuery(opt(id, keys.scripts), () => get<Script[]>(`/projects/${id}/scripts`));
export const useRuns = (id: string | null) => useQuery(opt(id, keys.runs), () => get<Run[]>(`/projects/${id}/runs`));
/** Every retest and regression pass, newest first (counts only). */
export const usePasses = (id: string | null, pollMs?: number) => useQuery(opt(id, keys.passes), () => get<PassView[]>(`/projects/${id}/passes`), { pollMs });
/** The pass the agent is working through now (null when none). Polled while shown. */
export const useActivePass = (id: string | null, pollMs?: number) =>
  useQuery(opt(id, keys.activePass), () => get<PassView | null>(`/projects/${id}/passes/active`), { pollMs });
/** One pass with its per-module table. */
export const usePass = (id: string | null, passId: string | null, pollMs?: number) =>
  useQuery(id && passId ? keys.pass(id, passId) : null, () => get<PassView>(`/projects/${id}/passes/${passId}`), { pollMs });
export type PassCaseRow = PassItem & { result?: PassCaseResult };
/** A page of a pass's cases; `query` is e.g. "result=failed&module=WFAUTH&limit=100". */
export const usePassCases = (id: string | null, passId: string | null, query: string) =>
  useQuery(id && passId ? `${keys.pass(id, passId)}/cases?${query}` : null, () => get<{ total: number; items: PassCaseRow[] }>(`/projects/${id}/passes/${passId}/cases?${query}`));
/** A Product insights review in the list: its project, finding counts and latest session. */
export interface ReviewRow {
  project: Project;
  /** Version the counts are for (the latest). */
  version?: number;
  counts: { recommendations: number; byPriority: Record<string, number>; quickWins: number; defects: number; clarifications: number };
  session: { id: string; status: Session['status']; live: boolean; updatedAt: string } | null;
}
export const useReviews = (pollMs?: number) => useQuery(keys.reviews, () => get<ReviewRow[]>('/insights/reviews'), { pollMs });
export const useInsights = (id: string | null, pollMs?: number) => useQuery(opt(id, keys.insights), () => get<Insight[]>(`/projects/${id}/insights`), { pollMs });
/** One version's report (`version` missing = the latest). */
export const useInsightReport = (id: string | null, version?: number, pollMs?: number) =>
  useQuery(id ? `${keys.insightReport(id)}/v${version ?? 'latest'}` : null, () => get<InsightReport | null>(`/projects/${id}/insights/report${version ? `?version=${version}` : ''}`), { pollMs });
/** The version being written now and every version with findings, newest first. */
export const useInsightVersions = (id: string | null, pollMs?: number) =>
  useQuery(id ? `${keys.insights(id)}/versions` : null, () => get<{ current: number; versions: number[] }>(`/projects/${id}/insights/versions`), { pollMs });
export const useSessions = (id: string | null, pollMs?: number) => useQuery(opt(id, keys.sessions), () => get<SessionRow[]>(`/projects/${id}/sessions`), { pollMs });
/** Screens about devices pass a short poll so plugging a phone in shows up within seconds. */
export const useDevices = (pollMs = 15_000) => useQuery(keys.devices, () => get<Device[]>('/devices'), { pollMs });
/** Android or iPhone, from the device list (undefined until the device is listed). */
export const useDevicePlatform = (id: string | null | undefined): DevicePlatform | undefined => {
  const devices = useDevices();
  return id ? devices.data?.find((d) => d.id === id)?.platform : undefined;
};
export const useDeviceDetail = (id: string | null) => useQuery(id ? `devices/${id}` : null, () => get<DeviceDetail>(`/devices/${id}`));
export const useEmulators = () => useQuery(keys.emulators, () => get<Avd[]>('/emulators'));
export const useSettings = () => useQuery(keys.settings, () => get<AppSettings>('/settings'));
export const useDoctor = () => useQuery(keys.doctor, () => get<DoctorCheck[]>('/system/doctor'));
/** Whether Claude Code and Codex can run agents here, and the models the Codex account can use. */
export const useAgentHarnesses = () => useQuery(keys.agentModels, () => get<AgentHarnesses>('/agents/models'));
/**
 * The MobPilot running is older than this screen and has no `/agents/models`: it runs every agent on Claude
 * Code with one model, until it is restarted.
 */
export const isOlderApi = (error: unknown): boolean => (error as { status?: unknown } | undefined)?.status === 404;
/** Asks both programs again now: the server otherwise keeps their answers for a minute. */
export async function checkHarnessesAgain(): Promise<void> {
  const fresh = await get<AgentHarnesses>('/agents/models?fresh=1');
  setQueryData<AgentHarnesses>(keys.agentModels, () => fresh);
}
/**
 * The accounts agents run on, with what each program says about them and the sign-ins under way. Refreshed every
 * minute while shown: limits are always current, and the server asks the programs again only every few minutes.
 */
export const useAgentAccounts = (pollMs?: number) => useQuery(keys.agentAccounts, () => get<AgentAccountsView>('/agents/accounts'), { pollMs });
/** Asks the programs about every account again now ("Check again"). */
export async function checkAccountsAgain(): Promise<void> {
  const fresh = await get<AgentAccountsView>('/agents/accounts?fresh=1');
  setQueryData<AgentAccountsView>(keys.agentAccounts, () => fresh);
}
/** One sign-in under way, followed while its dialog is open. */
export const useSignIn = (id: string | null, pollMs?: number) =>
  useQuery(id ? keys.signIn(id) : null, () => get<SignInView>(`/agents/accounts/sign-in/${id}`), { pollMs });
/** Every agent across projects for Settings → Orchestrator (and the Settings attention dot). */
export const useOrchestrator = (view: OrchestratorView = 'recent', pollMs?: number) =>
  useQuery(keys.orchestratorView(view), () => get<OrchestratorTree>(`/orchestrator?view=${view}`), { pollMs });
/** One agent's review pane: its problems, hand-offs and what it waits on. */
export const useAgentDetails = (pid: string | null, sid: string | null, pollMs?: number) =>
  useQuery(pid && sid ? keys.agentDetails(pid, sid) : null, () => get<AgentDetails>(`/orchestrator/sessions/${pid}/${sid}`), { pollMs });
export const useWebhooks = () => useQuery(keys.webhooks, () => get<WebhookSubscription[]>('/webhooks'));

/** Whether memory is on (and why not), its figures and its "Use for all projects?" suggestions. */
export interface MemoryStatusView {
  on: boolean;
  reason?: string;
  file: string;
  stats?: MemoryStats;
  suggestions?: TidyReport['suggestions'];
}
export interface MemoryItemView {
  memory: Memory;
  history: MemoryChange[];
  /** The session it was learned in, while that session still exists. */
  session?: { id: string; projectId: string; title: string };
}
export interface MemoryQuery {
  projectId?: string;
  scope?: MemoryScope;
  kind?: MemoryKind;
  status?: Memory['status'] | 'closed';
  trust?: MemoryTrust;
  query?: string;
}
const queryString = (q: object): string =>
  new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '')).toString();
/** Agents save memories while the tab is open, so it refreshes now and then. */
const MEMORY_POLL_MS = 15_000;
export const useMemoryStatus = (pid?: string) =>
  useQuery(keys.memoryStatus(pid), () => get<MemoryStatusView>(`/memory/status${pid ? `?projectId=${encodeURIComponent(pid)}` : ''}`), { pollMs: MEMORY_POLL_MS });
export function useMemories(q: MemoryQuery) {
  const qs = queryString({ ...q, limit: '300' });
  return useQuery(keys.memoryList(qs), () => get<{ items: Memory[]; total: number }>(`/memory?${qs}`), { pollMs: MEMORY_POLL_MS });
}
export const useMemoryGraph = (pid?: string) =>
  useQuery(keys.memoryGraph(pid), () => get<MemoryGraph>(`/memory/graph${pid ? `?projectId=${encodeURIComponent(pid)}` : ''}`));
export const useMemoryItem = (id: string | null) => useQuery(opt(id, keys.memoryItem), () => get<MemoryItemView>(`/memory/${encodeURIComponent(id!)}`));

/** Keeps cached data fresh from the server-wide event stream. */
export function useServerEvents(): void {
  useEffect(() => subscribe<{ type: string; projectId?: string }>('/events', (e) => {
    const pid = e.projectId;
    if (e.type.startsWith('device.')) { invalidate(keys.devices); invalidate(keys.doctor); return; }
    // An agent started, stopped, needs input or has a problem: the orchestrator tree and its project's sessions.
    if (e.type.startsWith('agent.')) { invalidate(keys.orchestrator); if (pid) invalidate(keys.sessions(pid)); return; }
    if (!pid) return;
    invalidate(keys.summary(pid));
    if (e.type === 'testcases.changed') { invalidate(keys.testCases(pid)); invalidate(keys.regeneration(pid)); invalidate(keys.generation(pid)); invalidate(keys.project(pid)); invalidate(keys.passes(pid)); }
    else if (e.type === 'bug.created' || e.type === 'bug.updated') { invalidate(keys.bugs(pid)); invalidate(keys.artifacts(pid)); invalidate(keys.passes(pid)); }
    else if (e.type === 'script.saved') invalidate(keys.scripts(pid));
    else if (e.type.startsWith('run.')) { invalidate(keys.runs(pid)); invalidate(keys.testCases(pid)); invalidate(keys.passes(pid)); }
  }), []);
}
