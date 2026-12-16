// ─── Devices ────────────────────────────────────────────────────────────────

export type DeviceState = 'device' | 'offline' | 'unauthorized';

export type DevicePlatform = 'android' | 'ios';

export interface Device {
  /** adb serial (Android) or UDID (iPhone). */
  id: string;
  name: string;
  platform: DevicePlatform;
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
  /** Android only. */
  androidVersion?: string;
  /** Android only. */
  apiLevel?: number;
  /** iPhone only, e.g. "17.4". */
  iosVersion?: string;
  /** In screenshot pixels, the unit taps and element bounds use on every platform. */
  screen: Screen;
}

/** "Android 14 (API 34)" or "iOS 17.4", for bug reports and device lists. */
export function deviceOsLabel(d: Pick<DeviceDetail, 'platform' | 'androidVersion' | 'apiLevel' | 'iosVersion'>): string {
  if (d.platform === 'ios') return `iOS ${d.iosVersion || 'unknown'}`;
  return `Android ${d.androidVersion || 'unknown'}${d.apiLevel ? ` (API ${d.apiLevel})` : ''}`;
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
  /** agent-device's ref for this node (e.g. "e12"), when the screen was read through agent-device. */
  ref?: string;
  children: UiNode[];
}

export interface AppInfo {
  /** Android package or iOS bundle ID. */
  packageName: string;
  /** Display name, when the platform reports one (iPhone). */
  name?: string;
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

/**
 * `measure_performance` on a phone. Every number is as measured; a metric that could not be measured is
 * absent and named in `unavailable` with the reason — never reported as 0.
 */
export interface PhonePerfReport {
  timestamp: string;
  deviceId: string;
  package: string;
  /** How the phone was read: agent-device (frames + memory) or adb only (memory, no frames). */
  driver: 'agent-device' | 'adb';
  /** Frame health over agent-device's sample window (since the app's last frame-stats reset). */
  frames?: { totalFrames: number; droppedFrames: number; droppedPercent: number; windowMs?: number; refreshRateHz?: number };
  /** App memory (proportional set size), in MB. */
  memory?: { pssMb: number; rssMb?: number; top?: { name: string; mb: number }[] };
  /** Whole-device CPU use from `dumpsys cpuinfo`. */
  cpuPercent?: number;
  battery?: { level: number; temperatureC: number };
  unavailable: Record<string, string>;
}

/** `measure_performance` on a web page: Core Web Vitals plus the requests that failed or were slowest. */
export interface WebPerfReport {
  timestamp: string;
  url: string;
  driver: 'agent-browser' | 'playwright';
  /** Milliseconds, except CLS (unitless). Absent = not measured on this page (e.g. INP needs an interaction). */
  vitals: { lcpMs?: number; fcpMs?: number; ttfbMs?: number; cls?: number; inpMs?: number };
  /** HTTP 400 and above, up to 50. Query values that look like credentials are shown as REDACTED. */
  failedRequests: { method: string; url: string; status: number }[];
  requestCount: number;
  /** Requests with no response: still loading, or failed before an answer (blocked, DNS, connection). */
  noResponseCount: number;
  /** The page was reloaded at this time to measure a fresh load; the requests are those of that load. */
  requestsSince: string;
  unavailable: Record<string, string>;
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
export type LocatorStrategy = 'accessibility id' | 'id' | '-android uiautomator' | '-ios predicate string' | '-ios class chain' | 'xpath';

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

/**
 * 'android' is a mobile app project: Android, iOS or both, tested on whichever device is connected.
 * The value is older than iOS support and kept so saved projects keep working.
 */
export type ProjectPlatform = 'android' | 'web';
export type ProjectEnv = 'Dev' | 'UAT' | 'Prod';
export type ProjectPurpose = 'qa' | 'insights';
/** True for a Product insights review project. */
export const isInsightsReview = (p: Pick<Project, 'purpose'>): boolean => p.purpose === 'insights';

/** The app under test on a device of this platform: the Android package or the iOS bundle ID. */
export function appIdFor(p: Pick<Project, 'appPackage' | 'iosBundleId'>, platform: DevicePlatform): string | undefined {
  return (platform === 'ios' ? p.iosBundleId : p.appPackage) || undefined;
}

/** "Android", "iOS" or "Android and iOS": which apps a mobile project tests. */
export function mobileKind(p: Pick<Project, 'appPackage' | 'iosBundleId'>): string {
  if (p.appPackage && p.iosBundleId) return 'Android and iOS';
  return p.iosBundleId ? 'iOS' : 'Android';
}

/** Every app ID a mobile project has, Android first, for wording that covers both ("com.shop, com.shop.ios"). */
export function appIds(p: Pick<Project, 'appPackage' | 'iosBundleId'>): string[] {
  return [...new Set([p.appPackage, p.iosBundleId].filter((x): x is string => !!x))];
}

export interface Project {
  id: string;
  name: string;
  platform: ProjectPlatform;
  /** Android: package under test, e.g. com.example.app */
  appPackage?: string;
  /** iOS: bundle ID under test, e.g. com.example.app. A mobile project has this, `appPackage`, or both. */
  iosBundleId?: string;
  /** Android: launch activity; optional, Appium resolves it when omitted. */
  appActivity?: string;
  /**
   * The main URL: always the first of `webUrls`. Web: the site under test (scripts start here).
   * Android: the web side opened first (e.g. the web version of the app or the admin panel).
   */
  startUrl?: string;
  /** Every web URL of the product: web version of the app, admin panel, other portals. First = `startUrl`. */
  webUrls?: ProjectUrl[];
  env: ProjectEnv;
  /** Short module code used for test-case ids, e.g. LOGIN → TC_LOGIN_001. */
  module: string;
  description: string;
  /** Free-form instructions appended to every agent run. */
  agentInstructions: string;
  /** Test-case modules by code (e.g. WFAUTH): a readable name and whether they test the app, the web or both. */
  modules?: Record<string, ProjectModule>;
  /** 'insights': a Product insights review (kept out of the QA project list). Missing = a QA project. */
  purpose?: ProjectPurpose;
  /** Product insights review: the version being written now (1, 2, 3… one per regeneration). */
  insightsVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export type ProjectInput = Omit<Project, 'id' | 'createdAt' | 'updatedAt'>;

export type ProjectUrlKind = 'web' | 'admin' | 'other';
export interface ProjectUrl {
  kind: ProjectUrlKind;
  url: string;
  /** Name for an "other" URL, e.g. "Vendor portal". */
  label?: string;
}
export const PROJECT_URL_KINDS: { kind: ProjectUrlKind; label: string }[] = [
  { kind: 'web', label: 'Web version of the app' },
  { kind: 'admin', label: 'Admin panel' },
  { kind: 'other', label: 'Other' },
];
export const MAX_PROJECT_URLS = 10;

/** What a project URL is, in words: its own name, else its kind. */
export function projectUrlName(u: ProjectUrl): string {
  return u.label?.trim() || PROJECT_URL_KINDS.find((k) => k.kind === u.kind)!.label;
}

/** A project's web URLs; projects saved before the list existed have only `startUrl`. */
export function projectUrls(p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>): ProjectUrl[] {
  if (p.webUrls?.length) return p.webUrls;
  return p.startUrl ? [{ kind: p.platform === 'web' ? 'web' : 'admin', url: p.startUrl }] : [];
}

/**
 * One browser tab per project URL. `key` is stable while the URL list stays the same and is what the agent
 * names a tab by ("admin-panel"); `name` is what the Studio shows ("Admin panel").
 */
export interface WebTab { key: string; name: string; url: string }

const TAB_NAMES: Record<ProjectUrlKind, string> = { web: 'Web app', admin: 'Admin panel', other: 'Other' };

/**
 * The browser tabs of a project, one per URL in the project's order: named after the URL ("Web app",
 * "Admin panel", or an "Other" URL's own name), with a number when two share a name ("Admin panel 2").
 */
export function projectWebTabs(p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>): WebTab[] {
  const seen = new Map<string, number>();
  const keys = new Set<string>();
  return projectUrls(p).map((u, i) => {
    const base = (u.kind === 'other' && u.label?.trim()) || TAB_NAMES[u.kind];
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    const name = n > 1 ? `${base} ${n}` : base;
    // A key the browser tool also accepts as a tab label: a letter first, then letters, digits, - or _.
    let key = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 40) || `site-${i + 1}`;
    while (keys.has(key)) key = `${key}-${i + 1}`;
    keys.add(key);
    return { key, name, url: u.url };
  });
}

/** The project tab `tab` names, by key or by name (any case). */
export function resolveWebTab(p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>, tab: string): WebTab | undefined {
  const t = tab.trim().toLowerCase();
  return projectWebTabs(p).find((w) => w.key === t || w.name.toLowerCase() === t);
}

/**
 * The project tab a page belongs to: the tab on the same site whose path the page's path starts with (the
 * longest such path, so /admin/users is the admin panel's even when the web app is the site's root).
 */
export function ownerTab(url: string, tabs: WebTab[], front?: string): WebTab | undefined {
  let target: URL;
  try { target = new URL(url); } catch { return undefined; }
  let best: { tab: WebTab; score: number } | undefined;
  for (const tab of tabs) {
    let u: URL;
    try { u = new URL(tab.url); } catch { continue; }
    if (u.origin !== target.origin) continue;
    const path = u.pathname.replace(/\/+$/, '');
    if (path && target.pathname !== path && !target.pathname.startsWith(`${path}/`)) continue;
    const score = path.length;
    if (!best || score > best.score || (score === best.score && tab.key === front)) best = { tab, score };
  }
  return best?.tab;
}

/** Which screen an agent action targets: the Android app or the browser. */
export type Surface = 'app' | 'web';

/** True for an Android project that also has a web side (web version, admin panel…) under test. */
export function hasCompanionWeb(p: Pick<Project, 'platform' | 'startUrl'>): boolean {
  return p.platform === 'android' && !!p.startUrl;
}

/** An Android project can also be tested on the web alone (no device) once it has a web URL. */
export function canTestOnWeb(p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>): boolean {
  return p.platform === 'android' && projectUrls(p).length > 0;
}

/** Where a test-case module's cases run: the Android app, the web side, or across both (parity, end-to-end flows). */
export type CasePlatform = 'app' | 'web' | 'both';
export const CASE_PLATFORMS: { value: CasePlatform; label: string }[] = [
  { value: 'app', label: 'Mobile' }, { value: 'web', label: 'Web' }, { value: 'both', label: 'Mobile + web' },
];
export const CASE_PLATFORM_LABEL: Record<CasePlatform, string> = { app: 'Mobile', web: 'Web', both: 'Mobile + web' };

/**
 * Where a case's expected result comes from. Only "sow" cases pass or fail against the contract; a
 * recommendation is an extra QA check, and a clarification waits for the PM/BA before it can pass or fail.
 */
export type CaseBasis = 'sow' | 'recommendation' | 'clarification';
export const CASE_BASES: { value: CaseBasis; label: string; hint: string }[] = [
  { value: 'sow', label: 'Confirmed SOW', hint: 'Stated in the approved scope: it passes or fails against it' },
  { value: 'recommendation', label: 'QA recommendation', hint: 'An extra robustness, security or usability check: not a contract defect on its own' },
  { value: 'clarification', label: 'Clarification needed', hint: 'The expected behaviour or value is not settled: ask the PM/BA before passing or failing it' },
];
export const CASE_BASIS_LABEL: Record<CaseBasis, string> = { sow: 'Confirmed SOW', recommendation: 'QA recommendation', clarification: 'Clarification needed' };
export interface ProjectModule {
  /** e.g. "Farmer web – Login" for WFAUTH. */
  name?: string;
  platform?: CasePlatform;
  /** The web portal its cases run on (a tab key, e.g. "admin-panel"), for projects with several web URLs. */
  portal?: string;
}

/** An Android project with a web side: its test cases split into App and Web. */
export function hasAppAndWeb(p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>): boolean {
  return canTestOnWeb(p);
}

/**
 * Whether the Test cases page shows the Mobile and Web tabs: an Android project with a web side, or any
 * project whose cases cover both, e.g. a web project whose scope of work also has a mobile app.
 */
export function splitsMobileAndWeb(p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>, platforms: Iterable<CasePlatform>): boolean {
  if (hasAppAndWeb(p)) return true;
  const s = new Set(platforms);
  return s.has('both') || (s.has('app') && s.has('web'));
}

const WEB_SIGNS = /\b(web|browser|admin panel|admin web|web panel|portal|url|click(s|ed)?|https?:\/\/|tab key|page reload|refresh the page)\b/i;
const APP_SIGNS = /\b(the app|app (is )?(installed|launched|opened)|mobile app|tap(s|ped)?|device|android|phone|swipe|airplane|install(ed)?|permission|push notification|long[- ]press|back button|keyboard)\b/i;

/**
 * Best guess for a module nobody labelled yet (cases written before modules had a platform):
 * reads the wording of its cases, e.g. "tap", "app installed" vs "click", "browser", "admin panel".
 */
export function guessModulePlatform(cases: Pick<TestCase, 'title' | 'preconditions' | 'steps' | 'expected'>[]): CasePlatform {
  let app = 0, web = 0, mixed = 0;
  for (const c of cases) {
    const t = [c.title, c.preconditions, ...c.steps, c.expected].join(' ');
    const a = APP_SIGNS.test(t), w = WEB_SIGNS.test(t);
    if (a && w) mixed++; else if (a) app++; else if (w) web++;
  }
  const n = cases.length || 1;
  if ((app / n >= 0.2 && web / n >= 0.2) || mixed / n >= 0.4) return 'both';
  return web > app ? 'web' : 'app';
}

/**
 * Platform of every module: what the project says, else Web on a web project, else a guess from the cases.
 * A web project can still have mobile-app modules (its scope of work covers both), so a saved platform wins.
 */
export function modulePlatforms(project: Pick<Project, 'platform' | 'modules'>, cases: Pick<TestCase, 'module' | 'title' | 'preconditions' | 'steps' | 'expected'>[]): Map<string, { platform: CasePlatform; guessed: boolean }> {
  const byModule = new Map<string, typeof cases>();
  for (const c of cases) {
    const list = byModule.get(c.module);
    if (list) list.push(c); else byModule.set(c.module, [c]);
  }
  const out = new Map<string, { platform: CasePlatform; guessed: boolean }>();
  for (const [m, cs] of byModule) {
    const set = project.modules?.[m]?.platform;
    if (set) out.set(m, { platform: set, guessed: false });
    else if (project.platform === 'web') out.set(m, { platform: 'web', guessed: false });
    else out.set(m, { platform: guessModulePlatform(cs), guessed: true });
  }
  return out;
}

/** Where one case runs: its own platform when it differs from its module (e.g. a global case), else the module's. */
export function casePlatform(c: Pick<TestCase, 'module' | 'platform'>, platforms: Map<string, { platform: CasePlatform }>): CasePlatform {
  return c.platform ?? platforms.get(c.module)?.platform ?? 'app';
}

/** True when a case of this platform belongs on the Mobile or Web tab ("both" shows on each). */
export const onPlatformTab = (platform: CasePlatform, tab: 'app' | 'web'): boolean => platform === 'both' || platform === tab;

export type DocKind = 'sow' | 'prd' | 'spec' | 'test-plan' | 'release-notes' | 'credentials' | 'other';
export const DOC_KIND_VALUES = ['sow', 'prd', 'spec', 'test-plan', 'release-notes', 'credentials', 'other'] as const satisfies readonly DocKind[];

/** Documents that describe what to build or test (a SOW, PRD, spec…): test cases can be generated from these. */
export const isScopeDoc = (d: Pick<ProjectDoc, 'kind'>): boolean => d.kind !== 'credentials';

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

export type SessionMode = 'kickoff' | 'explore' | 'generate' | 'heal' | 'chat' | 'regenerate' | 'testcases' | 'cleanup' | 'security' | 'insights' | 'retest' | 'regression';
/**
 * `queued`: a team member waiting for a free agent slot (Settings → Orchestrator limits).
 * `interrupted`: MobPilot closed while the agent was working; a message carries it on (--resume).
 */
export type SessionStatus = 'running' | 'waiting' | 'done' | 'error' | 'stopped' | 'queued' | 'interrupted';

/** Statuses in which an agent is busy with its work (its phone or portal is taken). */
export const isWorkingStatus = (s: SessionStatus): boolean => s === 'running' || s === 'waiting';

/** What a team member drives: one web portal (a tab key of `projectWebTabs`) or the phone app. */
export type SessionSurface = { kind: 'web'; tab: string } | { kind: 'app' };

/** A Claude Code helper (sub-agent) that an agent started, as the orchestrator saw it. */
export interface HelperRun {
  /** The Agent/Task tool call that started it. */
  id: string;
  /** Claude Code's sub-agent type, e.g. "general-purpose". */
  type?: string;
  description: string;
  status: 'running' | 'done' | 'error';
  startedAt: string;
  endedAt?: string;
  /** Tool calls the helper made. */
  steps: number;
  /** Started to run in the background while its agent carried on. */
  background?: boolean;
  /** Its last progress line, or what it reported at the end. */
  summary?: string;
}

export type AgentIssueKind = 'error' | 'mcp' | 'waiting' | 'stalled' | 'tool-errors' | 'interrupted' | 'queued' | 'handoff' | 'lock' | 'helper-drove';

/** A problem with an agent right now, shown in Settings → Orchestrator for review. */
export interface AgentIssue {
  kind: AgentIssueKind;
  message: string;
  at: string;
  /** The session event it points at, when there is one. */
  seq?: number;
}

/** What the orchestrator knows about an agent's work, kept on its session so it survives a restart. */
export interface SessionStats {
  lastActivityAt: string;
  /** The last thing the agent did, e.g. "web_act · admin-panel". */
  step?: string;
  /** What the turns so far cost at API prices (the CLI's estimate). */
  costUsd: number;
  /** Turns on a model MobPilot has no price for: counted in `tokens`, not in `costUsd`. */
  unpriced?: number;
  tokens: TokenUsage;
  turns: number;
  toolCalls: number;
  toolErrors: number;
  /** Failed tool calls in a row up to now. */
  errorStreak: number;
  lastError?: string;
  helpers: HelperRun[];
}

export interface Session {
  id: string;
  projectId: string;
  title: string;
  mode: SessionMode;
  /** How many test cases to write. */
  depth?: TestDepth;
  status: SessionStatus;
  deviceId?: string;
  /** 'web': an Android project tested on its web URLs only, without a device. */
  target?: 'web';
  /** The conversation's id in the program that runs it (Claude Code's session, Codex's thread): a finished session carries on from it. */
  claudeSessionId?: string;
  /** The program that runs this conversation. It changes only by a hand-over to the other program. Unset (older sessions): Claude Code. */
  harness?: AgentHarness;
  /** The model it runs on (empty: the program's own default). Unset (older sessions): its agent's Claude model. */
  model?: string;
  /** The account its conversation last ran on (Settings → Agent). Unset: this PC's sign-in. */
  accountId?: string;
  /**
   * The program and model the user moved this conversation to, from its next message: a new conversation there takes
   * over, with a summary of this one (a hand-over). Unset: it stays where it is.
   */
  handoverTo?: { harness: AgentHarness; model: string };
  /** The retest or regression pass this session works through. */
  passId?: string;
  /** A team run's lead or member: the team it belongs to (`Team.id`). */
  parentId?: string;
  /** In a team run: the lead (plans, starts and follows the members) or a member (tests one surface). Unset: a single agent. */
  role?: 'lead' | 'member';
  /** A member's phone or portal. */
  surface?: SessionSurface;
  stats?: SessionStats;
  /** Problems the orchestrator sees right now. */
  issues?: AgentIssue[];
  createdAt: string;
  updatedAt: string;
}

// ─── Team runs ──────────────────────────────────────────────────────────────

/** The phone, as a team-run surface (web portals are named by their tab key). */
export const APP_SURFACE = 'app';

export type TeamStatus = 'planning' | 'running' | 'done' | 'stopped' | 'error' | 'interrupted';

export interface TeamMember {
  sessionId: string;
  /** A portal's tab key, or `APP_SURFACE`. */
  surface: string;
  /** The modules the lead gave this member. */
  modules?: string[];
  /** The lead's note for this member. */
  brief?: string;
}

/**
 * A team run: one agent per surface (each web portal, and the phone) working at the same time. A lead agent
 * plans testing runs and starts the members; regression and retest passes start their members straight away.
 */
export interface Team {
  id: string;
  projectId: string;
  title: string;
  mode: SessionMode;
  depth?: TestDepth;
  /** The surfaces the user chose: portal tab keys and `APP_SURFACE`. */
  surfaces: string[];
  leadId?: string;
  passId?: string;
  deviceId?: string;
  members: TeamMember[];
  /** What the lead told every member: the approved plan, answers to its questions. */
  shared?: string;
  status: TeamStatus;
  createdAt: string;
  updatedAt: string;
}

export type HandoffStatus = 'open' | 'taken' | 'passed' | 'failed' | 'blocked' | 'cancelled';
export type HandoffResult = 'passed' | 'failed' | 'blocked';

/** A check one team member hands to the member that tests another surface (admin approves, user sees it). */
export interface Handoff {
  id: string;
  teamId: string;
  fromSession: string;
  fromSurface: string;
  toSurface: string;
  /** The member that took it. */
  toSession?: string;
  title: string;
  /** What to check on the other surface and what should be seen there. */
  check: string;
  /** The exact data the check needs (ids, names, test-account emails). Never passwords. */
  data?: string;
  caseCode?: string;
  status: HandoffStatus;
  /** The other side's result note. */
  note?: string;
  bugId?: string;
  createdAt: string;
  takenAt?: string;
  answeredAt?: string;
}

export const isHandoffOpen = (h: Pick<Handoff, 'status'>): boolean => h.status === 'open' || h.status === 'taken';

export interface TeamSurfaceOption { key: string; name: string; kind: 'web' | 'app'; url?: string }

/** What a team run can split across: the phone (mobile projects, when one is selected) and each web portal. */
export function teamSurfaces(p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>, deviceId?: string | null): TeamSurfaceOption[] {
  const out: TeamSurfaceOption[] = [];
  if (p.platform !== 'web' && deviceId) out.push({ key: APP_SURFACE, name: 'Phone', kind: 'app' });
  for (const t of projectWebTabs(p)) out.push({ key: t.key, name: t.name, kind: 'web', url: t.url });
  return out;
}

/** A surface key in words: "Phone", or the portal's name ("Admin panel"). */
export function surfaceName(p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>, key: string): string {
  if (key === APP_SURFACE) return 'Phone';
  if (key === 'web') return 'Any portal';
  return projectWebTabs(p).find((t) => t.key === key)?.name ?? key;
}

/** The surface key of a session's surface. */
export const sessionSurfaceKey = (s: SessionSurface): string => (s.kind === 'app' ? APP_SURFACE : s.tab);

/**
 * The surface a case runs on in a team run: its own portal, else its module's portal, else the phone for app
 * and cross-surface (app + web) cases, else the project's only portal. 'web' is a web case no portal claims:
 * any web member may take it.
 */
export function caseSurface(c: Pick<TestCase, 'module' | 'platform' | 'portal'>, p: Pick<Project, 'platform' | 'startUrl' | 'webUrls' | 'modules'>): string {
  const tabs = projectWebTabs(p);
  const mod = p.modules?.[c.module];
  const portal = c.portal ?? mod?.portal;
  if (portal && tabs.some((t) => t.key === portal)) return portal;
  const platform = p.platform === 'web' ? 'web' : (c.platform ?? mod?.platform ?? 'app');
  if (platform !== 'web') return APP_SURFACE;
  return tabs.length === 1 ? tabs[0]!.key : 'web';
}

/** The portal a web bug is on: its own `portal`, else the portal that owns the address in its environment line. */
export function bugPortal(b: Pick<Bug, 'portal' | 'environment'>, p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>): string | undefined {
  const tabs = projectWebTabs(p);
  if (b.portal && tabs.some((t) => t.key === b.portal)) return b.portal;
  const url = /https?:\/\/[^\s·,)]+/i.exec(b.environment ?? '')?.[0];
  return url ? ownerTab(url, tabs)?.key : tabs.length === 1 ? tabs[0]!.key : undefined;
}

/** The surface of a bug in a team run: the phone for app bugs, else its portal ('web' when none is known). */
export function bugTeamSurface(b: Pick<Bug, 'portal' | 'environment' | 'surface' | 'title'>, p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>): string {
  if (bugSurface(b, p) === 'app') return APP_SURFACE;
  return bugPortal(b, p) ?? 'web';
}

/** The surface of one place of a common bug. */
export function placeTeamSurface(b: Pick<Bug, 'portal' | 'environment' | 'surface' | 'title'>, place: Pick<BugPlace, 'portal' | 'environment'>, p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>): string {
  if (bugSurface(b, p) === 'app') return APP_SURFACE;
  return bugPortal({ portal: place.portal, environment: place.environment ?? '' }, p) ?? 'web';
}

/** Every surface a bug is on: one, or one per portal of a common bug's places. */
export function bugTeamSurfaces(b: Pick<Bug, 'portal' | 'environment' | 'surface' | 'title' | 'places'>, p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>): string[] {
  if (!isCommonBug(b)) return [bugTeamSurface(b, p)];
  return [...new Set(b.places!.map((x) => placeTeamSurface(b, x, p)))];
}

// ─── Orchestrator settings ──────────────────────────────────────────────────

export interface OrchestratorSettings {
  /** Agents working at once, across every project. */
  maxAgents: number;
  /** Agents working at once in one project. */
  maxPerProject: number;
  /** "Test portals in parallel" starts switched on for projects with two or more surfaces. */
  parallelByDefault: boolean;
  /** An agent with no activity for this many minutes is flagged as stuck. */
  stalledMinutes: number;
}

export const ORCHESTRATOR_DEFAULTS: OrchestratorSettings = { maxAgents: 6, maxPerProject: 4, parallelByDefault: true, stalledMinutes: 10 };
export const ORCHESTRATOR_BOUNDS = { maxAgents: { min: 1, max: 12 }, maxPerProject: { min: 1, max: 8 }, stalledMinutes: { min: 2, max: 120 } } as const;

/** The orchestrator settings with the defaults filled in. */
export function orchestratorSettings(s?: Pick<AppSettings, 'orchestrator'> | null): OrchestratorSettings {
  return { ...ORCHESTRATOR_DEFAULTS, ...(s?.orchestrator ?? {}) };
}

// ─── Orchestrator tree (Settings → Orchestrator) ────────────────────────────

export type OrchestratorView = 'working' | 'attention' | 'recent';

/** One agent (a session) in the orchestrator tree. */
export interface AgentNode {
  kind: 'agent';
  id: string;
  projectId: string;
  title: string;
  mode: SessionMode;
  role?: 'lead' | 'member';
  /** A member's phone or portal, in words too. */
  surface?: { key: string; name: string };
  status: SessionStatus;
  /** The agent's process is alive (it may be between turns). */
  live: boolean;
  deviceId?: string;
  passId?: string;
  teamId?: string;
  /** What runs it (Claude Code unless it says Codex) and its model. */
  harness?: AgentHarness;
  model?: string;
  /** The name of the account it runs on (Settings → Agent); unset for sessions from before accounts. */
  account?: string;
  createdAt: string;
  updatedAt: string;
  stats?: SessionStats;
  issues: AgentIssue[];
}

export interface HandoffCounts { open: number; passed: number; failed: number; blocked: number }

/** A team run in the orchestrator tree: its lead (if it has one) and one member per surface. */
export interface TeamNode {
  kind: 'team';
  id: string;
  projectId: string;
  title: string;
  mode: SessionMode;
  status: TeamStatus;
  surfaces: { key: string; name: string }[];
  passId?: string;
  createdAt: string;
  updatedAt: string;
  lastActivityAt: string;
  /** The lead's and the members' cost so far. */
  costUsd: number;
  /** Its agents' turns without a known price: not in `costUsd`. */
  unpriced?: number;
  handoffs: HandoffCounts;
  /** Problems across the lead and the members. */
  issues: number;
  children: AgentNode[];
}

export type OrchestratorNode = AgentNode | TeamNode;

export interface OrchestratorProject { id: string; name: string; insights?: boolean; nodes: OrchestratorNode[] }

export interface OrchestratorTree {
  limits: OrchestratorSettings;
  counts: { working: number; waiting: number; problems: number; queued: number };
  projects: OrchestratorProject[];
}

/** A failed step of an agent, for review: an error, or a tool call that failed. */
export interface AgentProblemEvent { seq: number; at: string; kind: 'error' | 'tool'; tool?: string; message: string }

/** Settings → Orchestrator's review pane for one agent. */
export interface AgentDetails {
  node: AgentNode;
  team?: TeamNode;
  problems: AgentProblemEvent[];
  /** A team member's hand-offs (sent and received), or every hand-off of a lead's team. */
  handoffs: Handoff[];
  /** The question the agent is waiting on, in a few words. */
  question?: string;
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

/**
 * The screen a bug is on. Bugs saved before `surface` existed are read from their title
 * ("Module – Web – Dev – …") or environment line ("Web · https://…").
 */
export function bugSurface(b: Pick<Bug, 'surface' | 'title' | 'environment'>, p: Pick<Project, 'platform'>): Surface {
  if (p.platform === 'web') return 'web';
  if (b.surface) return b.surface;
  const inTitle = /(?:^|– )(Mobile|Web) – (?:Dev|UAT|Prod) – /.exec(b.title)?.[1];
  if (inTitle) return inTitle === 'Web' ? 'web' : 'app';
  return /^Web ·/.test(b.environment ?? '') ? 'web' : 'app';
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

/** A bug title's parts: "Module – Platform – Environment – what is wrong" (or "[Module] what is wrong"). */
export function bugTitleParts(title: string): { module?: string; platform?: string; env?: string; summary: string } {
  const m = /^(?:(.*?) – )?(Mobile|Web) – (Dev|UAT|Prod) – (.+)$/s.exec(title.trim());
  if (m) return { ...(m[1] ? { module: m[1] } : {}), platform: m[2]!, env: m[3]!, summary: m[4]!.trim() };
  const b = /^\[([^\]]{1,60})\]\s*(.+)$/s.exec(title.trim());
  return b ? { module: b[1]!.trim(), summary: b[2]!.trim() } : { summary: title.trim() };
}

/** What stands in place of the module in the title of a bug found in two or more places. */
export const COMMON_BUG = 'Common bug';

/** "Common bug – Web – Dev – Placeholder text is cropped": the title of a bug found in several places. */
export function commonBugTitle(title: string, platform: string, env: string, summary?: string): string {
  const t = bugTitleParts(title);
  const what = summary?.trim() ? bugTitleParts(summary).summary : t.summary;
  return [COMMON_BUG, t.platform ?? platform, t.env ?? env, what].join(' – ');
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
  /** A web bug: the portal it was captured on (a tab key). */
  portal?: string;
  /** The environment line worked out when the evidence was captured (the portal's page, not the one in front later). */
  environment?: string;
  /** The same problem as a bug already saved: this finding becomes another place of it instead of a new bug. */
  sameAs?: { bugId: string; title: string; /** Places it has with this one. */ places: number };
  /** With `sameAs`: a title that fits every place, when the bug's own names only one. */
  commonTitle?: string;
}

export const BUG_ACTIONS = { save: 'Save bug', discard: 'Not a bug', stop: 'Save & stop testing' } as const;

export interface AgentQuestion {
  id: string;
  sessionId: string;
  kind: 'question' | 'approval' | 'bug' | 'cases' | 'cleanup';
  /** For kind "bug": the finding under review. */
  bug?: BugDraft;
  /** For kind "cases": the test cases the agent wants to write. */
  cases?: CasePlan;
  /** For kind "cleanup": the test cases the agent suggests to remove. */
  cleanup?: CleanupPlan;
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
  /** For "cases" and "cleanup": the ids the user took off the list. */
  removed?: string[];
  /** For bug reviews: the saved bug's id. */
  bugId?: string;
  /** For bug reviews: the finding was added to a common bug, which now has this many places. */
  places?: number;
  answeredAt: string;
}

export interface TodoItem {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  activeForm?: string;
}

/**
 * A picture in a tool result. The agent's stream carries it as base64 `data`; the session log
 * keeps only `file`, a screenshot saved beside the log and served by the API, so a long session's
 * log stays small enough to read.
 */
export interface ToolImage { mimeType: string; data?: string; file?: string }

/** Tokens the agent used. `cacheRead` is context the model read again from the prompt cache, `cacheWrite` context it added to it. */
export interface TokenUsage { input: number; output: number; cacheRead: number; cacheWrite: number }

/** Every token in `t`, cached context included. */
export function totalTokens(t: TokenUsage): number {
  return t.input + t.output + t.cacheRead + t.cacheWrite;
}

/** On the steps of a Claude Code helper (sub-agent): the Agent/Task tool call that started it. */
export interface HelperStep { parentToolUseId?: string }

/** Claude Code's tool that starts a helper (sub-agent): "Agent" in current CLIs, "Task" in older ones. */
export const HELPER_TOOLS: readonly string[] = ['Agent', 'Task'];

/** Event as persisted for a session and streamed to the renderer. */
export type AgentEvent =
  /** `mcpServers`: each MCP server's connection status as the CLI reports it (connected, failed, pending…). */
  | { kind: 'init'; claudeSessionId: string; model?: string; tools?: string[]; mcpServers?: { name: string; status: string }[] }
  | ({ kind: 'text'; text: string; messageId?: string } & HelperStep)
  | ({ kind: 'text_delta'; text: string; messageId?: string } & HelperStep)
  | ({ kind: 'thinking'; text: string } & HelperStep)
  | ({ kind: 'tool_use'; toolUseId: string; toolName: string; input: unknown } & HelperStep)
  | ({ kind: 'tool_result'; toolUseId: string; isError: boolean; text: string; images?: ToolImage[] } & HelperStep)
  | ({ kind: 'todos'; todos: TodoItem[] } & HelperStep)
  /**
   * A Claude Code helper (sub-agent) started, moved on or ended. `id` is the Agent/Task tool call that started
   * it; `summary` is its last progress line or its result's first line.
   */
  | { kind: 'helper'; id: string; status: 'running' | 'done' | 'error'; type?: string; description?: string; background?: boolean; summary?: string }
  /** A hand-off between team members, in both members' timelines (sent, taken, answered). */
  | { kind: 'handoff'; handoff: Handoff }
  | { kind: 'question'; question: AgentQuestion }
  | { kind: 'answer'; questionId: string; answer: QuestionAnswer }
  | { kind: 'user'; text: string }
  | {
    kind: 'result'; isError: boolean; summary: string;
    /** The Claude CLI's running cost total for its process: it grows over the turns of one process, so it is not this turn's cost. */
    costUsd?: number;
    durationMs?: number;
    /** What this turn cost, estimated by the CLI at API prices: the growth of `costUsd` since the process's previous turn. */
    turnCostUsd?: number;
    /** The tokens this turn used, the CLI's own side calls included. */
    tokens?: TokenUsage;
    /** The CLI's running token totals for its process. Only between the stream parser and the session, which turns them into `tokens`; never stored. */
    processTokens?: TokenUsage;
    /** The model's context window as the program counts it (Codex reports it), in tokens. */
    contextWindow?: number;
    /** The turn failed because the conversation no longer fits the model's context window. */
    tooLong?: true;
  }
  | { kind: 'status'; status: SessionStatus }
  /**
   * The conversation moved to another account (`to`), or stopped because none was free. Account names only, never
   * an email. `resetsAt`: when `from` resets, or with no `to`, the first account that does.
   */
  | { kind: 'account'; from?: string; to?: string; why: 'limit' | 'signed-out' | 'removed'; resetsAt?: string; what?: string }
  /**
   * The account can't go on: it reached its limit, or (`signedOut`) its sign-in or key no longer works. Only between
   * the program and the session, which moves the conversation to the next account; never stored.
   */
  | { kind: 'limit'; resetsAt?: string; what?: string; signedOut?: true }
  /**
   * How much of its limits the account has used, as the program reports it while it works (Claude Code's rate-limit
   * windows, Codex's rate limits). Only between the program and the session, which tells the accounts; never stored.
   */
  | { kind: 'usage'; usage: AccountUsage[] }
  | { kind: 'error'; message: string }
  /**
   * The conversation moved to another program or model in a new conversation that got a summary of this one
   * (`tokens` long) and the whole of it as a file. `pending`: the old model is writing its own hand-over note first.
   * `brief`: which summary of this session it got, for `GET …/handovers/:n`.
   */
  | { kind: 'handover'; from: { harness: AgentHarness; model: string }; to: { harness: AgentHarness; model: string }; why: 'chosen' | 'limit' | 'too-long' | 'gone'; pending?: true; tokens?: number; note?: true; brief?: number }
  /** The program shrank the conversation to fit the model's context window (by itself, or when MobPilot asked). Tokens before and after, when it says. */
  | { kind: 'compacted'; before?: number; after?: number; auto?: true }
  | { kind: 'entity'; entity: 'testcase' | 'bug' | 'script' | 'run' | 'artifact'; id: string };

export type StoredEvent = AgentEvent & { seq: number; ts: string };

// ─── QA artefacts ───────────────────────────────────────────────────────────

export type Priority = 'Critical' | 'High' | 'Medium' | 'Low';
export type TestCaseStatus = 'draft' | 'pending' | 'passed' | 'failed' | 'blocked';

/**
 * Test-case categories. Every module is covered across all of them that apply, so the counts per
 * module and type show where coverage is thin. (Content = spelling, grammar, labels and messages.)
 */
export const TEST_CASE_TYPES = [
  'Functional', 'Negative', 'Boundary', 'Edge Case', 'UI', 'Content', 'Usability', 'Security',
  'Accessibility', 'Performance', 'Compatibility', 'Regression', 'Smoke',
] as const;
export type TestCaseType = (typeof TEST_CASE_TYPES)[number];

export interface ModuleCoverage {
  module: string;
  total: number;
  byType: Partial<Record<TestCaseType, number>>;
}

/** Test cases counted per module and type (modules sorted by name). */
export function testCaseCoverage(cases: Pick<TestCase, 'module' | 'type'>[]): ModuleCoverage[] {
  const by = new Map<string, ModuleCoverage>();
  for (const c of cases) {
    const m = by.get(c.module) ?? { module: c.module, total: 0, byType: {} };
    m.total += 1;
    m.byType[c.type] = (m.byType[c.type] ?? 0) + 1;
    by.set(c.module, m);
  }
  return [...by.values()].sort((a, b) => a.module.localeCompare(b.module));
}

export interface TestCase {
  id: string;
  projectId: string;
  sessionId?: string;
  /** Human id, e.g. TC_LOGIN_001. */
  code: string;
  title: string;
  module: string;
  type: TestCaseType;
  priority: Priority;
  preconditions: string;
  /** Concrete input data, e.g. "email: qa+1@example.com / password: Secret123". */
  testData?: string;
  steps: string[];
  expected: string;
  status: TestCaseStatus;
  /** Why it is blocked (status "blocked" only). */
  blockedReason?: BlockedReason;
  /** Free-form result note set after execution. */
  actual?: string;
  /** The feature or action inside the module, e.g. "Email registration" in Registration & sign-in. */
  submodule?: string;
  /** The user role or system actor, e.g. "Course Creator", "AI Recommendation Engine". */
  role?: string;
  /** Only when this case runs somewhere else than its module (e.g. a global or cross-surface case). */
  platform?: CasePlatform;
  /** Only when this case runs on another web portal than its module's: the portal's tab key, e.g. "admin-panel". */
  portal?: string;
  /** Phase of the scope of work the feature belongs to, e.g. "Phase 1". */
  phase?: string;
  /** Delivery the case is executed in, when phases ship together, e.g. "Phase 3+4". */
  release?: string;
  /** Exact section(s) of the scope of work, e.g. "§4.2.1 Step 2". */
  sowRef?: string;
  /** Confirmed SOW, QA recommendation or clarification needed. */
  basis?: CaseBasis;
  /** Comments: the open question for a clarification, constraints, evidence. */
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

/** Optional text fields of a case that an empty value clears. */
export const TESTCASE_OPTIONAL_TEXT = ['testData', 'submodule', 'role', 'phase', 'release', 'sowRef', 'notes'] as const;

/** Fields a tester follows: when one of these changes, an earlier result no longer applies to the case. */
export const TESTCASE_RESULT_FIELDS = ['title', 'preconditions', 'testData', 'steps', 'expected', 'platform', 'portal'] as const;
/** Everything that makes up a case's content (what a regeneration can change). */
export const TESTCASE_CONTENT_FIELDS = ['title', 'module', 'submodule', 'role', 'platform', 'portal', 'phase', 'release', 'sowRef', 'basis', 'type', 'priority', 'preconditions', 'testData', 'steps', 'expected', 'notes'] as const;
export type TestCaseContentField = (typeof TESTCASE_CONTENT_FIELDS)[number];

const sameValue = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) || Array.isArray(b) ? JSON.stringify(a ?? []) === JSON.stringify(b ?? []) : (a ?? '') === (b ?? '');

/** The content fields that differ between two versions of a case. */
export function changedTestCaseFields(before: Partial<TestCase>, after: Partial<TestCase>): TestCaseContentField[] {
  return TESTCASE_CONTENT_FIELDS.filter((f) => f in after && !sameValue(before[f], after[f]));
}

/** True when an edit changes what a tester does or checks, so the old pass/fail must be re-run. */
export function invalidatesResult(before: Partial<TestCase>, after: Partial<TestCase>): boolean {
  return changedTestCaseFields(before, after).some((f) => (TESTCASE_RESULT_FIELDS as readonly string[]).includes(f));
}

/**
 * "Regenerate test cases": the cases in scope are deleted when it starts and the agent writes a new
 * set (numbered from 001 again). A copy of the old cases is kept until the review, so the user can
 * keep the new set or restore the old one.
 */
export type RegenerationState = 'running' | 'review' | 'kept' | 'restored';

export interface TestCaseRegeneration {
  id: string;
  projectId: string;
  sessionId: string;
  /** Only this module; all modules when unset. */
  module?: string;
  /** "cleanup": the agent suggested cases to remove and the user chose; `snapshot` holds the removed ones. Unset: a regeneration. */
  kind?: 'cleanup';
  /** What the user said changed, passed to the agent. */
  instructions?: string;
  state: RegenerationState;
  /** The cases in scope exactly as they were when the regeneration started (deleted then; restore brings them back). */
  snapshot: TestCase[];
  createdAt: string;
  updatedAt: string;
}

export interface RegenerationDiff {
  /** The new cases the regeneration's agent wrote. */
  added: TestCase[];
  /** The old cases deleted when it started; restore brings them back. */
  deleted: TestCase[];
  /** A clean-up: the cases others were merged into, as they read now. */
  changed?: TestCase[];
}

export interface RegenerationView {
  regeneration: Omit<TestCaseRegeneration, 'snapshot'> & { total: number };
  session: { id: string; status: SessionStatus; live: boolean };
  diff: RegenerationDiff;
}

export type BugStatus = 'open' | 'filed' | 'closed';

export interface BugTicket { system: 'clickup' | 'jira'; id: string; url: string; /** Places the bug had when it was filed. */ places?: number }

/** One place of a common bug: a screen or feature where the same problem shows, with its own evidence. */
export interface BugPlace {
  id: string;
  /** Screen or feature, as the app names it. */
  module?: string;
  /** What this place shows, e.g. which field is affected. */
  note?: string;
  /** Web: the portal it is on (a tab key). */
  portal?: string;
  testCaseCode?: string;
  /** Artifact ids; the annotated screenshot comes first. */
  attachments: string[];
  regions?: BugRegion[];
  environment?: string;
  sessionId?: string;
  /** The id of the bug this place was before it was merged, so the merge can be undone. */
  fromBug?: string;
  /** The ticket that bug already had. */
  external?: BugTicket;
  /** When the problem was found here. */
  foundAt: string;
  /** When it joined this bug: a pass started earlier did not have to retest it. */
  addedAt: string;
}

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
  external?: BugTicket;
  /** The same problem in several places (a "Common bug"): every place, the first one where it was found first. */
  places?: BugPlace[];
  /** The bugs merged into this one as they were (and its own copy), so a merge can be undone. */
  mergedFrom?: Bug[];
  /** Android project with a web side: the screen the bug is on. Older bugs: see `bugSurface`. */
  surface?: Surface;
  /** A web bug: the portal it is on (a tab key, e.g. "admin-panel"). Older bugs: see `bugPortal`. */
  portal?: string;
  /** Every retest after a fix, oldest first. */
  retests?: BugRetest[];
  createdAt: string;
  updatedAt: string;
}

/** Outcome of retesting a bug the developers say is fixed. */
export type BugRetestResult = 'fixed' | 'still-failing' | 'blocked';
export const BUG_RETEST_LABEL: Record<BugRetestResult, string> = { fixed: 'Fixed', 'still-failing': 'Still failing', blocked: 'Blocked' };

export interface BugRetest {
  id: string;
  /** The agent session that retested it. */
  sessionId: string;
  /** The retest or regression pass it was part of. */
  passId?: string;
  /** A common bug: the place that was retested (missing = its first place). */
  placeId?: string;
  result: BugRetestResult;
  /** What the agent saw: what is fixed, what still fails, or why it could not be checked. */
  note: string;
  /** How many times the steps were followed. */
  attempts: number;
  environment: string;
  /** Artifact ids of the screenshot taken when the result was recorded (annotated copy first). */
  attachments: string[];
  at: string;
}

/**
 * Times a retest follows the steps before a bug may be closed as fixed. A bug that did not happen every time
 * needs more clean runs before its absence means anything.
 */
export const MIN_RETEST_ATTEMPTS: Record<NonNullable<Bug['reproducibility']>, number> = { Always: 2, Intermittent: 5, Once: 3 };
export const minRetestAttempts = (b: Pick<Bug, 'reproducibility'>): number => MIN_RETEST_ATTEMPTS[b.reproducibility ?? 'Always'] ?? 2;

/** The status a reopened bug goes back to: "filed" while it still has its Jira/ClickUp ticket. */
export const reopenStatus = (b: Pick<Bug, 'external'>): BugStatus => (b.external ? 'filed' : 'open');

/** Found in two or more places: shown as a "Common bug" with the list of its places. */
export const isCommonBug = (b: Pick<Bug, 'places'>): boolean => (b.places?.length ?? 0) > 1;

/** The test cases a bug belongs to: its own and those of its places. */
export const bugCaseCodes = (b: Pick<Bug, 'testCaseCode' | 'places'>): string[] =>
  [...new Set([b.testCaseCode, ...(b.places ?? []).map((x) => x.testCaseCode)].filter((x): x is string => !!x))];

/** "Admin panel: Add produce", "Add produce": a place of a common bug in words. */
export function placeLabel(place: Pick<BugPlace, 'module' | 'portal'>, p?: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>): string {
  const tabs = p ? projectWebTabs(p) : [];
  const portal = tabs.length > 1 && place.portal ? tabs.find((t) => t.key === place.portal)?.name : undefined;
  return [portal, place.module].filter(Boolean).join(': ') || 'Screen not named';
}

/** The bugs that were merged into others: deleted from the list, but older reports still point at them. */
export const mergedBugs = (bugs: Pick<Bug, 'id' | 'mergedFrom'>[]): Bug[] =>
  bugs.flatMap((b) => (b.mergedFrom ?? []).flatMap((x) => (x.id === b.id ? mergedBugs([x]) : [x, ...mergedBugs([x])])));

/** A bug by id, also one that was merged: then the common bug it is now part of. */
export function findBug<B extends Pick<Bug, 'id' | 'mergedFrom'>>(bugs: B[], id: string): B | undefined {
  return bugs.find((b) => b.id === id) ?? bugs.find((b) => mergedBugs([b]).some((x) => x.id === id));
}

/** The most recent retest of a bug, if any. */
export const lastRetest = (b: Pick<Bug, 'retests'>): BugRetest | undefined => b.retests?.[b.retests.length - 1];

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
  /** Playwright: the web portal it tests (a tab key); its run starts there. Unset: the project's first URL. */
  portal?: string;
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
  /** The agent session that started it (run_script); a pass collects its results through it. */
  sessionId?: string;
}

