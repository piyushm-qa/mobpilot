import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compareVersions, type UpdateView } from '@mobpilot/shared';
import type { TrustedKey } from '../permit';
import { download, DownloadError, fileSha512 } from './download';
import { checkOffer, parseOffer, type InstallerKind, type ReleaseManifest, type ReleaseOffer, type OfferRefusal } from './release';

/** What installing did: MobPilot is quitting for the installer, or it stays and says why. */
export type ApplyResult =
  | { kind: 'quitting' }
  | { kind: 'manual'; command: string; problem?: string }
  | { kind: 'failed'; message: string };

export interface UpdaterOptions {
  /** The office server's address; '' while none is set. */
  server: () => string;
  /** The release public keys built into this copy; none means updates are off (development). */
  keys: TrustedKey[];
  current: string;
  platform: string;
  arch: string;
  /** The installer this copy can run; null shows the download page instead. */
  kind: InstallerKind | null;
  /** <userData>/updates */
  dir: string;
  /** Runs the verified installer (Windows: quit and install; Ubuntu: pkexec). */
  apply: (file: string, manifest: ReleaseManifest) => Promise<ApplyResult>;
  fetch?: typeof fetch;
  now?: () => number;
  onChange?: (view: UpdateView) => void;
  /** For tests: where the download's free-space check looks. */
  freeBytes?: (dir: string) => Promise<number | null>;
  timeoutMs?: number;
}

const PENDING = 'pending-update.json';

const REFUSED: Record<OfferRefusal, string> = {
  signature: "The update offered by the MobPilot server isn't signed with the MobPilot release key, so MobPilot ignored it. Tell your admin.",
  manifest: "The update offered by the MobPilot server can't be read, so MobPilot ignored it. Tell your admin.",
  wrong_build: 'The MobPilot server offered an update for another kind of computer, so MobPilot ignored it. Tell your admin.',
  not_newer: 'The MobPilot server offered a version that is not newer than this one, so MobPilot ignored it.',
  mismatch: "The update's details on the MobPilot server don't match its signature, so MobPilot ignored it. Tell your admin.",
};

type Envelope = { data?: { status?: unknown; release?: unknown } };

/**
 * Checks the office server for a newer MobPilot, downloads it, checks it against the signed manifest,
 * and installs it when the person asks (or must, for a required update). The check and the download need
 * no sign-in, so a copy whose sign-in broke can still get the fix.
 */
export class Updater {
  private v: UpdateView;
  private ready: { file: string; manifest: ReleaseManifest } | null = null;
  private inflight: Promise<void> | null = null;
  private downloading: AbortController | null = null;
  private now: () => number;

  constructor(private readonly o: UpdaterOptions) {
    this.now = o.now ?? Date.now;
    this.v = { current: o.current, status: this.enabled ? 'idle' : 'unavailable', checking: false };
  }

  private get enabled(): boolean {
    return this.o.keys.length > 0 && !!this.o.server();
  }

  view(): UpdateView {
    return this.v;
  }

  private set(next: Partial<UpdateView>): void {
    this.v = { ...this.v, ...next };
    for (const k of Object.keys(next) as (keyof UpdateView)[]) if (next[k] === undefined) delete this.v[k];
    this.o.onChange?.(this.v);
  }

  /** At start: says whether the update started before this launch went in, then forgets it. */
  async readOutcome(): Promise<void> {
    const path = join(this.o.dir, PENDING);
    let pending: { version?: unknown };
    try { pending = JSON.parse(await readFile(path, 'utf8')) as { version?: unknown }; } catch { return; }
    await rm(path, { force: true });
    if (typeof pending.version !== 'string') return;
    const cmp = compareVersions(this.o.current, pending.version);
    if (cmp === 0) this.set({ outcome: { kind: 'updated', version: pending.version } });
    else if (cmp !== null && cmp < 0) this.set({ outcome: { kind: 'not_finished', version: pending.version } });
  }

  dismissOutcome(): void {
    if (this.v.outcome) this.set({ outcome: undefined });
  }

  /** Asks the office server; one check at a time. A download it starts runs on afterwards. */
  check(): Promise<UpdateView> {
    this.inflight ??= this.doCheck().finally(() => { this.inflight = null; });
    return this.inflight.then(() => this.v);
  }

