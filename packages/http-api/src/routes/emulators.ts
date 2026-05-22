import type { FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';

export function registerEmulatorRoutes(app: FastifyInstance, engine: DeviceEngine): void {
  app.get('/api/v1/emulators', () => engine.listAvds());

  app.post<{ Body: { name: string } }>('/api/v1/emulators', (req) => {
    engine.startEmulator(req.body.name);
    return { ok: true };
  });
}
