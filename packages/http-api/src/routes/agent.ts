import type { FastifyInstance } from 'fastify';
import { startAgent, type AgentConfig, type AgentSession } from '@mobpilot/ai-orchestrator';
import { sendSse } from '../sse';

/**
 * Registers the agent routes. When `agentConfig` is undefined every route still
 * exists but responds 503.
 *
 * Sessions are tracked in-memory keyed by their session id (assigned by us).
 * /agent/reply takes a sessionId and a text, and injects the text into that
 * session's stdin so Claude continues with the new user message.
 */
export function registerAgentRoutes(
  app: FastifyInstance,
  agentConfig: AgentConfig | undefined,
): void {
  // Map of sessionId -> live session. A new sessionId is minted per run; the
  // renderer learns it from the very first SSE event it receives.
  const sessions = new Map<string, AgentSession>();

  app.get('/api/v1/agent/status', async () => {
    return { configured: agentConfig !== undefined, activeSessions: sessions.size };
  });

  app.post<{ Body: { goal?: unknown } }>('/api/v1/agent/run', async (req, reply) => {
    if (!agentConfig) {
      void reply.status(503).send({ error: 'agent is not configured on this server' });
      return;
    }
    const goal = req.body?.goal;
    if (typeof goal !== 'string' || goal.trim().length === 0) {
      void reply.status(400).send({ error: 'request body must include a non-empty "goal"' });
      return;
    }

    const sessionId = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const session = await startAgent(goal.trim(), agentConfig);
    sessions.set(sessionId, session);

    reply.hijack();

    // If the client disconnects (app close, navigation away, browser refresh),
    // make sure the underlying Claude subprocess is killed. Without this the
    // agent keeps running silently in the background, producing "ghost" runs.
    const onClose = (): void => {
      const live = sessions.get(sessionId);
      if (live) {
        live.stop();
        sessions.delete(sessionId);
      }
    };
    reply.raw.on('close', onClose);

    // Wrap session events to emit our sessionId as the first frame so the
    // client can route /agent/reply calls to it.
    async function* prefixed(): AsyncGenerator<unknown> {
      yield { kind: 'session', sessionId };
      try {
        for await (const ev of session.events) yield ev;
      } finally {
        sessions.delete(sessionId);
        reply.raw.off('close', onClose);
      }
    }

    void sendSse(reply, prefixed());
  });

  app.post<{ Body: { sessionId?: unknown; text?: unknown } }>(
    '/api/v1/agent/reply',
    async (req, reply) => {
      const { sessionId, text } = req.body ?? {};
      if (typeof sessionId !== 'string' || typeof text !== 'string' || text.trim().length === 0) {
        return reply.status(400).send({
          error: 'body must be { sessionId: string, text: non-empty string }',
        });
      }
      const session = sessions.get(sessionId);
      if (!session) {
        return reply.status(404).send({ error: 'no live session for that sessionId' });
      }
      session.reply(text.trim());
      return { delivered: true };
    },
  );

  app.delete<{ Params: { sessionId: string } }>(
    '/api/v1/agent/sessions/:sessionId',
    async (req) => {
      const s = sessions.get(req.params.sessionId);
      if (s) { s.stop(); sessions.delete(req.params.sessionId); }
      return { stopped: true };
    },
  );

  // When Fastify is shutting down (Electron quit), murder every live agent.
  app.addHook('onClose', async () => {
    for (const [, s] of sessions) s.stop();
    sessions.clear();
  });
}
