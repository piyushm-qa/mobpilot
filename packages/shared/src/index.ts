// ─── Devices ────────────────────────────────────────────────────────────────

export type DeviceState = 'device' | 'offline' | 'unauthorized';

export interface Device {
  id: string;            // adb serial
  name: string;
  platform: 'android';
  state: DeviceState;
  isEmulator: boolean;
}

export interface Screen {
  width: number;
  height: number;
  density: number;
}

export interface DeviceDetail extends Device {
  model: string;
  manufacturer: string;
  androidVersion: string;
  apiLevel: number;
  screen: Screen;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface UiNode {
  text: string;
  resourceId: string;
  className: string;
  contentDesc: string;
  packageName?: string;
  bounds: Bounds;
  clickable: boolean;
  enabled: boolean;
  focused: boolean;
  scrollable?: boolean;
  checkable?: boolean;
  checked?: boolean;
  password?: boolean;
  children: UiNode[];
}

export interface AppInfo {
  packageName: string;
  /** Preinstalled/system package (false = installed by the user). */
  system?: boolean;
}

export interface Avd {
  name: string;
}

export type KeyCode =
  | 'HOME' | 'BACK' | 'MENU' | 'POWER'
  | 'VOLUME_UP' | 'VOLUME_DOWN' | 'ENTER' | 'APP_SWITCH' | 'DEL' | 'TAB';

export type LogLevel = 'V' | 'D' | 'I' | 'W' | 'E' | 'F';

/** Ordinal severity for LogLevel — higher means more severe. */
export const LOG_LEVEL_ORDER: Record<LogLevel, number> = {
  V: 0, D: 1, I: 2, W: 3, E: 4, F: 5,
};

export interface LogLine {
  timestamp: string;   // "MM-DD HH:MM:SS.mmm" as adb emits it
  pid: number;
  tid: number;
  level: LogLevel;
  tag: string;
  message: string;
}

export interface LogFilter {
  level?: LogLevel;    // minimum severity to include
  tag?: string;        // substring match on tag
  process?: number;    // exact pid match
  message?: string;    // substring match on message
}

export interface MetricSample {
  timestamp: string;          // ISO-8601
  cpuPercent: number;         // total system CPU usage
  memoryMb: number | null;    // app PSS in MB; null when no package is given
  batteryLevel: number;       // 0–100
  batteryTemperature: number; // degrees Celsius
}

export type DeviceEventType = 'device.connected' | 'device.disconnected';

export type DeviceEvent = {
  type: DeviceEventType;
  timestamp: string;   // ISO-8601
  deviceId: string;
};

export type InputCommand =
  | { action: 'tap'; x: number; y: number }
  | { action: 'swipe'; from: Point; to: Point; durationMs?: number }
  | { action: 'text'; text: string }
  | { action: 'key'; key: KeyCode };

// ─── Locators ───────────────────────────────────────────────────────────────

/** Appium locator strategies, in MobPilot's order of preference. */
export type LocatorStrategy = 'accessibility id' | 'id' | '-android uiautomator' | 'xpath';

export interface RankedLocator {
  strategy: LocatorStrategy;
  value: string;
  /** Number of nodes on the current screen the locator matches. 1 = unique. */
  matches: number;
  /** WebdriverIO selector string usable as `$('<selector>')`. */
  wdio: string;
}

export interface InspectedNode {
  /** Path of child indexes from the root, e.g. "0.2.1". Stable within one dump. */
  path: string;
  node: Omit<UiNode, 'children'>;
  locators: RankedLocator[];
  /** Accessibility findings, e.g. "Clickable element has no content-desc". */
  a11y: string[];
}

// ─── Projects & documents ───────────────────────────────────────────────────

export type ProjectPlatform = 'android' | 'web';
export type ProjectEnv = 'Dev' | 'UAT' | 'Prod';

export interface Project {
  id: string;
  name: string;
  platform: ProjectPlatform;
  /** Android: package under test, e.g. com.example.app */
  appPackage?: string;
  /** Android: launch activity; optional, Appium resolves it when omitted. */
  appActivity?: string;
  /** Web: base URL under test. Android: optional companion web app (e.g. admin panel) tested alongside the app. */
  startUrl?: string;
  env: ProjectEnv;
  /** Short module code used for test-case ids, e.g. LOGIN → TC_LOGIN_001. */
  module: string;
  description: string;
  /** Free-form instructions appended to every agent run. */
  agentInstructions: string;
  createdAt: string;
  updatedAt: string;
}

export type ProjectInput = Omit<Project, 'id' | 'createdAt' | 'updatedAt'>;

/** Which screen an agent action targets: the Android app or the browser. */
export type Surface = 'app' | 'web';

/** True for an Android project that also has a web app (admin panel) under test. */
export function hasCompanionWeb(p: Pick<Project, 'platform' | 'startUrl'>): boolean {
  return p.platform === 'android' && !!p.startUrl;
}

export type DocKind = 'sow' | 'prd' | 'spec' | 'test-plan' | 'credentials' | 'other';

export interface ProjectDoc {
  id: string;
  projectId: string;
  name: string;
  kind: DocKind;
  mime: string;
  size: number;
  /** Absolute path of the stored original. */
  path: string;
  /** Absolute path of an extracted plain-text copy (docx/html), when produced. */
  textPath?: string;
  addedAt: string;
}

// ─── Agent sessions ─────────────────────────────────────────────────────────

export type SessionMode = 'kickoff' | 'explore' | 'generate' | 'heal' | 'chat';
export type SessionStatus = 'running' | 'waiting' | 'done' | 'error' | 'stopped';

export interface Session {
  id: string;
  projectId: string;
  title: string;
  mode: SessionMode;
  status: SessionStatus;
  deviceId?: string;
  /** Claude CLI session id — lets a finished session be resumed with --resume. */
  claudeSessionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionOption {
  label: string;
  description?: string;
}

/** What kind of defect a bug is; drives the highlight shape and whether a video helps. */
export type BugCategory = 'UI' | 'Functional' | 'Performance' | 'Crash' | 'Accessibility' | 'Content';
export const BUG_CATEGORIES: BugCategory[] = ['UI', 'Functional', 'Performance', 'Crash', 'Accessibility', 'Content'];

/** Area of the screenshot the bug is about, in screenshot pixels. */
export interface BugRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  shape: 'rect' | 'circle';
  /** Short text drawn next to the box, saying what is wrong there (e.g. "…and a separate 'Grade A'"). */
  label?: string;
}

/** Android app → "Mobile", web → "Web": the platform part of a bug title. */
export function platformLabel(p: Pick<Project, 'platform'>, surface?: Surface): string {
  return surface === 'web' || p.platform === 'web' ? 'Web' : 'Mobile';
}

/**
 * Bug titles read "Module – Platform – Environment – what is wrong", e.g.
 * "Farmer Profile Setup – Mobile – Dev – Country and Phone Country Code Do Not Stay in Sync".
 * A "[Module] …" prefix on the summary supplies the module; a title already in this
 * format is left unchanged.
 */
export function composeBugTitle(module: string | undefined, platform: string, env: string, summary: string): string {
  const s = summary.trim().replace(/^\[([^\]]+)\]\s*/, (_m, mod: string) => { module ??= mod; return ''; });
  if (new RegExp(`(^|– )${platform} – ${env} – `).test(s)) return s;
  return [module?.trim(), platform, env, s].filter(Boolean).join(' – ');
}

