import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { auditMarkdown } from '@mobpilot/build-audit';
import type { BuildAudit } from '@mobpilot/shared';
import type { ServerContext } from '../context';
import { parse } from '../util';

const StartInput = z.object({
  deviceId: z.string().max(300).optional(),
  packageName: z.string().regex(/^[a-zA-Z][\w]*(\.[a-zA-Z_][\w]*)+$/, 'a package name like com.example.app').optional(),
  /** An .apk or .ipa on this computer: picked in the file picker, or inside the workspace. */
  path: z.string().max(4096).optional(),
  /** The older name for path. */
  apkPath: z.string().max(4096).optional(),
});
const DecisionInput = z.object({
  status: z.enum(['open', 'fix', 'accepted', 'not-applicable']),
  note: z.string().max(4000).optional(),
});

/** Light list entry (full audits can be large). */
const summary = (a: BuildAudit) => ({
  id: a.id, createdAt: a.createdAt, source: a.source, platform: a.platform ?? 'android',
  app: { packageName: a.app.packageName, versionName: a.app.versionName, versionCode: a.app.versionCode, targetSdk: a.app.targetSdk, ...(a.ios ? { build: a.ios.build, minimumOS: a.ios.minimumOS } : {}) },
  counts: a.counts,
});

export function registerAuditRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { store, audits } = ctx;
  type P = { Params: { id: string; aid: string; fid: string } };

  app.get<P>('/api/v1/projects/:id/audits', async (req) => (await store.audits.list(req.params.id)).map(summary));
  app.get<P>('/api/v1/projects/:id/audits/job', (req) => audits.job(req.params.id));
  app.get<P>('/api/v1/projects/:id/audits/latest', async (req, reply) => {
    const [latest] = await store.audits.list(req.params.id);
    return latest ?? reply.code(204).send();
  });
  app.post<P>('/api/v1/projects/:id/audits', async (req, reply) => {
    await store.getProject(req.params.id);
    const { apkPath, path, ...input } = parse(StartInput, req.body ?? {});
    const build = path ?? apkPath;
    const job = audits.start(req.params.id, { ...input, path: build ? ctx.checkHostPath(build, 'app-build') : undefined });
    return reply.code(202).send(job);
  });
  app.get<P>('/api/v1/projects/:id/audits/:aid', (req) => store.audits.get(req.params.id, req.params.aid));
  app.get<P>('/api/v1/projects/:id/audits/:aid/report.md', async (req, reply) => {
    const a = await store.audits.get(req.params.id, req.params.aid);
    return reply.header('content-type', 'text/markdown; charset=utf-8')
      .header('content-disposition', `attachment; filename="build-audit-${a.app.packageName}-${a.app.versionName ?? a.id}.md"`)
      .send(auditMarkdown(a));
  });
  app.put<P>('/api/v1/projects/:id/audits/:aid/findings/:fid', async (req) => {
    const d = parse(DecisionInput, req.body);
    const fid = decodeURIComponent(req.params.fid);
    return store.audits.update(req.params.id, req.params.aid, (a) => ({
      ...a, findings: a.findings.map((f) => (f.id === fid ? { ...f, status: d.status, note: d.note } : f)),
    }));
  });
  app.delete<P>('/api/v1/projects/:id/audits/:aid', async (req, reply) => {
    await store.audits.remove(req.params.id, req.params.aid);
    return reply.code(204).send();
  });
}
