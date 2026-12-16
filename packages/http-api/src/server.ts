import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AgentDeviceDriver, DeviceEngine, DeviceWatcher, IosEngine, androidSdkRoot, goIosPath, sdkTool, setAndroidSdkRoot, setBundledGoIosDir, setGoIosPath, type PhoneDriverMode } from '@mobpilot/core-engine';
import { AppiumServer, agentBrowserSpec, agentDeviceSpec, makeJsonCliRunner, type RuntimeEnv } from '@mobpilot/appium-runner';
import { claudeStatus, detectJavaHome, guessAndroidHome } from '@mobpilot/doctor';
import type { ProcessRunner } from '@mobpilot/ai-orchestrator';
import { Store } from '@mobpilot/store';
import { closeAllLiveBrowsers, configureLiveBrowsers, playwrightChromiumPath, type WebDriverMode } from '@mobpilot/web-runner';
import { EventBus, WebhookDispatcher, WebhookStore } from '@mobpilot/webhooks';
import type { ServerContext } from './context';
import { registerAgentRoutes } from './routes/agent';
import { registerAuditRoutes } from './routes/audits';
import { registerDeviceRoutes } from './routes/devices';
import { registerInsightRoutes } from './routes/insights';
import { registerMemoryRoutes } from './routes/memory';
import { MemoryService } from './services/memory';
import { registerIosRoutes } from './routes/ios';
import { registerMirrorRoutes } from './routes/mirror';
import { registerProjectRoutes } from './routes/projects';
import { registerQaRoutes } from './routes/qa';
import { registerCaseRoutes } from './routes/cases';
import { registerRegenerateRoutes } from './routes/regenerate';
import { registerPassRoutes } from './routes/passes';
import { recordScriptResults } from './services/passes';
import { registerSpeechRoutes } from './routes/speech';
import { groqTranscriber, localTranscriber, speechTranscriber } from './services/speech';
import { registerSystemRoutes } from './routes/system';
import { registerWebRoutes } from './routes/web';
import { registerReportRoutes, type PdfRenderer } from './routes/reports';
import { AgentManager } from './services/agents';
import { HarnessService } from './services/harnesses';
import { AccountService } from './services/accounts';
import { registerAccountRoutes } from './routes/accounts';
import { Orchestrator } from './services/orchestrator';
import { TeamService } from './services/teams';
import { registerOrchestratorRoutes } from './routes/orchestrator';
import { registerTeamRoutes } from './routes/teams';
import { RecordingService } from './services/recordings';
import { AuditService } from './services/audits';
import { RunManager } from './services/runs';
import { plainCodec, SettingsService, type SecretCodec } from './services/settings';
import { closeSseStreams, sendSse } from './sse';
import { HttpError, statusFor } from './util';
import { loggerOptions } from './logging';
import { makeHostPathCheck } from './security/host-paths';
import { makeSafeFetch } from './security/outbound';
import { SIGNED_OUT_API_ERROR, redactSecrets, type BugRegion } from '@mobpilot/shared';
import { timingSafeEqual } from 'node:crypto';

export interface ServerOptions {
  /** Root of MobPilot's data (projects, settings, agent workspace). */
  workspaceRoot: string;
  /** Required on every /api request (header `x-mobpilot-token` or `?token=`). */
  token: string;
  version?: string;
  runtime: RuntimeEnv;
  engine?: DeviceEngine;
  secretCodec?: SecretCodec;
  agent?: {
    mcpServerPath: string;
    /** Node-compatible binary for the MCP server (Electron in RUN_AS_NODE mode). */
    mcpRuntimeCommand: string;
    mcpRuntimeEnv?: Record<string, string>;
    defaultClaudeBin: string;
    /**
     * Finds Codex when Settings has no path for it, each time it is needed: the Codex app's folder changes with
     * its updates. Unset or nothing found: `codex` on PATH.
     */
    findCodexBin?: () => string | undefined;
    /** Folder of extra (general QA) skills to give the agent. */
    skillsDir?: string;
    /** Where accounts added in Settings → Agent keep their sign-ins and conversations; default: next to the workspace. */
    accountsDir?: string;
  };
  /** The API's own base URL (passed to the MCP server). */
  apiBaseUrl: string;
  watchIntervalMs?: number;
  agentRunner?: ProcessRunner;
  /** Folder for JSON request/error logs (one file per day, 14 days kept). Omit to disable logging. */
  logDir?: string;
  /** True when the user picked this path in a native dialog (desktop app). Other host paths must be in the workspace. */
  isUserChosenPath?: (path: string) => boolean;
  /** Renders HTML reports to PDF (the desktop app passes Electron's printToPDF). */
  pdf?: PdfRenderer;
  /** Draws labelled highlight boxes on bug screenshots (the desktop app passes a Chromium renderer). */
  annotator?: (png: Buffer, regions: BugRegion[]) => Promise<Buffer>;
  /** The orchestrator's clock for its stuck and waiting checks (tests move it on). */
  clock?: () => number;
  /**
   * The desktop app's sign-in. While it says closed, every call but the health check is refused with 403
   * `signed_out`, and no agent starts, not even one waiting in the queue. Omitted: always open.
   */
  access?: { isOpen: () => boolean };
}

