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