// ─── Retests and regression passes ──────────────────────────────────────────

/**
 * One retest or regression pass: what it set out to check (a snapshot taken when it started) and the result
 * of every case it reached. A case's own status still shows its latest result; the pass keeps its own copy,
 * so a later run cannot change what this pass found, and what it never reached is reported as not run.
 */
export type PassKind = 'retest' | 'regression';
export type PassCaseStatus = 'passed' | 'failed' | 'blocked';

export interface PassScope {
  /** Only these modules; every module when unset. */
  modules?: string[];
  /** Only these priorities; every priority when unset. */
  priorities?: Priority[];
  /** Retest the open bugs before anything else. */
  retestBugs: boolean;
  /** Run the automation scripts before the cases. */
  runScripts: boolean;
  /** Only the cases that were blocked when the pass started ("Run blocked again"). */
  onlyBlocked?: boolean;
  /** 'web': an Android project tested on its web side only, without a device. */
  target?: 'web';
}

/** One case of a pass, copied when the pass started (the case itself can change or be deleted later). */
export interface PassItem {
  code: string;
  title: string;
  module: string;
  priority: Priority;
  platform: CasePlatform;
  /** The case's status when the pass started: a case that passed before and fails now is a regression. */
  baseline: TestCaseStatus;
  /** A team pass: the surface whose member runs it (`caseSurface`); 'web' = any web member. */
  surface?: string;
  /** Why the pass leaves this case out (it needs a device, it is a draft…); unset for the cases it runs. */
  excluded?: string;
}

