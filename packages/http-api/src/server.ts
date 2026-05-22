import Fastify, { type FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';
import { registerDeviceRoutes } from './routes/devices';
import { registerEmulatorRoutes } from './routes/emulators';
import { registerStreamRoutes, type StreamOptions } from './routes/streams';

export type ServerOptions = StreamOptions;

/** Builds the MobPilot HTTP API around a DeviceEngine (does not listen). */
export function createServer(engine: DeviceEngine, opts: ServerOptions = {}): FastifyInstance {
  const app = Fastify({ logger: false });

  app.setErrorHandler((err, _req, reply) => {
    const message = err instanceof Error ? err.message : String(err);
    void reply.status(500).send({ error: message });
  });

  app.get('/api/v1/health', () => ({ status: 'ok' }));
  registerDeviceRoutes(app, engine);
  registerEmulatorRoutes(app, engine);
  registerStreamRoutes(app, engine, opts);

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