/** Constant-time token check (a plain !== leaks how many leading characters matched). */
export function tokenMatches(candidate: unknown, token: string): boolean {
  if (typeof candidate !== 'string') return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

const LOCAL_ORIGIN = /^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|file:\/\/|null)$/;

export interface MobPilotServer {
  app: FastifyInstance;
  ctx: ServerContext;
  /**
   * After signing out: stops every agent (saved as stopped, so a message carries it on later), cancels the
   * scripts, saves the recordings and ends the live streams. The server keeps running.
   */
  suspend: () => Promise<void>;
  /** True while an agent, a script or a recording is running. */
  busy: () => boolean;
  /** What is running now, for the warning before signing out or installing an update. */
  activity: () => { agents: number; runs: number; recordings: number };
}

/** Builds the MobPilot HTTP API (does not listen). */
export async function createServer(opts: ServerOptions): Promise<MobPilotServer> {
  const app = Fastify({ logger: loggerOptions(opts.logDir), bodyLimit: 60 * 1024 * 1024 });
  const store = new Store(opts.workspaceRoot, (file) => app.log.warn({ file }, 'A saved file is damaged and was skipped'));
  const settings = new SettingsService(store, opts.secretCodec ?? plainCodec);
  const s0 = await settings.get();
  // iPhones: go-ios from the settings, else the copy in the runtime folder, else PATH.
  setGoIosPath(s0.goIosPath);
  setBundledGoIosDir(opts.runtime.runtimeDir ? join(opts.runtime.runtimeDir, 'go-ios') : undefined);
  let wdaBundleId = s0.wdaBundleId;
  let phoneDriver: PhoneDriverMode = s0.phoneDriver ?? 'agent-device';
  // Android phones: agent-device from the runtime folder, with its daemon and sessions in MobPilot's workspace.
  const agentDevice = new AgentDeviceDriver(makeJsonCliRunner('agent-device', () => agentDeviceSpec(runtime, { stateDir: join(opts.workspaceRoot, 'tools', 'agent-device') })));
  const engine = opts.engine ?? new DeviceEngine(undefined, undefined, new IosEngine({ wdaBundleId: () => wdaBundleId }), { agentDevice, phoneDriver: () => phoneDriver });
  const bus = new EventBus();
  const live = new EventBus();
  const recordings = new RecordingService(store, engine, live, join(opts.workspaceRoot, 'recordings.json'));
  await recordings.recover();
  const audits = new AuditService({ store, engine, live });

  // Android SDK: settings override → env → common install locations.
  setAndroidSdkRoot(s0.androidHome || androidSdkRoot() || guessAndroidHome());
  const runtime: RuntimeEnv = { ...opts.runtime, androidHome: androidSdkRoot() };
  runtime.javaHome ??= await detectJavaHome().catch(() => undefined);
  settings.onChange((s) => {
    setAndroidSdkRoot(s.androidHome || process.env['ANDROID_HOME'] || guessAndroidHome());
    runtime.androidHome = androidSdkRoot();
    setGoIosPath(s.goIosPath);
    wdaBundleId = s.wdaBundleId;
    phoneDriver = s.phoneDriver ?? 'agent-device';
    // Open pages keep the driver they started with; a new driver takes over when each project's browser restarts.
    if ((s.webDriver ?? 'agent-browser') !== webDriver) {
      webDriver = s.webDriver ?? 'agent-browser';
      void closeAllLiveBrowsers();
    }
  });

  // Web projects: agent-browser from the runtime folder, with a config file of MobPilot's own (so the user's
  // ~/.agent-browser/config.json doesn't apply) and Playwright's Chromium as its browser.
  let webDriver: WebDriverMode = s0.webDriver ?? 'agent-browser';
  const abDir = join(opts.workspaceRoot, 'tools', 'agent-browser');
  const abConfig = join(abDir, 'config.json');
  try {
    mkdirSync(abDir, { recursive: true });
    writeFileSync(abConfig, '{}');
  } catch { /* agent-browser then fails to start and the browser falls back to Playwright */ }
  configureLiveBrowsers({
    mode: () => webDriver,
    agentBrowser: makeJsonCliRunner('agent-browser', () => agentBrowserSpec(runtime, { configPath: abConfig, executablePath: playwrightChromiumPath() })),
  });

  const appium = new AppiumServer(runtime, s0.appiumPort);
  // Before an Appium run: free the phone from agent-device (both need UiAutomation; the session reopens on the
  // agent's next action), then show touches for the run.
  const runs = new RunManager(store, runtime, appium, bus, async (id, on) => {
    if (on) await engine.releaseAgentDevice(id).catch(() => undefined);
    return engine.setShowTouches(id, on);
  });
  const agentOpts = opts.agent;
  const agentDir = join(opts.workspaceRoot, 'agent');
  // The programs and the tool server. Which program and model a session runs on is the session's own (Settings → Agent).
  const agentConfig = async () => {
    if (!agentOpts) return undefined;
    const s = await settings.get();
    return {
      claudeBin: s.claudeBin?.trim() || agentOpts.defaultClaudeBin,
      codexBin: s.codexBin?.trim() || agentOpts.findCodexBin?.() || 'codex',
      mcpServerPath: agentOpts.mcpServerPath,
      mcpRuntimeCommand: agentOpts.mcpRuntimeCommand,
      mcpEnv: { ...agentOpts.mcpRuntimeEnv, MOBPILOT_API: opts.apiBaseUrl, MOBPILOT_TOKEN: opts.token },
      workspaceDir: agentDir,
      extraSkillsDir: agentOpts.skillsDir,
    };
  };
  // Each added account keeps its sign-in and conversations in a folder of its own, out of the agents' reach.
  const accounts = new AccountService({
    settings, config: agentConfig, dir: agentOpts?.accountsDir ?? join(dirname(opts.workspaceRoot), 'agent-accounts'), runner: opts.agentRunner, now: opts.clock,
    // The program cards say whether an account is signed in: a changed list is asked about again.
    onChange: () => harnesses.forget(),
  });
  const harnesses: HarnessService = new HarnessService({ config: agentConfig, claudeStatus: (bin) => claudeStatus(bin), runner: opts.agentRunner, codexCheck: (fresh) => accounts.codexCheck(fresh), claudeCheck: (fresh) => accounts.claudeReady(fresh) });
  let bins = `${s0.claudeBin ?? ''}\n${s0.codexBin ?? ''}`;
  settings.onChange((s) => {
    // A new path in Settings → Agent: ask the programs again.
    const next = `${s.claudeBin ?? ''}\n${s.codexBin ?? ''}`;
    if (next !== bins) { bins = next; harnesses.forget(); accounts.forget(); }
  });
  const agents = new AgentManager(store, agentConfig, opts.agentRunner, {
    settings: () => settings.get(),
    accounts,
  });
  // A recording never outlives the agent that started it.
  agents.setIdleHook((sessionId) => recordings.sessionEnded(sessionId));
  // Memory for agents (Settings → Memory). It never stores MobPilot's own token or the keys kept in Settings.
  let memoryOn = s0.memoryOff !== true;
  const keys: string[] = [];
  const loadKeys = async (): Promise<void> => {
    const found = await Promise.all((['clickupToken', 'jiraToken', 'groqApiKey'] as const).map((n) => settings.secret(n).catch(() => undefined)));
    keys.splice(0, keys.length, ...found.filter((k): k is string => !!k));
  };
  await loadKeys();
  settings.onChange((s) => { memoryOn = s.memoryOff !== true; void loadKeys(); });
  const memory = new MemoryService(store, join(opts.workspaceRoot, 'memory', 'memory.db'), {
    secrets: () => [opts.token, ...keys],
    enabled: () => memoryOn,
    log: (message, err) => app.log.warn({ err: err instanceof Error ? err.message : err }, message),
  }).open();
  agents.setMemory(memory);
  // Settings → Agent shows how many agents run on each account.
  accounts.setRunning(() => agents.runningByAccount());
  // Every agent goes through the orchestrator: limits, one agent per phone or portal, problems, the tree.
  const orchestrator = new Orchestrator(store, settings, bus, { now: opts.clock });
  if (opts.access) orchestrator.setOpen(opts.access.isOpen);
  orchestrator.attach(agents);
  // The tree shows each agent's account by name.
  orchestrator.setAccountNames((id) => accounts.nameNow(id));
  await Promise.all([accounts.accounts('claude'), accounts.accounts('codex')]);
  // Agents cut off when MobPilot last closed are interrupted now; a message carries each one on.
  await orchestrator.recover();
  const webhooks = new WebhookStore(join(opts.workspaceRoot, 'webhooks.json'));
  const safeFetch = makeSafeFetch();

  // `teams` needs the context itself, so it is added right after.
  const ctx = {
    engine, store, bus, live, recordings, audits, settings, runtime, appium, runs, agents, harnesses, accounts, agentDir, orchestrator, webhooks, memory,
    checkHostPath: makeHostPathCheck(opts.workspaceRoot, opts.isUserChosenPath),
    safeFetch,
    pdf: opts.pdf,
    annotator: opts.annotator,
    doctor: async () => {
      const s = await settings.get();
      return {
        claudeBin: s.claudeBin?.trim() || agentOpts?.defaultClaudeBin || 'claude',
        adbBin: sdkTool('adb'),
        emulatorBin: sdkTool('emulator'),
        androidHome: androidSdkRoot(),
        goIosBin: goIosPath(),
        wdaBundleId: s.wdaBundleId,
        nodeBin: runtime.nodeBin,
        nodeEnv: runtime.nodeEnv ?? {},
        runtimeDir: runtime.runtimeDir,
      };
    },
  } as ServerContext;
  ctx.teams = new TeamService(ctx);
  // A script run started by a regression pass's agent records its case results in that pass.
  runs.onCaseResults = (run, results) => recordScriptResults(ctx, run, results);

  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || LOCAL_ORIGIN.test(origin)),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['content-type', 'x-mobpilot-token'],
    // The window asks before each request whether it may send it; remembering the answer halves its traffic.
    maxAge: 600,
  });

  // Every API call must carry the per-launch token: the server is reachable by
  // any local process / web page, so the token is what keeps it private.
  app.addHook('onRequest', async (req, reply) => {
    if (req.method === 'OPTIONS' || req.url === '/api/v1/health') return;
    const header = req.headers['x-mobpilot-token'];
    const query = (req.query as Record<string, unknown> | undefined)?.['token'];
    if (!tokenMatches(header, opts.token) && !tokenMatches(query, opts.token)) {
      return reply.status(401).send({ error: 'missing or invalid MobPilot token' });
    }
    // Signed out or locked: nothing works, for the window and the agents alike.
    if (opts.access && !opts.access.isOpen()) return reply.status(403).send({ error: SIGNED_OUT_API_ERROR, code: 'signed_out' });
  });

  app.setErrorHandler((err, req, reply) => {
    const status = statusFor(err);
    const message = err instanceof Error ? err.message : String(err);
    const secrets = [opts.token];
    if (status >= 500) {
      const detail = { name: err instanceof Error ? err.name : 'Error', message: redactSecrets(message, secrets), stack: redactSecrets(err instanceof Error ? err.stack ?? '' : '', secrets) };
      if (opts.logDir) req.log.error({ err: detail }, 'request failed');
      else console.error('[mobpilot-api]', detail.message);
    }
    // Unexpected failures (plain 500) don't echo internals to the caller; known
    // error types (adb 502, unavailable 503, 4xx) keep their user-facing message.
    if (status === 500) {
      void reply.status(500).send({ error: 'Internal error. Details are in the MobPilot log.', requestId: req.id });
      return;
    }
    void reply.status(status).send({ ...(err instanceof HttpError ? err.data : undefined), error: redactSecrets(message, secrets) });
  });

  registerSystemRoutes(app, ctx, opts.version ?? '0.0.0');
  registerDeviceRoutes(app, ctx);
  registerIosRoutes(app, ctx);
  registerMirrorRoutes(app);
  registerProjectRoutes(app, ctx);
  registerQaRoutes(app, ctx);
  registerCaseRoutes(app, ctx);
  registerRegenerateRoutes(app, ctx);
  registerPassRoutes(app, ctx);
  registerReportRoutes(app, ctx);
  registerWebRoutes(app, ctx);
  registerAgentRoutes(app, ctx);
  registerAccountRoutes(app, ctx);
  registerOrchestratorRoutes(app, ctx);
  registerTeamRoutes(app, ctx);
  registerAuditRoutes(app, ctx);
  registerSpeechRoutes(app, speechTranscriber(localTranscriber(runtime.runtimeDir), groqTranscriber(() => ctx.settings.secret('groqApiKey'), safeFetch)));
  registerInsightRoutes(app, ctx);
  registerMemoryRoutes(app, ctx);

  // Server-wide event stream (devices, runs, bugs) for live UI updates.
  app.get('/api/v1/events', (req, reply) => {
    reply.hijack();
    const keepAlive = setInterval(() => { if (!reply.raw.writableEnded) reply.raw.write(': ping\n\n'); }, 20_000);
    reply.raw.on('close', () => clearInterval(keepAlive));
    void sendSse(reply, bus.watch());
  });

  /** Mirror overlays: agent/script actions and recording state (never sent to webhooks). */
  app.get('/api/v1/live', (req, reply) => {
    reply.hijack();
    const keepAlive = setInterval(() => { if (!reply.raw.writableEnded) reply.raw.write(': ping\n\n'); }, 20_000);
    reply.raw.on('close', () => clearInterval(keepAlive));
    void sendSse(reply, live.watch());
  });

  // Device connect/disconnect → bus (feeds webhooks + the UI).
  const ac = new AbortController();
  void (async () => {
    const watcher = new DeviceWatcher(() => engine.listDevices().catch(() => []), opts.watchIntervalMs ?? 2500);
    const it = watcher.watch();
    ac.signal.addEventListener('abort', () => { void it.return(undefined); });
    for await (const ev of it) {
      bus.publish(ev as unknown as { type: string; timestamp: string });
      if (ev.type === 'device.connected') void recordings.deviceConnected(ev.deviceId);
    }
  })();
  const stopDispatcher = new WebhookDispatcher(bus, webhooks, { fetchImpl: safeFetch }).start();

  // Before close() waits for open connections. The agents' calls and question polls and the window's live-update
  // streams do not end by themselves: with a window open MobPilot never quit, and its agents kept running.
  let closing = false;
  app.addHook('preClose', async () => {
    closing = true;
    agents.stopAll();
    await accounts.close();
    closeSseStreams(app.server);
  });
  // close() ends only the connections idle when it starts: a request still being answered (a cancelled question
  // poll) left its keep-alive connection open for 72 s. While closing, each answer closes its connection.
  app.addHook('onSend', async (_req, reply, payload) => {
    if (closing) reply.header('connection', 'close');
    return payload;
  });
  app.addHook('onClose', async () => {
    ac.abort();
    orchestrator.close();
    stopDispatcher();
    // Before the phones and browsers are let go: a recording still on is saved first.
    await recordings.closeAll();
    engine.ios?.stopAll();
    appium.stop();
    await engine.releaseAllAgentDevice().catch(() => undefined);
    await closeAllLiveBrowsers();
    await memory.close();
  });

  const suspend = async (): Promise<void> => {
    await agents.stopEvery();
    runs.cancelAll();
    await recordings.saveAll('signed_out');
    closeSseStreams(app.server);
  };
  const activity = () => ({ agents: agents.liveCount, runs: runs.runningCount, recordings: recordings.activeCount });
  const busy = (): boolean => { const a = activity(); return a.agents + a.runs + a.recordings > 0; };

  return { app, ctx, suspend, busy, activity };
}

/** Builds the server and binds it to 127.0.0.1:<port> (0 = random free port). */
export async function startServer(opts: Omit<ServerOptions, 'apiBaseUrl'> & { port: number }): Promise<MobPilotServer & { url: string }> {
  // The MCP server needs the final URL; with port 0 we only know it after listen.
  let base = `http://127.0.0.1:${opts.port}`;
  const srv = await createServer({ ...opts, get apiBaseUrl() { return base; } } as ServerOptions);
  await srv.app.listen({ host: '127.0.0.1', port: opts.port });
  const addr = srv.app.server.address();
  if (addr && typeof addr === 'object') base = `http://127.0.0.1:${addr.port}`;
  return { ...srv, url: base };
}