/** A case result recorded in a pass. A case can be recorded twice (a script, then the agent): the newest counts. */
export interface PassCaseResult {
  code: string;
  status: PassCaseStatus;
  blockedReason?: BlockedReason;
  actual?: string;
  at: string;
  /** The agent executing the case, or an automation script run. */
  source: 'agent' | 'script';
  runId?: string;
}

export interface PassCaseCounts {
  /** Cases the pass runs. */
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  notRun: number;
  /** Passed before the pass and failed in it. */
  regressions: number;
  /** Cases in scope the pass leaves out, each with its reason. */
  excluded: number;
}

export interface TestPass {
  id: string;
  projectId: string;
  /** The agent working through the pass; in a team pass, its first member (see `teamId`). */
  sessionId: string;
  /** A team pass: one agent per surface, each working through its own share. */
  teamId?: string;
  kind: PassKind;
  scope: PassScope;
  /** Bugs to retest, in order. */
  bugIds: string[];
  /** Automation scripts to run, in order. */
  scriptIds: string[];
  /** Case counts, updated as results come in. The cases and their results are stored beside the pass. */
  counts: PassCaseCounts;
  environment: string;
  /** What the user said changed, passed to the agent. */
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PassModuleSummary { module: string; total: number; passed: number; failed: number; blocked: number; notRun: number }

export interface PassBugCounts {
  total: number;
  fixed: number;
  stillFailing: number;
  blocked: number;
  notRetested: number;
  /** New bugs the pass's session reported. */
  reported: number;
}

export interface PassScriptCounts { total: number; run: number; passed: number; failed: number }

export interface PassSummary {
  cases: PassCaseCounts;
  /** Per module; only in the view of a single pass. */
  modules?: PassModuleSummary[];
  bugs: PassBugCounts;
  scripts: PassScriptCounts;
}

/** A pass as the app shows it: the record, its session and the counts. */
export interface PassView {
  pass: TestPass;
  session: { id: string; status: SessionStatus; live: boolean };
  summary: PassSummary;
}

const PRIORITY_RANK: Record<Priority, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
export const PRIORITIES: Priority[] = ['Critical', 'High', 'Medium', 'Low'];

/** The cases in a pass's scope, in the order it takes them: Critical first, then by module, then by code. */
export function orderPassCases<T extends Pick<TestCase, 'code' | 'module' | 'priority'>>(cases: T[], scope: Pick<PassScope, 'modules' | 'priorities'>): T[] {
  const modules = scope.modules?.length ? new Set(scope.modules) : undefined;
  const priorities = scope.priorities?.length ? new Set(scope.priorities) : undefined;
  return cases
    .filter((c) => (!modules || modules.has(c.module)) && (!priorities || priorities.has(c.priority)))
    .sort((a, b) => (PRIORITY_RANK[a.priority] ?? 4) - (PRIORITY_RANK[b.priority] ?? 4)
      || a.module.localeCompare(b.module) || a.code.localeCompare(b.code, undefined, { numeric: true }));
}

/** The result that counts for each case: the newest one recorded. */
export function latestPassResults(results: PassCaseResult[]): Map<string, PassCaseResult> {
  const out = new Map<string, PassCaseResult>();
  for (const r of results) out.set(r.code, r);
  return out;
}

/**
 * Whether the pass still has to execute a case: nothing recorded yet, or only a failed script run. A script can
 * fail on a stale locator or a timing problem, so the agent checks such a case by hand before it counts as a bug.
 */
export const passCaseOpen = (r: PassCaseResult | undefined): boolean => !r || (r.source === 'script' && r.status !== 'passed');

/** Case counts of a pass from its items and results. */
export function countPassCases(items: PassItem[], results: Map<string, PassCaseResult>): PassCaseCounts {
  const c: PassCaseCounts = { total: 0, passed: 0, failed: 0, blocked: 0, notRun: 0, regressions: 0, excluded: 0 };
  for (const i of items) {
    if (i.excluded) { c.excluded++; continue; }
    c.total++;
    const r = results.get(i.code);
    if (!r) { c.notRun++; continue; }
    c[r.status]++;
    if (r.status === 'failed' && i.baseline === 'passed') c.regressions++;
  }
  return c;
}

/** Results per module (cases the pass runs only), modules by name. */
export function passModules(items: PassItem[], results: Map<string, PassCaseResult>): PassModuleSummary[] {
  const by = new Map<string, PassModuleSummary>();
  for (const i of items) {
    if (i.excluded) continue;
    const m = by.get(i.module) ?? { module: i.module, total: 0, passed: 0, failed: 0, blocked: 0, notRun: 0 };
    m.total++;
    const r = results.get(i.code);
    if (r) m[r.status]++; else m.notRun++;
    by.set(i.module, m);
  }
  return [...by.values()].sort((a, b) => a.module.localeCompare(b.module));
}

/** The latest retest of one place of a bug in a pass. */
export function placeRetest(b: Pick<Bug, 'retests' | 'places'>, placeId: string, pass: Pick<TestPass, 'id'>): BugRetest | undefined {
  const first = b.places?.[0]?.id;
  const list = b.retests ?? [];
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.passId === pass.id && (list[i]!.placeId ?? first) === placeId) return list[i];
  return undefined;
}

