import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MAX_RECORD_SECONDS, RecorderError, type DeviceEngine } from '@mobpilot/core-engine';
import type { Artifact, RecordingEnd, RecordingEvent, RecordingState } from '@mobpilot/shared';
import { NotFoundError, now, readJson, writeJson, type Store } from '@mobpilot/store';
import { liveBrowser } from '@mobpilot/web-runner';
import type { EventBus } from '@mobpilot/webhooks';
import { HttpError } from '../util';

/** A phone, or one portal of a web project (each portal has its own browser and its own recording). */
type Target = { kind: 'device'; id: string } | { kind: 'web'; id: string; portal?: string };

/** What is needed to save a phone's recording later, also after a restart: kept in recordings.json. */
interface PhoneRecording {
  id: string;
  projectId: string;
  sessionId?: string;
  label?: string;
  startedAt: string;
  /** The video's path on the phone. */
  file: string;
  /** "Show taps" was off before: it is turned off again once the recording is over. */
  hideTaps?: boolean;
}

interface Active {
  target: Target;
  projectId: string;
  label?: string;
  /** The agent session that started it; none for the user. */
  sessionId?: string;
  startedAt: string;
  /** Where the video is written: on the phone, or on this PC for a browser. */
  file: string;
  hideTaps?: boolean;
  started: Promise<void>;
  running: boolean;
  timer?: NodeJS.Timeout;
  saving?: Promise<Artifact>;
}

/** The last recording MobPilot ended by itself: whoever asks to stop it afterwards gets its video. */
interface Saved { artifact: Artifact; end: RecordingEnd; sessionId?: string; at: number }

/** Longer than this after a recording was saved by itself, a Stop is about something else. */
const ASK_LATER_MS = 15 * 60_000;
/** Closing MobPilot waits this long for recordings to be copied; one not done yet is saved at the next start. */
const CLOSE_MS = 15_000;
const RETRY_MS = 5_000;
/** A video still on a phone after this long is not looked for any more. */
const FORGET_MS = 30 * 24 * 3600_000;
/** The only names MobPilot gives: what is read back from recordings.json ends up in a shell on the phone. */
const PHONE_FILE = /^\/sdcard\/mobpilot-recording-[a-z0-9]+\.mp4$/;

const key = (t: Target): string => (t.kind === 'web' && t.portal ? `web:${t.id}:${t.portal}` : `${t.kind}:${t.id}`);
const webBrowser = (t: Extract<Target, { kind: 'web' }>) => liveBrowser(t.id, t.portal);
const toPhone = (e: Active): PhoneRecording => ({
  id: e.target.id, projectId: e.projectId, startedAt: e.startedAt, file: e.file, ...(e.sessionId ? { sessionId: e.sessionId } : {}), ...(e.label ? { label: e.label } : {}), ...(e.hideTaps ? { hideTaps: true } : {}),
});

/**
 * Screen recordings for bug evidence: Android via screenrecord (MP4), web via Playwright's screencast (WebM); not on
 * iPhones yet. One recording per device or web portal.
 *
 * A recording is never left on and never thrown away. MobPilot ends it and saves the video when the agent that
 * started it stops working, at the 3-minute limit, when the phone or the browser ends it, and when MobPilot closes.
 * A phone's video that can't be copied stays on the phone, and is saved when the phone is back, with the next Stop,
 * or after a restart.
 */
export class RecordingService {
  /** Recording now, or being saved. */
  private readonly active = new Map<string, Active>();
  /** Phone recordings that ended but are not on this PC yet, with why. */
  private unsaved: (PhoneRecording & { why: string })[] = [];
  private readonly last = new Map<string, Saved>();
  /** Per phone, so two calls at once share one try. */
  private readonly retrying = new Map<string, Promise<Artifact | undefined>>();
  private writing: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(private readonly store: Store, private readonly engine: DeviceEngine, private readonly live: EventBus, private readonly journal: string) {}

  /** Recordings a crash or a power cut left on a phone: saved as soon as that phone is connected. */
  async recover(): Promise<void> {
    const left = await readJson<PhoneRecording[]>(this.journal).catch(() => undefined);
    if (!Array.isArray(left)) return;
    this.unsaved.push(...left
      .filter((r) => typeof r?.id === 'string' && PHONE_FILE.test(r.file) && Date.now() - Date.parse(r.startedAt) < FORGET_MS)
      .map((r) => ({ ...r, why: 'MobPilot closed before it was saved' })));
  }

