import type { FastifyInstance } from 'fastify';
import type { WebhookStore } from '@mobpilot/webhooks';

interface RegisterBody {
  url?: unknown;
  headers?: unknown;
}

export function registerWebhookRoutes(app: FastifyInstance, store: WebhookStore): void {
  app.post<{ Body: RegisterBody }>('/api/v1/webhooks', async (req, reply) => {
    const body = req.body;
    if (body === null || typeof body !== 'object'
        || typeof body.url !== 'string' || body.url.length === 0) {
      return reply.status(400).send({ error: 'body must include a non-empty "url"' });
    }
    const headers = body.headers && typeof body.headers === 'object'
      ? (body.headers as Record<string, string>)
      : undefined;
    return store.register(body.url, headers);
  });

  app.get('/api/v1/webhooks', () => store.list());

  app.delete<{ Params: { id: string } }>(
    '/api/v1/webhooks/:id',
    async (req, reply) => {
      const removed = await store.remove(req.params.id);
      if (!removed) {
        return reply.status(404).send({ error: 'webhook not found' });
      }
      return { ok: true };
    },
  );
}
