import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AGENT_MODEL_PATTERN, LIMITS } from '@mobpilot/shared';
import type { ServerContext } from '../context';
import { parse } from '../util';
import { WAIT_SLICE_MS } from '../services/teams';

const Who = { projectId: z.string().min(1).max(80), sessionId: z.string().min(1).max(80) };
const Ms = z.number().int().min(0).max(WAIT_SLICE_MS).default(WAIT_SLICE_MS);

/** Team runs: the lead's tools (start, follow, restart members), the members' hand-offs, and the user's stop and resume. */
export function registerTeamRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { teams } = ctx;

  // ─── The lead ─────────────────────────────────────────────────────────────
  app.post('/api/v1/mcp/team/start', async (req) => {
    const b = parse(z.object({
      ...Who,
      members: z.array(z.object({
        surface: z.string().min(1).max(80),
        modules: z.array(z.string().max(120)).max(100).optional(),
        brief: z.string().max(4_000).optional(),
      })).min(1).max(11),
      shared: z.string().max(LIMITS.teamBrief).optional(),
    }), req.body);
    ctx.agents.bind(b.sessionId, b.projectId);
    const team = await teams.startMembers(b.projectId, b.sessionId, { members: b.members, ...(b.shared ? { shared: b.shared } : {}) });
    return { team, ...(await teams.view(b.projectId, team.id)) };
  });

  app.post('/api/v1/mcp/team/wait', async (req) => {
    const b = parse(z.object({ ...Who, ms: Ms }), req.body);
    return teams.wait(b.projectId, b.sessionId, b.ms);
  });

  app.get<{ Querystring: { projectId?: string; sessionId?: string } }>('/api/v1/mcp/team', async (req) => {
    const b = parse(z.object(Who), req.query);
    const s = await ctx.store.sessions.get(b.projectId, b.sessionId);
    if (!s.parentId) return { text: 'This session is not part of a team run.', signature: '', done: true };
    return teams.view(b.projectId, s.parentId);
  });

  app.post('/api/v1/mcp/team/restart', async (req) => {
    const b = parse(z.object({ ...Who, surface: z.string().min(1).max(80), note: z.string().max(4_000).optional() }), req.body);
    return { text: await teams.restartMember(b.projectId, b.sessionId, b.surface, b.note) };
  });

  // ─── Members: hand-offs ───────────────────────────────────────────────────
  app.post('/api/v1/mcp/handoffs', async (req) => {
    const b = parse(z.object({
      ...Who,
      to: z.string().min(1).max(80),
      title: z.string().trim().min(1).max(LIMITS.handoffTitle),
      check: z.string().trim().min(1).max(LIMITS.handoffText),
      data: z.string().max(LIMITS.handoffText).optional(),
      caseCode: z.string().max(40).optional(),
    }), req.body);
    const { projectId, sessionId, ...input } = b;
    return { handoff: await teams.send(projectId, sessionId, input) };
  });

  app.get<{ Querystring: { projectId?: string; sessionId?: string } }>('/api/v1/mcp/handoffs', async (req) => {
    const b = parse(z.object(Who), req.query);
    return teams.inbox(b.projectId, b.sessionId);
  });

  app.post<{ Params: { id: string } }>('/api/v1/mcp/handoffs/:id/answer', async (req) => {
    const b = parse(z.object({ ...Who, result: z.enum(['passed', 'failed', 'blocked']), note: z.string().trim().min(1).max(LIMITS.handoffText), bugId: z.string().max(80).optional() }), req.body);
    return { handoff: await teams.answer(b.projectId, b.sessionId, req.params.id, { result: b.result, note: b.note, ...(b.bugId ? { bugId: b.bugId } : {}) }) };
  });

  app.post<{ Params: { id: string } }>('/api/v1/mcp/handoffs/:id/wait', async (req) => {
    const b = parse(z.object({ ...Who, ms: Ms }), req.body);
    return { handoff: await teams.waitFor(b.projectId, b.sessionId, req.params.id, b.ms) };
  });

  // ─── The user: Settings → Orchestrator ────────────────────────────────────
  app.post<{ Params: { pid: string; tid: string } }>('/api/v1/orchestrator/teams/:pid/:tid/stop', async (req) => ({ team: await teams.stop(req.params.pid, req.params.tid) }));
  app.post<{ Params: { pid: string; tid: string } }>('/api/v1/orchestrator/teams/:pid/:tid/resume', async (req) => ({ team: await teams.resume(req.params.pid, req.params.tid) }));
  /** "Move the whole run": every agent of the run a usage limit cut off moves to this model and carries on. */
  app.post<{ Params: { pid: string; tid: string } }>('/api/v1/orchestrator/teams/:pid/:tid/move', async (req) => {
    const to = parse(z.object({
      model: z.string().max(100).regex(AGENT_MODEL_PATTERN, 'Enter a model ID like claude-opus-5-5'),
      harness: z.enum(['claude', 'codex']).optional(),
    }), req.body);
    return teams.move(req.params.pid, req.params.tid, to);
  });
}