type PassTime = Pick<TestPass, 'id'> & Partial<Pick<TestPass, 'createdAt'>>;

/** The places of a common bug a pass has to retest: not those that joined it after the pass started, unless the pass retested them since. */
const passPlaces = (b: Pick<Bug, 'retests' | 'places'>, pass: PassTime): BugPlace[] =>
  (b.places ?? []).filter((x) => !pass.createdAt || x.addedAt <= pass.createdAt || (placeRetest(b, x.id, pass)?.at ?? '') >= x.addedAt);

/** The places of a common bug with no retest in this pass yet. */
export const placesLeft = (b: Pick<Bug, 'retests' | 'places'>, pass: PassTime): BugPlace[] =>
  (isCommonBug(b) ? passPlaces(b, pass).filter((x) => !placeRetest(b, x.id, pass)) : []);

/**
 * The retest of a bug that belongs to a pass (its latest one, when it was retested twice). A common bug is still
 * failing as soon as one of its places is, and fixed only when every place is; until then it has no outcome.
 */
export function passRetest(b: Pick<Bug, 'retests' | 'places'>, pass: PassTime): BugRetest | undefined {
  const list = b.retests ?? [];
  if (isCommonBug(b)) {
    const places = passPlaces(b, pass);
    const latest = places.map((x) => placeRetest(b, x.id, pass));
    const failing = latest.find((r) => r?.result === 'still-failing');
    if (failing) return failing;
    if (!latest.length || latest.some((r) => !r)) return undefined;
    return latest.find((r) => r!.result === 'blocked') ?? latest.reduce((a, r) => (r!.at > a!.at ? r : a));
  }
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.passId === pass.id) return list[i];
  return undefined;
}

