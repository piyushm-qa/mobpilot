import { stat } from 'node:fs/promises';
import { PC_ACCOUNT_ID, agentChoice, agentModelById, choiceProblem, hasCompanionWeb, isInsightsReview, isWorkingStatus, modelHarness, sessionAgentId, sessionChoice, sessionSurfaceKey, type AgentAccount, type AgentChoice, type AgentHarness, type AgentId, type AppSettings, type AgentEvent, type DevicePlatform, type AgentQuestion, type HandoverSide, type HandoverWhy, type QuestionAnswer, type Session, type SessionMode, type SessionStatus, type SessionSurface, type StoredEvent, type TestDepth } from '@mobpilot/shared';
import { CONVERSATION_GONE, bringConversation, buildRunPrompt, startAgent, type AccountRun, type AgentConfig, type AgentSession, type ProcessRunner } from '@mobpilot/ai-orchestrator';
import { isUdid } from '@mobpilot/core-engine';
import { NotFoundError, now, type Store } from '@mobpilot/store';
import { Hub } from './hub';
import { QuestionBroker } from './questions';
import { agentDocs, syncAgentView } from './agent-view';
import { NOTE_MS, notePrompt, writeHandover } from './handover';

interface Live {
  agent: AgentSession;
  projectId: string;
  /** The program running the session's agent. */
  harness: AgentHarness;
  /** The model it runs on now ('' is the program's own default). */
  model: string;
  /** The account it runs on (Settings → Agent). */
  accountId: string;
  /** The last message this process was given, and whether that was the opening brief: a hand-over sends it again. */
  prompt: string;
  opening: boolean;
  /** Accounts this conversation moved away from in a row, so a hand-over never goes back to one. */
  tried: string[];
  /** A turn MobPilot asked for itself, under way. */
  aside?: Aside;
  /** The last message was already sent again once, after the conversation was shrunk to fit. */
  shrunk?: boolean;
  /** Started to carry on an existing conversation (--resume, thread/resume), and whether the program opened it. */
  resumed?: boolean;
  opened?: boolean;
}

/**
 * MobPilot's memory, as the agent manager uses it (services/memory.ts): it sees every saved event, adds "What MobPilot
 * remembers" to opening briefs and "Memory updates" to messages that carry a conversation on, and writes a note when a
 * session's agent stops working. Each call returns at once and never throws.
 */
export interface AgentMemory {
  onEvent(session: Pick<Session, 'id' | 'projectId'>, ev: StoredEvent): void;
  /** The memory section of an opening brief ('' when there is nothing, or memory is off). */
  brief(session: Session): string;
  /** What changed in memory since this session last heard from it ('' when nothing did). */
  updates(session: Session): string;
  ended(session: Session): void;
  /** The session was deleted: its text leaves the search index. */
  sessionDeleted?(projectId: string, sessionId: string): void;
}

/** "## Memory updates … ## My message\n<text>": a message carried on with what changed in memory. */
const MESSAGE_MARK = '\n\n## My message\n';
const withUpdates = (updates: string, text: string): string => (updates ? `${updates}${MESSAGE_MARK}${text}` : text);
/** The user's own message inside one sent with memory updates. */
const withoutUpdates = (sent: string): string => {
  const at = sent.startsWith('## Memory updates') ? sent.indexOf(MESSAGE_MARK) : -1;
  return at >= 0 ? sent.slice(at + MESSAGE_MARK.length) : sent;
};
/** The program no longer has the conversation it was asked to carry on: its saved transcript is gone. */
const conversationGone = (ev: AgentEvent): boolean =>
  (ev.kind === 'result' && ev.isError && /no conversation found/i.test(ev.summary)) || (ev.kind === 'error' && ev.message === CONVERSATION_GONE);

/**
 * A turn MobPilot asks for itself: the old model's hand-over note, or shrinking a conversation that no longer fits its
 * model's context window. It shows in the timeline, but ends no turn of the user's: the session's status stays.
 */
type Aside =
  | { kind: 'note'; texts: string[]; done: (ok: boolean) => void }
  | { kind: 'shrink' };

/** What a conversation is told when it carries on after the user chose another model for it. */
export const CARRY_ON = 'Carry on from where you stopped.';

type LimitEvent = Extract<AgentEvent, { kind: 'limit' }>;

/** The accounts agents run on (Settings → Agent), as the account service gives them. */
export interface AgentAccountsPort {
  /**
   * The account to run on now and how; throws (503) with the reason when none can. `prefer`: stay on it if it can go
   * on. `start`: a conversation starts or moves on the account picked (it counts for "Take turns").
   */
  pick(harness: AgentHarness, model: string, skip?: readonly string[], prefer?: string, o?: { start?: boolean }): Promise<{ account: AgentAccount; run?: AccountRun }>;
  /** How much of its limits the account has used, as its program said while an agent worked. */
  noteUsage(id: string, usage: Extract<AgentEvent, { kind: 'usage' }>['usage']): void;
  /** Whether the account can run the model now, from what is known (asks no program). */
  usable(harness: AgentHarness, id: string | undefined, model: string): Promise<boolean>;
  /** Why the conversation left an account it did not end on: at its limit, signed out, or taken off the list. */
  whyNot(harness: AgentHarness, id: string | undefined): Promise<Pick<Extract<AgentEvent, { kind: 'account' }>, 'why' | 'resetsAt' | 'what'>>;
  /** An account's folder, also of one taken off the list. */
  home(harness: AgentHarness, id: string | undefined): string;
  nameOf(harness: AgentHarness, id: string | undefined): Promise<string>;
  /** The account can't go on (its limit, or its sign-in). */
  markEnded(id: string, ev: LimitEvent): Promise<void>;
  /** When the first of the program's accounts at their limit is used again. */
  nextReset(harness: AgentHarness): Promise<string | undefined>;
  /** The program's accounts, in the user's order. */
  accounts(harness: AgentHarness): Promise<AgentAccount[]>;
  /** What agents' file tools must never open: the accounts' folder and this PC's sign-ins. */
  deny: { folders: string[]; files: string[] };
}

