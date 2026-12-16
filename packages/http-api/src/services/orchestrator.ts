import {
  HELPER_TOOLS, SIGNED_OUT_API_ERROR, isHandoffOpen, isWorkingStatus, orchestratorSettings, projectWebTabs, sessionSurfaceKey, surfaceName,
  type AgentDetails, type AgentIssue, type AgentIssueKind, type AgentNode, type AgentProblemEvent, type Handoff, type HandoffCounts,
  type OrchestratorNode, type OrchestratorProject, type OrchestratorTree, type OrchestratorView, type Project, type Session,
  type SessionStats, type SessionStatus, type StoredEvent, type Team, type TeamNode, type TeamStatus, type TokenUsage,
} from '@mobpilot/shared';
import type { Store } from '@mobpilot/store';
import type { EventBus } from '@mobpilot/webhooks';
import { HttpError } from '../util';
import type { AgentGate, AgentManager } from './agents';
import type { SettingsService } from './settings';

const MCP_PREFIX = /^mcp__mobpilot__/;
/** A tool's name without the MCP server prefix ("web_act", not "mcp__mobpilot__web_act"). */
export const toolShortName = (name: string): string => name.replace(MCP_PREFIX, '');

/** Tools that change the screen or the saved results: a Claude Code helper must never call them. */
const DRIVING_TOOLS = new Set([
  'tap', 'swipe', 'long_press', 'type_text', 'press_key', 'launch_app', 'install_app', 'set_permission', 'handle_alert',
  'start_recording', 'stop_recording', 'web_goto', 'web_act', 'web_nav', 'run_script', 'report_bug', 'record_retest',
  'update_test_case', 'propose_test_cases', 'propose_cleanup', 'save_test_cases', 'start_emulator', 'select_device',
]);

/** Tools that may wait a long time with no events: on the user, a teammate, a script run, an install. */
const WAITING_TOOLS = new Set([
  'ask_user', 'request_approval', 'propose_test_cases', 'propose_cleanup', 'report_bug', 'wait_for_team', 'send_handoff', 'run_script', 'next_regression_batch',
  'install_app', 'start_emulator', 'measure_performance', ...HELPER_TOOLS,
]);

const TOOL_ERROR_STREAK = 3;
const QUEUED_WARN_MS = 5 * 60_000;
export const HANDOFF_WARN_MS = 15 * 60_000;
const RECENT_MS = 7 * 24 * 3600_000;
const MAX_NODES_PER_PROJECT = 30;
const SAVE_EVERY_MS = 60_000;
const TICK_MS = 30_000;
const CACHE_MS = 10_000;

