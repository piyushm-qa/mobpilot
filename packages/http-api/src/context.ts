import type { DeviceEngine } from '@mobpilot/core-engine';
import type { AppiumServer, RuntimeEnv } from '@mobpilot/appium-runner';
import type { DoctorContext } from '@mobpilot/doctor';
import type { Store } from '@mobpilot/store';
import type { EventBus } from '@mobpilot/webhooks';
import type { WebhookStore } from '@mobpilot/webhooks';
import type { AccountService } from './services/accounts';
import type { AgentManager } from './services/agents';
import type { HarnessService } from './services/harnesses';
import type { Orchestrator } from './services/orchestrator';
import type { TeamService } from './services/teams';
import type { RunManager } from './services/runs';
import type { SettingsService } from './services/settings';
import type { RecordingService } from './services/recordings';
import type { AuditService } from './services/audits';
import type { HostPathPurpose } from './security/host-paths';
import type { MemoryService } from './services/memory';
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
  /** Whether Claude Code and Codex can run agents, and Codex's models (Settings → Agent). */
  harnesses: HarnessService;
  /** The accounts agents run on, in fallback order, and signing them in (Settings → Agent). */
  accounts: AccountService;
  /** The agents' working folder, with the MobPilot guides (read_file opens them for Codex agents). */
  agentDir: string;
  /** Limits, phone and portal locks, team runs and the Settings → Orchestrator tree, for every agent. */
  orchestrator: Orchestrator;
  /** Team runs: a lead and one agent per portal or phone, and their hand-offs. */
  teams: TeamService;
  /** MobPilot's memory for agents (Settings → Memory): rules, facts, session notes and the sessions' search index. */
  memory: MemoryService;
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