/** A bug the agent found, shown to the user for review before it is saved. */
export interface BugDraft {
  title: string;
  description: string;
  category: BugCategory;
  severity: Priority;
  priority?: Priority;
  reproducibility?: 'Always' | 'Intermittent' | 'Once';
  preconditions?: string;
  testData?: string;
  steps: string[];
  expected: string;
  actual: string;
  testCaseCode?: string;
  /** Clean screenshot + the annotated copy (red dotted highlight). */
  screenshot?: string;
  annotated?: string;
  /** Screen recording artifact id, when the bug needs motion to understand. */
  video?: string;
  /** First highlighted area (kept for older screens); `regions` has all of them. */
  region?: BugRegion;
  regions?: BugRegion[];
  /** Screen or feature the bug is in, e.g. "Farmer Profile Setup". */
  module?: string;
  /** E.g. "Requirements-dependent verification candidate, not a confirmed defect." */
  note?: string;
  /** Extra artifact ids (logs, more screenshots). */
  attachments: string[];
  deviceId?: string;
  /** Android projects with a web panel: which screen the bug is on. */
  surface?: Surface;
}

export const BUG_ACTIONS = { save: 'Save bug', discard: 'Not a bug', stop: 'Save & stop testing' } as const;

export interface AgentQuestion {
  id: string;
  sessionId: string;
  kind: 'question' | 'approval' | 'bug';
  /** For kind "bug": the finding under review. */
  bug?: BugDraft;
  header?: string;
  question: string;
  /** Markdown body shown with an approval request (e.g. the proposed test plan). */
  body?: string;
  options: QuestionOption[];
  multiSelect: boolean;
  allowFreeText: boolean;
  createdAt: string;
  answer?: QuestionAnswer;
}

