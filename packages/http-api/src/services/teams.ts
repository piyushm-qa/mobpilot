import {
  APP_SURFACE, LIMITS, isHandoffOpen, isWorkingStatus, projectWebTabs, sessionSurfaceKey, surfaceName, teamSurfaces,
  type AgentHarness, type Handoff, type HandoffResult, type Project, type Session, type SessionMode, type Team, type TeamMember, type TestDepth, type TestPass,
} from '@mobpilot/shared';
import { buildRunPrompt, type TeamPrompt } from '@mobpilot/ai-orchestrator';
import { newId, now } from '@mobpilot/store';
import type { ServerContext } from '../context';
import { HttpError } from '../util';
import { agentDocs } from './agent-view';
import { devicePlatformOf } from './agents';
import { HANDOFF_WARN_MS } from './orchestrator';

/** The modes a team run splits by surface (passes have their own team start, without a lead). */
export const TEAM_MODES = ['kickoff', 'explore', 'security', 'generate'] as const;
export type TeamMode = (typeof TEAM_MODES)[number];

const TEAM_TITLES: Record<TeamMode, string> = { kickoff: 'Team kickoff', explore: 'Team explore', security: 'Team security run', generate: 'Team script run' };

/** One wait slice: every HTTP request answers within 25 s, so no client timeout cuts a long wait. */
export const WAIT_SLICE_MS = 25_000;

const clip = (t: string | undefined, max: number): string | undefined => (t === undefined ? undefined : t.length > max ? `${t.slice(0, max - 1)}…` : t);

