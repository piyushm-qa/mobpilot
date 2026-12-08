import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { auditApk, auditIpa, parseGrantedPermissions, type AuditResult } from '@mobpilot/build-audit';
import { isUdid } from '@mobpilot/core-engine';
import type { BuildAudit } from '@mobpilot/shared';
import { newId, now } from '@mobpilot/store';
import type { ServerContext } from '../context';
import { HttpError } from '../util';

export interface AuditJob { running: boolean; step?: string; error?: string; auditId?: string; startedAt?: string }
export interface AuditRequest {
  deviceId?: string;
  packageName?: string;
  /** An .apk or .ipa on this computer, already accepted by the host-path check. */
  path?: string;
}

/** Why an iPhone build has to come from a file. */
export const IPHONE_BUILD_FROM_FILE = "MobPilot can't copy an app off an iPhone. Choose the build's .ipa file instead: the developer can export it from the same Xcode archive they uploaded to TestFlight.";

/** Node reads a file into memory only up to 2 GB. */
const MAX_BUILD_BYTES = 2 * 1024 ** 3 - 1;

async function checkBuild(path: string): Promise<void> {
  const st = await stat(path).catch(() => null);
  if (!st?.isFile()) throw new Error(`File not found: ${path}`);
  if (st.size > MAX_BUILD_BYTES) throw new Error(`${basename(path)} is larger than 2 GB, which MobPilot can't audit.`);
}

async function readBuild(path: string): Promise<Buffer> {
  await checkBuild(path);
  return readFile(path);
}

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
      if (project.platform === 'web') throw new Error('Build audits analyse Android (.apk) and iPhone (.ipa) builds; this is a web project.');
      let result: AuditResult;
      let source: BuildAudit['source'];
      if (req.path && /\.ipa$/i.test(req.path)) {
        const data = await readBuild(req.path);
        source = { kind: 'file', path: req.path, files: [basename(req.path)] };
        this.progress(projectId, job, 'Analysing Info.plist, signing, code, SDKs and endpoints…');
        result = auditIpa({ name: basename(req.path), data });
      } else {
        let files: string[];
        let granted: Record<string, boolean> | undefined;
        if (req.path) {
          if (!/\.apks?$/i.test(req.path)) throw new Error('Choose an .apk or .ipa file (AAB bundles cannot be audited; install the app on a device or build a universal APK).');
          await checkBuild(req.path);
          files = [req.path];
          source = { kind: 'file', path: req.path, files: [basename(req.path)] };
        } else {
          // Only an Android device can hand over its app: on an iPhone the build has to come from a file.
          if (req.deviceId && isUdid(req.deviceId)) throw new Error(IPHONE_BUILD_FROM_FILE);
          const pkg = req.packageName ?? project.appPackage;
          if (!pkg) throw new Error(project.iosBundleId ? IPHONE_BUILD_FROM_FILE : 'The project has no app package. Set it in the project settings or pick an APK file.');
          const devices = req.deviceId ? [] : await this.ctx.engine.listDevices();
          const deviceId = req.deviceId ?? devices.find((d) => d.state === 'device' && d.platform !== 'ios')?.id;
          if (!deviceId) throw new Error(devices.some((d) => d.platform === 'ios') ? `No Android device is connected. ${IPHONE_BUILD_FROM_FILE}` : 'No Android device is connected. Connect one, or audit an APK file instead.');
          this.progress(projectId, job, `Copying ${pkg} from the device…`);
          tmp = await mkdtemp(join(tmpdir(), 'mobpilot-audit-'));
          files = await this.ctx.engine.pullPackage(deviceId, pkg, tmp);
          granted = parseGrantedPermissions(await this.ctx.engine.packageDump(deviceId, pkg).catch(() => ''));
          source = { kind: 'device', deviceId, files: files.map((f) => basename(f)) };
        }
        this.progress(projectId, job, 'Analysing manifest, code, SDKs and endpoints…');
        const apks = await Promise.all(files.map(async (f) => ({ name: basename(f), data: await readBuild(f) })));
        result = auditApk({ apks, granted });
      }

      // Keep reviewer decisions from the previous audit of the same app on the same platform
      // (an Android package and an iOS bundle ID are often the same string).
      const platformOf = (a: { platform?: 'android' | 'ios' }) => a.platform ?? 'android';
      const prev = (await this.ctx.store.audits.list(projectId)).find((a) => a.app.packageName === result.app.packageName && platformOf(a) === platformOf(result));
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
