import { describe, expect, it } from 'vitest';
import { CLOCK_SLACK_MS, accessOpen, decideAccess, offlineDeadline, type PermitClaims } from './index';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-16T09:00:00Z');

const permit = (over: Partial<PermitClaims> = {}): PermitClaims => ({
  userId: 'u1', sessionId: 's1', email: 'asha.rao@example.test', name: 'Asha Rao',
  issuedAt: T0, offlineUntil: T0 + 7 * DAY, mustChangePassword: false, receivedAt: T0, ...over,
});

describe('decideAccess', () => {
  it('is signed out without a permit, and says why the last session ended', () => {
    expect(decideAccess({ now: T0, permit: null })).toEqual({ kind: 'signed_out' });
    expect(decideAccess({ now: T0, permit: null, signedOutReason: 'access_off' })).toEqual({ kind: 'signed_out', reason: 'access_off' });
  });

  it('is signed in and online right after a check', () => {
    const s = decideAccess({ now: T0 + 60_000, permit: permit(), lastOkAt: T0 });
    expect(s).toMatchObject({ kind: 'signed_in', online: true, offlineUntil: T0 + 7 * DAY, account: { email: 'asha.rao@example.test' } });
    expect(accessOpen(s)).toBe(true);
  });

  it('keeps working offline for 7 days, then locks', () => {
    const six = decideAccess({ now: T0 + 6 * DAY, permit: permit(), lastOkAt: T0, highWater: T0 + 6 * DAY });
    expect(six).toMatchObject({ kind: 'signed_in', online: false });
    const seven = decideAccess({ now: T0 + 7 * DAY, permit: permit(), lastOkAt: T0, highWater: T0 + 7 * DAY });
    expect(seven).toMatchObject({ kind: 'locked', reason: 'offline_too_long' });
    expect(accessOpen(seven)).toBe(false);
  });

  it("counts the 7 days on this computer's clock, from when the permit arrived", () => {
    // The computer's clock is 3 hours behind the server's: it still gets the full 7 days.
    const p = permit({ receivedAt: T0 - 3 * 3_600_000 });
    expect(offlineDeadline(p)).toBe(T0 - 3 * 3_600_000 + 7 * DAY);
    expect(decideAccess({ now: T0 - 3 * 3_600_000 + 7 * DAY - 1, permit: p })).toMatchObject({ kind: 'signed_in' });
  });

  it('locks when the clock is moved back, and allows a small time-sync correction', () => {
    const high = T0 + 5 * DAY;
    expect(decideAccess({ now: high - CLOCK_SLACK_MS + 1, permit: permit(), highWater: high })).toMatchObject({ kind: 'signed_in' });
    expect(decideAccess({ now: high - 2 * DAY, permit: permit(), highWater: high })).toMatchObject({ kind: 'locked', reason: 'clock' });
    // Back to before the permit arrived, with no high-water mark saved yet.
    expect(decideAccess({ now: T0 - DAY, permit: permit() })).toMatchObject({ kind: 'locked', reason: 'clock' });
  });

  it('asks for a new password before anything else opens', () => {
    const s = decideAccess({ now: T0, permit: permit({ mustChangePassword: true }), lastOkAt: T0 });
    expect(s).toEqual({ kind: 'choose_password', account: { userId: 'u1', sessionId: 's1', email: 'asha.rao@example.test', name: 'Asha Rao' } });
    expect(accessOpen(s)).toBe(false);
  });

  it('opens only when signed in or when the build has no sign-in', () => {
    expect(accessOpen({ kind: 'open' })).toBe(true);
    expect(accessOpen({ kind: 'starting' })).toBe(false);
    expect(accessOpen({ kind: 'signed_out' })).toBe(false);
  });
});