/** Hides values that look like secrets ("password: Secret1" → "password: [redacted]"): hand-offs never carry them. */
export function redactSecrets(text: string): string {
  return text.replace(/\b(pass(?:word|code)?|pwd|otp|one[- ]time (?:code|password)|token|secret|api[- ]?key|pin)\b(\s*(?:[:=]|is)\s*)(["']?)([^\s"',;]+)\3/gi, '$1$2[redacted]');
}

/** A finished member: its turn ended and it is not working any more. */
const finished = (s: Session): boolean => !isWorkingStatus(s.status) && s.status !== 'queued';

/**
 * Team runs: one agent per surface (each web portal, and the phone) testing at the same time. A lead agent plans
 * the run and starts the members; members hand checks that need another surface to the member that tests it.
 */
export class TeamService {
  /** Teams started or resumed since MobPilot started: their hand-offs are watched for overdue ones. */
  private readonly active = new Map<string, string>();

  constructor(private readonly ctx: ServerContext) {
    // A queued member that never started (MobPilot restarted) gets its team brief again.
    ctx.agents.setBriefBuilder(async (s) => (s.parentId ? this.briefFor(s) : undefined));
    ctx.orchestrator.onTick(() => this.checkOverdue());
  }

  // ─── Starting a team ──────────────────────────────────────────────────────

  /** Checks a requested split: two or more distinct surfaces of this project ("app" needs a phone). */
  validateSurfaces(project: Project, surfaces: string[], deviceId?: string): void {
    const options = teamSurfaces(project, deviceId);
    const keys = new Set(options.map((o) => o.key));
    const unique = [...new Set(surfaces)];
    if (unique.length < 2) throw new HttpError(400, 'A team run needs two or more surfaces: the portals, and the phone when one is selected.');
    const bad = unique.filter((s) => !keys.has(s));
    if (bad.length) {
      const phone = bad.includes(APP_SURFACE) && !deviceId ? ' Select a phone to test the app beside the portals.' : '';
      throw new HttpError(400, `This project has no surface ${bad.map((b) => `"${b}"`).join(', ')}. Its surfaces: ${options.map((o) => `${o.key} (${o.name})`).join(', ') || 'none'}.${phone}`);
    }
  }

  /** Starts a team run: saves the team and starts its lead, which plans and then starts the members. */
  async start(projectId: string, input: { mode: TeamMode; goal: string; surfaces: string[]; deviceId?: string; title?: string; depth?: TestDepth }): Promise<{ team: Team; lead: Session }> {
    const project = await this.ctx.store.getProject(projectId);
    const surfaces = [...new Set(input.surfaces)];
    this.validateSurfaces(project, surfaces, input.deviceId);
    // The lead starts its agents later: both must be able to run before anything is saved.
    await this.ctx.agents.assertCanStart(['lead', 'member']);
    const ts = now();
    const team: Team = {
      id: newId('team'), projectId, title: (input.title?.trim() || input.goal.trim().slice(0, 60) || TEAM_TITLES[input.mode]),
      mode: input.mode, surfaces, members: [], status: 'planning',
      ...(surfaces.includes(APP_SURFACE) && input.deviceId ? { deviceId: input.deviceId } : {}),
      ...(input.depth ? { depth: input.depth } : {}),
      createdAt: ts, updatedAt: ts,
    };
    await this.ctx.store.teams.put(team);
    try {
      const prompt = await this.prompt(project, team, { role: 'lead' }, input.goal);
      const lead = await this.ctx.agents.start({ projectId, mode: input.mode, goal: input.goal, title: team.title, role: 'lead', parentId: team.id, ...(team.depth ? { depth: team.depth } : {}), prompt });
      const saved = await this.ctx.store.teams.update(projectId, team.id, (c) => ({ ...c, leadId: lead.id }));
      this.active.set(team.id, projectId);
      return { team: saved, lead };
    } catch (e) {
      await this.ctx.store.deleteTeam(projectId, team.id).catch(() => undefined);
      throw e;
    }
  }

  /**
   * A team pass (regression or bug retest): no lead, the queue is fixed. One member per surface starts at once,
   * each working through its own share of the pass.
   */
  async startPassMembers(project: Project, pass: TestPass, opts: { surfaces: string[]; deviceId?: string; title: string; goalFor: (surface: string) => string }): Promise<{ team: Team; sessions: Session[] }> {
    const surfaces = [...new Set(opts.surfaces)];
    this.validateSurfaces(project, surfaces, opts.deviceId);
    await this.ctx.agents.assertCanStart(['member']);
    const ts = now();
    const team: Team = {
      id: newId('team'), projectId: project.id, title: opts.title, mode: pass.kind, surfaces, passId: pass.id, members: [], status: 'running',
      ...(surfaces.includes(APP_SURFACE) && opts.deviceId ? { deviceId: opts.deviceId } : {}),
      createdAt: ts, updatedAt: ts,
    };
    await this.ctx.store.teams.put(team);
    const sessions: Session[] = [];
    try {
      for (const surface of surfaces) {
        const member: TeamMember = { sessionId: '', surface };
        const app = surface === APP_SURFACE;
        const goal = opts.goalFor(surface);
        const s = await this.ctx.agents.start({
          projectId: project.id, mode: pass.kind, title: `${surfaceName(project, surface)} · ${opts.title}`, goal, passId: pass.id,
          role: 'member', parentId: team.id, surface: app ? { kind: 'app' } : { kind: 'web', tab: surface },
          ...(app ? { deviceId: team.deviceId } : project.platform !== 'web' ? { target: 'web' as const } : {}),
          prompt: await this.prompt(project, team, { role: 'member', member }, goal),
        });
        sessions.push(s);
        await this.ctx.store.teams.update(project.id, team.id, (c) => ({ ...c, members: [...c.members, { surface, sessionId: s.id }] }));
      }
    } catch (e) {
      for (const s of sessions) await this.ctx.agents.stop(project.id, s.id).catch(() => undefined);
      await this.ctx.store.deleteTeam(project.id, team.id).catch(() => undefined);
      throw e;
    }
    this.active.set(team.id, project.id);
    return { team: await this.ctx.store.teams.get(project.id, team.id), sessions };
  }

  private surfacesOf(project: Project, team: Team) {
    const tabs = projectWebTabs(project);
    return team.surfaces.map((key) => ({ key, name: surfaceName(project, key), ...(key !== APP_SURFACE ? { url: tabs.find((t) => t.key === key)?.url } : {}) }));
  }

  /** The opening brief of a team's lead or member. */
  private async prompt(project: Project, team: Team, who: { role: 'lead' } | { role: 'member'; member: TeamMember }, goal: string): Promise<string> {
    const docs = await this.ctx.store.docs.list(project.id);
    const member = who.role === 'member' ? who.member : undefined;
    const app = member?.surface === APP_SURFACE;
    const teamPrompt: TeamPrompt = {
      role: who.role,
      surfaces: this.surfacesOf(project, team),
      ...(member ? { mine: member.surface, ...(member.modules?.length ? { modules: member.modules } : {}), ...(member.brief ? { brief: member.brief } : {}) } : {}),
      ...(member && team.shared ? { shared: team.shared } : {}),
    };
    const deviceId = app ? team.deviceId : undefined;
    return buildRunPrompt({
      project, docs: agentDocs(this.ctx.store, docs), mode: team.mode, goal, deviceId, devicePlatform: devicePlatformOf(deviceId), depth: team.depth,
      ...(member && !app && project.platform !== 'web' ? { target: 'web' as const } : {}),
      team: teamPrompt,
    });
  }

  /** A team agent's brief again (it never got to send it). */
  async briefFor(s: Session): Promise<string | undefined> {
    const team = await this.ctx.store.teams.find(s.projectId, s.parentId!);
    if (!team) return undefined;
    const project = await this.ctx.store.getProject(s.projectId);
    if (s.role === 'lead') return this.prompt(project, team, { role: 'lead' }, '');
    const member = team.members.find((m) => m.sessionId === s.id);
    return member ? this.prompt(project, team, { role: 'member', member }, '') : undefined;
  }

  private async teamOf(projectId: string, session: Session, role?: 'lead' | 'member'): Promise<Team> {
    if (!session.parentId || (role && session.role !== role)) {
      throw new HttpError(403, role === 'lead' ? 'Only the lead of a team run can do this.' : 'Only an agent of a team run can do this.');
    }
    return this.ctx.store.teams.get(projectId, session.parentId);
  }

  /** The lead starts one member per surface, once. Members over the limit wait for a slot (queued). */
  async startMembers(projectId: string, leadId: string, input: { members: { surface: string; modules?: string[]; brief?: string }[]; shared?: string }): Promise<Team> {
    const lead = await this.ctx.store.sessions.get(projectId, leadId);
    const team = await this.teamOf(projectId, lead, 'lead');
    if (team.members.length) throw new HttpError(409, 'The team has already started. Use restart_member to carry on an agent that stopped.');
    const project = await this.ctx.store.getProject(projectId);
    const asked = input.members.map((m) => m.surface);
    const unknown = asked.filter((s) => !team.surfaces.includes(s));
    if (unknown.length) throw new HttpError(400, `Not a surface of this run: ${unknown.join(', ')}. Its surfaces: ${team.surfaces.join(', ')}.`);
    if (new Set(asked).size !== asked.length) throw new HttpError(400, 'One member per surface: a surface is listed twice.');
    if (!asked.length) throw new HttpError(400, 'Give at least one member.');
    const shared = clip(input.shared?.trim(), LIMITS.teamBrief);
    await this.ctx.store.teams.update(projectId, team.id, (c) => ({ ...c, ...(shared ? { shared } : {}), status: 'running' }));
    const withShared: Team = { ...team, ...(shared ? { shared } : {}) };
    const members: TeamMember[] = [];
    for (const m of input.members) {
      const member: TeamMember = {
        sessionId: '', surface: m.surface,
        ...(m.modules?.length ? { modules: m.modules.map((x) => x.trim()).filter(Boolean).slice(0, 100) } : {}),
        ...(m.brief?.trim() ? { brief: clip(m.brief.trim(), 4_000)! } : {}),
      };
      const name = surfaceName(project, m.surface);
      const app = m.surface === APP_SURFACE;
      const prompt = await this.prompt(project, withShared, { role: 'member', member }, '');
      const s = await this.ctx.agents.start({
        projectId, mode: team.mode, title: `${name} · ${team.title}`,
        goal: `${name}: ${member.modules?.join(', ') || 'your share of the run'}`,
        role: 'member', parentId: team.id, surface: app ? { kind: 'app' } : { kind: 'web', tab: m.surface }, ...(team.depth ? { depth: team.depth } : {}),
        ...(app ? { deviceId: team.deviceId } : project.platform !== 'web' ? { target: 'web' as const } : {}),
        prompt,
      });
      members.push({ ...member, sessionId: s.id });
      // Saved as each member starts, so the tree and the lead see it at once.
      await this.ctx.store.teams.update(projectId, team.id, (c) => ({ ...c, members: [...c.members, { ...member, sessionId: s.id }] }));
    }
    this.active.set(team.id, projectId);
    this.ctx.orchestrator.invalidateHandoffs(team.id, projectId);
    return this.ctx.store.teams.get(projectId, team.id);
  }

  // ─── Following a team ─────────────────────────────────────────────────────

  /** The team as the lead reads it: each agent's state, progress and problems, and the hand-offs. */
  async view(projectId: string, teamId: string): Promise<{ text: string; signature: string; done: boolean }> {
    const [team, project, sessions, cases, bugs, handoffs] = await Promise.all([
      this.ctx.store.teams.get(projectId, teamId), this.ctx.store.getProject(projectId), this.ctx.store.sessions.list(projectId),
      this.ctx.store.testCases.list(projectId), this.ctx.store.bugs.list(projectId), this.ctx.store.readHandoffs(projectId, teamId),
    ]);
    const lines: string[] = [`Team run "${team.title}": ${team.members.length ? `${team.members.length} agent(s)` : 'no agents started yet (call start_team)'}.`];
    const sig: string[] = [];
    let allDone = team.members.length > 0;
    for (const m of team.members) {
      const s = sessions.find((x) => x.id === m.sessionId);
      const name = surfaceName(project, m.surface);
      if (!s) { lines.push(`- ${name}: not found`); continue; }
      const node = this.ctx.orchestrator.agentNode(s, project);
      const mine = cases.filter((c) => c.sessionId === s.id);
      const count = (st: string) => mine.filter((c) => c.status === st).length;
      const theirBugs = bugs.filter((b) => b.sessionId === s.id).length;
      const sent = handoffs.filter((h) => h.fromSession === s.id).length;
      const got = handoffs.filter((h) => h.toSurface === m.surface).length;
      const problems = node.issues.filter((i) => i.kind !== 'waiting').map((i) => i.message);
      const state = node.status === 'waiting' ? 'needs the user' : node.status === 'running' ? 'working' : node.status;
      lines.push(`- ${name} (${m.surface}): ${state}${node.stats?.step && isWorkingStatus(node.status) ? `, last step ${node.stats.step}` : ''}. `
        + `Cases ${mine.length} (passed ${count('passed')}, failed ${count('failed')}, blocked ${count('blocked')}), bugs ${theirBugs}, hand-offs sent ${sent}, received ${got}.`
        + (problems.length ? ` Problems: ${problems.join(' | ')}` : ''));
      if (!finished(s)) allDone = false;
      // What the lead must react to: an agent finished, failed, stopped or needs the user.
      sig.push(`${m.surface}:${finished(s) ? s.status : node.status === 'waiting' ? 'waiting' : 'working'}:${problems.length ? 'p' : ''}`);
    }
    const open = handoffs.filter(isHandoffOpen);
    const failed = handoffs.filter((h) => h.status === 'failed' || h.status === 'blocked');
    if (handoffs.length) {
      lines.push(`Hand-offs: ${handoffs.length} (${open.length} open, ${handoffs.filter((h) => h.status === 'passed').length} passed, ${failed.length} failed or blocked).`);
      for (const h of handoffs.slice(-15)) {
        lines.push(`  · ${surfaceName(project, h.fromSurface)} → ${surfaceName(project, h.toSurface)}: ${h.title} — ${h.status}${h.note ? `: ${h.note.slice(0, 200)}` : ''}`);
      }
    }
    sig.push(`failed:${failed.length}`);
    if (allDone) lines.push('Every agent has finished: write the combined summary now.');
    return { text: lines.join('\n'), signature: sig.join('|'), done: allDone };
  }

  /**
   * Waits up to one slice for the team to change. Returns the view; the MCP tool calls again until the
   * signature differs from the one it started with, or its own time is up.
   */
  async wait(projectId: string, leadId: string, ms: number) {
    const lead = await this.ctx.store.sessions.get(projectId, leadId);
    const team = await this.teamOf(projectId, lead, 'lead');
    const before = await this.view(projectId, team.id);
    if (before.done) return before;
    await this.ctx.orchestrator.waitForTeam(team.id, Math.min(Math.max(ms, 1_000), WAIT_SLICE_MS));
    return this.view(projectId, team.id);
  }

  /** The lead carries on a member that stopped, errored or was interrupted. */
  async restartMember(projectId: string, leadId: string, surface: string, note?: string): Promise<string> {
    const lead = await this.ctx.store.sessions.get(projectId, leadId);
    const team = await this.teamOf(projectId, lead, 'lead');
    const m = team.members.find((x) => x.surface === surface);
    if (!m) throw new HttpError(400, `No agent tests ${surface} in this run. Its agents: ${team.members.map((x) => x.surface).join(', ') || 'none yet'}.`);
    const s = await this.ctx.store.sessions.get(projectId, m.sessionId);
    if (isWorkingStatus(s.status)) return `The ${surface} agent is working already.`;
    await this.ctx.agents.reply(projectId, s.id, `From the lead: ${note?.trim() || 'Carry on from where you stopped.'} Call get_handoffs first.`);
    return `The ${surface} agent carries on.`;
  }

  /** Stops the lead and every member of a team run. */
  async stop(projectId: string, teamId: string): Promise<Team> {
    const team = await this.ctx.store.teams.get(projectId, teamId);
    const ids = [team.leadId, ...team.members.map((m) => m.sessionId)].filter((x): x is string => !!x);
    for (const id of ids) {
      const s = await this.ctx.store.sessions.find(projectId, id);
      if (s && (isWorkingStatus(s.status) || s.status === 'queued' || this.ctx.agents.isLive(id))) await this.ctx.agents.stop(projectId, id).catch(() => undefined);
    }
    this.active.delete(teamId);
    return this.ctx.store.teams.update(projectId, teamId, (c) => ({ ...c, status: 'stopped' }));
  }

  /**
   * "Move the whole run": the lead and every member a usage limit cut off move to another model (another program's
   * included), each with its own summary, and carry on. Members of that program still waiting for their turn start on
   * it. 409 when no agent of the run was cut off.
   */
  async move(projectId: string, teamId: string, to: { model: string; harness?: AgentHarness }): Promise<{ moved: string[] }> {
    const team = await this.ctx.store.teams.get(projectId, teamId);
    const ids = [team.leadId, ...team.members.map((m) => m.sessionId)].filter((x): x is string => !!x);
    const sessions = (await Promise.all(ids.map((id) => this.ctx.store.sessions.find(projectId, id)))).filter((s): s is Session => !!s);
    const cut: Session[] = [];
    for (const s of sessions) if (await this.ctx.agents.cutOff(s)) cut.push(s);
    if (!cut.length) throw new HttpError(409, 'No agent of this run was stopped by a usage limit.');
    const limited = new Set(cut.map((s) => s.harness ?? 'claude'));
    const waiting = sessions.filter((s) => s.status === 'queued' && limited.has(s.harness ?? 'claude'));
    for (const s of [...cut, ...waiting]) await this.ctx.agents.setSessionModel(projectId, s.id, to.model, to.harness);
    await this.ctx.store.teams.update(projectId, teamId, (c) => ({ ...c, status: c.members.length ? 'running' : 'planning' }));
    this.active.set(teamId, projectId);
    const moved: string[] = [];
    // Members first, so the lead finds them working.
    for (const s of [...cut].sort((a, b) => Number(a.role === 'lead') - Number(b.role === 'lead'))) {
      const text = s.role === 'lead'
        ? 'The team run carries on, on another model. Call get_team to see where each agent is, then wait_for_team until every agent has finished.'
        : 'The team run carries on, on another model. Call get_handoffs first, then carry on from where you stopped.';
      if (await this.ctx.agents.reply(projectId, s.id, text).then(() => true, () => false)) moved.push(s.id);
    }
    return { moved };
  }

  /** Carries a stopped or interrupted team run on: its lead re-reads the team, unfinished members carry on. */
  async resume(projectId: string, teamId: string): Promise<Team> {
    const team = await this.ctx.store.teams.get(projectId, teamId);
    await this.ctx.store.teams.update(projectId, teamId, (c) => ({ ...c, status: c.members.length ? 'running' : 'planning' }));
    this.active.set(teamId, projectId);
    const sessions = await this.ctx.store.sessions.list(projectId);
    const lead = team.leadId ? sessions.find((s) => s.id === team.leadId) : undefined;
    for (const m of team.members) {
      const s = sessions.find((x) => x.id === m.sessionId);
      if (s && ['interrupted', 'error', 'stopped'].includes(s.status)) {
        await this.ctx.agents.reply(projectId, s.id, 'The team run carries on. Call get_handoffs first, then carry on from where you stopped.').catch(() => undefined);
      }
    }
    if (lead && !isWorkingStatus(lead.status)) {
      await this.ctx.agents.reply(projectId, lead.id, 'The team run was stopped before it finished and carries on now. Call get_team to see where each agent is, then wait_for_team until every agent has finished.').catch(() => undefined);
    }
    return this.ctx.store.teams.get(projectId, teamId);
  }

  // ─── Hand-offs ────────────────────────────────────────────────────────────

  private async member(projectId: string, sessionId: string): Promise<{ session: Session; team: Team; surface: string }> {
    const session = await this.ctx.store.sessions.get(projectId, sessionId);
    const team = await this.teamOf(projectId, session, 'member');
    if (!session.surface) throw new HttpError(403, 'Only an agent of a team run can do this.');
    return { session, team, surface: sessionSurfaceKey(session.surface) };
  }

  /** Records a hand-off as it is now and shows it in the timelines of both agents. */
  private async record(projectId: string, team: Team, h: Handoff): Promise<void> {
    await this.ctx.store.appendHandoff(projectId, h);
    this.ctx.orchestrator.invalidateHandoffs(team.id, projectId);
    const target = team.members.find((m) => m.surface === h.toSurface)?.sessionId;
    for (const sid of new Set([h.fromSession, h.toSession ?? target].filter((x): x is string => !!x))) {
      await this.ctx.agents.note(projectId, sid, { kind: 'handoff', handoff: h }).catch(() => undefined);
    }
  }

  /** A member hands a check to the member that tests another surface. */
  async send(projectId: string, sessionId: string, input: { to: string; title: string; check: string; data?: string; caseCode?: string }): Promise<Handoff> {
    const { session, team, surface } = await this.member(projectId, sessionId);
    const project = await this.ctx.store.getProject(projectId);
    const to = input.to.trim();
    const known = team.surfaces.find((s) => s === to || surfaceName(project, s).toLowerCase() === to.toLowerCase());
    if (!known) throw new HttpError(400, `Not a surface of this run: "${to}". Its surfaces: ${team.surfaces.join(', ')}.`);
    if (known === surface) throw new HttpError(400, 'That is your own surface: check it yourself.');
    const h: Handoff = {
      id: newId('hof'), teamId: team.id, fromSession: session.id, fromSurface: surface, toSurface: known,
      title: clip(redactSecrets(input.title.trim()), LIMITS.handoffTitle)!,
      check: clip(redactSecrets(input.check.trim()), LIMITS.handoffText)!,
      ...(input.data?.trim() ? { data: clip(redactSecrets(input.data.trim()), LIMITS.handoffText)! } : {}),
      ...(input.caseCode ? { caseCode: input.caseCode.slice(0, 40) } : {}),
      status: 'open', createdAt: now(),
    };
    await this.record(projectId, team, h);
    return h;
  }

  /** Waits up to one slice for a hand-off to be answered. */
  async waitFor(projectId: string, sessionId: string, id: string, ms: number): Promise<Handoff> {
    const { team } = await this.member(projectId, sessionId);
    const find = async () => (await this.ctx.store.readHandoffs(projectId, team.id)).find((h) => h.id === id);
    const h = await find();
    if (!h) throw new HttpError(404, `No hand-off ${id} in this run.`);
    if (!isHandoffOpen(h)) return h;
    await this.ctx.orchestrator.waitForTeam(team.id, Math.min(Math.max(ms, 1_000), WAIT_SLICE_MS));
    return (await find()) ?? h;
  }

  /** A member's hand-offs: the open ones for its surface (now taken by it), and the ones it sent. */
  async inbox(projectId: string, sessionId: string): Promise<{ incoming: Handoff[]; sent: Handoff[] }> {
    const { session, team, surface } = await this.member(projectId, sessionId);
    const all = await this.ctx.store.readHandoffs(projectId, team.id);
    const incoming: Handoff[] = [];
    for (const h of all.filter((x) => x.toSurface === surface && isHandoffOpen(x))) {
      if (h.status === 'open') {
        const taken: Handoff = { ...h, status: 'taken', toSession: session.id, takenAt: now() };
        await this.record(projectId, team, taken);
        incoming.push(taken);
      } else incoming.push(h);
    }
    return { incoming, sent: all.filter((h) => h.fromSession === session.id) };
  }

  /** The member of the other surface answers a hand-off. */
  async answer(projectId: string, sessionId: string, id: string, input: { result: HandoffResult; note: string; bugId?: string }): Promise<Handoff> {
    const { session, team, surface } = await this.member(projectId, sessionId);
    const h = (await this.ctx.store.readHandoffs(projectId, team.id)).find((x) => x.id === id);
    if (!h) throw new HttpError(404, `No hand-off ${id} in this run.`);
    if (h.toSurface !== surface) throw new HttpError(403, 'This hand-off is for another surface.');
    if (!isHandoffOpen(h)) throw new HttpError(409, `This hand-off is already answered (${h.status}).`);
    const answered: Handoff = {
      ...h, status: input.result, toSession: session.id, answeredAt: now(),
      note: clip(redactSecrets(input.note.trim()), LIMITS.handoffText)!,
      ...(input.bugId ? { bugId: input.bugId.slice(0, 80) } : {}),
    };
    await this.record(projectId, team, answered);
    return answered;
  }

  /** Flags members with a hand-off waiting longer than 15 minutes (Settings → Orchestrator). */
  private async checkOverdue(): Promise<void> {
    const at = Date.now();
    for (const [teamId, projectId] of this.active) {
      const team = await this.ctx.store.teams.find(projectId, teamId);
      if (!team) { this.active.delete(teamId); continue; }
      const handoffs = await this.ctx.store.readHandoffs(projectId, teamId).catch(() => [] as Handoff[]);
      const project = await this.ctx.store.getProject(projectId).catch(() => undefined);
      for (const m of team.members) {
        const late = handoffs.filter((h) => h.toSurface === m.surface && isHandoffOpen(h) && at - Date.parse(h.createdAt) >= HANDOFF_WARN_MS);
        const oldest = late[0];
        const message = oldest
          ? `${late.length === 1 ? 'A hand-off has' : `${late.length} hand-offs have`} waited ${Math.round((at - Date.parse(oldest.createdAt)) / 60_000)} min: "${oldest.title}" from ${project ? surfaceName(project, oldest.fromSurface) : oldest.fromSurface}.`
          : undefined;
        this.ctx.orchestrator.setIssue({ id: m.sessionId, projectId }, 'handoff', message);
      }
    }
  }
}

export const isTeamMode = (m: SessionMode): m is TeamMode => (TEAM_MODES as readonly string[]).includes(m);