/** Bug outcomes of a pass, read from the bugs' retest history. Bugs merged since then still count. */
export function passBugCounts(pass: Pick<TestPass, 'id' | 'sessionId' | 'bugIds'> & Partial<Pick<TestPass, 'createdAt'>>, list: Pick<Bug, 'id' | 'sessionId' | 'retests' | 'places' | 'mergedFrom'>[]): PassBugCounts {
  const bugs = [...list, ...mergedBugs(list)];
  const byId = new Map(bugs.map((b) => [b.id, b]));
  const out: PassBugCounts = { total: pass.bugIds.length, fixed: 0, stillFailing: 0, blocked: 0, notRetested: 0, reported: 0 };
  for (const id of pass.bugIds) {
    const bug = byId.get(id);
    const r = bug && passRetest(bug, pass);
    if (!r) out.notRetested++;
    else if (r.result === 'fixed') out.fixed++;
    else if (r.result === 'still-failing') out.stillFailing++;
    else out.blocked++;
  }
  out.reported = bugs.filter((b) => b.sessionId === pass.sessionId && !pass.bugIds.includes(b.id)).length;
  return out;
}

/** The latest run of each of the pass's scripts that its session started. */
export function passScriptRuns<R extends Pick<Run, 'scriptId' | 'sessionId' | 'startedAt'>>(pass: Pick<TestPass, 'sessionId' | 'scriptIds'>, runs: R[]): Map<string, R> {
  const latest = new Map<string, R>();
  for (const r of runs) {
    if (r.sessionId !== pass.sessionId || !pass.scriptIds.includes(r.scriptId)) continue;
    const prev = latest.get(r.scriptId);
    if (!prev || r.startedAt > prev.startedAt) latest.set(r.scriptId, r);
  }
  return latest;
}

