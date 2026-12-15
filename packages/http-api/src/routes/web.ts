import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { analyseLayout, ownerTab, projectWebTabs, type Project, type WebTab } from '@mobpilot/shared';
import { closeLiveBrowser, liveBrowser, liveBrowsers, type LiveBrowser } from '@mobpilot/web-runner';
import type { ServerContext } from '../context';
import { HttpError, parse } from '../util';
import { actionSource } from './devices';
import { checkNavigationUrl } from '../security/url-policy';
import { layoutText, newFindings } from '../services/layout-review';
import { assertMayDrive, callerOf, currentPortalKey, forgetPortals, needTab, notePortal, openPortal, resolvePortal, type Caller } from '../services/web-portals';

const Target = z.object({
  ref: z.string().max(20).optional(),
  role: z.string().optional(), name: z.string().optional(), label: z.string().optional(), placeholder: z.string().optional(),
  text: z.string().optional(), testId: z.string().optional(), css: z.string().optional(), exact: z.boolean().optional(), nth: z.number().int().min(0).optional(),
});

/** `?tab=`: the project tab a request is about (key or name), if it names one. */
function tabParam(req: { query: unknown }): string | undefined {
  const t = (req.query as { tab?: unknown } | undefined)?.tab;
  return typeof t === 'string' && t.trim() ? t.trim().slice(0, 80) : undefined;
}

/** Which project tab a page belongs to (kept here too for the routes' tests). */
export { ownerTab };

/**
 * The live headless browsers behind the Studio mirror and the agent's web tools: one per project portal (web
 * app, admin panel…), each with its own sign-in, so agents can test two portals of a project at once.
 */
