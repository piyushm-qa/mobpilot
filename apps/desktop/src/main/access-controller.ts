import { accessOpen, type AccessState } from '@mobpilot/shared';
import type { CloudSession } from './cloud-session';

/** What the window is told: the state, never a token. */
export interface AccessView {
  state: AccessState;
  /** The office server's address ('' until one is set). */
  server: string;
  /** The sign-in is kept in memory only (Linux without a keyring). */
  memoryOnly: boolean;
  /** This computer's name, as the admin sees it. */
  computer?: string;
  /** Offline too long while work runs: MobPilot locks when it ends, or at this time (ms). */
  graceUntil?: number;
}

/** The local API and the agents that use it. */
export interface Suspendable {
  busy(): boolean;
  suspend(): Promise<void>;
}

/** How long running work may finish after the offline time ran out. */
export const GRACE_MS = 4 * 3_600_000;

/**
 * Decides whether MobPilot works now, and stops it when it must stop.
 *
 * - Signed out, the account turned off, or the clock moved back: everything stops at once (agents are saved as
 *   stopped and carry on after signing in again).
 * - Offline too long: work that is running may finish, for 4 hours at most; nothing new starts once it ends.
 */
export class AccessController {
  private wasOpen = false;
  private graceSince: number | null = null;
  private last = '';

  constructor(private readonly opts: {
    /** Null: this build has no sign-in (development without MOBPILOT_SIGN_IN=1). */
    cloud: CloudSession | null;
    api: () => Suspendable | null;
    server: () => string;
    push: (view: AccessView) => void;
    computer?: string;
    now?: () => number;
  }) {}

  private get now(): number {
    return (this.opts.now ?? Date.now)();
  }

  /** Asked by the local API on every call. */
  isOpen(): boolean {
    const cloud = this.opts.cloud;
    if (!cloud) return true;
    const s = cloud.state();
    if (accessOpen(s)) { this.graceSince = null; return true; }
    if (s.kind === 'locked' && s.reason === 'offline_too_long' && (this.graceSince !== null || this.wasOpen) && this.opts.api()?.busy()) {
      this.graceSince ??= this.now;
      if (this.now - this.graceSince < GRACE_MS) return true;
    }
    return false;
  }

  view(): AccessView {
    const cloud = this.opts.cloud;
    const state: AccessState = cloud ? cloud.state() : { kind: 'open' };
    const open = this.isOpen();
    return {
      state,
      server: this.opts.server(),
      memoryOnly: cloud ? !cloud.persistent : false,
      ...(this.opts.computer ? { computer: this.opts.computer } : {}),
      ...(open && !accessOpen(state) && this.graceSince !== null ? { graceUntil: this.graceSince + GRACE_MS } : {}),
    };
  }

  /** After any change: stops MobPilot if it just closed, and tells the window. */
  update(): void {
    const open = this.isOpen();
    if (this.wasOpen && !open) void this.opts.api()?.suspend().catch((e: unknown) => console.warn(`[mobpilot] stopping after sign-out failed: ${(e as Error).message}`));
    this.wasOpen = open;
    const v = this.view();
    const key = JSON.stringify(v);
    if (key !== this.last) {
      this.last = key;
      this.opts.push(v);
    }
  }

  /** Every minute: the offline time may have run out, or the running work ended. */
  async tick(): Promise<void> {
    await this.opts.cloud?.tick();
    this.update();
  }
}