  state(t: Target): RecordingState {
    const e = this.active.get(key(t));
    const left = t.kind === 'device' && !e ? this.unsaved.filter((r) => r.id === t.id).at(-1) : undefined;
    return {
      recording: !!e?.running && !e.saving, maxSeconds: MAX_RECORD_SECONDS,
      ...(e?.running && !e.saving ? { startedAt: e.startedAt } : {}),
      ...(e?.saving ? { saving: true } : {}),
      ...(left ? { unsaved: onPhone(left.why) } : {}),
    };
  }

  async start(t: Target, projectId: string, label?: string, sessionId?: string): Promise<RecordingState> {
    const before = this.active.get(key(t));
    if (before?.saving) await before.saving.catch(() => undefined);
    else if (before) { await before.started; return this.state(t); }
    if (t.kind === 'device' && this.engine.isIos(t.id)) {
      throw new HttpError(400, 'MobPilot cannot record an iPhone screen yet. Use screenshots as evidence. When motion matters, record it '
        + 'on the iPhone (Control Centre → Screen Recording) and send the video to the developers with the bug.');
    }
    const e: Active = { target: t, projectId, label, sessionId, startedAt: now(), file: '', running: false, started: Promise.resolve() };
    this.active.set(key(t), e);
    this.last.delete(key(t));
    e.started = t.kind === 'device' ? this.beginPhone(e, t.id) : this.beginWeb(e, t);
    try {
      await e.started;
    } catch (err) {
      this.active.delete(key(t));
      if (t.kind === 'device') { await this.restoreTaps(t.id, e.hideTaps); await this.remember(); }
      else if (e.file) await rm(dirname(e.file), { recursive: true, force: true });
      throw err;
    }
    this.publish(t, projectId, { recording: true });
    return this.state(t);
  }

  private async beginPhone(e: Active, id: string): Promise<void> {
    e.file = this.engine.recorder.newFile();
    // Taps are drawn on the device so the video shows what was pressed.
    const was = await this.engine.setShowTouches(id, true).catch(() => undefined);
    // An earlier recording not saved yet left them on: this one turns them off for both.
    const owed = this.unsaved.filter((r) => r.id === id && r.hideTaps);
    e.hideTaps = was === false || owed.length > 0;
    for (const r of owed) r.hideTaps = false;
    // Noted before it starts: whatever happens to MobPilot or the PC from here on, the video is found again.
    await this.remember();
    await this.engine.recorder.start(id, e.file, () => this.endByItself(e, 'phone'));
    this.begun(e);
  }

  private async beginWeb(e: Active, t: Extract<Target, { kind: 'web' }>): Promise<void> {
    e.file = join(await mkdtemp(join(tmpdir(), 'mobpilot-webrec-')), 'recording.webm');
    await webBrowser(t).startRecording(e.file, () => this.endByItself(e, 'browser'));
    this.begun(e);
  }

  private begun(e: Active): void {
    e.startedAt = now();
    e.running = true;
    e.timer = setTimeout(() => this.endByItself(e, 'limit'), (MAX_RECORD_SECONDS + 1) * 1000);
  }

  /** The web recordings running in a project now (one per portal at most). */
  activeWeb(projectId: string): Target[] {
    return [...this.active.values()].filter((e) => e.target.kind === 'web' && e.target.id === projectId).map((e) => e.target);
  }

  /**
   * Ends a recording and returns its video. One that is being saved already is waited for; one MobPilot saved by itself
   * a moment ago is returned (to its own agent, or to the user); one still on the phone is tried again.
   */
  async stop(t: Target, sessionId?: string): Promise<{ artifact: Artifact; end?: RecordingEnd }> {
    const e = this.active.get(key(t));
    // One that is over belongs to whoever started it: another agent asking gets no video that is not its own.
    if (e && !(e.saving && sessionId && e.sessionId !== sessionId)) {
      await e.started;
      return { artifact: await this.save(e) };
    }
    if (t.kind === 'device' && this.unsaved.some((r) => r.id === t.id && (!sessionId || r.sessionId === sessionId))) {
      const artifact = await this.saveLeft(t.id);
      if (artifact) return { artifact };
    }
    const s = this.last.get(key(t));
    if (s && Date.now() - s.at < ASK_LATER_MS && (!sessionId || sessionId === s.sessionId)) {
      this.last.delete(key(t));
      return { artifact: s.artifact, end: s.end };
    }
    throw new HttpError(409, 'No recording in progress');
  }