export function registerWebRoutes(app: FastifyInstance, ctx: ServerContext): void {
  type Req = FastifyRequest<{ Params: { pid: string } }>;

  /**
   * The browser a request is about: the portal it names (`?tab=`), else the caller's own or last portal, else
   * the one used last in the project. With `drive`, an agent that may not drive that portal is refused.
   */
  const browser = async (req: Req, opts: { tab?: string; drive?: boolean } = {}): Promise<{ b: LiveBrowser; tab: WebTab | undefined; project: Project; caller: Caller }> => {
    const project = await ctx.store.getProject(req.params.pid);
    const caller = await callerOf(ctx, req, project.id);
    const tab = resolvePortal(project, opts.tab ?? tabParam(req), caller);
    if (opts.drive) await assertMayDrive(ctx, caller, project, tab);
    const b = await openPortal(project, tab);
    notePortal(project.id, tab?.key, caller.sessionId);
    return { b, tab, project, caller };
  };

  /** Every portal and its browser: which are open and which one the Studio shows. */
  const state = async (projectId: string, viewing?: string) => {
    const project = await ctx.store.getProject(projectId).catch(() => null);
    const running = new Map(liveBrowsers(projectId).filter((x) => x.browser.isRunning()).map((x) => [x.portal, x.browser]));
    const tabs = project ? projectWebTabs(project) : [];
    const active = viewing ?? currentPortalKey(projectId) ?? tabs[0]?.key;
    const b = liveBrowser(projectId, active);
    return {
      running: running.size > 0, url: b.url(), title: await b.title().catch(() => ''), viewport: b.viewport, ...b.driver(),
      tabs: tabs.map((t) => ({ ...t, open: running.has(t.key), active: t.key === active })),
      activeTab: active,
    };
  };

  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid', async (req) => state(req.params.pid, tabParam(req)));

  /** The Studio shows this portal: it opens its browser the first time. No agent is moved. */
  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/tab', async (req) => {
    const { tab } = parse(z.object({ tab: z.string().min(1).max(80) }), req.body);
    const { tab: t } = await browser(req, { tab });
    return state(req.params.pid, t?.key);
  });

  /** Mirror frames: the portal named, else the one used last. A running browser answers without a project read. */
  app.get<{ Params: { pid: string }; Querystring: { format?: string; tab?: string } }>('/api/v1/web/:pid/screenshot', async (req, reply) => {
    const key = tabParam(req) ?? currentPortalKey(req.params.pid);
    const ready = key ? liveBrowser(req.params.pid, key) : undefined;
    const b = ready?.isRunning() && ready.activeTabKey() ? ready : (await browser(req)).b;
    const fmt = req.query.format === 'png' ? 'png' : 'jpeg';
    return reply.header('cache-control', 'no-store').type(fmt === 'png' ? 'image/png' : 'image/jpeg').send(await b.screenshot(fmt));
  });

  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/screenshot', async (req) => {
    const { label } = parse(z.object({ label: z.string().max(200).optional() }), req.body);
    const png = await (await browser(req)).b.screenshot('png');
    const artifact = await ctx.store.saveArtifact(req.params.pid, 'screenshot', png, { ext: 'png', mime: 'image/png', label });
    return { artifact, base64: png.toString('base64') };
  });

  /** Product insights: the "now" picture of one page component, with its text, links, images, fonts and colours. */
  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/component', async (req) => {
    const b = parse(z.object({ target: Target, width: z.number().int().min(320).max(1920).optional(), label: z.string().max(160).optional() }), req.body);
    const { png, facts } = await (await browser(req)).b.captureComponent(b.target, { width: b.width });
    const label = `Now${b.label ? `: ${b.label}` : ''}${b.width ? ` (${b.width}px wide)` : ''}`;
    const artifact = await ctx.store.saveArtifact(req.params.pid, 'screenshot', png, { ext: 'png', mime: 'image/png', label });
    return { artifact, base64: png.toString('base64'), facts };
  });

  /**
   * Product insights: a picture of a suggested change. The edits are applied in this browser only and the
   * page is reloaded right after, so the site and its data are never changed.
   */
  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/preview', async (req) => {
    const b = parse(z.object({
      css: z.string().max(20_000).optional(),
      edits: z.array(z.object({
        selector: z.string().min(1).max(300),
        text: z.string().max(2000).optional(),
        html: z.string().max(10_000).optional(),
        position: z.enum(['replace', 'before', 'after', 'inside-start', 'inside-end']).optional(),
      })).max(20).optional(),
      scrollTo: z.string().max(300).optional(),
      label: z.string().max(160).optional(),
    }), req.body);
    if (!b.css && !b.edits?.length) throw new HttpError(400, 'Give css or edits to preview');
    const { png, unmatched } = await (await browser(req)).b.previewChange(b);
    const label = `Proposed concept — not implemented${b.label ? `: ${b.label}` : ''}`;
    const artifact = await ctx.store.saveArtifact(req.params.pid, 'screenshot', png, { ext: 'png', mime: 'image/png', label });
    return { artifact, base64: png.toString('base64'), unmatched };
  });

  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/goto', async (req) => {
    const { url } = parse(z.object({ url: z.string().min(1) }), req.body);
    const project = await ctx.store.getProject(req.params.pid);
    const caller = await callerOf(ctx, req, project.id);
    const tabs = projectWebTabs(project);
    const asked = tabParam(req) ? needTab(project, tabParam(req)!) : undefined;
    const from = asked ?? resolvePortal(project, undefined, caller);
    // A relative path belongs to the portal it is opened in.
    const base = from?.url ?? project.startUrl;
    const absolute = /^[a-z][a-z0-9+.-]*:/i.test(url) || !base ? url : new URL(url, base).toString();
    const safe = checkNavigationUrl(absolute, tabs.map((t) => t.url));
    // A page of another project URL opens in that portal's own browser, so this portal keeps its page.
    const tab = asked ?? ownerTab(safe, tabs, from?.key) ?? from;
    await assertMayDrive(ctx, caller, project, tab);
    const b = liveBrowser(project.id, tab?.key);
    // Not open yet: open it straight at the page, not at its start and then again.
    if (!b.isRunning() || !b.activeTabKey()) await b.ensure(safe, tab?.key);
    else if (b.url() !== safe) await b.goto(safe);
    notePortal(project.id, tab?.key, caller.sessionId);
    return state(req.params.pid, tab?.key);
  });

  app.post<{ Params: { pid: string; action: string } }>('/api/v1/web/:pid/nav/:action', async (req) => {
    const { action } = parse(z.object({ action: z.enum(['back', 'forward', 'reload']) }), req.params);
    const { b, tab } = await browser(req as unknown as Req, { drive: true });
    await b.nav(action);
    return state(req.params.pid, tab?.key);
  });

  /** The user's own input in the mirror (the agent acts through /act). */
  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/input', async (req) => {
    const b = parse(z.discriminatedUnion('action', [
      z.object({ action: z.literal('click'), x: z.number(), y: z.number() }),
      z.object({ action: z.literal('scroll'), dy: z.number() }),
      z.object({ action: z.literal('type'), text: z.string().max(5000) }),
      z.object({ action: z.literal('press'), key: z.string().max(40) }),
    ]), req.body);
    const { b: page } = await browser(req);
    if (b.action === 'click') await page.click(b.x, b.y);
    else if (b.action === 'scroll') await page.scroll(b.dy);
    else if (b.action === 'type') await page.type(b.text);
    else await page.press(b.key);
    return { ok: true };
  });

  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/act', async (req) => {
    const b = parse(z.object({
      target: Target,
      action: z.enum(['click', 'fill', 'press', 'check', 'uncheck', 'select', 'hover', 'text']),
      value: z.string().max(5000).optional(),
    }), req.body);
    const { b: page, tab } = await browser(req, { drive: b.action !== 'text' });
    const bounds = b.action === 'text' ? null : await page.boundingBox(b.target).catch(() => null);
    const result = await page.act(b.target, { type: b.action, value: b.value });
    if (b.action !== 'text') {
      const t = b.target;
      const what = t.name ?? t.label ?? t.placeholder ?? t.text ?? t.testId ?? t.css ?? t.role ?? (t.ref ? `ref ${t.ref.replace(/^@/, '')}` : 'element');
      const verb = { click: 'Click', fill: 'Fill', press: 'Press', check: 'Check', uncheck: 'Uncheck', select: 'Select', hover: 'Hover' }[b.action];
      ctx.live.publish({
        type: 'web.action', timestamp: new Date().toISOString(), target: req.params.pid, source: actionSource(req),
        action: b.action === 'uncheck' ? 'check' : b.action, ...(bounds ? { bounds, x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 } : {}),
        label: `${verb} “${what.slice(0, 40)}”${b.action === 'fill' && b.value ? ` ← “${b.value.slice(0, 30)}”` : ''}`,
        ...(tab ? { tab: tab.key } : {}),
      });
    }
    return { result, ...(await state(req.params.pid, tab?.key)) };
  });

  /** Which page a layout finding was on, without its query (the same list, another filter). */
  const pageOf = (url: string): string => { try { const u = new URL(url); return u.pathname === '/' ? u.host : u.pathname; } catch { return url; } };

  /** The layout review of the page: gaps, alignment, white space, overlap and cut-off text worth a look. */
  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid/layout', async (req) => {
    const { b, caller } = await browser(req);
    const screen = await b.layout();
    const findings = analyseLayout(screen);
    return { findings, text: layoutText(caller.sessionId, pageOf(b.url()), findings, { textMeasured: true, seesWhole: true, height: screen.height }) };
  });

  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid/snapshot', async (req) => {
    const { b, tab, project, caller } = await browser(req);
    const snapshot = await b.ariaSnapshot();
    // An agent is told when something about this page's layout is worth a look, once per page.
    const layout = caller.sessionId ? await b.layout().then((s) => newFindings(caller.sessionId, pageOf(b.url()), analyseLayout(s))).catch(() => 0) : 0;
    // Which portal this is, and the others: the agent names a portal by its key.
    const others = projectWebTabs(project).filter((t) => t.key !== tab?.key).map((t) => t.key);
    return { url: b.url(), title: await b.title(), snapshot, ...(layout ? { layout } : {}), ...b.driver(), ...(tab ? { tab: { key: tab.key, name: tab.name }, otherTabs: others } : {}) };
  });

  /** Web Vitals of the current page and the requests since the last reading (measure_performance). */
  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid/performance', async (req) => (await browser(req, { drive: true })).b.performance());

  /** The console and failed requests of one portal: the one named, else the caller's. */
  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid/console', async (req) => {
    const project = await ctx.store.getProject(req.params.pid);
    const tab = resolvePortal(project, tabParam(req), await callerOf(ctx, req, project.id));
    return liveBrowser(project.id, tab?.key).console(200, tab?.key);
  });

  /** A recording per portal: `?tab=` names it, else the caller's portal. */
  const recordingTarget = async (req: Req) => {
    const project = await ctx.store.getProject(req.params.pid);
    const caller = await callerOf(ctx, req, project.id);
    const tab = resolvePortal(project, tabParam(req), caller);
    return { target: { kind: 'web' as const, id: req.params.pid, ...(tab ? { portal: tab.key } : {}) }, tab, project, caller };
  };
  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid/recording', async (req) => ctx.recordings.state((await recordingTarget(req)).target));
  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/recording', async (req) => {
    const { label } = parse(z.object({ label: z.string().max(200).optional() }), req.body ?? {});
    const { target, tab, project, caller } = await recordingTarget(req);
    await assertMayDrive(ctx, caller, project, tab);
    await openPortal(project, tab);
    return ctx.recordings.start(target, req.params.pid, label, caller.sessionId);
  });
  app.delete<{ Params: { pid: string } }>('/api/v1/web/:pid/recording', async (req) => {
    const { target, caller } = await recordingTarget(req);
    // Without a portal named, the project's only running recording is the one meant, whichever portal it is on.
    const running = ctx.recordings.activeWeb(req.params.pid);
    const only = !tabParam(req) && running.length === 1 ? running[0]! : undefined;
    return ctx.recordings.stop(only ?? target, caller.sessionId);
  });

  /** Closes the project's browsers: every portal, or only the one `?tab=` names. */
  app.delete<{ Params: { pid: string } }>('/api/v1/web/:pid', async (req) => {
    const tab = tabParam(req);
    if (tab) await closeLiveBrowser(req.params.pid, needTab(await ctx.store.getProject(req.params.pid), tab).key);
    else { await closeLiveBrowser(req.params.pid); forgetPortals(req.params.pid); }
    return { closed: true };
  });
}
