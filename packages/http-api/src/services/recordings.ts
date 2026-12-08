import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_RECORD_SECONDS, type DeviceEngine } from '@mobpilot/core-engine';
import type { Artifact, RecordingState } from '@mobpilot/shared';
import type { Store } from '@mobpilot/store';
import { liveBrowser } from '@mobpilot/web-runner';
import type { EventBus } from '@mobpilot/webhooks';
import { now } from '@mobpilot/store';
import { HttpError } from '../util';

type Target = { kind: 'device'; id: string } | { kind: 'web'; id: string };
interface Active { projectId: string; label?: string; timer: NodeJS.Timeout; restoreTouches?: boolean; tmp?: string }

const key = (t: Target): string => `${t.kind}:${t.id}`;

/**
 * Screen recordings for bug evidence: Android via screenrecord (MP4), web via
 * Playwright's screencast (WebM); not on iPhones yet. One recording per device / web project;
 * stops itself at the 3-minute cap and saves the artifact anyway.
 */
export class RecordingService {
  private readonly active = new Map<string, Active>();

  constructor(private readonly store: Store, private readonly engine: DeviceEngine, private readonly live: EventBus) {}

  state(t: Target): RecordingState {
    if (t.kind === 'device') return this.engine.recorder.state(t.id);
    return { ...liveBrowser(t.id).recordingState(), maxSeconds: MAX_RECORD_SECONDS };
  }

  async start(t: Target, projectId: string, label?: string): Promise<RecordingState> {
    if (this.active.has(key(t))) return this.state(t);
    if (t.kind === 'device' && this.engine.isIos(t.id)) {
      throw new HttpError(400, 'MobPilot cannot record an iPhone screen yet. Use screenshots as evidence. When motion matters, record it '
        + 'on the iPhone (Control Centre → Screen Recording) and send the video to the developers with the bug.');
    }
    const entry: Active = { projectId, label, timer: setTimeout(() => { void this.stop(t).catch(() => undefined); }, (MAX_RECORD_SECONDS + 1) * 1000) };
    try {
      if (t.kind === 'device') {
        // Taps are drawn on the device so the video shows what was pressed.
        entry.restoreTouches = await this.engine.setShowTouches(t.id, true).catch(() => undefined);
        await this.engine.recorder.start(t.id);
      } else {
        entry.tmp = await mkdtemp(join(tmpdir(), 'mobpilot-webrec-'));
        await liveBrowser(t.id).startRecording(join(entry.tmp, 'recording.webm'));
      }
    } catch (e) {
      clearTimeout(entry.timer);
      if (t.kind === 'device' && entry.restoreTouches === false) await this.engine.setShowTouches(t.id, false).catch(() => undefined);
      if (entry.tmp) await rm(entry.tmp, { recursive: true, force: true });
      throw e;
    }
    this.active.set(key(t), entry);
    this.publish(t, true, projectId);
    return this.state(t);
  }

  /** Stops and stores the video; returns its artifact. */
  async stop(t: Target): Promise<Artifact> {
    const entry = this.active.get(key(t));
    if (!entry) throw new HttpError(409, 'No recording in progress');
    this.active.delete(key(t));
    clearTimeout(entry.timer);
    const label = entry.label ?? `Recording ${new Date().toLocaleString()}`;
    try {
      if (t.kind === 'device') {
        const data = await this.engine.recorder.stop(t.id);
        return await this.store.saveArtifact(entry.projectId, 'video', data, { ext: 'mp4', mime: 'video/mp4', label });
      }
      const path = await liveBrowser(t.id).stopRecording();
      return await this.store.importArtifact(entry.projectId, 'video', path, 'video/webm', label);
    } finally {
      if (t.kind === 'device' && entry.restoreTouches === false) await this.engine.setShowTouches(t.id, false).catch(() => undefined);
      if (entry.tmp) await rm(entry.tmp, { recursive: true, force: true });
      this.publish(t, false, entry.projectId);
    }
  }

  private publish(t: Target, recording: boolean, projectId: string): void {
    this.live.publish({ type: 'recording.changed', timestamp: now(), target: t.id, targetKind: t.kind, projectId, recording });
  }

  stopAll(): void {
    for (const [k, e] of this.active) { clearTimeout(e.timer); this.active.delete(k); }
    this.engine.recorder.stopAll();
  }
}