  /** The agent of a session stopped working (its turn ended, a usage limit, an error, stopped): so do its recordings. */
  sessionEnded(sessionId: string): void {
    for (const e of this.active.values()) {
      if (e.sessionId === sessionId) void e.started.then(() => this.endByItself(e, 'agent'), () => undefined);
    }
  }

  /** A phone was connected: recordings waiting on it are saved. Over Wi-Fi it may be back under another address. */
  async deviceConnected(id: string): Promise<void> {
    for (const r of this.unsaved) {
      if (r.id !== id && !this.engine.isIos(id) && await this.engine.recorder.size(id, r.file) !== undefined) r.id = id;
    }
    if (this.unsaved.some((r) => r.id === id)) await this.saveLeft(id).catch(() => undefined);
  }

  /** Recordings on now. */
  get activeCount(): number {
    return this.active.size;
  }

  /** Ends and saves every recording (MobPilot closes). */
  async closeAll(): Promise<void> {
    this.closed = true;
    await this.saveAll('closed');
  }

  /** Ends and saves every recording now; new ones can start later (MobPilot signs out, then in again). */
  async saveAll(end: RecordingEnd = 'signed_out'): Promise<void> {
    const saving = [...this.active.values()].map((e) => e.started.then(() => this.save(e, end)).catch(() => undefined));
    let late: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all(saving), new Promise<void>((r) => { late = setTimeout(r, CLOSE_MS); })]);
    clearTimeout(late);
    await this.writing;
  }

  private endByItself(e: Active, by: RecordingEnd): void {
    if (this.active.get(key(e.target)) !== e) return;
    // The phone stops by itself at the limit, a second before MobPilot's own timer.
    const end = by === 'phone' && Date.now() - Date.parse(e.startedAt) > (MAX_RECORD_SECONDS - 3) * 1000 ? 'limit' : by;
    void this.save(e, end).catch((err: unknown) => console.warn(`[mobpilot] a recording was not saved: ${(err as Error).message}`));
  }

  private save(e: Active, end?: RecordingEnd): Promise<Artifact> {
    e.saving ??= this.finish(e, end);
    return e.saving;
  }

  private async finish(e: Active, end?: RecordingEnd): Promise<Artifact> {
    const t = e.target;
    clearTimeout(e.timer);
    this.publish(t, e.projectId, { recording: false, saving: true });
    try {
      const artifact = t.kind === 'device' ? await this.finishPhone(e, t.id) : await this.finishWeb(e, t, end);
      if (end) this.last.set(key(t), { artifact, end, at: Date.now(), ...(e.sessionId ? { sessionId: e.sessionId } : {}) });
      this.active.delete(key(t));
      this.publish(t, e.projectId, { recording: false, artifactId: artifact.id, ...(end ? { end } : {}) });
      return artifact;
    } catch (err) {
      this.active.delete(key(t));
      this.publish(t, e.projectId, { recording: false, error: (err as Error).message });
      throw err;
    }
  }

  private async finishPhone(e: Active, id: string): Promise<Artifact> {
    await this.engine.recorder.stop(id);
    const left = { ...toPhone(e), why: '' };
    // Off again now, not after a long copy. Still owed when the phone can't be reached.
    if (await this.restoreTaps(id, e.hideTaps)) { left.hideTaps = false; e.hideTaps = false; }
    try {
      return await this.fromPhone(left);
    } catch (err) {
      if (isLost(err)) throw err;
      left.why = (err as Error).message;
      this.unsaved.push(left);
      // A loose cable is often back before the phone list notices it was gone.
      if (!this.closed) setTimeout(() => { if (!this.closed && this.unsaved.includes(left)) void this.saveLeft(id).catch(() => undefined); }, RETRY_MS).unref();
      throw new HttpError(502, onPhone(left.why));
    } finally {
      await this.remember(e);
    }
  }

  private async finishWeb(e: Active, t: Extract<Target, { kind: 'web' }>, end?: RecordingEnd): Promise<Artifact> {
    try {
      // A browser or page that was closed first has ended its recording already: the file is there, or nearly.
      const file = end === 'browser' ? e.file : await webBrowser(t).stopRecording().catch(() => e.file);
      await written(file);
      if (!(await stat(file).catch(() => undefined))?.size) throw new HttpError(409, 'The browser closed before anything was recorded.');
      return await this.keep(e, file, 'video/webm');
    } finally {
      await rm(dirname(e.file), { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Tries the recordings waiting on a phone again; the newest one's video. */
  private saveLeft(id: string): Promise<Artifact | undefined> {
    const trying = this.retrying.get(id);
    if (trying) return trying;
    const run = (async () => {
      let newest: Artifact | undefined;
      for (const r of this.unsaved.filter((x) => x.id === id)) {
        try {
          if (!this.active.has(`device:${id}`)) {
            // After a restart the phone may still be recording it.
            await this.engine.recorder.stop(id);
            if (await this.restoreTaps(id, r.hideTaps)) r.hideTaps = false;
          }
          newest = await this.fromPhone(r);
          this.unsaved = this.unsaved.filter((x) => x !== r);
          this.publish({ kind: 'device', id }, r.projectId, { recording: this.state({ kind: 'device', id }).recording, artifactId: newest.id, end: 'later' });
        } catch (err) {
          if (isLost(err)) { this.unsaved = this.unsaved.filter((x) => x !== r); continue; }
          r.why = (err as Error).message;
          throw new HttpError(502, onPhone(r.why));
        }
      }
      return newest;
    })().finally(async () => { this.retrying.delete(id); await this.remember(); });
    this.retrying.set(id, run);
    return run;
  }

  /** Copies a finished recording from the phone into the project, then removes it from the phone. */
  private async fromPhone(r: PhoneRecording): Promise<Artifact> {
    const dir = await mkdtemp(join(tmpdir(), 'mobpilot-rec-'));
    try {
      const local = join(dir, 'recording.mp4');
      await this.engine.recorder.copy(r.id, r.file, local);
      const artifact = await this.keep(r, local, 'video/mp4');
      await this.engine.recorder.remove(r.id, r.file).catch(() => undefined);
      return artifact;
    } catch (err) {
      // Nothing to come back for: an empty or missing video, or its project was deleted.
      if (isLost(err)) await this.engine.recorder.remove(r.id, r.file).catch(() => undefined);
      throw err;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async keep(r: { projectId: string; label?: string; startedAt: string }, file: string, mime: string): Promise<Artifact> {
    await this.store.getProject(r.projectId);
    return this.store.importArtifact(r.projectId, 'video', file, mime, r.label ?? `Recording ${new Date(r.startedAt).toLocaleString()}`);
  }

  /** True when nothing is owed any more. */
  private async restoreTaps(id: string, hide: boolean | undefined): Promise<boolean> {
    if (!hide) return true;
    return this.engine.setShowTouches(id, false).then(() => true, () => false);
  }

  /** Writes down the recordings that are on a phone now, for after a crash. `but`: one that is over. */
  private remember(but?: Active): Promise<void> {
    const list = [
      ...this.unsaved.map(({ why: _why, ...r }) => r),
      ...[...this.active.values()].filter((e) => e !== but && e.target.kind === 'device' && e.file).map(toPhone),
    ];
    this.writing = this.writing.then(() => writeJson(this.journal, list)).catch((e: unknown) => console.warn(`[mobpilot] could not note the recordings: ${(e as Error).message}`));
    return this.writing;
  }

  private publish(t: Target, projectId: string, what: Pick<RecordingEvent, 'recording' | 'saving' | 'artifactId' | 'end' | 'error'>): void {
    this.live.publish({ type: 'recording.changed', timestamp: now(), target: t.id, targetKind: t.kind, ...(t.kind === 'web' && t.portal ? { tab: t.portal } : {}), projectId, ...what });
  }
}

/** Waits (5 s at most) until a video is no longer being written: its size stays the same for half a second. */
async function written(file: string): Promise<void> {
  let size = -1;
  for (let i = 0; i < 10; i++) {
    const n = (await stat(file).catch(() => undefined))?.size ?? 0;
    if (n === size) return;
    size = n;
    await new Promise((r) => setTimeout(r, 500));
  }
}

const isLost = (e: unknown): boolean => (e instanceof RecorderError && e.nothing) || e instanceof NotFoundError;
const onPhone = (why: string): string => `The recording is still on the phone (${why}). MobPilot saves it when the phone is connected again.`;