const nowIso = (): string => new Date().toISOString();
const firstLine = (text: string, max = 200): string => {
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const zeroTokens = (): TokenUsage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
const emptyStats = (at: string): SessionStats => ({
  lastActivityAt: at, costUsd: 0, tokens: zeroTokens(), turns: 0, toolCalls: 0, toolErrors: 0, errorStreak: 0, helpers: [],
});

/** What the agent is doing, in a few words: the tool, and the portal or the action when the input names one. */
function stepText(name: string, input: unknown): string {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const detail = typeof i['tab'] === 'string' ? i['tab']
    : typeof i['action'] === 'string' ? i['action']
      : typeof i['url'] === 'string' ? i['url']
        : typeof i['to'] === 'string' ? `to ${i['to']}` : '';
  return detail ? `${name} · ${String(detail).slice(0, 80)}` : name;
}

/**
 * The phone and the portals a session's agent drives, as lock keys. An agent holds them while it works, so
 * two agents never drive the same phone or portal: `device:<id>` and `web:<projectId>:<tab key>`.
 */
export function surfaceLocks(
  s: Pick<Session, 'projectId' | 'role' | 'mode' | 'surface' | 'deviceId' | 'target'>,
  p: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>,
): string[] {
  // A lead only plans and waits; writing test cases from documents never touches a screen.
  if (s.role === 'lead' || s.mode === 'testcases' || s.mode === 'regenerate' || s.mode === 'cleanup') return [];
  if (s.surface) {
    if (s.surface.kind === 'app') return s.deviceId ? [`device:${s.deviceId}`] : [];
    return [`web:${s.projectId}:${s.surface.tab}`];
  }
  // A single agent may use the phone and every portal of its project.
  const keys = s.deviceId ? [`device:${s.deviceId}`] : [];
  for (const t of projectWebTabs(p)) keys.push(`web:${s.projectId}:${t.key}`);
  return keys;
}

interface Holder { sessionId: string; projectId: string }

/** Which agent holds which phone or portal. In memory: after a restart nothing is working, so nothing is held. */
export class LockTable {
  private readonly held = new Map<string, Holder>();

  /** The first key in `keys` someone else holds. */
  conflict(keys: string[], self: string): { key: string; holder: Holder } | undefined {
    for (const key of keys) {
      const h = this.held.get(key);
      if (h && h.sessionId !== self) return { key, holder: h };
    }
    return undefined;
  }

  take(keys: string[], holder: Holder): void {
    for (const k of keys) this.held.set(k, holder);
  }

  release(sessionId: string): void {
    for (const [k, h] of this.held) if (h.sessionId === sessionId) this.held.delete(k);
  }

  holder(key: string): Holder | undefined {
    return this.held.get(key);
  }

  keysOf(sessionId: string): string[] {
    return [...this.held].filter(([, h]) => h.sessionId === sessionId).map(([k]) => k);
  }
}

/** What the orchestrator tracks about one agent while MobPilot runs; saved into the session from time to time. */
interface Tele {
  projectId: string;
  status: SessionStatus;
  role?: 'lead' | 'member';
  teamId?: string;
  stats: SessionStats;
  /** Tool calls without a result yet, by tool-use id. */
  open: Map<string, { name: string; at: number }>;
  issues: Map<AgentIssueKind, AgentIssue>;
  dirty: boolean;
  savedAt: number;
}

interface Blocked { message: string; kind: 'limit' | 'lock' | 'signed_out'; holder?: Holder }

interface Queued { projectId: string; since: number; blocked?: Blocked }

/**
 * Runs every agent MobPilot starts: how many work at once (Settings → Orchestrator), which phone and portals
 * each holds, what each is doing and what is wrong with it, and the tree Settings → Orchestrator shows.
 * `AgentManager` asks it before an agent starts or carries on (`AgentGate`) and tells it every event.
 */
export class Orchestrator implements AgentGate {
  readonly locks = new LockTable();
  private agents?: AgentManager;
  /** Sessions working now (running or waiting): the ones that count against the limits. */
  private readonly working = new Map<string, { projectId: string; lead: boolean }>();
  /** Team members waiting for a slot or for their phone or portal, first in, first started. */
  private readonly queue = new Map<string, Queued>();
  private readonly teles = new Map<string, Tele>();
  private readonly cache = new Map<string, { at: number; sessions: Session[]; teams: Team[] }>();
  private readonly handoffCache = new Map<string, Handoff[]>();
  private readonly teamWaiters = new Map<string, Set<() => void>>();
  /** Extra checks run on every tick (the team service's overdue hand-offs). */
  private readonly tickHooks: (() => Promise<void>)[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private readonly timer: ReturnType<typeof setInterval>;
  /** The clock for stuck and waiting checks (a test moves it on). */
  private readonly now: () => number;

  constructor(
    private readonly store: Store,
    private readonly settings: Pick<SettingsService, 'get'>,
    private readonly bus?: EventBus,
    opts: { now?: () => number; tickMs?: number } = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.timer = setInterval(() => { void this.check(); }, opts.tickMs ?? TICK_MS);
    this.timer.unref?.();
  }

  attach(agents: AgentManager): void {
    this.agents = agents;
    agents.setGate(this);
  }

  close(): void {
    clearInterval(this.timer);
  }

  onTick(hook: () => Promise<void>): void {
    this.tickHooks.push(hook);
  }

  /** Runs `fn` after every earlier admission decision, so two starts never take the same slot or portal. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  // ─── Admission: limits and locks ──────────────────────────────────────────

  async limits() {
    return orchestratorSettings(await this.settings.get());
  }

  /** False while MobPilot is signed out: nothing starts, not even an agent waiting in the queue. */
  private isOpen: () => boolean = () => true;

  setOpen(isOpen: () => boolean): void {
    this.isOpen = isOpen;
  }

  /** Why `session` can't start now, or undefined. Leads don't count against the limits: they only plan and wait. */
  private async blocker(session: Session, project: Project): Promise<Blocked | undefined> {
    if (!this.isOpen()) return { kind: 'signed_out', message: SIGNED_OUT_API_ERROR };
    if (session.role !== 'lead') {
      const limits = await this.limits();
      const counted = [...this.working].filter(([id, w]) => id !== session.id && !w.lead);
      if (counted.length >= limits.maxAgents) {
        return { kind: 'limit', message: `${counted.length} agents are working now, the most MobPilot runs at once (Settings → Orchestrator). Wait for one to finish, stop one, or raise the limit.` };
      }
      const inProject = counted.filter(([, w]) => w.projectId === session.projectId).length;
      if (inProject >= limits.maxPerProject) {
        return { kind: 'limit', message: `${inProject} agents are working in this project, the most it runs at once (Settings → Orchestrator). Wait for one to finish, stop one, or raise the limit.` };
      }
    }
    const c = this.locks.conflict(surfaceLocks(session, project), session.id);
    if (!c) return undefined;
    const other = await this.store.sessions.find(c.holder.projectId, c.holder.sessionId).catch(() => undefined);
    const what = c.key.startsWith('device:') ? `the phone ${c.key.slice('device:'.length)}` : surfaceName(project, c.key.split(':').slice(2).join(':'));
    const who = other ? `"${other.title}"` : 'Another agent';
    const elsewhere = c.holder.projectId !== session.projectId ? ' in another project' : '';
    const hint = session.role ? '' : ' To test several portals at once, start a team run (Test portals in parallel).';
    return { kind: 'lock', holder: c.holder, message: `${who} is working on ${what}${elsewhere}. Two agents can't drive the same phone or portal: wait for it to finish or stop it first.${hint}` };
  }

  private claim(session: Session, project: Project): void {
    this.locks.take(surfaceLocks(session, project), { sessionId: session.id, projectId: session.projectId });
    this.working.set(session.id, { projectId: session.projectId, lead: session.role === 'lead' });
    this.queue.delete(session.id);
    this.tele(session);
  }

  /** Before a new session's agent starts: start it, queue it (team members only), or refuse with a 409. */
  admit(session: Session): Promise<'start' | 'queue'> {
    return this.serial(async () => {
      const project = await this.store.getProject(session.projectId);
      const blocked = await this.blocker(session, project);
      if (!blocked) { this.claim(session, project); return 'start' as const; }
      if (session.role === 'member') {
        this.queue.set(session.id, { projectId: session.projectId, since: this.now(), blocked });
        this.tele(session);
        return 'queue' as const;
      }
      throw new HttpError(409, blocked.message, blocked.holder ? { sessionId: blocked.holder.sessionId, projectId: blocked.holder.projectId } : undefined);
    });
  }

  /** Before a session that stopped working carries on (a message): it must get its slot and its phone or portals back. */
  resume(session: Session): Promise<void> {
    return this.serial(async () => {
      if (this.working.has(session.id) && isWorkingStatus(session.status)) return;
      const project = await this.store.getProject(session.projectId);
      const blocked = await this.blocker(session, project);
      if (blocked) throw new HttpError(409, blocked.message, blocked.holder ? { sessionId: blocked.holder.sessionId, projectId: blocked.holder.projectId } : undefined);
      this.claim(session, project);
    });
  }

  /** Frees a session's slot and its phone or portals (it stopped working), then starts whoever was waiting. */
  release(sessionId: string): void {
    this.locks.release(sessionId);
    this.working.delete(sessionId);
    this.drain();
  }

  /** Starts queued members that can start now. */
  private drain(): void {
    if (!this.queue.size) return;
    void this.serial(async () => {
      const starts: Session[] = [];
      for (const [id, q] of [...this.queue].sort((a, b) => a[1].since - b[1].since)) {
        const session = await this.store.sessions.find(q.projectId, id).catch(() => undefined);
        if (!session || session.status !== 'queued') { this.queue.delete(id); continue; }
        const project = await this.store.getProject(q.projectId).catch(() => undefined);
        if (!project) { this.queue.delete(id); continue; }
        const blocked = await this.blocker(session, project);
        if (blocked) { q.blocked = blocked; continue; }
        this.claim(session, project);
        starts.push(session);
      }
      return starts;
    }).then((starts) => {
      for (const s of starts) {
        void this.agents?.launch(s.projectId, s.id).catch(() => this.release(s.id));
      }
    });
  }

  /** Sessions queued now, oldest first. */
  queued(): string[] {
    return [...this.queue].sort((a, b) => a[1].since - b[1].since).map(([id]) => id);
  }

  isWorking(sessionId: string): boolean {
    return this.working.has(sessionId);
  }

  // ─── Telemetry and issues ─────────────────────────────────────────────────

  private tele(s: Pick<Session, 'id' | 'projectId'> & Partial<Pick<Session, 'status' | 'stats' | 'issues' | 'role' | 'parentId'>>): Tele {
    let t = this.teles.get(s.id);
    if (!t) {
      t = {
        projectId: s.projectId,
        status: s.status ?? 'running',
        stats: s.stats ? structuredClone(s.stats) : emptyStats(nowIso()),
        open: new Map(),
        issues: new Map((s.issues ?? []).map((i) => [i.kind, i] as const)),
        dirty: false,
        savedAt: this.now(),
      };
      this.teles.set(s.id, t);
    }
    if (s.role) t.role = s.role;
    if (s.parentId) t.teamId = s.parentId;
    return t;
  }

  private raise(sessionId: string, t: Tele, kind: AgentIssueKind, message: string, seq?: number): void {
    const cur = t.issues.get(kind);
    if (cur?.message === message) return;
    t.issues.set(kind, { kind, message, at: nowIso(), ...(seq !== undefined ? { seq } : {}) });
    t.dirty = true;
    this.cache.delete(t.projectId);
    if (!cur) {
      this.bus?.publish({ type: 'agent.issue', timestamp: nowIso(), projectId: t.projectId, sessionId, kind, message });
      if (t.teamId) this.wakeTeam(t.teamId);
    }
  }

  private clear(t: Tele, ...kinds: AgentIssueKind[]): void {
    for (const k of kinds) {
      if (t.issues.delete(k)) { t.dirty = true; this.cache.delete(t.projectId); }
    }
  }

  onEvent(s: Pick<Session, 'id' | 'projectId'>, ev: StoredEvent): void {
    const t = this.tele(s);
    t.stats.lastActivityAt = ev.ts;
    if (ev.kind === 'text_delta') return;
    t.dirty = true;
    this.clear(t, 'stalled');
    switch (ev.kind) {
      case 'tool_use': {
        const name = toolShortName(ev.toolName);
        t.open.set(ev.toolUseId, { name, at: Date.parse(ev.ts) || this.now() });
        if (ev.parentToolUseId) {
          const h = t.stats.helpers.find((x) => x.id === ev.parentToolUseId);
          if (h) h.steps += 1;
          if (DRIVING_TOOLS.has(name)) this.raise(s.id, t, 'helper-drove', `A helper called ${name}. Helpers should only read: the agent itself drives the phone and the browser and records results.`, ev.seq);
          break;
        }
        t.stats.toolCalls += 1;
        t.stats.step = stepText(name, ev.input);
        if (HELPER_TOOLS.includes(ev.toolName)) {
          const input = (ev.input ?? {}) as Record<string, unknown>;
          this.helperStart(t, ev.toolUseId, ev.ts, {
            type: typeof input['subagent_type'] === 'string' ? input['subagent_type'] : undefined,
            description: typeof input['description'] === 'string' ? input['description'] : 'Helper',
            background: input['run_in_background'] === true,
          });
        }
        break;
      }
      case 'tool_result': {
        const open = t.open.get(ev.toolUseId);
        t.open.delete(ev.toolUseId);
        if (ev.parentToolUseId) break;
        const helper = t.stats.helpers.find((h) => h.id === ev.toolUseId);
        if (helper && helper.status === 'running' && !helper.background) {
          helper.status = ev.isError ? 'error' : 'done';
          helper.endedAt = ev.ts;
          void this.save(s.id);
        }
        if (ev.isError) {
          t.stats.toolErrors += 1;
          t.stats.errorStreak += 1;
          t.stats.lastError = `${open?.name ?? 'A tool'}: ${firstLine(ev.text)}`;
          if (t.stats.errorStreak >= TOOL_ERROR_STREAK) {
            this.raise(s.id, t, 'tool-errors', `${t.stats.errorStreak} tool calls failed in a row. The last one: ${t.stats.lastError}`, ev.seq);
          }
        } else {
          t.stats.errorStreak = 0;
          this.clear(t, 'tool-errors');
        }
        break;
      }
      case 'helper': {
        let h = t.stats.helpers.find((x) => x.id === ev.id);
        if (!h) h = this.helperStart(t, ev.id, ev.ts, { type: ev.type, description: ev.description ?? 'Helper', background: ev.background });
        if (ev.description) h.description = ev.description;
        if (ev.type) h.type = ev.type;
        if (ev.background) h.background = true;
        if (ev.summary) h.summary = ev.summary;
        if (ev.status !== 'running') {
          h.status = ev.status;
          h.endedAt = ev.ts;
          void this.save(s.id);
        }
        break;
      }
      case 'result': {
        t.stats.turns += 1;
        if (typeof ev.turnCostUsd === 'number') t.stats.costUsd += ev.turnCostUsd;
        // Tokens without a cost: a model MobPilot has no price for. Counted, so no one reads its cost as $0.
        else if (ev.tokens) t.stats.unpriced = (t.stats.unpriced ?? 0) + 1;
        if (ev.tokens) {
          t.stats.tokens.input += ev.tokens.input;
          t.stats.tokens.output += ev.tokens.output;
          t.stats.tokens.cacheRead += ev.tokens.cacheRead;
          t.stats.tokens.cacheWrite += ev.tokens.cacheWrite;
        }
        // A turn ended: its tool calls are over (background helpers report their own end).
        t.open.clear();
        if (ev.isError) {
          t.stats.lastError = firstLine(ev.summary || 'The turn failed');
          this.raise(s.id, t, 'error', `The agent's turn ended with an error: ${t.stats.lastError}`, ev.seq);
        } else {
          this.clear(t, 'error', 'mcp', 'helper-drove');
        }
        void this.save(s.id);
        break;
      }
      case 'error': {
        const mcp = /^MobPilot's tools did not connect/.test(ev.message);
        t.stats.lastError = firstLine(ev.message);
        this.raise(s.id, t, mcp ? 'mcp' : 'error', mcp ? "MobPilot's tools did not connect to the agent, so it stopped before working. Send a message to try again." : firstLine(ev.message, 300), ev.seq);
        void this.save(s.id);
        break;
      }
      case 'question': {
        const q = ev.question;
        const what = q.kind === 'approval' ? 'approve a plan' : q.kind === 'bug' ? 'review a bug' : 'answer a question';
        this.raise(s.id, t, 'waiting', `Needs you to ${what}: ${firstLine(q.header || q.question || q.bug?.title || '')}`, ev.seq);
        break;
      }
      case 'answer':
        this.clear(t, 'waiting');
        break;
      case 'handoff':
        this.handoffCache.delete(ev.handoff.teamId);
        this.wakeTeam(ev.handoff.teamId);
        break;
      default:
        break;
    }
    if (this.now() - t.savedAt > SAVE_EVERY_MS) void this.save(s.id);
  }

  private helperStart(t: Tele, id: string, at: string, h: { type?: string; description: string; background?: boolean }) {
    const existing = t.stats.helpers.find((x) => x.id === id);
    if (existing) return existing;
    const run = { id, ...(h.type ? { type: h.type } : {}), description: h.description, status: 'running' as const, startedAt: at, steps: 0, ...(h.background ? { background: true } : {}) };
    t.stats.helpers.push(run);
    // Keep the newest helpers only: a long session can start many.
    if (t.stats.helpers.length > 30) t.stats.helpers.splice(0, t.stats.helpers.length - 30);
    return t.stats.helpers.find((x) => x.id === id)!;
  }

  onStatus(session: Session): void {
    const t = this.tele(session);
    t.status = session.status;
    t.dirty = true;
    this.cache.delete(session.projectId);
    if (session.status !== 'waiting') this.clear(t, 'waiting');
    else if (!t.issues.has('waiting')) this.raise(session.id, t, 'waiting', 'Needs your input');
    if (session.status === 'running') this.clear(t, 'interrupted', 'queued', 'lock', 'error', 'mcp', 'stalled');
    if (session.status === 'error' && !t.issues.has('error') && !t.issues.has('mcp')) {
      this.raise(session.id, t, 'error', t.stats.lastError ? `Stopped with an error: ${t.stats.lastError}` : 'The agent stopped with an error.');
    }
    // Stopped by the user (or dismissed): nothing about it needs attention any more.
    if (session.status === 'stopped') this.clear(t, ...t.issues.keys());
    if (isWorkingStatus(session.status)) {
      this.working.set(session.id, { projectId: session.projectId, lead: session.role === 'lead' });
    } else {
      if (session.status !== 'queued') this.queue.delete(session.id);
      if (this.working.has(session.id) || this.locks.keysOf(session.id).length) this.release(session.id);
    }
    this.bus?.publish({
      type: 'agent.status', timestamp: nowIso(), projectId: session.projectId, sessionId: session.id, status: session.status,
      ...(session.role ? { role: session.role } : {}), ...(session.parentId ? { teamId: session.parentId } : {}),
    });
    if (session.parentId) this.wakeTeam(session.parentId);
    void this.save(session.id);
  }

  /** The agent's process ended. */
  onEnd(projectId: string, sessionId: string): void {
    const t = this.teles.get(sessionId);
    if (this.working.has(sessionId) || this.locks.keysOf(sessionId).length) this.release(sessionId);
    this.queue.delete(sessionId);
    this.cache.delete(projectId);
    if (t) {
      t.open.clear();
      void this.save(sessionId).then(() => {
        // Ended and saved: the session file has it all now. A resumed session starts a fresh record from it.
        if (!this.agents?.isLive(sessionId) && !this.working.has(sessionId)) this.teles.delete(sessionId);
      });
    }
  }

  /** Writes an agent's stats and issues into its session. */
  async save(sessionId: string): Promise<void> {
    const t = this.teles.get(sessionId);
    if (!t) return;
    t.dirty = false;
    t.savedAt = this.now();
    const stats = structuredClone(t.stats);
    const issues = [...t.issues.values()];
    await this.store.sessions.update(t.projectId, sessionId, (c) => ({ ...c, stats, issues })).catch(() => undefined);
  }

  /** Raises an issue from outside (the team service: an overdue hand-off) or clears it with `message` undefined. */
  setIssue(s: Pick<Session, 'id' | 'projectId'>, kind: AgentIssueKind, message?: string): void {
    const t = this.teles.get(s.id);
    if (!t) return;
    if (message) this.raise(s.id, t, kind, message);
    else this.clear(t, kind);
  }

  /** The periodic checks (every 30 s): stuck agents, long waits for a slot, overdue hand-offs, saving. */
  async check(): Promise<void> {
    const limits = await this.limits().catch(() => undefined);
    const stalledMs = (limits?.stalledMinutes ?? 10) * 60_000;
    const now = this.now();
    for (const [id, t] of this.teles) {
      if (t.status === 'running') {
        const idle = now - (Date.parse(t.stats.lastActivityAt) || now);
        const waitingOnSomething = [...t.open.values()].some((o) => WAITING_TOOLS.has(o.name));
        if (idle >= stalledMs && !waitingOnSomething) {
          this.raise(id, t, 'stalled', `No activity for ${Math.round(idle / 60_000)} min. The last step: ${t.stats.step ?? 'none yet'}.`);
        } else {
          this.clear(t, 'stalled');
        }
      }
      if (t.status === 'queued') {
        const q = this.queue.get(id);
        if (q && now - q.since >= QUEUED_WARN_MS) {
          const kind = q.blocked?.kind === 'lock' ? 'lock' : 'queued';
          this.raise(id, t, kind, `Waiting to start for ${Math.round((now - q.since) / 60_000)} min. ${q.blocked?.message ?? ''}`.trim());
        }
      }
      if (t.dirty && now - t.savedAt >= SAVE_EVERY_MS) void this.save(id);
    }
    for (const hook of this.tickHooks) await hook().catch(() => undefined);
  }

  // ─── Startup ──────────────────────────────────────────────────────────────

  /**
   * After MobPilot starts, nothing is working: sessions still marked running, waiting or queued were cut off
   * when it closed. They become interrupted, and a message carries each one on (--resume).
   */
  async recover(): Promise<number> {
    let count = 0;
    const at = nowIso();
    for (const p of await this.store.listProjects().catch(() => [] as Project[])) {
      for (const s of await this.store.sessions.list(p.id).catch(() => [] as Session[])) {
        if (!isWorkingStatus(s.status) && s.status !== 'queued') continue;
        const issue: AgentIssue = { kind: 'interrupted', message: 'MobPilot closed while this agent was working. Send a message to carry on from where it stopped.', at };
        await this.store.sessions.update(p.id, s.id, (c) => ({
          ...c, status: 'interrupted',
          issues: [...(c.issues ?? []).filter((i) => !['interrupted', 'waiting', 'queued', 'lock', 'stalled'].includes(i.kind)), issue],
        })).catch(() => undefined);
        await this.store.appendEvent(p.id, s.id, { kind: 'status', status: 'interrupted' }).catch(() => undefined);
        count += 1;
      }
      for (const team of await this.store.teams.list(p.id).catch(() => [] as Team[])) {
        if (team.status === 'running' || team.status === 'planning') {
          await this.store.teams.update(p.id, team.id, (c) => ({ ...c, status: 'interrupted' })).catch(() => undefined);
        }
      }
    }
    return count;
  }

  // ─── Teams: signals for the lead's wait ───────────────────────────────────

  /** Wakes every `waitForTeam` on this team (a member changed, a hand-off moved, a problem appeared). */
  wakeTeam(teamId: string): void {
    const waiters = this.teamWaiters.get(teamId);
    if (!waiters) return;
    this.teamWaiters.delete(teamId);
    for (const w of waiters) w();
  }

  /** Resolves on the team's next change, or after `ms`. True when something changed. */
  waitForTeam(teamId: string, ms: number, signal?: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
      let done = false;
      const finish = (changed: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.teamWaiters.get(teamId)?.delete(wake);
        resolve(changed);
      };
      const wake = () => finish(true);
      const timer = setTimeout(() => finish(false), ms);
      timer.unref?.();
      let set = this.teamWaiters.get(teamId);
      if (!set) { set = new Set(); this.teamWaiters.set(teamId, set); }
      set.add(wake);
      signal?.addEventListener('abort', () => finish(false), { once: true });
    });
  }

  invalidateHandoffs(teamId: string, projectId: string): void {
    this.handoffCache.delete(teamId);
    this.cache.delete(projectId);
    this.wakeTeam(teamId);
  }

  // ─── The tree (Settings → Orchestrator) ───────────────────────────────────

  private async projectData(projectId: string): Promise<{ sessions: Session[]; teams: Team[] }> {
    const hit = this.cache.get(projectId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit;
    const [sessions, teams] = await Promise.all([
      this.store.sessions.list(projectId).catch(() => [] as Session[]),
      this.store.teams.list(projectId).catch(() => [] as Team[]),
    ]);
    const entry = { at: Date.now(), sessions, teams };
    this.cache.set(projectId, entry);
    return entry;
  }

  private async handoffs(projectId: string, teamId: string): Promise<Handoff[]> {
    let list = this.handoffCache.get(teamId);
    if (!list) {
      list = await this.store.readHandoffs(projectId, teamId).catch(() => [] as Handoff[]);
      this.handoffCache.set(teamId, list);
    }
    return list;
  }

  /** Account names by id (Settings → Agent), for the tree. */
  private accountName: (id: string) => string | undefined = () => undefined;

  setAccountNames(fn: (id: string) => string | undefined): void {
    this.accountName = fn;
  }

  agentNode(s: Session, project: Pick<Project, 'platform' | 'startUrl' | 'webUrls'>): AgentNode {
    const t = this.teles.get(s.id);
    const account = s.accountId ? this.accountName(s.accountId) ?? 'A removed account' : undefined;
    const surfaceKey = s.surface ? sessionSurfaceKey(s.surface) : undefined;
    return {
      kind: 'agent', id: s.id, projectId: s.projectId, title: s.title, mode: s.mode,
      ...(s.role ? { role: s.role } : {}),
      // What it runs on. Sessions from before this was saved run on Claude Code, on the model Settings gives their agent.
      ...(s.harness ? { harness: s.harness } : {}),
      ...(s.model ? { model: s.model } : {}),
      ...(account ? { account } : {}),
      ...(surfaceKey ? { surface: { key: surfaceKey, name: surfaceName(project, surfaceKey) } } : {}),
      status: t?.status ?? s.status,
      live: this.agents?.isLive(s.id) ?? false,
      ...(s.deviceId ? { deviceId: s.deviceId } : {}),
      ...(s.passId ? { passId: s.passId } : {}),
      ...(s.parentId ? { teamId: s.parentId } : {}),
      createdAt: s.createdAt, updatedAt: s.updatedAt,
      ...((t?.stats ?? s.stats) ? { stats: structuredClone(t?.stats ?? s.stats)! } : {}),
      issues: t ? [...t.issues.values()] : (s.issues ?? []),
    };
  }

  private teamNode(team: Team, children: AgentNode[], handoffs: Handoff[], project: Project): TeamNode {
    const counts: HandoffCounts = { open: 0, passed: 0, failed: 0, blocked: 0 };
    for (const h of handoffs) {
      if (isHandoffOpen(h)) counts.open += 1;
      else if (h.status === 'passed') counts.passed += 1;
      else if (h.status === 'failed') counts.failed += 1;
      else if (h.status === 'blocked') counts.blocked += 1;
    }
    const last = [team.updatedAt, ...children.map((c) => c.stats?.lastActivityAt ?? c.updatedAt)].sort().at(-1) ?? team.updatedAt;
    return {
      kind: 'team', id: team.id, projectId: team.projectId, title: team.title, mode: team.mode,
      status: teamStatus(team, children),
      surfaces: team.surfaces.map((key) => ({ key, name: surfaceName(project, key) })),
      ...(team.passId ? { passId: team.passId } : {}),
      createdAt: team.createdAt, updatedAt: team.updatedAt, lastActivityAt: last,
      costUsd: children.reduce((sum, c) => sum + (c.stats?.costUsd ?? 0), 0),
      unpriced: children.reduce((sum, c) => sum + (c.stats?.unpriced ?? 0), 0),
      handoffs: counts,
      issues: children.reduce((n, c) => n + c.issues.length, 0),
      children,
    };
  }

  private async nodes(project: Project): Promise<OrchestratorNode[]> {
    const { sessions, teams } = await this.projectData(project.id);
    const cutoff = Date.now() - RECENT_MS;
    const current = (s: Session) => this.working.has(s.id) || this.queue.has(s.id) || isWorkingStatus(s.status) || s.status === 'queued' || (this.agents?.isLive(s.id) ?? false);
    const recent = sessions
      .filter((s) => current(s) || (Date.parse(s.updatedAt) || 0) >= cutoff)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const keep = recent.filter((s, i) => current(s) || i < MAX_NODES_PER_PROJECT);
    const byTeam = new Map<string, Session[]>();
    const singles: AgentNode[] = [];
    for (const s of keep) {
      if (s.parentId) { const l = byTeam.get(s.parentId) ?? []; l.push(s); byTeam.set(s.parentId, l); }
      else singles.push(this.agentNode(s, project));
    }
    const out: OrchestratorNode[] = [...singles];
    for (const [teamId, list] of byTeam) {
      const team = teams.find((t) => t.id === teamId);
      if (!team) { out.push(...list.map((s) => this.agentNode(s, project))); continue; }
      const order = new Map([team.leadId ?? '', ...team.members.map((m) => m.sessionId)].map((id, i) => [id, i] as const));
      const children = list
        .sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99))
        .map((s) => this.agentNode(s, project));
      out.push(this.teamNode(team, children, await this.handoffs(project.id, team.id), project));
    }
    const activity = (n: OrchestratorNode) => (n.kind === 'team' ? n.lastActivityAt : n.stats?.lastActivityAt ?? n.updatedAt);
    return out.sort((a, b) => activity(b).localeCompare(activity(a)));
  }

  /** Every agent of the last 7 days (and every working one), by project, filtered by `view`. */
  async tree(view: OrchestratorView = 'recent'): Promise<OrchestratorTree> {
    const limits = await this.limits();
    const counts = { working: 0, waiting: 0, problems: 0, queued: 0 };
    const projects: (OrchestratorProject & { last: string })[] = [];
    for (const p of await this.store.listProjects().catch(() => [] as Project[])) {
      const nodes = await this.nodes(p);
      const agents = nodes.flatMap((n) => (n.kind === 'team' ? n.children : [n]));
      for (const a of agents) {
        if (isWorkingStatus(a.status)) counts.working += 1;
        if (a.status === 'waiting') counts.waiting += 1;
        if (a.status === 'queued') counts.queued += 1;
        if (a.issues.some((i) => i.kind !== 'waiting')) counts.problems += 1;
      }
      const shown = nodes.filter((n) => matchesView(n, view));
      if (!shown.length) continue;
      const last = shown.map((n) => (n.kind === 'team' ? n.lastActivityAt : n.stats?.lastActivityAt ?? n.updatedAt)).sort().at(-1) ?? '';
      projects.push({ id: p.id, name: p.name, ...(p.purpose === 'insights' ? { insights: true } : {}), nodes: shown, last });
    }
    projects.sort((a, b) => b.last.localeCompare(a.last));
    return { limits, counts, projects: projects.map(({ last: _last, ...p }) => p) };
  }

  /** One agent for the review pane: its node, its team, its failed steps, its hand-offs and what it waits on. */
  async details(projectId: string, sessionId: string): Promise<AgentDetails> {
    const project = await this.store.getProject(projectId);
    const s = await this.store.sessions.get(projectId, sessionId);
    const node = this.agentNode(s, project);
    const names = new Map<string, string>();
    const problems: AgentProblemEvent[] = [];
    for (const e of await this.store.readEvents(projectId, sessionId)) {
      if (e.kind === 'tool_use') names.set(e.toolUseId, toolShortName(e.toolName));
      else if (e.kind === 'tool_result' && e.isError) problems.push({ seq: e.seq, at: e.ts, kind: 'tool', ...(names.get(e.toolUseId) ? { tool: names.get(e.toolUseId)! } : {}), message: firstLine(e.text, 300) || 'The tool call failed.' });
      else if (e.kind === 'error') problems.push({ seq: e.seq, at: e.ts, kind: 'error', message: firstLine(e.message, 300) });
      else if (e.kind === 'result' && e.isError) problems.push({ seq: e.seq, at: e.ts, kind: 'error', message: firstLine(e.summary || 'The turn failed', 300) });
    }
    let team: TeamNode | undefined;
    let handoffs: Handoff[] = [];
    if (s.parentId) {
      const t = await this.store.teams.find(projectId, s.parentId);
      if (t) {
        const { sessions } = await this.projectData(projectId);
        const ids = new Set([t.leadId, ...t.members.map((m) => m.sessionId)].filter(Boolean));
        const children = sessions.filter((x) => ids.has(x.id)).map((x) => this.agentNode(x, project));
        const all = await this.handoffs(projectId, t.id);
        team = this.teamNode(t, children, all, project);
        const mine = s.surface ? sessionSurfaceKey(s.surface) : undefined;
        handoffs = s.role === 'lead' || !mine ? all : all.filter((h) => h.fromSession === s.id || h.toSurface === mine || h.toSession === s.id);
      }
    }
    const pending = this.agents?.questions.pendingFor(sessionId)[0];
    return {
      node, ...(team ? { team } : {}), problems: problems.slice(-20).reverse(), handoffs,
      ...(pending ? { question: firstLine(pending.header || pending.question || pending.bug?.title || '', 200) } : {}),
    };
  }
}

/** A team's state from its members: working while any works, else what they ended as. */
export function teamStatus(team: Pick<Team, 'status'>, children: Pick<AgentNode, 'status' | 'role'>[]): TeamStatus {
  const members = children.filter((c) => c.role !== 'lead');
  if (children.some((c) => isWorkingStatus(c.status) || c.status === 'queued')) {
    return !members.length && team.status === 'planning' ? 'planning' : 'running';
  }
  if (team.status === 'stopped') return 'stopped';
  if (children.some((c) => c.status === 'interrupted') || team.status === 'interrupted') return 'interrupted';
  if (children.some((c) => c.status === 'error')) return 'error';
  if (children.length && children.every((c) => c.status === 'stopped')) return 'stopped';
  if (!members.length) return team.status === 'planning' ? 'planning' : team.status;
  return 'done';
}

function matchesView(n: OrchestratorNode, view: OrchestratorView): boolean {
  if (view === 'recent') return true;
  const agents = n.kind === 'team' ? n.children : [n];
  if (view === 'working') return agents.some((a) => isWorkingStatus(a.status) || a.status === 'queued');
  return agents.some((a) => a.issues.length > 0);
}
