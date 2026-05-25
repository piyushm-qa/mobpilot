import type { FastifyInstance } from 'fastify';
import { type ReportStore, renderHtmlReport } from '@mobpilot/report-store';

/**
 * Registers the run-history routes. When `store` is undefined the routes still
 * exist: `/runs` returns an empty list and the detail routes return 404.
 */
export function registerReportRoutes(
  app: FastifyInstance,
  store: ReportStore | undefined,
): void {
  app.get('/api/v1/runs', () => (store ? store.list() : []));

  app.get<{ Params: { id: string } }>(
    '/api/v1/runs/:id',
    async (req, reply) => {
      const record = store ? await store.get(req.params.id) : null;
      if (!record) {
        return reply.status(404).send({ error: 'run not found' });
      }
      return record;
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/runs/:id/report',
    async (req, reply) => {
      const record = store ? await store.get(req.params.id) : null;
      if (!record) {
        return reply.status(404).send({ error: 'run not found' });
      }
      return reply.type('text/html').send(renderHtmlReport(record));
    },
  );
}