export function passScriptCounts(pass: Pick<TestPass, 'sessionId' | 'scriptIds'>, runs: Pick<Run, 'scriptId' | 'sessionId' | 'status' | 'startedAt'>[]): PassScriptCounts {
  const latest = passScriptRuns(pass, runs);
  const out: PassScriptCounts = { total: pass.scriptIds.length, run: 0, passed: 0, failed: 0 };
  for (const r of latest.values()) {
    if (r.status === 'running' || r.status === 'queued') continue;
    out.run++;
    if (r.status === 'passed') out.passed++; else if (r.status === 'failed' || r.status === 'error') out.failed++;
  }
  return out;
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
  group: 'agent' | 'android' | 'ios' | 'web' | 'optional';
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
  /** OpenAI's Codex CLI; empty = found automatically. */
  codexBin?: string;
  androidHome?: string;
  /** go-ios binary for iPhones; empty = the copy bundled with MobPilot, then PATH. */
  goIosPath?: string;
  /** Bundle ID WebDriverAgent was signed with; empty = Appium's default (com.facebook.WebDriverAgentRunner.xctrunner). */
  wdaBundleId?: string;
  /** The one Claude model earlier versions had for every agent: still used by the agents not in `agents`. */
  agentModel?: string;
  /** What each agent runs on, for the agents the user chose a model for (see `agentChoice`). */
  agents?: Partial<Record<AgentId, AgentChoice>>;
  /** What drives Android phones: agent-device (default) or MobPilot's own adb commands. */
  phoneDriver?: 'agent-device' | 'adb';
  /** What drives the live web page: agent-browser (default) or Playwright. */
  webDriver?: 'agent-browser' | 'playwright';
  appiumPort: number;
  onboardingDone: boolean;
  /** Save bugs the agent reports straight away (true, default) instead of pausing for the user's review. */
  autoSaveBugs: boolean;
  clickup?: { listId: string; hasToken: boolean };
  jira?: { baseUrl: string; email: string; projectKey: string; issueType: string; hasToken: boolean };
  /** Voice input: with a Groq API key the mic uses Groq's hosted Whisper; without one, Whisper on this PC. */
  voice?: { hasGroqKey: boolean };
  /** Agent limits and team-run defaults (Settings → Orchestrator); see `orchestratorSettings`. */
  orchestrator?: Partial<OrchestratorSettings>;
  /** Memory for agents turned off (Settings → Memory): nothing is saved or given to agents. Unset: on. */
  memoryOff?: boolean;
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
  handoffTitle: 200,
  handoffText: 4_000,
  teamBrief: 20_000,
  scriptName: 120,
  docBytes: 40 * 1024 * 1024,
} as const;