/** What a conversation that moved to another account is told. `last`: the message it may not have got. */
function carryOn(last: string | undefined): string {
  return [
    'Your last turn was cut off: the account it ran on could not go on (a usage limit or a sign-in), and this conversation now runs on another account.',
    'Carry on from where you stopped. Check what is saved already before you save anything again.',
    ...(last ? ['', 'My last message, in case it did not reach you:', last] : []),
  ].join('\n');
}

interface SpawnOptions {
  /** The message is the opening brief (it is never sent again with a hand-over). */
  opening?: boolean;
  /** Accounts the conversation moved away from in a row. */
  tried?: string[];
  /** It moves because its account ended a turn this way. */
  ended?: LimitEvent;
}

type ModelSettings = Pick<AppSettings, 'agents' | 'agentModel'>;

/** Which model each agent runs on, and on which account. */
export interface AgentChoices {
  /** Settings → Agent. */
  settings: () => Promise<ModelSettings | undefined>;
  /** The accounts to run on. Unset: this PC's sign-ins, unchecked. */
  accounts?: AgentAccountsPort;
}

const CLAUDE_ONLY: AgentChoices = { settings: async () => undefined };

const unavailable = (message: string): Error => Object.assign(new Error(message), { name: 'UnavailableError' });

export interface StartSessionInput {
  projectId: string;
  mode: SessionMode;
  goal: string;
  deviceId?: string;
  title?: string;
  scriptId?: string;
  runId?: string;
  /** 'web': an Android project tested on its web URLs only. */
  target?: 'web';
  /** How many test cases to write. */
  depth?: TestDepth;
  /** The retest or regression pass this session works through (saved before the agent starts). */
  passId?: string;
  /** A team run's lead or member: the team it belongs to. */
  parentId?: string;
  role?: 'lead' | 'member';
  /** A member's phone or portal. */
  surface?: SessionSurface;
  /** The opening brief, when the caller built it (team members); otherwise it is built from the fields above. */
  prompt?: string;
}

/**
 * What `AgentManager` asks before an agent starts or carries on, and tells about every event and status: the
 * orchestrator (limits, phone and portal locks, telemetry). The default lets everything through.
 */
export interface AgentGate {
  /** A new session: start its agent, queue it (team members), or throw (409) to refuse it. */
  admit(session: Session): Promise<'start' | 'queue'>;
  /** A session that stopped working is about to carry on (a message). Throws (409) when it can't now. */
  resume(session: Session): Promise<void>;
  onEvent(session: Pick<Session, 'id' | 'projectId'>, ev: StoredEvent): void;
  onStatus(session: Session): void;
  /** The session's agent process ended, or it was stopped. */
  onEnd(projectId: string, sessionId: string): void;
}

const OPEN_GATE: AgentGate = {
  admit: async () => 'start',
  resume: async () => undefined,
  onEvent: () => undefined,
  onStatus: () => undefined,
  onEnd: () => undefined,
};

/** An iPhone id is a UDID; anything else is an adb serial. */
export const devicePlatformOf = (deviceId: string | undefined): DevicePlatform | undefined =>
  deviceId ? (isUdid(deviceId) ? 'ios' : 'android') : undefined;

const TITLES: Record<SessionMode, string> = {
  kickoff: 'Kickoff', explore: 'Explore & generate', generate: 'Generate scripts', heal: 'Heal failing run', chat: 'Chat', regenerate: 'Regenerate test cases', testcases: 'Generate test cases', security: 'Security testing', insights: 'Product insights review',
  retest: 'Retest bugs', regression: 'Regression testing', cleanup: 'Clean up test cases',
};

/**
 * Owns live Claude sessions: persists every event, fans them out to SSE
 * subscribers, routes user replies, resumes ended sessions with --resume,
 * and bridges ask_user/request_approval questions.
 */
