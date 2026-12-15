import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { analyseLayout, type ActionEvent, type InputCommand, type KeyCode, type LogFilter, type LogLevel, type UiNode } from '@mobpilot/shared';
import type { FastifyRequest } from 'fastify';
import { compactTree, findMatches, fromWdioSelector, inspectNode, layoutFromTree, nodeAtPath, nodeAtPoint } from '@mobpilot/core-engine';
import { layoutText, newFindings } from '../services/layout-review';
import type { ServerContext } from '../context';
import { sendSse } from '../sse';
import { HttpError, parse } from '../util';

const KEYS = ['HOME', 'BACK', 'MENU', 'POWER', 'VOLUME_UP', 'VOLUME_DOWN', 'ENTER', 'APP_SWITCH', 'DEL', 'TAB'] as const;

const Input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('tap'), x: z.number(), y: z.number() }),
  z.object({
    action: z.literal('swipe'),
    from: z.object({ x: z.number(), y: z.number() }),
    to: z.object({ x: z.number(), y: z.number() }),
    durationMs: z.number().int().min(50).max(5000).optional(),
  }),
  z.object({ action: z.literal('text'), text: z.string().max(2000) }),
  z.object({ action: z.literal('key'), key: z.enum(KEYS) }),
]);

const LOG_LEVELS = ['V', 'D', 'I', 'W', 'E', 'F'] as const;

function logFilter(q: Record<string, string | undefined>): LogFilter {
  const f: LogFilter = {};
  if (q['level'] && (LOG_LEVELS as readonly string[]).includes(q['level'])) f.level = q['level'] as LogLevel;
  if (q['tag']) f.tag = q['tag'];
  if (q['message']) f.message = q['message'];
  if (q['process'] && !Number.isNaN(Number(q['process']))) f.process = Number(q['process']);
  return f;
}

/** Who issued a request: the MCP server marks agent calls with a header. */
export function actionSource(req: FastifyRequest): ActionEvent['source'] {
  return req.headers['x-mobpilot-source'] === 'agent' ? 'agent' : 'user';
}

/** The agent session that made a call (the MCP server's label; unset for the user). */
const sessionOf = (req: FastifyRequest): string | undefined => {
  const v = req.headers['x-mobpilot-session'];
  return typeof v === 'string' && v ? v.slice(0, 80) : undefined;
};
/** A phone screen by its activity; apps that draw everything in one activity share a name. */
const screenName = (a: { packageName: string; activity?: string } | null): string => a?.activity?.split('.').pop() ?? a?.packageName ?? 'this screen';

const quote = (s: string, n = 40): string => `“${s.length > n ? `${s.slice(0, n)}…` : s}”`;
const nodeLabel = (n: UiNode): string => n.text || n.contentDesc || n.resourceId?.split('/').pop() || n.className.split('.').pop()?.replace(/^XCUIElementType/, '') || 'element';

/** Last UI dump per device so node clicks in the inspector don't re-dump. */
const treeCache = new Map<string, { tree: UiNode; at: number }>();
/**
 * The tree the agent last read with get_ui_tree, kept apart from the Inspector's reads: a ref the agent gives
 * is looked up in the tree it was shown, never in one the user's Inspector fetched since.
 */
const agentTree = new Map<string, { tree: UiNode; at: number }>();
/** When something last acted on each device's screen; a ref from a tree read before that is refused. */
const lastInputAt = new Map<string, number>();

const REF = /^@?(e\d{1,6})$/;

/** The node a ref names in the agent's last tree, or an HTTP error saying how to get a fresh one. */
export function resolveRef(deviceId: string, ref: string): UiNode {
  const m = REF.exec(ref.trim());
  if (!m) throw new HttpError(400, `"${ref}" is not a ref. Use the ref=eN value from get_ui_tree, e.g. "e12".`);
  const read = agentTree.get(deviceId);
  if (!read) throw new HttpError(409, 'No screen read yet: call get_ui_tree, then use a ref from it.');
  if ((lastInputAt.get(deviceId) ?? 0) >= read.at) {
    throw new HttpError(409, 'The screen may have changed since get_ui_tree (an action ran after it). Call get_ui_tree again and use the new ref.');
  }
  let found: UiNode | undefined;
  const visit = (n: UiNode): void => { if (found) return; if (n.ref === m[1]) found = n; else n.children.forEach(visit); };
  visit(read.tree);
  if (!found) throw new HttpError(404, `No element has ref=${m[1]} in the last get_ui_tree. Call get_ui_tree again.`);
  return found;
}

