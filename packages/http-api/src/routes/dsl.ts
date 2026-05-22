import type { FastifyInstance } from 'fastify';
import type { DslEngine, ProjectStore } from '@mobpilot/core-engine';

export function registerDslRoutes(
  app: FastifyInstance,
  dslEngine: DslEngine,
  projectStore: ProjectStore,
): void {
  app.post<{ Body: { deviceId: string; script: unknown } }>(
    '/api/v1/dsl/execute',
    (req) => dslEngine.execute(req.body.deviceId, req.body.script),
  );

  app.get('/api/v1/projects', () => projectStore.listProjects());

  app.post<{ Params: { id: string; name: string }; Body: { deviceId: string } }>(
    '/api/v1/projects/:id/tests/:name/run',
    async (req) => {
      const script = await projectStore.readScript(req.params.id, req.params.name);
      return dslEngine.execute(req.body.deviceId, script);
    },
  );
}
