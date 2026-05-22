import type { FastifyInstance } from 'fastify';
import { runAgent, type AgentConfig } from '@mobpilot/ai-orchestrator';
import { sendSse } from '../sse';

/**
 * Registers `POST /api/v1/agent/run`. When `agentConfig` is undefined the route
 * still exists but responds 503 — the agent is not configured on this server.
 */
export function registerAgentRoutes(
  app: FastifyInstance,
  agentConfig: AgentConfig | undefined,
): void {
  app.post<{ Body: { goal?: unknown } }>('/api/v1/agent/run', (req, reply) => {
    if (!agentConfig) {
      void reply.status(503).send({ error: 'agent is not configured on this server' });
      return;
    }
    const goal = req.body?.goal;
    if (typeof goal !== 'string' || goal.trim().length === 0) {
      void reply.status(400).send({ error: 'request body must include a non-empty "goal"' });
      return;
    }
    reply.hijack();
    void sendSse(reply, runAgent(goal.trim(), agentConfig));
  });
}