export interface QuestionAnswer {
  selected: string[];
  text?: string;
  /** For approvals: true = approved. */
  approved?: boolean;
  /** For bug reviews: the saved bug's id. */
  bugId?: string;
  answeredAt: string;
}

export interface TodoItem {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  activeForm?: string;
}

/** Event as persisted for a session and streamed to the renderer. */
export type AgentEvent =
  | { kind: 'init'; claudeSessionId: string; model?: string; tools?: string[] }
  | { kind: 'text'; text: string; messageId?: string }
  | { kind: 'text_delta'; text: string; messageId?: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'tool_use'; toolUseId: string; toolName: string; input: unknown }
  | { kind: 'tool_result'; toolUseId: string; isError: boolean; text: string; images?: { data: string; mimeType: string }[] }
  | { kind: 'todos'; todos: TodoItem[] }
  | { kind: 'question'; question: AgentQuestion }
  | { kind: 'answer'; questionId: string; answer: QuestionAnswer }
  | { kind: 'user'; text: string }
  | { kind: 'result'; isError: boolean; summary: string; costUsd?: number; durationMs?: number }
  | { kind: 'status'; status: SessionStatus }
  | { kind: 'error'; message: string }
  | { kind: 'entity'; entity: 'testcase' | 'bug' | 'script' | 'run' | 'artifact'; id: string };

export type StoredEvent = AgentEvent & { seq: number; ts: string };

// ─── QA artefacts ───────────────────────────────────────────────────────────

export type Priority = 'Critical' | 'High' | 'Medium' | 'Low';
export type TestCaseStatus = 'draft' | 'pending' | 'passed' | 'failed' | 'blocked';

export interface TestCase {
  id: string;
  projectId: string;
  sessionId?: string;
  /** Human id, e.g. TC_LOGIN_001. */
  code: string;
  title: string;
  module: string;
  type: 'Functional' | 'UI' | 'Negative' | 'Regression' | 'Smoke' | 'Accessibility' | 'Performance';
  priority: Priority;
  preconditions: string;
  /** Concrete input data, e.g. "email: qa+1@example.com / password: Secret123". */
  testData?: string;
  steps: string[];
  expected: string;
  status: TestCaseStatus;
  /** Free-form result note set after execution. */
  actual?: string;
  createdAt: string;
  updatedAt: string;
}

export type BugStatus = 'open' | 'filed' | 'closed';

export interface Bug {
  id: string;
  projectId: string;
  sessionId?: string;
  testCaseCode?: string;
  title: string;
  /** Short summary shown under the title. */
  description?: string;
  category?: BugCategory;
  /** First highlighted area (kept for older screens); `regions` has all of them. */
  region?: BugRegion;
  regions?: BugRegion[];
  /** Screen or feature the bug is in. */
  module?: string;
  /** Caveat shown with the bug, e.g. that it still needs verification against the requirements. */
  note?: string;
  /** Impact on the product. */
  severity: Priority;
  /** Urgency to fix (business decision); defaults to severity. */
  priority?: Priority;
  reproducibility?: 'Always' | 'Intermittent' | 'Once';
  preconditions?: string;
  testData?: string;
  steps: string[];
  expected: string;
  actual: string;
  environment: string;
  /** Artifact ids (screenshots, videos, logs); the annotated screenshot comes first. */
  attachments: string[];
  status: BugStatus;
  external?: { system: 'clickup' | 'jira'; id: string; url: string };
  createdAt: string;
  updatedAt: string;
}

export type ScriptFramework = 'appium-wdio' | 'playwright';

