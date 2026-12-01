// Typed data hooks over the query cache, plus the live server-event bridge.
import { useEffect } from 'react';
import type {
  Artifact, Insight, InsightReport,
  AppSettings, Avd, Bug, Device, DeviceDetail, DoctorCheck, Project, ProjectDoc, RegenerationView, Run, Script, Session, TestCase, WebhookSubscription,
} from '@mobpilot/shared';
import { get, subscribe } from './api';
import { invalidate, useQuery } from './query';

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
  devices: 'devices',
  emulators: 'emulators',
  settings: 'settings',
  doctor: 'doctor',
  webhooks: 'webhooks',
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
export const useDeviceDetail = (id: string | null) => useQuery(id ? `devices/${id}` : null, () => get<DeviceDetail>(`/devices/${id}`));
export const useEmulators = () => useQuery(keys.emulators, () => get<Avd[]>('/emulators'));
export const useSettings = () => useQuery(keys.settings, () => get<AppSettings>('/settings'));
export const useDoctor = () => useQuery(keys.doctor, () => get<DoctorCheck[]>('/system/doctor'));
export const useWebhooks = () => useQuery(keys.webhooks, () => get<WebhookSubscription[]>('/webhooks'));

/** Keeps cached data fresh from the server-wide event stream. */
export function useServerEvents(): void {
  useEffect(() => subscribe<{ type: string; projectId?: string }>('/events', (e) => {
    const pid = e.projectId;
    if (e.type.startsWith('device.')) { invalidate(keys.devices); invalidate(keys.doctor); return; }
    if (!pid) return;
    invalidate(keys.summary(pid));
    if (e.type === 'testcases.changed') { invalidate(keys.testCases(pid)); invalidate(keys.regeneration(pid)); invalidate(keys.generation(pid)); invalidate(keys.project(pid)); }
    else if (e.type === 'bug.created') { invalidate(keys.bugs(pid)); invalidate(keys.artifacts(pid)); }
    else if (e.type === 'script.saved') invalidate(keys.scripts(pid));
    else if (e.type.startsWith('run.')) { invalidate(keys.runs(pid)); invalidate(keys.testCases(pid)); }
  }), []);
}
