import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { auditApk, parseGrantedPermissions } from '@mobpilot/build-audit';
import type { BuildAudit } from '@mobpilot/shared';
import { newId, now } from '@mobpilot/store';
import type { ServerContext } from '../context';
import { HttpError } from '../util';

export interface AuditJob { running: boolean; step?: string; error?: string; auditId?: string; startedAt?: string }
export interface AuditRequest { deviceId?: string; packageName?: string; apkPath?: string }

/**
 * Runs build audits in the background (pulling a large APK takes a while) and
 * keeps one job per project. Progress goes out on the live bus as audit.progress.
 */
export class AuditService {
  private readonly jobs = new Map<string, AuditJob>();

  constructor(private readonly ctx: Pick<ServerContext, 'store' | 'engine' | 'live'>) {}

  job(projectId: string): AuditJob {
    return this.jobs.get(projectId) ?? { running: false };
  }

  start(projectId: string, req: AuditRequest): AuditJob {
    if (this.jobs.get(projectId)?.running) return this.job(projectId);
    const job: AuditJob = { running: true, step: 'Starting…', startedAt: now() };
    this.jobs.set(projectId, job);
    void this.run(projectId, req, job);
    return job;
  }

  /** Runs and waits — used by the agent tool. */
  async runNow(projectId: string, req: AuditRequest): Promise<BuildAudit> {
    const job = this.start(projectId, req);
    while (job.running) await new Promise((r) => setTimeout(r, 500));
    if (job.error) throw new HttpError(422, job.error);
    return this.ctx.store.audits.get(projectId, job.auditId!);
  }

  private progress(projectId: string, job: AuditJob, step: string) {
    job.step = step;
    this.ctx.live.publish({ type: 'audit.progress', timestamp: now(), projectId, step, running: job.running, auditId: job.auditId, error: job.error });
  }

  private async run(projectId: string, req: AuditRequest, job: AuditJob): Promise<void> {
    let tmp: string | undefined;
    try {
      const project = await this.ctx.store.getProject(projectId);
      if (project.platform === 'web') throw new Error('Build audits analyse Android APKs; this is a web project.');
      let files: string[];
      let granted: Record<string, boolean> | undefined;
      let source: BuildAudit['source'];
      if (req.apkPath) {
        if (!/\.apks?$/i.test(req.apkPath)) throw new Error('Choose an .apk file (AAB bundles cannot be audited; install the app on a device or build a universal APK).');
        const st = await stat(req.apkPath).catch(() => null);
        if (!st?.isFile()) throw new Error(`File not found: ${req.apkPath}`);
        files = [req.apkPath];
        source = { kind: 'file', path: req.apkPath, files: [basename(req.apkPath)] };
      } else {
        const pkg = req.packageName ?? project.appPackage;
        if (!pkg) throw new Error('The project has no app package. Set it in the project settings or pick an APK file.');
        const deviceId = req.deviceId ?? (await this.ctx.engine.listDevices()).find((d) => d.state === 'device')?.id;
        if (!deviceId) throw new Error('No Android device is connected. Connect one, or audit an APK file instead.');
        this.progress(projectId, job, `Copying ${pkg} from the device…`);
        tmp = await mkdtemp(join(tmpdir(), 'mobpilot-audit-'));
        files = await this.ctx.engine.pullPackage(deviceId, pkg, tmp);
        granted = parseGrantedPermissions(await this.ctx.engine.packageDump(deviceId, pkg).catch(() => ''));
        source = { kind: 'device', deviceId, files: files.map((f) => basename(f)) };
      }
      this.progress(projectId, job, 'Analysing manifest, code, SDKs and endpoints…');
      const apks = await Promise.all(files.map(async (f) => ({ name: basename(f), data: await readFile(f) })));
      const result = auditApk({ apks, granted });

      // Keep reviewer decisions from the previous audit of the same app.
      const prev = (await this.ctx.store.audits.list(projectId)).find((a) => a.app.packageName === result.app.packageName);
      if (prev) {
        const decided = new Map(prev.findings.filter((f) => f.status && f.status !== 'open').map((f) => [f.id, f] as const));
        for (const f of result.findings) {
          const d = decided.get(f.id);
          if (d) { f.status = d.status; f.note = d.note; }
        }
      }
      const audit: BuildAudit = { id: newId('aud'), projectId, createdAt: now(), source, ...result };
      await this.ctx.store.audits.put(audit);
      job.auditId = audit.id;
      job.running = false;
      this.progress(projectId, job, 'Done');
    } catch (e) {
      job.running = false;
      job.error = e instanceof Error ? e.message : String(e);
      this.progress(projectId, job, 'Failed');
    } finally {
      if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
