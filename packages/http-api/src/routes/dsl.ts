import type { FastifyInstance } from 'fastify';
import type { DslEngine, ProjectStore } from '@mobpilot/core-engine';
import type { ReportStore } from '@mobpilot/report-store';

export function registerDslRoutes(
  app: FastifyInstance,
  dslEngine: DslEngine,
  projectStore: ProjectStore,
  reportStore: ReportStore | undefined,
): void {
  app.post<{ Body: { deviceId: string; script: unknown } }>(
    '/api/v1/dsl/execute',
    async (req) => {
      const body = req.body;
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        const err = new Error('request body must be a JSON object with deviceId and script');
        err.name = 'DslValidationError';
        throw err;
      }
      const result = await dslEngine.execute(body.deviceId, body.script);
      if (reportStore) await reportStore.save('dsl', body.deviceId, result);
      return result;
    },
  );

  app.get('/api/v1/projects', () => projectStore.listProjects());

  app.post<{ Params: { id: string; name: string }; Body: { deviceId: string } }>(
    '/api/v1/projects/:id/tests/:name/run',
    async (req) => {
      const script = await projectStore.readScript(req.params.id, req.params.name);
      const result = await dslEngine.execute(req.body.deviceId, script);
      if (reportStore) await reportStore.save('project-test', req.body.deviceId, result);
      return result;
    },
  );
}
