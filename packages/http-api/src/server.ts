import Fastify, { type FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';
import { DslEngine, ProjectStore } from '@mobpilot/core-engine';
import { registerDeviceRoutes } from './routes/devices';
import { registerEmulatorRoutes } from './routes/emulators';
import { registerStreamRoutes, type StreamOptions } from './routes/streams';
import { registerDslRoutes } from './routes/dsl';

export interface ServerOptions {
  watchIntervalMs?: number;
  metricsIntervalMs?: number;
  projectsRoot?: string;
}

/** Builds the MobPilot HTTP API around a DeviceEngine (does not listen). */
export function createServer(engine: DeviceEngine, opts: ServerOptions = {}): FastifyInstance {
  const app = Fastify({ logger: false });

  app.setErrorHandler((err, _req, reply) => {
    // Fastify 5 types the error param as `unknown`; narrow before reading .message.
    const message = err instanceof Error ? err.message : String(err);
    // DslEngine.execute throws an Error named 'DslValidationError' for a bad .mob script.
    const isValidation = err instanceof Error && err.name === 'DslValidationError';
    void reply.status(isValidation ? 400 : 500).send({ error: message });
  });

  app.get('/api/v1/health', () => ({ status: 'ok' }));
  registerDeviceRoutes(app, engine);
  registerEmulatorRoutes(app, engine);
  registerStreamRoutes(app, engine, opts);

  const dslEngine = new DslEngine(engine);
  const projectStore = new ProjectStore(opts.projectsRoot ?? './mobpilot-projects');
  registerDslRoutes(app, dslEngine, projectStore);

  return app;
}

/** Builds the server and binds it to 127.0.0.1:<port>. */
export async function startServer(
  engine: DeviceEngine,
  port = 8686,
  opts: ServerOptions = {},
): Promise<FastifyInstance> {
  const app = createServer(engine, opts);
  await app.listen({ host: '127.0.0.1', port });
  return app;
}
