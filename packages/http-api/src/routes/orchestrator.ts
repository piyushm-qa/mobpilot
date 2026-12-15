import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { OrchestratorView } from '@mobpilot/shared';
import type { ServerContext } from '../context';

const VIEW = z.enum(['working', 'attention', 'recent']);

/** Settings → Orchestrator: every agent, its team, its problems, and the actions to review them. */
export function registerOrchestratorRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get<{ Querystring: { view?: string } }>('/api/v1/orchestrator', async (req) => {
    const parsed = VIEW.safeParse(req.query.view);
    const view: OrchestratorView = parsed.success ? parsed.data : 'recent';
    return ctx.orchestrator.tree(view);
  });

  app.get<{ Params: { pid: string; sid: string } }>('/api/v1/orchestrator/sessions/:pid/:sid', async (req) =>
    ctx.orchestrator.details(req.params.pid, req.params.sid));
}