export interface Script {
  id: string;
  projectId: string;
  sessionId?: string;
  name: string;
  framework: ScriptFramework;
  /**
   * Project-relative file map. Appium: `specs/*.e2e.ts` + `pages/*.page.ts`.
   * Playwright: `tests/*.spec.ts` + `pages/*.ts`.
   */
  files: Record<string, string>;
  /** The spec file to execute, a key of `files`. */
  entry: string;
  /** Test-case codes this script covers. */
  covers: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type RunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'error' | 'cancelled';

export interface RunTestResult {
  title: string;
  status: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  error?: string;
  /** Artifact id of the screenshot captured at failure / end of test. */
  screenshot?: string;
}

export interface Run {
  id: string;
  projectId: string;
  scriptId: string;
  scriptName: string;
  scriptVersion: number;
  framework: ScriptFramework;
  status: RunStatus;
  deviceId?: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  tests: RunTestResult[];
  /** Artifact ids: screenshots, trace.zip, video, logcat. */
  artifacts: string[];
  /** Tail of the runner's combined stdout/stderr. */
  output: string;
  error?: string;
  /** True when this script version has both passed and failed runs. */
  flaky?: boolean;
}

export type ArtifactKind = 'screenshot' | 'trace' | 'video' | 'log' | 'report';

export interface Artifact {
  id: string;
  projectId: string;
  kind: ArtifactKind;
  /** Path relative to the project's artifacts directory. */
  file: string;
  mime: string;
  label?: string;
  createdAt: string;
}

// ─── Environment doctor ─────────────────────────────────────────────────────

export type CheckStatus = 'ok' | 'warn' | 'error' | 'checking';

export interface DoctorCheck {
  id: string;
  label: string;
  group: 'agent' | 'android' | 'web' | 'optional';
  required: boolean;
  status: CheckStatus;
  detail: string;
  version?: string;
  /** Automatic fix the app can run (POST /system/fix/:id). */
  fix?: { label: string };
  /** Manual instructions, markdown. */
  help?: string;
}

// ─── Settings & integrations ────────────────────────────────────────────────

export interface AppSettings {
  claudeBin?: string;
  androidHome?: string;
  /** Claude model alias passed with --model; empty = CLI default. */
  agentModel?: string;
  appiumPort: number;
  onboardingDone: boolean;
  /** Save bugs the agent reports straight away (true, default) instead of pausing for the user's review. */
  autoSaveBugs: boolean;
  clickup?: { listId: string; hasToken: boolean };
  jira?: { baseUrl: string; email: string; projectKey: string; issueType: string; hasToken: boolean };
}

export interface WebhookSubscription {
  id: string;
  url: string;
  events: string[];
  createdAt: string;
}

/** Any event published on the server bus and delivered to webhooks. */
export interface MobPilotEvent {
  type: string;
  timestamp: string;
  [key: string]: unknown;
}

// ─── Input limits (shared by the API and the UI) ────────────────────────────
// Sized for real projects: an SOW/PRD pasted into a description, long manual
// test steps, full stack traces in "actual". Whole documents belong in the
// project's Documents (40 MB each), not in text fields.

export const LIMITS = {
  projectName: 120,
  projectDescription: 100_000,
  agentInstructions: 100_000,
  moduleCode: 12,
  title: 500,
  longText: 50_000,
  step: 4_000,
  steps: 200,
  sessionGoal: 100_000,
  message: 100_000,
  scriptName: 120,
  docBytes: 40 * 1024 * 1024,
} as const;

/** Document types the agent can read (PDF/images natively, DOCX/HTML via text extraction). */
export const DOC_EXTENSIONS = ['.pdf', '.docx', '.md', '.markdown', '.txt', '.html', '.htm', '.csv', '.json', '.png', '.jpg', '.jpeg', '.webp'] as const;

// ─── Environment-vs-product error classification ────────────────────────────

const ENVIRONMENT_PATTERNS: RegExp[] = [
  /appium/i, /uiautomator2?/i, /\badb\b/i, /webdriver(io)?\b.*(session|connect)/i, /session not created/i,
  /could not (start|create|find) .*session/i, /ECONNREFUSED|ECONNRESET|EADDRINUSE|ENOENT|ETIMEDOUT/,
  /device (is )?(offline|not found|unauthorized|disconnected)/i, /no (android )?device/i,
  /instrumentation/i, /JAVA_HOME|ANDROID_HOME|ANDROID_SDK_ROOT/, /\bsdk\b.*not found/i,
  /compile error|SyntaxError|TypeError: .* is not a function|ReferenceError|Cannot find module/i,
  /spec failed to load|registered no tests|no tests found/i, /browserType\.launch|Executable doesn't exist|playwright install/i,
  /claude cli|not logged in|mcp server|mobpilot (api|token)/i, /run timed out|harness/i, /socket hang up/i,
];

/**
 * True when an error text describes the test environment/tooling (Appium,
 * ADB, device, runtime, script compilation) rather than the app under test.
 * Such failures must never become bugs; their test cases are "blocked".
 */
export function isEnvironmentError(text: string | undefined | null): boolean {
  if (!text) return false;
  return ENVIRONMENT_PATTERNS.some((re) => re.test(text));
}

/** Live action performed on a device/page by the agent or a script, for the mirror overlay. */
export interface ActionEvent {
  type: 'device.action' | 'web.action';
  timestamp: string;
  /** Device serial or web project id. */
  target: string;
  action: 'tap' | 'swipe' | 'type' | 'key' | 'click' | 'fill' | 'hover' | 'select' | 'press' | 'check';
  x?: number;
  y?: number;
  to?: { x: number; y: number };
  bounds?: { x: number; y: number; width: number; height: number };
  /** Human label, e.g. 'Tap "Sign in"' or 'Type "qa@example.com"'. */
  label?: string;
  source: 'agent' | 'user' | 'script';
}

/** Screen recording in progress on a device or the live browser. */
export interface RecordingState {
  recording: boolean;
  startedAt?: string;
  /** Hard stop (Android screenrecord caps at 3 minutes). */
  maxSeconds: number;
}

// ─── Build audit (pre-test static analysis of the app build) ──────────────

export type AuditSeverity = 'blocker' | 'high' | 'medium' | 'low' | 'info';
export type AuditArea = 'google-play' | 'apple' | 'security' | 'privacy' | 'permissions' | 'quality';
export const AUDIT_SEVERITIES: AuditSeverity[] = ['blocker', 'high', 'medium', 'low', 'info'];

/** A link to the official policy / guideline / documentation page behind a finding. */
export interface PolicyRef { source: 'Google Play' | 'Android' | 'Apple'; name: string; url: string }

export interface AuditFinding {
  id: string;
  area: AuditArea;
  severity: AuditSeverity;
  title: string;
  detail: string;
  /** What in the build triggered it (permission, SDK, host, file…). */
  affects?: string[];
  recommendation: string;
  policy?: PolicyRef[];
  /** A question only the team can answer (asked before testing). */
  clarify?: string;
  /** Reviewer decision, kept across re-audits of the same finding id. */
  status?: 'open' | 'fix' | 'accepted' | 'not-applicable';
  note?: string;
}

export type PermissionStatus = 'ok' | 'review' | 'restricted' | 'unnecessary' | 'deprecated';
export interface AuditPermission {
  name: string;
  /** e.g. "Camera" */
  label: string;
  protection: 'normal' | 'dangerous' | 'signature' | 'special' | 'system' | 'unknown';
  purpose: string;
  status: PermissionStatus;
  note?: string;
  maxSdk?: number;
  /** From the connected device, when the build came from it. */
  granted?: boolean;
  policy?: PolicyRef;
}

export interface AuditEndpoint {
  host: string;
  schemes: string[];
  /** first-party (looks like the app's own backend), sdk (a known vendor), third-party, or local/dev. */
  kind: 'first-party' | 'sdk' | 'third-party' | 'non-production';
  owner?: string;
  urls: string[];
}

export interface AuditSecret {
  kind: string;
  /** Masked: first and last characters only. */
  value: string;
  file: string;
  severity: AuditSeverity;
  note: string;
}

export type SdkCategory = 'framework' | 'analytics' | 'attribution' | 'ads' | 'crash' | 'push' | 'payments' | 'auth' | 'session-replay'
  | 'networking' | 'database' | 'maps' | 'media' | 'chat' | 'security' | 'ml' | 'ota-updates' | 'other';
export interface AuditSdk { id: string; name: string; category: SdkCategory; collects?: string; note?: string }

export interface AuditComponent { type: 'activity' | 'service' | 'receiver' | 'provider'; name: string; permission?: string; launcher?: boolean }

export interface BuildAudit {
  id: string;
  projectId: string;
  createdAt: string;
  source: { kind: 'device' | 'file'; deviceId?: string; path?: string; files: string[] };
  app: {
    packageName: string;
    versionName?: string;
    versionCode?: number;
    minSdk?: number;
    targetSdk?: number;
    compileSdk?: number;
    framework: string;
    debuggable: boolean;
    testOnly: boolean;
    allowBackup: boolean;
    usesCleartextTraffic: boolean | null;
    networkSecurityConfig: { present: boolean; cleartextDomains: string[]; userCerts: boolean; pinning: boolean; baseCleartext: boolean | null };
    sizeBytes: number;
    abis: string[];
    nativeLibs: number;
    /** null when there is no 64-bit native code to check. */
    pageSize16k: boolean | null;
    signing: { v1: boolean; v2plus: boolean; debugCert: boolean };
  };
  permissions: AuditPermission[];
  endpoints: AuditEndpoint[];
  /** Relative API routes found in code (e.g. Retrofit paths). */
  apiPaths: string[];
  secrets: AuditSecret[];
  sdks: AuditSdk[];
  exported: AuditComponent[];
  findings: AuditFinding[];
  counts: Record<AuditSeverity, number> & { clarify: number };
  /** Rule-set date, so readers know how current the store rules are. */
  rulesAsOf: string;
}
export { wrapUntrusted, UNTRUSTED_RULE } from './untrusted';
export { redactSecrets, redactUrl } from './redact';