export class AgentManager {
  readonly hub = new Hub<StoredEvent>();
  readonly questions: QuestionBroker;
  private readonly live = new Map<string, Live>();
  /** Each agent's event loop, until it has saved how the agent ended. */
  private readonly pumps = new Set<Promise<void>>();
  /** Processes stopped to switch model: their sessions carry on in a new process, so they leave the session alone. */
  private readonly retired = new WeakSet<AgentSession>();
  private readonly sessionProject = new Map<string, string>();
  /** Opening briefs of queued sessions (team members waiting for a slot), sent when they start. */
  private readonly queuedPrompts = new Map<string, string>();
  private gate: AgentGate = OPEN_GATE;
  private onIdle: (sessionId: string) => void = () => undefined;
  private memory?: AgentMemory;
  /** Builds a session's brief again when it never got to send it (queued, then MobPilot restarted). */
  private briefOf?: (session: Session) => Promise<string | undefined>;
  /** Context windows the programs reported, by program and model: a hand-over sizes its summary by them. */
  private readonly windows = new Map<string, number>();
  /** Sessions whose agent is working on a turn now (not waiting for the user, not between turns). */
  private readonly working = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly config: () => Promise<AgentConfig | undefined>,
    private readonly runner?: ProcessRunner,
    private readonly choices: AgentChoices = CLAUDE_ONLY,
  ) {
    this.questions = new QuestionBroker((q, a) => { void this.onQuestion(q, a); });
  }

  /** The orchestrator, which decides when agents may start and follows what they do. */
  setGate(gate: AgentGate): void {
    this.gate = gate;
  }

  /** Told each time a session's agent stops working: its turn ended (done, a limit, an error), or it was stopped. */
  setIdleHook(fn: (sessionId: string) => void): void {
    this.onIdle = fn;
  }

  /** MobPilot's memory: briefs, updates, the search index and session notes. Unset: agents run without memory. */
  setMemory(memory: AgentMemory): void {
    this.memory = memory;
  }

  /** "What MobPilot remembers" for a session's opening brief. */
  private memoryBrief(session: Session): string {
    try { return this.memory?.brief(session) ?? ''; } catch { return ''; }
  }

  /** A message that carries a conversation on, with what changed in memory since the agent last heard from it. */
  private carried(session: Session, text: string): string {
    let updates = '';
    try { updates = this.memory?.updates(session) ?? ''; } catch { /* the message goes as it is */ }
    return withUpdates(updates, text);
  }

  /** How to build a session's brief again (the team service adds team runs' context). */
  setBriefBuilder(fn: (session: Session) => Promise<string | undefined>): void {
    this.briefOf = fn;
  }

  /** How many agents work on each account now (Settings → Agent shows it live). Agents between turns don't count. */
  runningByAccount(): Map<string, number> {
    const out = new Map<string, number>();
    for (const [sessionId, l] of this.live) if (this.working.has(sessionId)) out.set(l.accountId, (out.get(l.accountId) ?? 0) + 1);
    return out;
  }

  private async emit(projectId: string, sessionId: string, ev: AgentEvent): Promise<StoredEvent> {
    const stored = await this.store.appendEvent(projectId, sessionId, ev);
    this.hub.publish(sessionId, stored);
    this.gate.onEvent({ id: sessionId, projectId }, stored);
    try { this.memory?.onEvent({ id: sessionId, projectId }, stored); } catch { /* memory never stops a session */ }
    return stored;
  }

  /** Adds an event to a session's timeline from outside the agent (a teammate's hand-off). */
  async note(projectId: string, sessionId: string, ev: AgentEvent): Promise<void> {
    await this.emit(projectId, sessionId, ev);
  }

  private async setStatus(projectId: string, sessionId: string, status: SessionStatus): Promise<void> {
    if (status === 'running') this.working.add(sessionId);
    else this.working.delete(sessionId);
    if (!isWorkingStatus(status) && status !== 'queued') this.onIdle(sessionId);
    const s = await this.store.sessions.find(projectId, sessionId);
    if (!s || s.status === status) return;
    // The session may be deleted while its agent winds down: then there is nothing left to update.
    const next = await this.store.sessions.update(projectId, sessionId, (c) => ({ ...c, status })).catch((e: unknown) => {
      if (e instanceof NotFoundError) return undefined;
      throw e;
    });
    if (!next) return;
    await this.emit(projectId, sessionId, { kind: 'status', status });
    this.gate.onStatus(next);
    if (!isWorkingStatus(status) && status !== 'queued') {
      try { this.memory?.ended(next); } catch { /* the note is only a help */ }
    }
  }

  private async onQuestion(q: AgentQuestion, answer?: QuestionAnswer): Promise<void> {
    const projectId = this.sessionProject.get(q.sessionId);
    if (!projectId) return;
    if (answer) {
      await this.emit(projectId, q.sessionId, { kind: 'answer', questionId: q.id, answer });
      await this.setStatus(projectId, q.sessionId, 'running');
    } else {
      await this.emit(projectId, q.sessionId, { kind: 'question', question: q });
      await this.setStatus(projectId, q.sessionId, 'waiting');
    }
  }

  isLive(sessionId: string): boolean {
    return this.live.has(sessionId);
  }

  /**
   * Whether the agent is still working on a session. The agent process stays alive after a turn (so the
   * user can keep chatting), so "alive" is not enough: it is working while running or waiting for an answer.
   */
  isWorking(s: Pick<Session, 'id' | 'status'> | undefined): boolean {
    return !!s && this.live.has(s.id) && (s.status === 'running' || s.status === 'waiting');
  }

  /** The sessions the agent is working on right now, in every project. */
  async workingSessions(): Promise<Session[]> {
    const out: Session[] = [];
    for (const [id, l] of [...this.live]) {
      const s = await this.store.sessions.find(l.projectId, id).catch(() => undefined);
      if (s && this.isWorking(s)) out.push(s);
    }
    return out;
  }

  /** What an agent runs on now (Settings → Agent). */
  async choiceFor(id: AgentId): Promise<AgentChoice> {
    return agentChoice(await this.choices.settings(), id);
  }

  /**
   * Refuses (503, with the reason) when no account can run one of these agents now: every account of its program
   * at its limit or signed out, or Codex not ready. Asked before anything is created, so a refused start leaves
   * nothing behind (and Regenerate keeps its cases).
   */
  async assertCanStart(ids: AgentId[]): Promise<void> {
    const accounts = this.choices.accounts;
    if (!accounts) return;
    const settings = await this.choices.settings();
    const asked = new Set<string>();
    for (const id of ids) {
      const { harness, model } = agentChoice(settings, id);
      if (asked.has(`${harness}:${model}`)) continue;
      asked.add(`${harness}:${model}`);
      await accounts.pick(harness, model);
    }
  }

  async start(input: StartSessionInput): Promise<Session> {
    const config = await this.config();
    if (!config) throw unavailable('The agent is not configured');
    const project = await this.store.getProject(input.projectId);
    const docs = await this.store.docs.list(input.projectId);
    // The conversation keeps the program it starts on; its model can change later.
    const agentId: AgentId = input.role ?? input.mode;
    await this.assertCanStart([agentId]);
    const choice = await this.choiceFor(agentId);
    const session = await this.store.createSession({
      projectId: input.projectId,
      title: input.title?.trim() || (input.goal.trim() ? input.goal.trim().slice(0, 60) : TITLES[input.mode]),
      mode: input.mode,
      status: 'running',
      harness: choice.harness,
      model: choice.model,
      deviceId: input.deviceId,
      ...(input.target ? { target: input.target } : {}),
      ...(input.depth ? { depth: input.depth } : {}),
      ...(input.passId ? { passId: input.passId } : {}),
      ...(input.parentId ? { parentId: input.parentId } : {}),
      ...(input.role ? { role: input.role } : {}),
      ...(input.surface ? { surface: input.surface } : {}),
    });
    // The orchestrator decides: start now, wait for a slot (team members), or refuse (another agent has the
    // phone or a portal, or the limit is reached). A refused session leaves nothing behind.
    let verdict: 'start' | 'queue';
    try {
      verdict = await this.gate.admit(session);
    } catch (e) {
      await this.store.deleteSession(input.projectId, session.id).catch(() => undefined);
      throw e;
    }
    this.sessionProject.set(session.id, input.projectId);
    const memory = this.memoryBrief(session);
    const prompt = input.prompt
      ? (memory ? `${input.prompt}\n\n${memory}` : input.prompt)
      : buildRunPrompt({ project, docs: agentDocs(this.store, docs), mode: input.mode, goal: input.goal, deviceId: input.deviceId, devicePlatform: devicePlatformOf(input.deviceId), scriptId: input.scriptId, runId: input.runId, target: input.target, depth: input.depth, memory });
    await this.emit(input.projectId, session.id, { kind: 'user', text: input.goal.trim() || `Start ${TITLES[input.mode].toLowerCase()}` });
    if (verdict === 'queue') {
      this.queuedPrompts.set(session.id, prompt);
      await this.setStatus(input.projectId, session.id, 'queued');
      return { ...session, status: 'queued' };
    }
    // Made running: its first turn starts now.
    this.working.add(session.id);
    try {
      await this.spawn(session, prompt, config, undefined, { opening: true });
    } catch (e) {
      this.gate.onEnd(input.projectId, session.id);
      await this.setStatus(input.projectId, session.id, 'error');
      throw e;
    }
    return session;
  }

  /** Starts a queued session's agent: the orchestrator calls this when a slot and its phone or portal are free. */
  async launch(projectId: string, sessionId: string): Promise<void> {
    const session = await this.store.sessions.get(projectId, sessionId);
    const config = await this.config();
    if (!config) {
      await this.setStatus(projectId, sessionId, 'error');
      throw unavailable('The agent is not configured');
    }
    const prompt = this.queuedPrompts.get(sessionId) ?? await this.rebuildBrief(session);
    this.queuedPrompts.delete(sessionId);
    this.sessionProject.set(sessionId, projectId);
    await this.setStatus(projectId, sessionId, 'running');
    try {
      // The account is picked now: it may have reached its limit while the session waited for its turn.
      await this.spawn(session, prompt, config, session.claudeSessionId, { opening: !session.claudeSessionId });
    } catch (e) {
      await this.failed(projectId, sessionId, e as Error);
      throw e;
    }
  }

  /** An agent that could not start: the user sees why, and the session shows as failed, not as working. */
  private async failed(projectId: string, sessionId: string, e: Error): Promise<void> {
    await this.emit(projectId, sessionId, { kind: 'error', message: e.message }).catch(() => undefined);
    await this.setStatus(projectId, sessionId, 'error').catch(() => undefined);
  }

  /** The opening brief of a session that never sent it, from the session and its first message (the goal). */
  private async rebuildBrief(session: Session): Promise<string> {
    const custom = await this.briefOf?.(session).catch(() => undefined);
    const memory = this.memoryBrief(session);
    if (custom) return memory ? `${custom}\n\n${memory}` : custom;
    const [project, docs, events] = await Promise.all([
      this.store.getProject(session.projectId), this.store.docs.list(session.projectId), this.store.readEvents(session.projectId, session.id),
    ]);
    const first = events.find((e): e is StoredEvent & { kind: 'user' } => e.kind === 'user');
    const goal = first && !/^Start [a-z &]+$/.test(first.text) ? first.text : '';
    return buildRunPrompt({ project, docs: agentDocs(this.store, docs), mode: session.mode, goal, deviceId: session.deviceId, devicePlatform: devicePlatformOf(session.deviceId), target: session.target, depth: session.depth, memory });
  }

  /**
   * The account a session runs on now: the one its conversation is on while that can go on, else the first free one
   * in the user's order. Moving brings the conversation's files over, and the conversation says so.
   */
  private async accountFor(session: Session, choice: AgentChoice, resume: string | undefined, o: SpawnOptions): Promise<{ id: string; run?: AccountRun }> {
    const accounts = this.choices.accounts;
    const current = session.accountId ?? PC_ACCOUNT_ID[choice.harness];
    if (!accounts) return { id: current };
    const { account, run } = await accounts.pick(choice.harness, choice.model, o.tried ?? [], resume ? current : undefined, { start: true });
    if (account.id !== current && resume) {
      await bringConversation(choice.harness, resume, accounts.home(choice.harness, current), accounts.home(choice.harness, account.id));
      const why = o.ended
        ? { why: o.ended.signedOut ? 'signed-out' as const : 'limit' as const, ...(o.ended.resetsAt ? { resetsAt: o.ended.resetsAt } : {}), ...(o.ended.what ? { what: o.ended.what } : {}) }
        : await accounts.whyNot(choice.harness, current);
      await this.emit(session.projectId, session.id, { kind: 'account', from: await accounts.nameOf(choice.harness, current), to: account.name, ...why });
    }
    if (session.accountId !== account.id) {
      session.accountId = account.id;
      await this.store.sessions.update(session.projectId, session.id, (c) => ({ ...c, accountId: account.id })).catch((e: unknown) => {
        if (!(e instanceof NotFoundError)) throw e;
      });
    }
    return { id: account.id, ...(run ? { run } : {}) };
  }

  private async spawn(session: Session, prompt: string, config: AgentConfig, resume?: string, o: SpawnOptions = {}): Promise<void> {
    const project = await this.store.getProject(session.projectId);
    const settings = await this.choices.settings();
    const choice = sessionChoice(settings, session);
    // Helpers are Claude Code's own sub-agents: always a Claude model (Codex agents have none).
    const helper = agentChoice(settings, 'helper');
    const on = await this.accountFor(session, choice, resume, o);
    const agent = await startAgent({
      ...config, harness: choice.harness, model: choice.model || undefined, helperModel: helper.model || undefined,
      ...(on.run ? { account: on.run } : {}),
      ...(this.choices.accounts ? { deny: this.choices.accounts.deny } : {}),
    }, {
      prompt,
      resume,
      // Read-only copies of the documents only; originals and evidence stay out of reach. After a hand-over, also the
      // session's own conversation file.
      addDirs: [await syncAgentView(this.store, session.projectId), ...await this.handoverDirOf(session)],
      sessionEnv: {
        MOBPILOT_PROJECT_ID: session.projectId,
        MOBPILOT_SESSION_ID: session.id,
        MOBPILOT_PLATFORM: project.platform,
        // Turns on the tools only one kind of session has (e.g. the regression queue).
        MOBPILOT_MODE: session.mode,
        // Team runs: the lead coordinates (no phone or browser tools); a member drives its one surface.
        ...(session.role ? { MOBPILOT_ROLE: session.role } : {}),
        ...(session.parentId ? { MOBPILOT_TEAM_ID: session.parentId } : {}),
        ...(session.surface?.kind === 'web' ? { MOBPILOT_WEB_TAB: session.surface.tab } : {}),
        ...(session.surface ? { MOBPILOT_SURFACE: sessionSurfaceKey(session.surface) } : {}),
        ...(hasCompanionWeb(project) ? { MOBPILOT_WEB_PANEL: '1' } : {}),
        // Product insights reviews get the findings tools instead of the QA ones.
        ...(isInsightsReview(project) ? { MOBPILOT_PURPOSE: 'insights' } : {}),
        ...(session.deviceId ? { MOBPILOT_DEVICE_ID: session.deviceId, MOBPILOT_DEVICE_PLATFORM: devicePlatformOf(session.deviceId)! } : {}),
      },
    }, this.runner);
    this.live.set(session.id, {
      agent, projectId: session.projectId, harness: choice.harness, model: choice.model,
      accountId: on.id, prompt, opening: o.opening ?? false, tried: o.tried ?? [],
      ...(resume ? { resumed: true } : {}),
    });
    const pumping = this.pump(session.projectId, session.id, agent);
    this.pumps.add(pumping);
    // Still unhandled if it fails, as before: only the bookkeeping is added.
    void pumping.finally(() => this.pumps.delete(pumping));
  }

  /** The folder of the session's hand-over files, when it has one. */
  private async handoverDirOf(session: Session): Promise<string[]> {
    const dir = this.store.handoverDir(session.projectId, session.id);
    return (await stat(dir).catch(() => undefined))?.isDirectory() ? [dir] : [];
  }

  private async pump(projectId: string, sessionId: string, agent: AgentSession): Promise<void> {
    let errored = false;
    /** This turn's account can't go on; acted on when the turn fails (a limit with paid overage goes on). */
    let ended: LimitEvent | undefined;
    try {
      for await (const ev of agent.events) {
        // A process let go for a switch or a hand-over: what it still says belongs to no conversation.
        if (this.retired.has(agent)) break;
        const live = this.live.get(sessionId);
        const mine = live?.agent === agent ? live : undefined;
        if (ev.kind === 'result' && ev.contextWindow && mine) this.windows.set(`${mine.harness}:${mine.model}`, ev.contextWindow);
        if (ev.kind === 'init' && mine) mine.opened = true;
        // Asked to carry on a conversation its program no longer has (its saved transcript was deleted): it carries on
        // in a new conversation from MobPilot's own record, as when one grows too long.
        if (mine?.resumed && !mine.opened && conversationGone(ev)) {
          if (await this.restore(projectId, sessionId, agent)) return;
        }
        if (ev.kind === 'usage') {
          // Settings → Agent shows it live; it is never part of the conversation.
          if (mine) this.choices.accounts?.noteUsage(mine.accountId, ev.usage);
          continue;
        }
        if (mine?.aside) {
          const aside = mine.aside;
          if (ev.kind === 'limit') {
            // Its account can't go on: what MobPilot asked for fails, and later turns run on another account.
            await this.choices.accounts?.markEnded(mine.accountId, ev).catch(() => undefined);
            continue;
          }
          // Shrinking says nothing to the user but how much it shrank (the compacted event).
          if (aside.kind === 'shrink' && ev.kind === 'text') continue;
          if (aside.kind === 'note' && ev.kind === 'text' && !ev.parentToolUseId) aside.texts.push(ev.text);
          if (ev.kind === 'result' || ev.kind === 'error') {
            mine.aside = undefined;
            await this.emit(projectId, sessionId, ev);
            const ok = ev.kind === 'result' && !ev.isError;
            if (aside.kind === 'note') {
              aside.done(ok);
              continue;
            }
            // Shrunk: the message that did not fit goes again. Not shrunk: a new conversation, from a summary.
            if (ok) {
              mine.agent.reply(mine.prompt);
              continue;
            }
            if (await this.startOver(projectId, sessionId, agent)) return;
            await this.setStatus(projectId, sessionId, this.questions.hasPending(sessionId) ? 'waiting' : 'done');
            continue;
          }
        }
        if (ev.kind === 'limit') {
          if (!ended?.resetsAt) ended = ev;
          continue;
        }
        if (ended && ((ev.kind === 'result' && ev.isError) || ev.kind === 'error')) {
          // The failed turn's cost still counts; an error about the account itself is said by the account note.
          if (ev.kind === 'result') await this.emit(projectId, sessionId, ev);
          if (await this.handOver(projectId, sessionId, agent, ended)) return;
          ended = undefined;
          if (ev.kind === 'result') {
            await this.setStatus(projectId, sessionId, this.questions.hasPending(sessionId) ? 'waiting' : 'done');
            continue;
          }
        }
        if (ev.kind === 'result') ended = undefined;
        if (ev.kind === 'result' && ev.tooLong && mine) {
          // The conversation no longer fits its model's context window: it is shrunk once and the message sent again
          // (above). Still too long, or a program that can't shrink: it carries on in a new conversation, from a summary.
          await this.emit(projectId, sessionId, ev);
          if (!mine.shrunk && mine.agent.compact) {
            mine.shrunk = true;
            mine.aside = { kind: 'shrink' };
            mine.agent.compact();
            continue;
          }
          if (await this.startOver(projectId, sessionId, agent)) return;
          await this.setStatus(projectId, sessionId, this.questions.hasPending(sessionId) ? 'waiting' : 'done');
          continue;
        }
        if (ev.kind === 'init' && ev.claudeSessionId) {
          await this.store.sessions.update(projectId, sessionId, (c) => ({ ...c, claudeSessionId: ev.claudeSessionId })).catch((e: unknown) => {
            if (!(e instanceof NotFoundError)) throw e;
          });
        }
        await this.emit(projectId, sessionId, ev);
        if (ev.kind === 'result') {
          await this.setStatus(projectId, sessionId, this.questions.hasPending(sessionId) ? 'waiting' : 'done');
        }
        if (ev.kind === 'error') errored = true;
      }
    } catch (e) {
      errored = true;
      await this.emit(projectId, sessionId, { kind: 'error', message: (e as Error).message });
    } finally {
      // A note still awaited will not come.
      const open = this.live.get(sessionId);
      if (open?.agent === agent && open.aside) {
        const aside = open.aside;
        open.aside = undefined;
        if (aside.kind === 'note') aside.done(false);
      }
      if (!this.retired.has(agent)) {
        if (this.live.get(sessionId)?.agent === agent) this.live.delete(sessionId);
        this.questions.cancelSession(sessionId);
        const s = await this.store.sessions.find(projectId, sessionId);
        if (s && s.status !== 'stopped') await this.setStatus(projectId, sessionId, errored ? 'error' : 'done');
        if (!this.live.has(sessionId)) {
          this.working.delete(sessionId);
          this.gate.onEnd(projectId, sessionId);
        }
      }
    }
  }

  /**
   * The account ran out (or its sign-in stopped working) in the middle of a conversation: the same conversation
   * carries on with the next account in the user's order, in a new process, from where it stopped. It keeps its
   * program and model. False when no account can take it over: the turn then ends as it would have, and the
   * conversation says when the first account is used again.
   */
  private async handOver(projectId: string, sessionId: string, agent: AgentSession, ended: LimitEvent): Promise<boolean> {
    const accounts = this.choices.accounts;
    const live = this.live.get(sessionId);
    if (!accounts || !live || live.agent !== agent) return false;
    await accounts.markEnded(live.accountId, ended).catch(() => undefined);
    const [session, config, settings] = await Promise.all([this.store.sessions.find(projectId, sessionId), this.config(), this.choices.settings()]);
    if (!session || session.status === 'stopped' || !config) return false;
    const tried = [...live.tried, live.accountId];
    const free = await accounts.pick(live.harness, sessionChoice(settings, session).model, tried).then(() => true, () => false);
    if (!free) {
      // Said also with one account: the note offers to carry on with a model of the other program.
      const first = await accounts.nextReset(live.harness);
      await this.emit(projectId, sessionId, {
        kind: 'account', from: await accounts.nameOf(live.harness, live.accountId), why: ended.signedOut ? 'signed-out' : 'limit',
        ...(first ? { resetsAt: first } : {}), ...(ended.what ? { what: ended.what } : {}),
      });
      return false;
    }
    // As a model switch does: this process is let go, and a new one carries the conversation on.
    this.retired.add(agent);
    this.live.delete(sessionId);
    agent.stop();
    const resume = session.claudeSessionId;
    try {
      await this.spawn(session, resume ? carryOn(live.opening ? undefined : live.prompt) : live.prompt, config, resume, { tried, ended, opening: !resume && live.opening });
    } catch (e) {
      this.questions.cancelSession(sessionId);
      await this.failed(projectId, sessionId, e as Error);
      this.gate.onEnd(projectId, sessionId);
    }
    return true;
  }

  /**
   * Sends a user message; resumes the conversation if the process has ended. Claude Code keeps the model it
   * started with, so after the user picks another model, the next message between turns starts a new process
   * that resumes the same conversation on it. Never mid-turn: a message sent while the agent works goes to the
   * running process, and the switch waits for the next one. Codex switches by itself from its next turn.
   */
  async reply(projectId: string, sessionId: string, text: string): Promise<void> {
    this.sessionProject.set(sessionId, projectId);
    const session = await this.store.sessions.get(projectId, sessionId);
    if (session.status === 'queued') {
      // Not started yet: the message goes with its brief when it starts.
      await this.emit(projectId, sessionId, { kind: 'user', text });
      const brief = this.queuedPrompts.get(sessionId);
      this.queuedPrompts.set(sessionId, brief ? `${brief}\n\n## Also from me\n${text}` : text);
      return;
    }
    // Carrying on needs a free slot and the session's phone or portals back (409 when another agent has them).
    await this.gate.resume(session);
    let starting = false;
    /** The old process is still open while a hand-over writes its summary: a failure then leaves it as it was. */
    let moving = false;
    try {
      const live = this.live.get(sessionId);
      const to = session.handoverTo;
      if (to && !this.isWorking(session)) {
        // Another program was chosen for this conversation: it moves there with this message. Asked first: with no
        // account of that program free this is a 503 with the reason, the message is not kept and nothing changes.
        const config = await this.config();
        if (!config) throw unavailable('The agent is not configured');
        await this.choices.accounts?.pick(to.harness, to.model);
        const said = await this.emit(projectId, sessionId, { kind: 'user', text });
        await this.setStatus(projectId, sessionId, 'running');
        starting = true;
        moving = true;
        await this.handOverTo(session, to, text, said.seq, config);
        return;
      }
      const want = sessionChoice(await this.choices.settings(), session);
      const accounts = this.choices.accounts;
      // Its account reached its limit or was taken off the list since: the next message between turns moves it on.
      const moveAccount = !!live && !!accounts && !!session.claudeSessionId && !this.isWorking(session)
        && !(await accounts.usable(live.harness, live.accountId, want.model));
      if (!live || moveAccount) {
        // Asked before anything changes: with no account free this is a 503 with the reason, the message is not
        // kept, and a process still open stays as it is.
        await accounts?.pick(want.harness, want.model, [], session.claudeSessionId && !moveAccount ? session.accountId ?? PC_ACCOUNT_ID[want.harness] : undefined);
      }
      await this.emit(projectId, sessionId, { kind: 'user', text });
      if (live) {
        if (want.model !== live.model && live.agent.setModel && !moveAccount) {
          live.agent.setModel(want.model);
          live.model = want.model;
        }
        if ((want.model !== live.model && !live.agent.setModel) || moveAccount) {
          const next = await this.config();
          if (next && session.claudeSessionId && !this.isWorking(session)) {
            this.retired.add(live.agent);
            this.live.delete(sessionId);
            live.agent.stop();
            await this.setStatus(projectId, sessionId, 'running');
            starting = true;
            await this.spawn(session, this.carried(session, text), next, session.claudeSessionId);
            return;
          }
        }
        await this.setStatus(projectId, sessionId, 'running');
        live.prompt = text;
        live.opening = false;
        live.tried = [];
        // A new message may be shrunk for once more.
        live.shrunk = false;
        live.agent.reply(this.carried(session, text));
        return;
      }
      const config = await this.config();
      if (!config) throw unavailable('The agent is not configured');
      // A session that never got going (no conversation to resume) starts again from its brief.
      const prompt = session.claudeSessionId ? this.carried(session, text) : `${await this.rebuildBrief(session)}\n\n## Also from me\n${text}`;
      await this.setStatus(projectId, sessionId, 'running');
      starting = true;
      await this.spawn(session, prompt, config, session.claudeSessionId, { opening: !session.claudeSessionId });
    } catch (e) {
      if (!this.live.has(sessionId)) {
        if (starting) await this.failed(projectId, sessionId, e as Error);
        this.gate.onEnd(projectId, sessionId);
      } else if (moving) {
        // The hand-over failed before the old process was let go: the conversation stays where it was.
        await this.emit(projectId, sessionId, { kind: 'error', message: (e as Error).message }).catch(() => undefined);
        await this.setStatus(projectId, sessionId, 'done').catch(() => undefined);
      }
      throw e;
    }
  }

  /**
   * The message after the user chose a model of the other program: the conversation moves there. The old model writes
   * its own hand-over note first when it still can (its process is open and its account can go on); otherwise MobPilot's
   * summary goes alone.
   */
  private async handOverTo(session: Session, to: HandoverSide, latest: string, before: number, config: AgentConfig): Promise<void> {
    const { projectId, id: sessionId } = session;
    const live = this.live.get(sessionId);
    const accounts = this.choices.accounts;
    const from: HandoverSide = live ? { harness: live.harness, model: live.model } : sessionChoice(await this.choices.settings(), session);
    const canGoOn = !accounts || await accounts.usable(from.harness, live?.accountId ?? session.accountId, from.model);
    const why: HandoverWhy = canGoOn ? 'chosen' : 'limit';
    let note: string | undefined;
    if (live && canGoOn) {
      await this.emit(projectId, sessionId, { kind: 'handover', from, to, why, pending: true });
      note = await this.askNote(live, to);
      // Stopped meanwhile, or carried on another way: nothing more to do.
      const now = await this.store.sessions.find(projectId, sessionId);
      const open = this.live.get(sessionId);
      if (!now || now.status === 'stopped' || (open && open !== live)) return;
    }
    await this.moveConversation(session, to, why, { config, from, latest, before, ...(note ? { note } : {}) });
  }

  /** The old model's own hand-over note: one turn. Undefined when it fails, or takes longer than {@link NOTE_MS}. */
  private askNote(live: Live, to: HandoverSide): Promise<string | undefined> {
    return new Promise((resolve) => {
      const aside: Extract<Aside, { kind: 'note' }> = {
        kind: 'note', texts: [],
        done: (ok) => { clearTimeout(timer); resolve(ok ? aside.texts.join('\n\n').trim() || undefined : undefined); },
      };
      const timer = setTimeout(() => {
        if (live.aside === aside) live.aside = undefined;
        resolve(undefined);
      }, NOTE_MS);
      live.aside = aside;
      try {
        live.agent.reply(notePrompt(to));
      } catch {
        live.aside = undefined;
        aside.done(false);
      }
    });
  }

  /**
   * The conversation does not fit its model's context window even shrunk, or its program can't shrink it: it carries on
   * in a new conversation on the same program and model, from a summary. False when it can't.
   */
  private async startOver(projectId: string, sessionId: string, agent: AgentSession): Promise<boolean> {
    const live = this.live.get(sessionId);
    const [session, config] = await Promise.all([this.store.sessions.find(projectId, sessionId), this.config()]);
    if (!live || live.agent !== agent || !session || session.status === 'stopped' || !config) return false;
    const side: HandoverSide = { harness: live.harness, model: live.model };
    try {
      await this.moveConversation(session, side, 'too-long', { config, from: side, ...(live.opening ? {} : { latest: live.prompt }) });
    } catch (e) {
      this.questions.cancelSession(sessionId);
      await this.failed(projectId, sessionId, e as Error);
      this.gate.onEnd(projectId, sessionId);
    }
    return true;
  }

  /**
   * The program no longer has the conversation it was asked to carry on: a new conversation on the same program and
   * model takes over, from the opening brief, memory and MobPilot's summary of the session. False when it can't.
   */
  private async restore(projectId: string, sessionId: string, agent: AgentSession): Promise<boolean> {
    const live = this.live.get(sessionId);
    const [session, config] = await Promise.all([this.store.sessions.find(projectId, sessionId), this.config()]);
    if (!live || live.agent !== agent || !session || session.status === 'stopped' || !config) return false;
    const side: HandoverSide = { harness: live.harness, model: live.model };
    const latest = withoutUpdates(live.prompt);
    try {
      await this.moveConversation(session, side, 'gone', { config, from: side, ...(live.opening ? {} : { latest }) });
    } catch (e) {
      this.questions.cancelSession(sessionId);
      await this.failed(projectId, sessionId, e as Error);
      this.gate.onEnd(projectId, sessionId);
    }
    return true;
  }

  /** A model's context window: as its program reported it, else as MobPilot knows it; undefined when neither does. */
  private windowOf(side: HandoverSide): number | undefined {
    const known = agentModelById(side.model);
    return this.windows.get(`${side.harness}:${side.model}`) ?? (known && modelHarness(known.id) === side.harness ? known.context : undefined);
  }

  /**
   * Moves a conversation to a new one, on another program or model or on the same one (docs/ARCHITECTURE.md,
   * "Hand-overs"). The old process is let go; the new one starts from the session's opening brief and a summary sized
   * for its model's context window, with the whole record in a file to search, on the first free account of its program.
   */
  private async moveConversation(session: Session, to: HandoverSide, why: HandoverWhy, o: { config: AgentConfig; from: HandoverSide; note?: string; latest?: string; before?: number }): Promise<void> {
    const { projectId, id: sessionId } = session;
    const written = await writeHandover(this.store, session, {
      from: o.from, to, why, window: this.windowOf(to),
      ...(o.note ? { note: o.note } : {}), ...(o.latest ? { latest: o.latest } : {}), ...(o.before !== undefined ? { before: o.before } : {}),
    });
    const live = this.live.get(sessionId);
    if (live) {
      this.retired.add(live.agent);
      this.live.delete(sessionId);
      live.agent.stop();
    }
    // The old agent's questions can't be answered any more.
    this.questions.cancelSession(sessionId);
    const moved = await this.store.sessions.update(projectId, sessionId, ({ claudeSessionId: _c, accountId: _a, handoverTo: _h, ...c }) => ({ ...c, harness: to.harness, model: to.model }));
    await this.emit(projectId, sessionId, { kind: 'handover', from: o.from, to, why, tokens: written.tokens, brief: written.n, ...(o.note ? { note: true as const } : {}) });
    await this.setStatus(projectId, sessionId, 'running');
    await this.spawn(moved, `${await this.rebuildBrief(moved)}\n\n${written.text}`, o.config, undefined, { opening: true });
  }

  /** "Carry on with another model": the conversation moves to this model (a hand-over for another program) and carries on. */
  async carryOn(projectId: string, sessionId: string, model: string, harness?: AgentHarness): Promise<Session> {
    await this.setSessionModel(projectId, sessionId, model, harness);
    await this.reply(projectId, sessionId, CARRY_ON);
    return this.store.sessions.get(projectId, sessionId);
  }

  /** Whether a usage limit cut a session off: its last turn failed, and no account of its program can go on now. */
  async cutOff(s: Session): Promise<boolean> {
    const accounts = this.choices.accounts;
    if (!accounts || this.isWorking(s) || s.status === 'queued') return false;
    const c = sessionChoice(await this.choices.settings(), s);
    if (await accounts.pick(c.harness, c.model).then(() => true, () => false)) return false;
    const events = await this.store.readEvents(s.projectId, s.id);
    const last = [...events].reverse().find((e) => e.kind === 'result');
    return last?.kind === 'result' && last.isError;
  }

  /**
   * Changes the model of one conversation, from its next message; the agent's default stays. A model of the other
   * program moves the conversation there with its next message (a hand-over: `handoverTo` until then); one that has
   * no conversation yet just starts there. `harness`: the program, when the model alone does not say (its default, '').
   */
  async setSessionModel(projectId: string, sessionId: string, model: string, harness?: AgentHarness): Promise<Session> {
    const session = await this.store.sessions.get(projectId, sessionId);
    const current = sessionChoice(await this.choices.settings(), session);
    const id = model.trim();
    const next: AgentChoice = { harness: harness ?? modelHarness(id) ?? current.harness, model: id };
    const problem = choiceProblem(sessionAgentId(session), next);
    if (problem) throw Object.assign(new Error(problem), { name: 'BadRequestError' });
    if (next.harness !== current.harness && (session.claudeSessionId || this.live.has(sessionId))) {
      return this.store.sessions.update(projectId, sessionId, (c) => ({ ...c, handoverTo: next }));
    }
    const saved = await this.store.sessions.update(projectId, sessionId, ({ handoverTo: _h, ...c }) => ({
      ...c, harness: next.harness, model: next.model,
      // A session that never got going starts on the accounts of its new program.
      ...(next.harness !== current.harness ? { accountId: undefined } : {}),
    }));
    // Codex takes the new model from its next turn; Claude Code moves to it with the next message between turns.
    const live = this.live.get(sessionId);
    if (live?.agent.setModel && live.harness === next.harness) {
      live.agent.setModel(next.model);
      live.model = next.model;
    }
    return saved;
  }

  async stop(projectId: string, sessionId: string): Promise<void> {
    const live = this.live.get(sessionId);
    this.live.delete(sessionId);
    this.queuedPrompts.delete(sessionId);
    this.questions.cancelSession(sessionId);
    // "Stopped" is saved before the process is killed: its winding down must never record it as done.
    await this.setStatus(projectId, sessionId, 'stopped');
    live?.agent.stop();
    this.gate.onEnd(projectId, sessionId);
  }

  async delete(projectId: string, sessionId: string): Promise<void> {
    await this.stop(projectId, sessionId).catch(() => {});
    await this.store.deleteSession(projectId, sessionId);
    try { this.memory?.sessionDeleted?.(projectId, sessionId); } catch { /* the index catches up later */ }
  }

  stopAll(): void {
    for (const [id, l] of this.live) { this.questions.cancelSession(id); l.agent.stop(); }
    this.live.clear();
  }

  /** Agents with a live process now. */
  get liveCount(): number {
    return this.live.size;
  }

  /**
   * Stops every agent as its Stop button does (MobPilot signs out): each is saved as stopped before its process
   * ends, so a message carries it on after signing in again.
   */
  async stopEvery(): Promise<void> {
    await Promise.all([...this.live].map(([sessionId, l]) => this.stop(l.projectId, sessionId).catch(() => undefined)));
    await this.settled();
  }

  /**
   * Waits, up to a limit, until every agent stopped so far has saved how it ended. For when the workspace
   * goes right after, so no last write lands in a folder that is gone.
   */
  async settled(limitMs = 10_000): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([...this.pumps]),
      new Promise<void>((r) => { timer = setTimeout(r, limitMs); }),
    ]);
    clearTimeout(timer);
  }

  /** Called by the MCP-facing routes so questions can be attributed. */
  bind(sessionId: string, projectId: string): void {
    this.sessionProject.set(sessionId, projectId);
  }

  projectOf(sessionId: string): string | undefined {
    return this.sessionProject.get(sessionId);
  }
}

export { now };
