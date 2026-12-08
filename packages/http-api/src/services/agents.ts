import { hasCompanionWeb, isInsightsReview, type AgentEvent, type DevicePlatform, type AgentQuestion, type QuestionAnswer, type Session, type SessionMode, type SessionStatus, type StoredEvent } from '@mobpilot/shared';
import { buildRunPrompt, startAgent, type AgentConfig, type AgentSession, type ProcessRunner } from '@mobpilot/ai-orchestrator';
import { isUdid } from '@mobpilot/core-engine';
import { now, type Store } from '@mobpilot/store';
import { Hub } from './hub';
import { QuestionBroker } from './questions';
import { syncAgentView } from './agent-view';

interface Live {
  agent: AgentSession;
  projectId: string;
}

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
  /** The retest or regression pass this session works through (saved before the agent starts). */
  passId?: string;
}

/** An iPhone id is a UDID; anything else is an adb serial. */
export const devicePlatformOf = (deviceId: string | undefined): DevicePlatform | undefined =>
  deviceId ? (isUdid(deviceId) ? 'ios' : 'android') : undefined;

const TITLES: Record<SessionMode, string> = {
  kickoff: 'Kickoff', explore: 'Explore & generate', generate: 'Generate scripts', heal: 'Heal failing run', chat: 'Chat', regenerate: 'Regenerate test cases', testcases: 'Generate test cases', security: 'Security testing', insights: 'Product insights review',
  retest: 'Retest bugs', regression: 'Regression testing',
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
  private readonly sessionProject = new Map<string, string>();

  constructor(
    private readonly store: Store,
    private readonly config: () => Promise<AgentConfig | undefined>,
    private readonly runner?: ProcessRunner,
  ) {
    this.questions = new QuestionBroker((q, a) => { void this.onQuestion(q, a); });
  }

  private async emit(projectId: string, sessionId: string, ev: AgentEvent): Promise<void> {
    const stored = await this.store.appendEvent(projectId, sessionId, ev);
    this.hub.publish(sessionId, stored);
  }

  private async setStatus(projectId: string, sessionId: string, status: SessionStatus): Promise<void> {
    const s = await this.store.sessions.find(projectId, sessionId);
    if (!s || s.status === status) return;
    await this.store.sessions.update(projectId, sessionId, (c) => ({ ...c, status }));
    await this.emit(projectId, sessionId, { kind: 'status', status });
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

  async start(input: StartSessionInput): Promise<Session> {
    const config = await this.config();
    if (!config) throw Object.assign(new Error('The agent is not configured'), { name: 'UnavailableError' });
    const project = await this.store.getProject(input.projectId);
    const docs = await this.store.docs.list(input.projectId);
    const session = await this.store.createSession({
      projectId: input.projectId,
      title: input.title?.trim() || (input.goal.trim() ? input.goal.trim().slice(0, 60) : TITLES[input.mode]),
      mode: input.mode,
      status: 'running',
      deviceId: input.deviceId,
      ...(input.target ? { target: input.target } : {}),
      ...(input.passId ? { passId: input.passId } : {}),
    });
    this.sessionProject.set(session.id, input.projectId);
    const prompt = buildRunPrompt({ project, docs, mode: input.mode, goal: input.goal, deviceId: input.deviceId, devicePlatform: devicePlatformOf(input.deviceId), scriptId: input.scriptId, runId: input.runId, target: input.target });
    await this.emit(input.projectId, session.id, { kind: 'user', text: input.goal.trim() || `Start ${TITLES[input.mode].toLowerCase()}` });
    await this.spawn(session, prompt, config);
    return session;
  }

  private async spawn(session: Session, prompt: string, config: AgentConfig, resume?: string): Promise<void> {
    const project = await this.store.getProject(session.projectId);
    const agent = await startAgent(config, {
      prompt,
      resume,
      // Read-only copies of the documents only; originals and evidence stay out of reach.
      addDirs: [await syncAgentView(this.store, session.projectId)],
      sessionEnv: {
        MOBPILOT_PROJECT_ID: session.projectId,
        MOBPILOT_SESSION_ID: session.id,
        MOBPILOT_PLATFORM: project.platform,
        // Turns on the tools only one kind of session has (e.g. the regression queue).
        MOBPILOT_MODE: session.mode,
        ...(hasCompanionWeb(project) ? { MOBPILOT_WEB_PANEL: '1' } : {}),
        // Product insights reviews get the findings tools instead of the QA ones.
        ...(isInsightsReview(project) ? { MOBPILOT_PURPOSE: 'insights' } : {}),
        ...(session.deviceId ? { MOBPILOT_DEVICE_ID: session.deviceId, MOBPILOT_DEVICE_PLATFORM: devicePlatformOf(session.deviceId)! } : {}),
      },
    }, this.runner);
    this.live.set(session.id, { agent, projectId: session.projectId });
    void this.pump(session.projectId, session.id, agent);
  }

  private async pump(projectId: string, sessionId: string, agent: AgentSession): Promise<void> {
    let errored = false;
    try {
      for await (const ev of agent.events) {
        if (ev.kind === 'init' && ev.claudeSessionId) {
          await this.store.sessions.update(projectId, sessionId, (c) => ({ ...c, claudeSessionId: ev.claudeSessionId }));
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
      if (this.live.get(sessionId)?.agent === agent) this.live.delete(sessionId);
      this.questions.cancelSession(sessionId);
      const s = await this.store.sessions.find(projectId, sessionId);
      if (s && s.status !== 'stopped') await this.setStatus(projectId, sessionId, errored ? 'error' : 'done');
    }
  }

  /** Sends a user message; resumes the Claude conversation if the process has ended. */
  async reply(projectId: string, sessionId: string, text: string): Promise<void> {
    this.sessionProject.set(sessionId, projectId);
    const session = await this.store.sessions.get(projectId, sessionId);
    await this.emit(projectId, sessionId, { kind: 'user', text });
    const live = this.live.get(sessionId);
    if (live) {
      await this.setStatus(projectId, sessionId, 'running');
      live.agent.reply(text);
      return;
    }
    const config = await this.config();
    if (!config) throw Object.assign(new Error('The agent is not configured'), { name: 'UnavailableError' });
    await this.setStatus(projectId, sessionId, 'running');
    await this.spawn(session, text, config, session.claudeSessionId);
  }

  async stop(projectId: string, sessionId: string): Promise<void> {
    const live = this.live.get(sessionId);
    this.live.delete(sessionId);
    this.questions.cancelSession(sessionId);
    live?.agent.stop();
    await this.setStatus(projectId, sessionId, 'stopped');
  }

  async delete(projectId: string, sessionId: string): Promise<void> {
    await this.stop(projectId, sessionId).catch(() => {});
    await this.store.deleteSession(projectId, sessionId);
  }

  stopAll(): void {
    for (const [id, l] of this.live) { this.questions.cancelSession(id); l.agent.stop(); }
    this.live.clear();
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
