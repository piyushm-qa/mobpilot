import type { Avd, Device, DeviceDetail, MobScript, RunResult } from '@mobpilot/shared';
import type { Project } from '@mobpilot/core-engine';
import type { RunRecord, RunRecordSummary } from '@mobpilot/report-store';
import type { WebhookRegistration } from '@mobpilot/webhooks';

export const BASE = 'http://127.0.0.1:8686/api/v1';

export interface VisualDiffResult {
  width: number;
  height: number;
  mismatchPixels: number;
  mismatchRatio: number;
  diffImageBase64: string;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init);
  if (!res.ok) throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json() as Promise<T>;
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const api = {
  // devices
  listDevices: () => req<Device[]>('/devices'),
  getDevice: (id: string) => req<DeviceDetail>(`/devices/${encodeURIComponent(id)}`),
  startBridge: (id: string) => req(`/devices/${encodeURIComponent(id)}/bridge`, { method: 'POST' }),
  stopBridge: (id: string) => req(`/devices/${encodeURIComponent(id)}/bridge`, { method: 'DELETE' }),
  screenshotUrl: (id: string) => `${BASE}/devices/${encodeURIComponent(id)}/screenshot`,
  // emulators
  listEmulators: () => req<Avd[]>('/emulators'),
  startEmulator: (name: string) => req('/emulators', json({ name })),
  stopEmulator: (id: string) => req(`/emulators/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // dsl + projects
  executeDsl: (deviceId: string, script: MobScript) =>
    req<RunResult>('/dsl/execute', json({ deviceId, script })),
  listProjects: () => req<Project[]>('/projects'),
  runTest: (projectId: string, name: string, deviceId: string) =>
    req<RunResult>(
      `/projects/${encodeURIComponent(projectId)}/tests/${encodeURIComponent(name)}/run`,
      json({ deviceId }),
    ),
  // runs
  listRuns: () => req<RunRecordSummary[]>('/runs'),
  getRun: (id: string) => req<RunRecord>(`/runs/${encodeURIComponent(id)}`),
  reportUrl: (id: string) => `${BASE}/runs/${encodeURIComponent(id)}/report`,
  // webhooks
  listWebhooks: () => req<WebhookRegistration[]>('/webhooks'),
  registerWebhook: (url: string, headers?: Record<string, string>) =>
    req<WebhookRegistration>('/webhooks', json({ url, ...(headers ? { headers } : {}) })),
  removeWebhook: (id: string) =>
    fetch(`${BASE}/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // apps
  listApps: (deviceId: string) =>
    req<{ packageName: string }[]>(`/devices/${encodeURIComponent(deviceId)}/apps`),
  // visual diff
  visualDiff: (body: { deviceId: string; reference: { kind: 'figma'; fileKey: string; nodeId: string } }) =>
    req<VisualDiffResult>('/visual-diff', json(body)),
  figmaImageUrl: (fileKey: string, nodeId: string) =>
    `${BASE}/figma/files/${encodeURIComponent(fileKey)}/nodes/${encodeURIComponent(nodeId)}/image`,
  listFigmaFrames: (fileKey: string) =>
    req<{ frames: { id: string; name: string; page: string; type: string }[] }>(
      `/figma/files/${encodeURIComponent(fileKey)}/frames`,
    ),
  listFigmaFlows: (fileKey: string) =>
    req<{
      flows: {
        id: string;
        name: string;
        page: string;
        frames: { id: string; name: string; page: string; type: string }[];
      }[];
    }>(`/figma/files/${encodeURIComponent(fileKey)}/flows`),
  // Send a follow-up user message into a live agent session.
  agentReply: (sessionId: string, text: string) =>
    req<{ delivered: true }>('/agent/reply', json({ sessionId, text })),
  // Kill a live agent run on the backend (terminates the Claude subprocess).
  stopAgentSession: (sessionId: string) =>
    fetch(`${BASE}/agent/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' })
      .then((r) => r.ok),
  // scrcpy live mirror
  // Local file fetch — used to render bug attachment screenshots inline.
  fileUrl: (absolutePath: string) =>
    `${BASE}/files?path=${encodeURIComponent(absolutePath)}`,
  // Launch an installed app on a device by running a one-step open_app DSL.
  openApp: (deviceId: string, packageName: string) =>
    req<unknown>('/dsl/execute', json({
      deviceId,
      script: {
        version: 1,
        name: 'launch',
        steps: [{ action: 'open_app', package: packageName }],
      },
    })),
  startMirror: (deviceId: string, title?: string) =>
    req<{ running: boolean; pid: number | null }>(
      `/devices/${encodeURIComponent(deviceId)}/mirror`,
      json({ title }),
    ),
  stopMirror: (deviceId: string) =>
    fetch(`${BASE}/devices/${encodeURIComponent(deviceId)}/mirror`, { method: 'DELETE' })
      .then((r) => r.json() as Promise<{ running: boolean; killed?: boolean }>),
  // ─── Script tab (Maestro YAML / Playwright JS) ──────────────────────────
  getScript: (projectId: string, sessionId: string, lang: 'yaml' | 'javascript') =>
    req<{ language: 'yaml' | 'javascript'; content: string }>(
      `/scripts/${encodeURIComponent(projectId)}/${encodeURIComponent(sessionId)}?lang=${lang}`,
    ),
  saveScript: (projectId: string, sessionId: string, content: string, language: 'yaml' | 'javascript') =>
    req<{ ok: true }>(
      `/scripts/${encodeURIComponent(projectId)}/${encodeURIComponent(sessionId)}`,
      json({ content, language }),
    ),
  runScript: (
    projectId: string,
    sessionId: string,
    body: { platform: 'Mob' | 'Web'; deviceId?: string; startUrl?: string },
  ) =>
    req<{ passed: boolean; output: string; durationMs: number }>(
      `/scripts/${encodeURIComponent(projectId)}/${encodeURIComponent(sessionId)}/run`,
      json(body),
    ),
  scriptStreamUrl: (projectId: string, sessionId: string, lang: 'yaml' | 'javascript') =>
    `${BASE}/scripts/${encodeURIComponent(projectId)}/${encodeURIComponent(sessionId)}/stream?lang=${lang}`,
  closeWebRunner: (projectId: string) =>
    fetch(`${BASE}/scripts/${encodeURIComponent(projectId)}/runner`, { method: 'DELETE' })
      .then((r) => r.ok),
  // ─── Web runner mirror + URL bar ────────────────────────────────────────
  startWebRunner: (projectId: string, startUrl: string) =>
    req<{ running: true; url: string }>(
      `/web-runner/${encodeURIComponent(projectId)}/start`,
      json({ startUrl }),
    ),
  webScreenshotUrl: (projectId: string, startUrl?: string) => {
    const q = startUrl ? `?startUrl=${encodeURIComponent(startUrl)}` : '';
    return `${BASE}/web-runner/${encodeURIComponent(projectId)}/screenshot${q}`;
  },
  webGoto: (projectId: string, url: string) =>
    req<{ url: string }>(
      `/web-runner/${encodeURIComponent(projectId)}/goto`,
      json({ url }),
    ),
  webNav: (projectId: string, action: 'back' | 'forward' | 'reload') =>
    req<{ url: string }>(
      `/web-runner/${encodeURIComponent(projectId)}/${action}`,
      json({}),
    ),
  // SSE URLs (consumed via EventSource in later views)
  eventsUrl: () => `${BASE}/events`,
  logsUrl: (id: string, filter?: { level?: string; tag?: string }) => {
    const q = new URLSearchParams();
    if (filter?.level) q.set('level', filter.level);
    if (filter?.tag) q.set('tag', filter.tag);
    const qs = q.toString();
    return `${BASE}/devices/${encodeURIComponent(id)}/logs${qs ? `?${qs}` : ''}`;
  },
  metricsUrl: (id: string, pkg?: string) => {
    const qs = pkg ? `?package=${encodeURIComponent(pkg)}` : '';
    return `${BASE}/devices/${encodeURIComponent(id)}/metrics${qs}`;
  },
};
