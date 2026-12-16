/**
 * Signing in to the MobPilot app (desktop): the states the app can be in, and the one function that
 * decides which, from the saved permit, the clock and the last answer from the office server.
 *
 * The permit is the server's signed statement of who is signed in and how long the app may work
 * without reaching the server (apps/new_api/src/services/permitService.ts). The main process checks
 * its signature (apps/desktop/src/main/permit.ts) before anything here sees it.
 */

/** Who is signed in, as the permit says. Never holds a token. */
export interface AccessAccount {
  userId: string;
  sessionId: string;
  email: string;
  name: string;
}

/** A verified permit, with the time this computer received it. */
export interface PermitClaims extends AccessAccount {
  /** Server time when the permit was issued (ms). */
  issuedAt: number;
  /** Server time until which the app may work without the server (ms). */
  offlineUntil: number;
  mustChangePassword: boolean;
  /** This computer's clock when the permit arrived (ms). */
  receivedAt: number;
}

/** Why nobody is signed in: the server ended the session, or its answer could not be trusted. */
export type SignedOutReason = 'access_off' | 'suspended' | 'deleted' | 'session_ended' | 'not_verified';

/** Why a signed-in app is locked until it reaches the server again. */
export type LockReason = 'offline_too_long' | 'clock';

export type AccessState =
  /** No sign-in in this build (development without MOBPILOT_SIGN_IN=1). */
  | { kind: 'open' }
  | { kind: 'starting' }
  | { kind: 'signed_out'; reason?: SignedOutReason }
  | { kind: 'choose_password'; account: AccessAccount }
  /** `online`: the server answered a check recently. `offlineUntil` is on this computer's clock. */
  | { kind: 'signed_in'; account: AccessAccount; online: boolean; offlineUntil: number }
  | { kind: 'locked'; reason: LockReason; account: AccessAccount };

/** The local API's answer to every call while MobPilot is signed out or locked (agents read it as final). */
export const SIGNED_OUT_API_ERROR = 'MobPilot is signed out. Stop here; the work is saved.';

/** Only these states let MobPilot work: the local API and the agents stay closed in all others. */
export const accessOpen = (s: AccessState): boolean => s.kind === 'open' || s.kind === 'signed_in';

/** A clock that goes back by more than this has been moved, not corrected by a time sync. */
export const CLOCK_SLACK_MS = 10 * 60_000;

/** A check that answered within this time counts as online (the app checks every minute). */
export const ONLINE_WINDOW_MS = 3 * 60_000;

/**
 * When the app must stop working without the server, on this computer's clock. Measured from when the
 * permit arrived, so a computer whose clock differs from the server's still gets the full time.
 */
export const offlineDeadline = (p: PermitClaims): number => p.receivedAt + Math.max(0, p.offlineUntil - p.issuedAt);

export interface AccessInput {
  now: number;
  /** The saved session's permit, or null when nobody is signed in. */
  permit: PermitClaims | null;
  /** Why the last session ended, when nobody is signed in. */
  signedOutReason?: SignedOutReason;
  /** The latest time this computer's clock showed while signed in (saved with the session). */
  highWater?: number;
  /** When the server last accepted a check of this session (this computer's clock). */
  lastOkAt?: number;
}

/** The app's state. Pure: the same input always gives the same state. */
export function decideAccess(i: AccessInput): AccessState {
  const p = i.permit;
  if (!p) return i.signedOutReason ? { kind: 'signed_out', reason: i.signedOutReason } : { kind: 'signed_out' };
  const account: AccessAccount = { userId: p.userId, sessionId: p.sessionId, email: p.email, name: p.name };
  // Moving the clock back would stretch the time allowed without the server.
  const latest = Math.max(i.highWater ?? 0, p.receivedAt, i.lastOkAt ?? 0);
  if (i.now < latest - CLOCK_SLACK_MS) return { kind: 'locked', reason: 'clock', account };
  if (p.mustChangePassword) return { kind: 'choose_password', account };
  const offlineUntil = offlineDeadline(p);
  if (i.now >= offlineUntil) return { kind: 'locked', reason: 'offline_too_long', account };
  const online = i.lastOkAt !== undefined && i.now - i.lastOkAt < ONLINE_WINDOW_MS;
  return { kind: 'signed_in', account, online, offlineUntil };
}

/** What the person is told on the sign-in screen after the server ended their session. */
export const SIGNED_OUT_MESSAGE: Record<SignedOutReason, string> = {
  access_off: 'Your admin turned off your access to the MobPilot app. Ask them to turn it on again.',
  suspended: 'Your account is suspended. Ask your admin.',
  deleted: 'This account is no longer active. Ask your admin.',
  session_ended: 'You were signed out. Sign in again to carry on.',
  not_verified: "The server's answer could not be verified, so MobPilot did not sign in. Check the server address with your admin.",
};

/** The locked screen's explanation. */
export const LOCK_MESSAGE: Record<LockReason, string> = {
  offline_too_long: "MobPilot hasn't reached the office server for 7 days. Connect to the office network to carry on.",
  clock: "This computer's clock was moved back. Set the right date and time, then connect to the office network.",
};
