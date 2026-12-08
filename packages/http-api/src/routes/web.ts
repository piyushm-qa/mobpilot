import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { projectUrls } from '@mobpilot/shared';
import { closeLiveBrowser, liveBrowser } from '@mobpilot/web-runner';
import type { ServerContext } from '../context';
import { HttpError, parse } from '../util';
import { actionSource } from './devices';
import { checkNavigationUrl } from '../security/url-policy';

const Target = z.object({
  ref: z.string().max(20).optional(),
  role: z.string().optional(), name: z.string().optional(), label: z.string().optional(), placeholder: z.string().optional(),
  text: z.string().optional(), testId: z.string().optional(), css: z.string().optional(), exact: z.boolean().optional(), nth: z.number().int().min(0).optional(),
});

/** Live headless browser per Web project — drives the Studio mirror and the agent's web tools. */
export function registerWebRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const browser = async (projectId: string) => {
    const b = liveBrowser(projectId);
    if (!b.isRunning()) await b.ensure((await ctx.store.getProject(projectId)).startUrl);
    return b;
  };
  const state = async (projectId: string) => {
    const b = liveBrowser(projectId);
    return { running: b.isRunning(), url: b.url(), title: await b.title().catch(() => ''), viewport: b.viewport, ...b.driver() };
  };

  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid', async (req) => state(req.params.pid));

  app.get<{ Params: { pid: string }; Querystring: { format?: string } }>('/api/v1/web/:pid/screenshot', async (req, reply) => {
    const b = await browser(req.params.pid);
    const fmt = req.query.format === 'png' ? 'png' : 'jpeg';
    return reply.header('cache-control', 'no-store').type(fmt === 'png' ? 'image/png' : 'image/jpeg').send(await b.screenshot(fmt));
  });

  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/screenshot', async (req) => {
    const { label } = parse(z.object({ label: z.string().max(200).optional() }), req.body);
    const png = await (await browser(req.params.pid)).screenshot('png');
    const artifact = await ctx.store.saveArtifact(req.params.pid, 'screenshot', png, { ext: 'png', mime: 'image/png', label });
    return { artifact, base64: png.toString('base64') };
  });

  /** Product insights: the "now" picture of one page component, with its text, links, images, fonts and colours. */
  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/component', async (req) => {
    const b = parse(z.object({ target: Target, width: z.number().int().min(320).max(1920).optional(), label: z.string().max(160).optional() }), req.body);
    const { png, facts } = await (await browser(req.params.pid)).captureComponent(b.target, { width: b.width });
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
    const { png, unmatched } = await (await browser(req.params.pid)).previewChange(b);
    const label = `Proposed concept — not implemented${b.label ? `: ${b.label}` : ''}`;
    const artifact = await ctx.store.saveArtifact(req.params.pid, 'screenshot', png, { ext: 'png', mime: 'image/png', label });
    return { artifact, base64: png.toString('base64'), unmatched };
  });

  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/goto', async (req) => {
    const { url } = parse(z.object({ url: z.string().min(1) }), req.body);
    const b = await browser(req.params.pid);
    const project = await ctx.store.getProject(req.params.pid);
    const base = project.startUrl;
    const absolute = /^[a-z][a-z0-9+.-]*:/i.test(url) || !base ? url : new URL(url, base).toString();
    await b.goto(checkNavigationUrl(absolute, projectUrls(project).map((u) => u.url)));
    return state(req.params.pid);
  });

  app.post<{ Params: { pid: string; action: string } }>('/api/v1/web/:pid/nav/:action', async (req) => {
    const { action } = parse(z.object({ action: z.enum(['back', 'forward', 'reload']) }), req.params);
    await (await browser(req.params.pid)).nav(action);
    return state(req.params.pid);
  });

  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/input', async (req) => {
    const b = parse(z.discriminatedUnion('action', [
      z.object({ action: z.literal('click'), x: z.number(), y: z.number() }),
      z.object({ action: z.literal('scroll'), dy: z.number() }),
      z.object({ action: z.literal('type'), text: z.string().max(5000) }),
      z.object({ action: z.literal('press'), key: z.string().max(40) }),
    ]), req.body);
    const page = await browser(req.params.pid);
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
    const page = await browser(req.params.pid);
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
      });
    }
    return { result, ...(await state(req.params.pid)) };
  });

  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid/snapshot', async (req) => {
    const b = await browser(req.params.pid);
    const snapshot = await b.ariaSnapshot();
    return { url: b.url(), title: await b.title(), snapshot, ...b.driver() };
  });

  /** Web Vitals of the current page and the requests since the last reading (measure_performance). */
  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid/performance', async (req) => (await browser(req.params.pid)).performance());

  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid/console', async (req) => liveBrowser(req.params.pid).console(200));

  app.get<{ Params: { pid: string } }>('/api/v1/web/:pid/recording', (req) => ctx.recordings.state({ kind: 'web', id: req.params.pid }));
  app.post<{ Params: { pid: string } }>('/api/v1/web/:pid/recording', async (req) => {
    const { label } = parse(z.object({ label: z.string().max(200).optional() }), req.body ?? {});
    await browser(req.params.pid);
    return ctx.recordings.start({ kind: 'web', id: req.params.pid }, req.params.pid, label);
  });
  app.delete<{ Params: { pid: string } }>('/api/v1/web/:pid/recording', async (req) => ({ artifact: await ctx.recordings.stop({ kind: 'web', id: req.params.pid }) }));

  app.delete<{ Params: { pid: string } }>('/api/v1/web/:pid', async (req) => {
    await closeLiveBrowser(req.params.pid);
    return { closed: true };
  });
}