/** Document types the agent can read (PDF/images natively, DOCX/HTML via text extraction). */
export const DOC_EXTENSIONS = ['.pdf', '.docx', '.md', '.markdown', '.txt', '.html', '.htm', '.csv', '.json', '.png', '.jpg', '.jpeg', '.webp'] as const;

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
  /** The browser tab of a web action (see `projectWebTabs`). */
  tab?: string;
}

/** Screen recording in progress on a device or the live browser. */
export interface RecordingState {
  recording: boolean;
  startedAt?: string;
  /** Hard stop (Android screenrecord caps at 3 minutes). */
  maxSeconds: number;
  /** It ended; its video is being copied into the project. */
  saving?: boolean;
  /** An ended recording is not in the project yet (it is still on the phone), and why. */
  unsaved?: string;
}

/**
 * What ended a recording nobody stopped: its agent stopped working, the 3-minute limit, the phone, the browser was
 * closed, MobPilot was, or MobPilot was signed out. `later`: it ended before, and its video was copied from the phone only now.
 */
export type RecordingEnd = 'agent' | 'limit' | 'phone' | 'browser' | 'closed' | 'signed_out' | 'later';

/** A change of a recording, as the app hears it. */
export interface RecordingEvent {
  type: 'recording.changed';
  timestamp: string;
  /** The phone, or the web project. */
  target: string;
  targetKind: 'device' | 'web';
  /** The web portal. */
  tab?: string;
  projectId: string;
  recording: boolean;
  saving?: boolean;
  /** Its video, once saved; `end` when nobody stopped it. */
  artifactId?: string;
  end?: RecordingEnd;
  /** Why its video could not be saved. */
  error?: string;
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
  /** Missing = an Android build (audits saved before iOS builds could be audited). */
  platform?: 'android' | 'ios';
  /**
   * iOS builds (IPA) only. `app` then holds what both platforms share: packageName is the bundle ID,
   * versionName the marketing version, framework, debuggable (get-task-allow), sizeBytes, abis.
   * Android-only fields in `app` are left at neutral values (false, null, empty).
   */
  ios?: IosBuildInfo;
}

/** How an iOS build was signed, which decides where it installs. */
export type IosDistribution = 'development' | 'ad-hoc' | 'enterprise' | 'app-store' | 'unknown';

