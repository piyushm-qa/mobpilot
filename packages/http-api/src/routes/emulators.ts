import type { FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';

export function registerEmulatorRoutes(app: FastifyInstance, engine: DeviceEngine): void {
  app.get('/api/v1/emulators', () => engine.listAvds());

  app.post<{ Body: { name: string } }>('/api/v1/emulators', (req) => {
    // fire-and-forget: startEmulator spawns a detached process; { ok: true }
    // means the launch was accepted, not that the emulator is running yet.
    engine.startEmulator(req.body.name);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>(
    '/api/v1/emulators/:id',
    async (req) => {
      await engine.stopEmulator(req.params.id);
      return { ok: true };
    },
  );
}
