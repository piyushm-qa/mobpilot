import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { DeviceEngine } from '@mobpilot/core-engine';
import { DslEngine, ProjectStore } from '@mobpilot/core-engine';
import { registerDeviceRoutes } from './routes/devices';
import { registerEmulatorRoutes } from './routes/emulators';
import { registerStreamRoutes } from './routes/streams';
import { registerDslRoutes } from './routes/dsl';
import type { AgentConfig } from '@mobpilot/ai-orchestrator';
import { registerAgentRoutes } from './routes/agent';
import { ReportStore } from '@mobpilot/report-store';
import { registerReportRoutes } from './routes/reports';
import { FigmaClient } from '@mobpilot/figma-diff';
import { registerFigmaRoutes } from './routes/figma';
import { registerMirrorRoutes } from './routes/mirror';
import { registerScriptRoutes } from './routes/scripts';
import { EventBus, WebhookStore, WebhookDispatcher } from '@mobpilot/webhooks';
import { startDeviceFeeder } from './event-source';
import { registerWebhookRoutes } from './routes/webhooks';

export interface ServerOptions {
  watchIntervalMs?: number;
  metricsIntervalMs?: number;
  projectsRoot?: string;
  reportsRoot?: string;
  webhooksFile?: string;
  /** Where Maestro YAML / Playwright scripts are stored, one per session. */
  scriptsRoot?: string;
  agent?: AgentConfig;
  figma?: { token: string };
}

/** Builds the MobPilot HTTP API around a DeviceEngine (does not listen). */
export async function createServer(engine: DeviceEngine, opts: ServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });

  await app.register(cors, { origin: true });
  // Allow Electron's renderer (loaded from localhost or file://) to reach this
  // private-network API without triggering Chromium's Private Network Access checks.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Access-Control-Allow-Private-Network', 'true');
  });

  app.setErrorHandler((err, _req, reply) => {
    // Fastify 5 types the error param as `unknown`; narrow before reading fields.
    const message = err instanceof Error ? err.message : String(err);
    const name = err instanceof Error ? err.name : '';
    // 400: invalid .mob script or bad path segment. 404: project/test not found.
    let status = 500;
    if (name === 'DslValidationError'
        || name === 'InvalidSegmentError'
        || name === 'ImageSizeMismatchError') {
      status = 400;
    } else if (name === 'TestNotFoundError') {
      status = 404;
    }
    void reply.status(status).send({ error: message });
  });

  const bus = new EventBus();
  const stopFeeder = startDeviceFeeder(engine, bus, { watchIntervalMs: opts.watchIntervalMs });
  app.addHook('onClose', async () => {
    stopFeeder();
  });

  app.get('/api/v1/health', () => ({ status: 'ok' }));

  // Serve a local file (e.g. a screenshot attachment referenced in a bug report).
  // This intentionally allows any absolute path the server can read — MobPilot
  // runs entirely on localhost so this is acceptable. We still set a sensible
  // image content-type from the extension.
  app.get<{ Querystring: { path?: string } }>('/api/v1/files', async (req, reply) => {
    const path = req.query.path;
    if (typeof path !== 'string' || path.trim().length === 0) {
      return reply.status(400).send({ error: 'query param "path" is required' });
    }
    try {
      const data = await readFile(path);
      const ext = extname(path).toLowerCase();
      const mime =
        ext === '.png'  ? 'image/png'  :
        ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' :
        ext === '.gif'  ? 'image/gif'  :
        ext === '.webp' ? 'image/webp' :
        ext === '.mp4'  ? 'video/mp4'  :
        ext === '.mov'  ? 'video/quicktime' :
        'application/octet-stream';
      return reply.type(mime).send(data);
    } catch (e) {
      return reply.status(404).send({ error: (e as Error).message });
    }
  });
  registerDeviceRoutes(app, engine, bus);
  registerEmulatorRoutes(app, engine);
  registerStreamRoutes(app, engine, bus, opts);

  const dslEngine = new DslEngine(engine);
  const projectStore = new ProjectStore(opts.projectsRoot ?? './mobpilot-projects');
  const reportStore = opts.reportsRoot ? new ReportStore(opts.reportsRoot) : undefined;
  registerDslRoutes(app, dslEngine, projectStore, reportStore);
  registerReportRoutes(app, reportStore);
  registerAgentRoutes(app, opts.agent);

  const figmaClient = opts.figma ? new FigmaClient(opts.figma.token) : undefined;
  registerFigmaRoutes(app, engine, figmaClient);
  registerMirrorRoutes(app);

  if (opts.scriptsRoot) {
    registerScriptRoutes(app, { scriptsRoot: opts.scriptsRoot });
  }

  if (opts.webhooksFile) {
    const webhookStore = new WebhookStore(opts.webhooksFile);
    registerWebhookRoutes(app, webhookStore);
    const dispatcher = new WebhookDispatcher(bus, webhookStore);
    const stopDispatcher = dispatcher.start();
    app.addHook('onClose', async () => stopDispatcher());
  }

  return app;
}

/** Builds the server and binds it to 127.0.0.1:<port>. */
export async function startServer(
  engine: DeviceEngine,
  port = 8686,
  opts: ServerOptions = {},
): Promise<FastifyInstance> {
  const app = await createServer(engine, opts);
  await app.listen({ host: '127.0.0.1', port });
  return app;
}