export interface IosBuildInfo {
  displayName?: string;
  /** CFBundleVersion, the build number. */
  build?: string;
  /** MinimumOSVersion, e.g. "15.0". */
  minimumOS?: string;
  deviceFamily: ('iPhone' | 'iPad' | 'TV' | 'Watch' | 'Vision')[];
  distribution: IosDistribution;
  /** App Store and TestFlight binaries are encrypted: their code strings can't be read. null = unknown. */
  encrypted: boolean | null;
  /** The embedded provisioning profile, when the IPA has one (development, ad-hoc and enterprise builds). */
  profile?: {
    name: string;
    teamName?: string;
    teamId?: string;
    /** ISO date. */
    expires?: string;
    /** Device UDIDs the build may be installed on (development and ad-hoc). */
    devices: string[];
  };
  /** Entitlement keys the app is signed with, e.g. aps-environment, com.apple.developer.associated-domains. */
  entitlements: string[];
  /** Push environment from the entitlements: "development" or "production". */
  pushEnvironment?: string;
  ats: {
    /** NSAllowsArbitraryLoads: plain HTTP allowed everywhere. */
    arbitraryLoads: boolean;
    arbitraryLoadsInWebContent: boolean;
    localNetworking: boolean;
    /** Domains with NSExceptionAllowsInsecureHTTPLoads or a lowered TLS version. */
    insecureDomains: string[];
    /** NSPinnedDomains keys. */
    pinnedDomains: string[];
  };
  /** CFBundleURLSchemes: custom URL schemes other apps can open. */
  urlSchemes: string[];
  /** applinks:/webcredentials: domains from the associated-domains entitlement. */
  associatedDomains: string[];
  /** PrivacyInfo.xcprivacy present in the app bundle. */
  privacyManifest: boolean;
  /** NS…UsageDescription keys and the text iOS shows in the permission pop-up. */
  usageDescriptions: Record<string, string>;
  /** UIBackgroundModes, e.g. location, audio, remote-notification. */
  backgroundModes: string[];
  /** UIFileSharingEnabled: the Documents folder is visible in Finder and the Files app. */
  fileSharing: boolean;
  /** Embedded frameworks (Frameworks/*.framework), by name. */
  frameworks: string[];
}
// ─── Product insights (product experience & feature improvement reviews) ─────

/** What a finding is: a recommendation (IMP-), a defect candidate (BUG-C-) or a question for the team (CLAR-). */
export type InsightKind = 'recommendation' | 'defect' | 'clarification';
export const INSIGHT_CLASSIFICATIONS = [
  'UX_IMPROVEMENT', 'UI_DESIGN_IMPROVEMENT', 'CONTENT_IMPROVEMENT', 'FEATURE_ENHANCEMENT', 'NEW_FEATURE',
  'ACCESSIBILITY_IMPROVEMENT', 'TRUST_OR_RESILIENCE_IMPROVEMENT', 'DISCOVERY_HYPOTHESIS',
] as const;
export type InsightClassification = (typeof INSIGHT_CLASSIFICATIONS)[number];
export const INSIGHT_PRIORITIES = ['P1', 'P2', 'P3', 'Discovery'] as const;
export type InsightPriority = (typeof INSIGHT_PRIORITIES)[number];
export type InsightLevel = 'High' | 'Medium' | 'Low';
export type InsightReach = 'Broad' | 'Role-specific' | 'Limited' | 'Unknown';
export type InsightEffort = 'S' | 'M' | 'L' | 'Unknown';
export const INSIGHT_SCOPES = ['Within Current Scope', 'Outside Current Scope', 'Planned Later Phase', 'Conflicts with Requirement', 'Unknown / No Baseline'] as const;
export type InsightScope = (typeof INSIGHT_SCOPES)[number];
/** The team's call on a finding. */
export type InsightDecision = 'open' | 'accepted' | 'rejected';

export interface Insight {
  id: string;
  projectId: string;
  /** IMP-001, BUG-C-001 or CLAR-001. */
  code: string;
  kind: InsightKind;
  title: string;
  /** Recommendations only. */
  classification?: InsightClassification;
  platform?: string;
  role?: string;
  module?: string;
  screen?: string;
  /** The page component it is about, e.g. "Hero", "Testimonials", "Contact form": suggestions are grouped by it. */
  component?: string;
  persona?: string;
  userGoal?: string;
  /** What was actually seen (or the question, for a clarification). */
  currentBehavior: string;
  userProblem?: string;
  suggestion?: string;
  proposedFlow?: string;
  expectedBenefit?: string;
  scopeAlignment?: InsightScope;
  requirementRefs?: string[];
  priority?: InsightPriority;
  impact?: InsightLevel;
  reach?: InsightReach;
  effort?: InsightEffort;
  confidence?: InsightLevel;
  quickWin?: boolean;
  risks?: string;
  acceptanceCriteria?: string[];
  validation?: string;
  /** Defect candidates: how to see it, and what should happen. */
  steps?: string[];
  expected?: string;
  /** Screenshot artifact ids (from the screenshot tools): the screen as it is now. */
  evidence?: string[];
  /** How the screen will look and behave after the change, in words. */
  expectedResult?: string;
  /** "After" pictures (Proposed concept — not implemented), e.g. made with web_preview_change. */
  conceptEvidence?: string[];
  /** Review version that found it (1 when missing: saved before versions existed). */
  version?: number;
  decision: InsightDecision;
  createdAt: string;
  updatedAt: string;
}

export type InsightCoverageStatus = 'Explored' | 'Partially Explored' | 'Not Explored' | 'Blocked' | 'Not Applicable';
export interface InsightCoverage { area: string; status: InsightCoverageStatus; note?: string }

/** The report around the findings: one per review, written by the agent as it goes. */
export interface InsightReport {
  /** "v1", "v2"… ("report" = version 1 saved before versions existed). */
  id: string;
  projectId: string;
  version?: number;
  summary: string;
  method: string;
  strengths: string[];
  coverage: InsightCoverage[];
  sequence: { stage: string; items: string[] }[];
  limitations: string[];
  createdAt: string;
  updatedAt: string;
}

const INSIGHT_PREFIX: Record<InsightKind, string> = { recommendation: 'IMP', defect: 'BUG-C', clarification: 'CLAR' };
/** Next free code for a kind: IMP-001, IMP-002… */
export function nextInsightCode(kind: InsightKind, existing: Pick<Insight, 'code'>[]): string {
  const prefix = INSIGHT_PREFIX[kind];
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  const max = existing.reduce((m, i) => Math.max(m, Number(re.exec(i.code)?.[1] ?? 0)), 0);
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}
/** Version a finding belongs to. */
export const insightVersion = (i: Pick<Insight, 'version'>): number => i.version ?? 1;
/** Versions that have findings, plus the review's current one, newest first. */
export function insightVersions(list: Pick<Insight, 'version'>[], current = 1): number[] {
  return [...new Set([current, ...list.map(insightVersion)])].sort((a, b) => b - a);
}
/** Store id of a version's report. */
export const insightReportId = (version: number): string => `v${version}`;

/** Kind a code belongs to, or undefined for anything else. */
export function insightKindOf(code: string): InsightKind | undefined {
  return /^IMP-\d+$/.test(code) ? 'recommendation' : /^BUG-C-\d+$/.test(code) ? 'defect' : /^CLAR-\d+$/.test(code) ? 'clarification' : undefined;
}
const PRIORITY_ORDER: Record<string, number> = { P1: 0, P2: 1, P3: 2, Discovery: 3 };
/** Backlog order: priority, then code. */
export function sortInsights<T extends Pick<Insight, 'code' | 'priority'>>(list: T[]): T[] {
  return [...list].sort((a, b) => (PRIORITY_ORDER[a.priority ?? ''] ?? 4) - (PRIORITY_ORDER[b.priority ?? ''] ?? 4)
    || a.code.localeCompare(b.code, undefined, { numeric: true }));
}

/** The component a finding is about; older findings fall back to their screen or module. */
export const insightComponent = (i: Pick<Insight, 'component' | 'screen' | 'module'>): string => i.component?.trim() || i.screen?.trim() || i.module?.trim() || 'General';

/**
 * Findings grouped by component. Components come in the order they were first reviewed (the agent works
 * down the page), the findings inside keep the order they were given in (e.g. by priority).
 */
export function groupByComponent<T extends Pick<Insight, 'component' | 'screen' | 'module'> & { createdAt?: string }>(list: T[]): { component: string; items: T[] }[] {
  const by = new Map<string, { items: T[]; first: string }>();
  for (const i of list) {
    const k = insightComponent(i);
    const g = by.get(k);
    if (g) { g.items.push(i); if ((i.createdAt ?? '') < g.first) g.first = i.createdAt ?? ''; } else by.set(k, { items: [i], first: i.createdAt ?? '' });
  }
  return [...by].sort(([, a], [, b]) => a.first.localeCompare(b.first)).map(([component, g]) => ({ component, items: g.items }));
}
/** "UX_IMPROVEMENT" → "UX improvement". */
export const insightClassLabel = (c: string): string => {
  const w = c.toLowerCase().split('_');
  return w.map((x, i) => (['ux', 'ui'].includes(x) ? x.toUpperCase() : i === 0 ? x[0]!.toUpperCase() + x.slice(1) : x)).join(' ').replace(' or ', ' / ');
};

export { wrapUntrusted, UNTRUSTED_RULE } from './untrusted';
export { redactSecrets, redactUrl } from './redact';
export { IPHONES, iphoneByName, iphoneByType, type IphoneCutout, type IphoneFront, type IphoneModel } from './iphones';
export { AGENT_HARNESSES, AGENT_MODELS, AGENT_MODEL_PATTERN, CODEX_MODELS, HARNESS_NAME, agentModelById, agentModelLabel, agentModelPrice, modelHarness, tokensCost, type AgentHarness, type AgentModel } from './agent-models';
export * from './agents';
export * from './handover';
export * from './accounts';
export * from './layout';
export * from './bug-similarity';
export * from './case-plan';
export * from './blocked';
import type { AccountUsage } from './accounts';
import type { AgentHarness } from './agent-models';
import type { AgentChoice, AgentId } from './agents';
import type { BlockedReason } from './blocked';
import type { CasePlan, CleanupPlan, TestDepth } from './case-plan';
export * from './access';
export * from './updates';