  private async doCheck(): Promise<void> {
    if (!this.enabled) { this.set({ status: 'unavailable' }); return; }
    if (this.v.status === 'installing') return;
    if (this.v.status === 'unavailable') this.set({ status: 'idle' });
    this.set({ checking: true });
    let body: Envelope;
    try {
      const res = await (this.o.fetch ?? fetch)(`${this.o.server()}/api/app/update`, {
        headers: { 'x-client-platform': this.o.platform, 'x-client-arch': this.o.arch, 'x-client-version': this.o.current, accept: 'application/json' },
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000),
        redirect: 'error',
      });
      if (!res.ok) throw new Error(String(res.status));
      body = (await res.json()) as Envelope;
    } catch {
      // Out of reach: nothing changes; the next check tries again.
      this.set({ checking: false, ...(this.v.status === 'idle' ? { problem: "Couldn't reach the MobPilot server to check for updates." } : {}) });
      return;
    }
    const checkedAt = this.now();
    const status = body.data?.status;
    if (status !== 'update_available' && status !== 'update_required') {
      this.cancelDownload();
      this.ready = null;
      this.set({ checking: false, checkedAt, status: 'idle', offer: undefined, progress: undefined, problem: undefined, manual: undefined });
      await this.clean(null);
      return;
    }
    const offer = parseOffer(body.data?.release);
    if (!offer) { this.set({ checking: false, checkedAt, status: 'failed', problem: REFUSED.manifest }); return; }
    const kind = this.o.kind ?? (this.o.platform === 'win32' ? 'nsis' : 'deb');
    const checked = checkOffer(offer, this.o.keys, { platform: this.o.platform, arch: this.o.arch, kind, current: this.o.current });
    if (!checked.ok) {
      console.warn(`[mobpilot] update ${offer.version} refused: ${checked.reason}`);
      this.set({ checking: false, checkedAt, status: 'failed', offer: undefined, problem: REFUSED[checked.reason] });
      return;
    }
    const m = checked.manifest;
    const info = { version: m.version, required: offer.updateType === 'required', notes: offer.notes, size: m.size };
    if (!this.o.kind) {
      // This copy can't install by itself: show the download page.
      this.set({ checking: false, checkedAt, status: 'ready', offer: info, problem: undefined, manual: { download: `${this.o.server()}/download` } });
      return;
    }
    if (this.ready?.manifest.version === m.version || (this.v.status === 'downloading' && this.v.offer?.version === m.version)) {
      this.set({ checking: false, checkedAt, offer: info });
      return;
    }
    this.set({ checking: false, checkedAt, offer: info, problem: undefined, manual: undefined });
    void this.fetchRelease(offer, m);
  }

  private cancelDownload(): void {
    this.downloading?.abort();
    this.downloading = null;
  }

  private async fetchRelease(offer: ReleaseOffer, m: ReleaseManifest): Promise<void> {
    this.cancelDownload();
    const ctl = new AbortController();
    this.downloading = ctl;
    const file = join(this.o.dir, m.version, m.file);
    let shown = 0;
    this.set({ status: 'downloading', progress: { received: 0, total: m.size } });
    try {
      await this.clean(m.version);
      await download({
        // The cloud server's file in Blob when it names one, otherwise the server's own download path.
        url: offer.downloadUrl ?? `${this.o.server()}${offer.downloadPath}`,
        ifRange: !offer.downloadUrl,
        dest: file, size: m.size, sha512: m.sha512, signal: ctl.signal,
        ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
        ...(this.o.freeBytes ? { freeBytes: this.o.freeBytes } : {}),
        onProgress: (received) => {
          // About 100 steps: enough for a smooth bar without flooding the window.
          if (received - shown >= m.size / 100 || received === m.size) { shown = received; this.set({ progress: { received, total: m.size } }); }
        },
      });
      if (ctl.signal.aborted) return;
      this.ready = { file, manifest: m };
      this.set({ status: 'ready', progress: undefined, problem: undefined });
    } catch (e) {
      if (ctl.signal.aborted) return;
      this.set({ status: 'failed', progress: undefined, problem: e instanceof DownloadError ? e.message : 'The update could not be downloaded.' });
    } finally {
      if (this.downloading === ctl) this.downloading = null;
    }
  }

  /** Removes downloads of other versions (and everything, with null). */
  private async clean(keep: string | null): Promise<void> {
    let names: string[] = [];
    try { names = await readdir(this.o.dir); } catch { return; }
    await Promise.all(names.filter((n) => n !== keep && n !== PENDING).map((n) => rm(join(this.o.dir, n), { recursive: true, force: true }).catch(() => undefined)));
  }

  /** Installs the downloaded update. Checks the file once more first: it sat on disk since the download. */
  async install(): Promise<UpdateView> {
    const r = this.ready;
    if (this.v.status !== 'ready' || !r) return this.v;
    this.set({ status: 'installing', problem: undefined, manual: undefined });
    let same = false;
    try { same = (await fileSha512(r.file)) === r.manifest.sha512; } catch { same = false; }
    if (!same) {
      this.ready = null;
      await rm(r.file, { force: true });
      this.set({ status: 'failed', problem: 'The downloaded update changed on disk, so MobPilot deleted it. It downloads again at the next check.' });
      return this.v;
    }
    const pending = join(this.o.dir, PENDING);
    await mkdir(this.o.dir, { recursive: true });
    await writeFile(pending, JSON.stringify({ version: r.manifest.version, from: this.o.current, at: this.now() }));
    let result: ApplyResult;
    try {
      result = await this.o.apply(r.file, r.manifest);
    } catch (e) {
      result = { kind: 'failed', message: (e as Error).message };
    }
    if (result.kind === 'quitting') return this.v;
    await rm(pending, { force: true });
    if (result.kind === 'manual') this.set({ status: 'ready', manual: { command: result.command }, ...(result.problem ? { problem: result.problem } : {}) });
    else this.set({ status: 'ready', problem: result.message });
    return this.v;
  }
}
