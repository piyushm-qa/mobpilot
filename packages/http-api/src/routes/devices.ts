import type { FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';
import type { InputCommand } from '@mobpilot/shared';
import type { EventBus } from '@mobpilot/webhooks';

async function dispatchInput(
  engine: DeviceEngine,
  id: string,
  cmd: InputCommand,
): Promise<void> {
  switch (cmd.action) {
    case 'tap':
      return engine.tap(id, cmd.x, cmd.y);
    case 'swipe':
      return engine.swipe(id, cmd.from, cmd.to, cmd.durationMs);
    case 'text':
      return engine.inputText(id, cmd.text);
    case 'key':
      return engine.pressKey(id, cmd.key);
    default: {
      const exhaustive: never = cmd;
      throw new Error(`unknown input action: ${JSON.stringify(exhaustive)}`);
    }
  }
}

export function registerDeviceRoutes(
  app: FastifyInstance,
  engine: DeviceEngine,
  bus: EventBus | undefined,
): void {
  app.get('/api/v1/devices', () => engine.listDevices());

  app.get<{ Params: { id: string } }>(
    '/api/v1/devices/:id',
    (req) => engine.getDevice(req.params.id),
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/devices/:id/bridge',
    async (req) => {
      const status = await engine.startBridge(req.params.id);
      bus?.publish({
        type: 'bridge.up', deviceId: req.params.id,
        timestamp: new Date().toISOString(),
      });
      return status;
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/devices/:id/bridge',
    (req) => {
      // stopBridge is synchronous; bridgeStatus reflects the post-stop state.
      engine.stopBridge(req.params.id);
      bus?.publish({
        type: 'bridge.down', deviceId: req.params.id,
        timestamp: new Date().toISOString(),
      });
      return engine.bridgeStatus(req.params.id);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/devices/:id/screenshot',
    async (req, reply) => {
      const png = await engine.screenshot(req.params.id);
      return reply.type('image/png').send(png);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/devices/:id/ui-tree',
    (req) => engine.uiTree(req.params.id),
  );

  app.post<{ Params: { id: string }; Body: InputCommand }>(
    '/api/v1/devices/:id/input',
    async (req) => {
      await dispatchInput(engine, req.params.id, req.body);
      return { ok: true };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/devices/:id/apps',
    (req) => engine.listApps(req.params.id),
  );

  app.post<{ Params: { id: string }; Body: { apkPath: string } }>(
    '/api/v1/devices/:id/apps',
    async (req) => {
      await engine.installApp(req.params.id, req.body.apkPath);
      return { ok: true };
    },
  );

  app.delete<{ Params: { id: string; pkg: string } }>(
    '/api/v1/devices/:id/apps/:pkg',
    async (req) => {
      await engine.uninstallApp(req.params.id, req.params.pkg);
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string; pkg: string } }>(
    '/api/v1/devices/:id/apps/:pkg/launch',
    async (req) => {
      await engine.launchApp(req.params.id, req.params.pkg);
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string }; Body: { localPort?: unknown; remotePort?: unknown } }>(
    '/api/v1/devices/:id/forward',
    async (req, reply) => {
      const { localPort, remotePort } = req.body;
      if (typeof localPort !== 'number' || typeof remotePort !== 'number') {
        return reply.status(400).send({ error: 'body must include numeric localPort and remotePort' });
      }
      await engine.forwardPort(req.params.id, localPort, remotePort);
      return { ok: true };
    },
  );
}