export function registerDeviceRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { engine } = ctx;

  async function freshTree(id: string): Promise<UiNode> {
    const tree = await engine.uiTree(id);
    treeCache.set(id, { tree, at: Date.now() });
    return tree;
  }
  async function cachedTree(id: string): Promise<UiNode> {
    const c = treeCache.get(id);
    return c && Date.now() - c.at < 60_000 ? c.tree : freshTree(id);
  }
  const acted = (id: string): void => { lastInputAt.set(id, Date.now()); };
  /** The element a request names by ref or selector (+ index) and, for a selector, how many matched; undefined for a point. */
  async function targetNode(id: string, b: { ref?: string; selector?: string; index?: number }): Promise<{ node: UiNode; matches?: number } | undefined> {
    if (b.ref) return { node: resolveRef(id, b.ref) };
    if (!b.selector) return undefined;
    const parsed = fromWdioSelector(b.selector);
    if (!parsed) throw new HttpError(400, 'Unsupported selector');
    const hits = (findMatches(await freshTree(id), parsed.strategy, parsed.value) ?? []).map((h) => h.node);
    const n = hits[b.index ?? 0];
    if (!n) throw new HttpError(404, `No element matches ${b.selector} on the current screen`);
    return { node: n, matches: hits.length };
  }

  const announce = (e: Omit<ActionEvent, 'type' | 'timestamp'>): void => {
    ctx.live.publish({ type: 'device.action', timestamp: new Date().toISOString(), ...e });
  };

  async function dispatch(id: string, cmd: InputCommand): Promise<void> {
    switch (cmd.action) {
      case 'tap': return engine.tap(id, Math.round(cmd.x), Math.round(cmd.y));
      case 'swipe': return engine.swipe(id, cmd.from, cmd.to, cmd.durationMs);
      case 'text': return engine.inputText(id, cmd.text);
      case 'key': return engine.pressKey(id, cmd.key as KeyCode);
    }
  }

  app.get('/api/v1/devices', () => engine.listDevices());
  // ?screen=1: an iPhone starts WebDriverAgent to report its screen size (the agent's swipe needs it).
  app.get<{ Params: { id: string }; Querystring: { screen?: string } }>('/api/v1/devices/:id', (req) => engine.getDevice(req.params.id, { screen: req.query.screen === '1' }));

  /** The Studio mirror's frames: the fastest capture (evidence screenshots below wait for the screen to settle). */
  app.get<{ Params: { id: string } }>('/api/v1/devices/:id/screenshot', async (req, reply) => {
    const png = await engine.mirrorFrame(req.params.id);
    return reply.header('cache-control', 'no-store').type('image/png').send(png);
  });

  /** Captures a screenshot into the project's artifact store (MCP `screenshot`). */
  app.post<{ Params: { id: string } }>('/api/v1/devices/:id/screenshot', async (req) => {
    const { projectId, label } = parse(z.object({ projectId: z.string(), label: z.string().max(200).optional() }), req.body);
    const png = await engine.screenshot(req.params.id);
    const artifact = await ctx.store.saveArtifact(projectId, 'screenshot', png, { ext: 'png', mime: 'image/png', label });
    return { artifact, base64: png.toString('base64') };
  });

  // ─── Inspector ────────────────────────────────────────────────────────────
  app.get<{ Params: { id: string }; Querystring: { format?: string } }>('/api/v1/devices/:id/ui-tree', async (req) => {
    const readStarted = Date.now();
    const tree = await freshTree(req.params.id);
    if (req.query.format === 'compact') {
      // The agent's read: refs it uses later are looked up in exactly this tree. An action that ran while it was
      // being read (or after) makes its refs stale, so the read's start time is kept.
      agentTree.set(req.params.id, { tree, at: readStarted });
      const [activity, driver] = await Promise.all([
        engine.currentActivity(req.params.id).catch(() => null),
        engine.driverFor(req.params.id).catch(() => null),
      ]);
      // An agent is told when something about this screen's layout is worth a look, once per screen.
      const boxes = layoutFromTree(tree);
      const layout = boxes ? newFindings(sessionOf(req), screenName(activity), analyseLayout(boxes)) : 0;
      const head = activity ? `Foreground: ${activity.packageName}${activity.activity ? `/${activity.activity}` : ''}\n` : '';
      const via = driver?.driver === 'adb' && driver.reason ? `Driver: adb (${driver.reason})\n` : '';
      return { text: head + via + compactTree(tree), ...(layout ? { layout } : {}) };
    }
    return tree;
  });

  /**
   * The layout review of the screen: gaps, alignment, white space and overlap worth a look. It reads the screen
   * again, but leaves the agent's last get_ui_tree as it is: the refs it holds keep working.
   */
  app.get<{ Params: { id: string } }>('/api/v1/devices/:id/layout', async (req) => {
    const [tree, activity] = await Promise.all([engine.uiTree(req.params.id), engine.currentActivity(req.params.id).catch(() => null)]);
    const boxes = layoutFromTree(tree);
    const findings = boxes ? analyseLayout(boxes) : [];
    return { findings, text: layoutText(sessionOf(req), screenName(activity), findings, { textMeasured: false, seesWhole: !!boxes }) };
  });

  app.post<{ Params: { id: string } }>('/api/v1/devices/:id/inspect', async (req) => {
    const b = parse(z.object({ path: z.string().optional(), x: z.number().optional(), y: z.number().optional(), refresh: z.boolean().optional() }), req.body);
    const tree = b.refresh ? await freshTree(req.params.id) : await cachedTree(req.params.id);
    let hit: { node: UiNode; path: string } | undefined;
    if (b.path) { const n = nodeAtPath(tree, b.path); if (n) hit = { node: n, path: b.path }; }
    else if (b.x !== undefined && b.y !== undefined) hit = nodeAtPoint(tree, b.x, b.y);
    if (!hit) throw new HttpError(404, 'No element at that position');
    return inspectNode(tree, hit.node, hit.path);
  });

  app.post<{ Params: { id: string } }>('/api/v1/devices/:id/check-locator', async (req) => {
    const { selector } = parse(z.object({ selector: z.string().min(1).max(2000) }), req.body);
    const parsed = fromWdioSelector(selector);
    if (!parsed) throw new HttpError(400, 'Use a WebdriverIO selector: ~accessibilityId, id=…, android=new UiSelector()… (Android), -ios predicate string:… or -ios class chain:… (iPhone), or //xpath');
    const tree = await freshTree(req.params.id);
    const found = findMatches(tree, parsed.strategy, parsed.value);
    const matches = found?.length ?? null;
    const sample = (found ?? []).slice(0, 5).map(({ node: n, path }) => ({ path, text: n.text || n.contentDesc || n.resourceId, bounds: n.bounds }));
    return {
      ...parsed,
      matches,
      supported: matches !== null,
      verdict: matches === null ? 'unsupported syntax for offline check — verify with run_script'
        : matches === 1 ? 'unique ✓' : matches === 0 ? 'no match on the current screen' : `ambiguous (${matches} matches)`,
      sample,
    };
  });

  /** Taps an element named by a ref from get_ui_tree or by a WebdriverIO selector: the centre of its bounds. */
  app.post<{ Params: { id: string } }>('/api/v1/devices/:id/tap-element', async (req) => {
    const b = parse(z.object({ selector: z.string().min(1).optional(), ref: z.string().min(1).max(20).optional(), index: z.number().int().min(0).optional() })
      .refine((v) => !!v.selector !== !!v.ref, 'Give either a ref or a selector.'), req.body);
    const { node: n, matches } = (await targetNode(req.params.id, b))!;
    const x = Math.round(n.bounds.x + n.bounds.width / 2);
    const y = Math.round(n.bounds.y + n.bounds.height / 2);
    acted(req.params.id);
    await engine.tap(req.params.id, x, y);
    announce({ target: req.params.id, action: 'tap', x, y, bounds: n.bounds, label: `Tap ${quote(nodeLabel(n))}`, source: actionSource(req) });
    return { tapped: { x, y }, ...(b.ref ? { element: nodeLabel(n) } : { matches }) };
  });

  /**
   * Press and hold an element (or a point). The screen is captured *while still held*,
   * so pressed-state problems (stray shadows, ripples, wrong colours, context menus)
   * show up in the screenshot.
   */
  app.post<{ Params: { id: string } }>('/api/v1/devices/:id/long-press', async (req) => {
    const b = parse(z.object({
      selector: z.string().min(1).optional(), ref: z.string().min(1).max(20).optional(), index: z.number().int().min(0).optional(),
      x: z.number().optional(), y: z.number().optional(),
      durationMs: z.number().int().min(300).max(10_000).default(2000),
      projectId: z.string().optional(), label: z.string().max(200).optional(),
    }), req.body);
    let x: number; let y: number; let what = 'point';
    let bounds: UiNode['bounds'] | undefined;
    const hit = await targetNode(req.params.id, b);
    if (hit) {
      const n = hit.node;
      x = Math.round(n.bounds.x + n.bounds.width / 2); y = Math.round(n.bounds.y + n.bounds.height / 2);
      bounds = n.bounds; what = nodeLabel(n);
    } else if (b.x !== undefined && b.y !== undefined) {
      x = Math.round(b.x); y = Math.round(b.y);
    } else throw new HttpError(400, 'Give a ref, a selector, or x and y.');
    acted(req.params.id);
    announce({ target: req.params.id, action: 'press', x, y, bounds, label: `Long press ${quote(what)}`, source: actionSource(req) });
    const press = engine.longPress(req.params.id, x, y, b.durationMs);
    // Capture mid-hold: late enough for pressed-state effects to appear, early enough to finish before release.
    await new Promise((r) => setTimeout(r, Math.max(250, Math.min(b.durationMs - 250, Math.round(b.durationMs * 0.6)))));
    const png = await engine.screenshot(req.params.id).catch(() => undefined);
    await press;
    const artifact = png && b.projectId
      ? await ctx.store.saveArtifact(b.projectId, 'screenshot', png, { ext: 'png', mime: 'image/png', label: b.label ?? `While holding ${what}` })
      : undefined;
    return { pressed: { x, y }, durationMs: b.durationMs, artifact, base64: png?.toString('base64') };
  });

  // ─── App permissions (allow / deny testing) ───────────────────────────────
  app.get<{ Params: { id: string; pkg: string } }>('/api/v1/devices/:id/apps/:pkg/permissions', (req) => engine.permissions(req.params.id, req.params.pkg));
  app.post<{ Params: { id: string; pkg: string } }>('/api/v1/devices/:id/apps/:pkg/permissions', async (req) => {
    const { permission, grant } = parse(z.object({ permission: z.string().min(3).max(200), grant: z.boolean() }), req.body);
    acted(req.params.id); // revoking stops the app
    await engine.setPermission(req.params.id, req.params.pkg, permission, grant);
    const now = (await engine.permissions(req.params.id, req.params.pkg)).find((p) => p.name === permission);
    return { permission, granted: now?.granted ?? grant, runtime: now?.runtime ?? true };
  });

  app.post<{ Params: { id: string } }>('/api/v1/devices/:id/input', async (req) => {
    const cmd = parse(Input, req.body) as InputCommand;
    acted(req.params.id);
    await dispatch(req.params.id, cmd);
    const source = actionSource(req);
    const target = req.params.id;
    if (cmd.action === 'tap') announce({ target, action: 'tap', x: cmd.x, y: cmd.y, label: `Tap ${Math.round(cmd.x)}, ${Math.round(cmd.y)}`, source });
    else if (cmd.action === 'swipe') announce({ target, action: 'swipe', x: cmd.from.x, y: cmd.from.y, to: cmd.to, label: 'Swipe', source });
    else if (cmd.action === 'text') announce({ target, action: 'type', label: `Type ${quote(cmd.text)}`, source });
    else announce({ target, action: 'key', label: `Press ${cmd.key}`, source });
    return { ok: true };
  });

  // ─── Screen recording (bug evidence) ──────────────────────────────────────
  app.get<{ Params: { id: string } }>('/api/v1/devices/:id/recording', (req) => ctx.recordings.state({ kind: 'device', id: req.params.id }));
  app.post<{ Params: { id: string } }>('/api/v1/devices/:id/recording', async (req) => {
    const { projectId, label } = parse(z.object({ projectId: z.string(), label: z.string().max(200).optional() }), req.body);
    return ctx.recordings.start({ kind: 'device', id: req.params.id }, projectId, label, sessionOf(req));
  });
  app.delete<{ Params: { id: string } }>('/api/v1/devices/:id/recording', (req) => ctx.recordings.stop({ kind: 'device', id: req.params.id }, sessionOf(req)));

  // ─── Apps ─────────────────────────────────────────────────────────────────
  app.get<{ Params: { id: string } }>('/api/v1/devices/:id/apps', (req) => engine.listApps(req.params.id));
  /** Installs an app file: an .apk on Android, an .ipa (signed for that iPhone) on an iPhone. */
  app.post<{ Params: { id: string } }>('/api/v1/devices/:id/apps', async (req) => {
    const b = parse(z.object({ apkPath: z.string().min(1).optional(), path: z.string().min(1).optional() }), req.body);
    const file = b.path ?? b.apkPath;
    if (!file) throw new HttpError(400, 'Give the path of the app file to install.');
    await engine.installApp(req.params.id, ctx.checkHostPath(file, engine.isIos(req.params.id) ? 'ipa' : 'apk'));
    return { ok: true };
  });
  app.post<{ Params: { id: string; pkg: string } }>('/api/v1/devices/:id/apps/:pkg/launch', async (req) => {
    acted(req.params.id);
    await engine.launchApp(req.params.id, req.params.pkg);
    return { ok: true };
  });
  app.post<{ Params: { id: string; pkg: string } }>('/api/v1/devices/:id/apps/:pkg/stop', async (req) => {
    acted(req.params.id);
    await engine.killApp(req.params.id, req.params.pkg);
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>('/api/v1/devices/:id/activity', async (req) => engine.currentActivity(req.params.id));

  // ─── iPhone system pop-ups (permission requests, alerts) ──────────────────
  // iOS draws these outside the app; WebDriverAgent reads and answers them directly.
  app.get<{ Params: { id: string } }>('/api/v1/devices/:id/alert', async (req) => ({ alert: await engine.alert(req.params.id) }));
  app.post<{ Params: { id: string } }>('/api/v1/devices/:id/alert', async (req) => {
    const { accept, button } = parse(z.object({ accept: z.boolean(), button: z.string().min(1).max(200).optional() }), req.body);
    const alert = await engine.alert(req.params.id);
    if (!alert) throw new HttpError(404, 'There is no pop-up on the iPhone screen.');
    if (button && alert.buttons.length && !alert.buttons.includes(button)) {
      throw new HttpError(400, `The pop-up has no ${quote(button)} button. Its buttons: ${alert.buttons.map((x) => quote(x)).join(', ')}.`);
    }
    acted(req.params.id);
    await engine.answerAlert(req.params.id, accept, button);
    announce({ target: req.params.id, action: 'tap', label: `Pop-up: ${button ? quote(button) : accept ? 'accept' : 'dismiss'}`, source: actionSource(req) });
    return { answered: button ?? (accept ? 'accept' : 'dismiss'), alert };
  });

  // ─── Logs & metrics ───────────────────────────────────────────────────────
  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>('/api/v1/devices/:id/logs/recent', async (req) =>
    engine.recentLogs(req.params.id, Math.min(Number(req.query['lines'] ?? 300) || 300, 2000), logFilter(req.query)));

  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>('/api/v1/devices/:id/logs', (req, reply) => {
    reply.hijack();
    void sendSse(reply, engine.streamLogcat(req.params.id, logFilter(req.query)));
  });

  /**
   * measure_performance on a phone: frame health and memory of an app (default: the one in the foreground),
   * plus device CPU and battery. Missing metrics are named with the reason, never reported as 0.
   */
  app.get<{ Params: { id: string }; Querystring: { package?: string } }>('/api/v1/devices/:id/performance', async (req) => {
    const pkg = req.query.package || (await engine.currentActivity(req.params.id).catch(() => null))?.packageName;
    if (!pkg) throw new HttpError(400, 'No app is in the foreground: launch the app (or give its package) first.');
    return engine.performance(req.params.id, pkg);
  });

  app.get<{ Params: { id: string }; Querystring: { package?: string } }>('/api/v1/devices/:id/metrics', (req, reply) => {
    reply.hijack();
    void sendSse(reply, engine.streamMetrics(req.params.id, req.query.package, 2000));
  });

  // ─── Emulators ────────────────────────────────────────────────────────────
  app.get('/api/v1/emulators', () => engine.listAvds());
  app.post('/api/v1/emulators', async (req) => {
    const { name } = parse(z.object({ name: z.string().regex(/^[\w.-]+$/) }), req.body);
    engine.startEmulator(name);
    return { starting: name };
  });
  app.delete<{ Params: { id: string } }>('/api/v1/emulators/:id', async (req) => {
    await engine.stopEmulator(req.params.id);
    return { stopped: true };
  });
}
