import type { FastifyInstance, FastifyReply } from 'fastify';
import { readFile } from 'node:fs/promises';
import type { ServerContext } from '../context';
import { z } from 'zod';
import { collectAllBugReportData, collectBugReportData, renderBugReportHtml, surfaceLabel, type BugReportData, type ImageSource } from '../reports/bug-report';
import { collectPassReportData, renderPassReportHtml, type PassReportData } from '../reports/pass-report';
import { HttpError, parse } from '../util';

/** `?surface=app|web`: only that side's bugs of an Android project with a web side. */
const ReportQuery = z.object({ surface: z.enum(['app', 'web']).optional() });

/** Desktop-provided PDF rendering (Electron printToPDF); absent in tests and headless runs. */
export interface PdfRenderer {
  /** Renders a self-contained HTML document to PDF. `footer` is plain text shown with page numbers. */
  render(html: string, opts: { footer: string }): Promise<Buffer>;
  /** A screenshot as a downscaled JPEG data URI, so a large report stays a shareable size. */
  image(path: string): Promise<string | undefined>;
}

const slug = (s: string): string => s.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
const fileName = (name: string, ext: string, at: Date): string => `${slug(name)}-bug-report-${at.toISOString().slice(0, 10)}.${ext}`;

export function registerReportRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { store } = ctx;

  /** Full-resolution screenshots embedded, for the HTML version. */
  const embedded: ImageSource = async (a) => {
    const buf = await readFile(store.artifactPath(a)).catch(() => undefined);
    return buf ? `data:${a.mime};base64,${buf.toString('base64')}` : undefined;
  };

  const sendHtml = async (reply: FastifyReply, data: BugReportData | BugReportData[], name: string, at: Date) => reply
    .header('content-type', 'text/html; charset=utf-8')
    .header('content-disposition', `attachment; filename="${fileName(name, 'html', at)}"`)
    .header('x-content-type-options', 'nosniff')
    .send(await renderBugReportHtml(data, embedded));

  const sendPdf = async (reply: FastifyReply, data: BugReportData | BugReportData[], name: string, at: Date) => {
    if (!ctx.pdf) throw new HttpError(503, 'PDF export is available in the MobPilot desktop app.');
    const pdf = ctx.pdf;
    const html = await renderBugReportHtml(data, (a) => pdf.image(store.artifactPath(a)));
    const side = Array.isArray(data) ? '' : surfaceLabel(data.surface);
    const out = await pdf.render(html, { footer: `${name} · ${side ? `${side} bug report` : 'Bug report'}` });
    return reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', `attachment; filename="${fileName(name, 'pdf', at)}"`)
      .send(out);
  };

  // ─── One project ──────────────────────────────────────────────────────────
  const oneProject = async (pid: string, query: unknown): Promise<{ data: BugReportData; name: string }> => {
    const { surface } = parse(ReportQuery, query ?? {});
    const data = await collectBugReportData(store, pid, new Date(), surface);
    return { data, name: surface ? `${data.project.name} ${surfaceLabel(surface)}` : data.project.name };
  };
  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/reports/bugs.html', async (req, reply) => {
    const { data, name } = await oneProject(req.params.pid, req.query);
    return sendHtml(reply, data, name, data.generatedAt);
  });
  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/reports/bugs.pdf', async (req, reply) => {
    const { data, name } = await oneProject(req.params.pid, req.query);
    return sendPdf(reply, data, name, data.generatedAt);
  });

  // ─── Every project, grouped by project ────────────────────────────────────
  app.get('/api/v1/reports/bugs.html', async (_req, reply) => {
    const at = new Date();
    return sendHtml(reply, await collectAllBugReportData(store, at), 'All-projects', at);
  });
  app.get('/api/v1/reports/bugs.pdf', async (_req, reply) => {
    const at = new Date();
    return sendPdf(reply, await collectAllBugReportData(store, at), 'All projects', at);
  });

  // ─── One retest or regression pass ────────────────────────────────────────
  const passKind = (d: PassReportData): string => (d.pass.kind === 'regression' ? 'Regression report' : 'Bug retest report');
  const passFile = (d: PassReportData, ext: string): string =>
    `${slug(d.project.name)}-${d.pass.kind === 'regression' ? 'regression' : 'bug-retest'}-report-${d.pass.createdAt.slice(0, 10)}.${ext}`;
  app.get<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/passes/:id/report.html', async (req, reply) => {
    const data = await collectPassReportData(ctx, req.params.pid, req.params.id);
    return reply
      .header('content-type', 'text/html; charset=utf-8')
      .header('content-disposition', `attachment; filename="${passFile(data, 'html')}"`)
      .header('x-content-type-options', 'nosniff')
      .send(await renderPassReportHtml(data, embedded));
  });
  app.get<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/passes/:id/report.pdf', async (req, reply) => {
    if (!ctx.pdf) throw new HttpError(503, 'PDF export is available in the MobPilot desktop app.');
    const pdf = ctx.pdf;
    const data = await collectPassReportData(ctx, req.params.pid, req.params.id);
    const html = await renderPassReportHtml(data, (a) => pdf.image(store.artifactPath(a)));
    const out = await pdf.render(html, { footer: `${data.project.name} · ${passKind(data)}` });
    return reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', `attachment; filename="${passFile(data, 'pdf')}"`)
      .send(out);
  });
}
