import type { DeviceEngine } from '@mobpilot/core-engine';
import type { AppiumServer, RuntimeEnv } from '@mobpilot/appium-runner';
import type { DoctorContext } from '@mobpilot/doctor';
import type { Store } from '@mobpilot/store';
import type { EventBus } from '@mobpilot/webhooks';
import type { WebhookStore } from '@mobpilot/webhooks';
import type { AgentManager } from './services/agents';
import type { RunManager } from './services/runs';
import type { SettingsService } from './services/settings';
import type { RecordingService } from './services/recordings';
import type { AuditService } from './services/audits';
import type { HostPathPurpose } from './security/host-paths';
import type { PdfRenderer } from './routes/reports';
import type { BugRegion } from '@mobpilot/shared';

export interface ServerContext {
  engine: DeviceEngine;
  store: Store;
  bus: EventBus;
  /** UI-only live events (mirror action overlays, recording state) — never sent to webhooks. */
  live: EventBus;
  recordings: RecordingService;
  audits: AuditService;
  settings: SettingsService;
  runtime: RuntimeEnv;
  appium: AppiumServer;
  runs: RunManager;
  agents: AgentManager;
  webhooks: WebhookStore;
  doctor: () => Promise<DoctorContext>;
  /** Accepts a host path only inside the workspace or chosen by the user in a dialog (see security/host-paths). */
  checkHostPath: (path: string, purpose: HostPathPurpose) => string;
  /** fetch for calls to outside services (Jira, ClickUp, webhooks): https only, no metadata/link-local, timeout. */
  safeFetch: typeof fetch;
  /** PDF rendering supplied by the desktop app; undefined in tests/headless. */
  pdf?: PdfRenderer;
  /** Draws labelled highlight boxes on a screenshot (desktop app); the built-in fallback has no labels. */
  annotator?: (png: Buffer, regions: BugRegion[]) => Promise<Buffer>;
}
