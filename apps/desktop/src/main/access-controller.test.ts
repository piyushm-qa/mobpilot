import { describe, expect, it, vi } from 'vitest';
import type { AccessState } from '@mobpilot/shared';
import { AccessController, GRACE_MS, type AccessView } from './access-controller';
import type { CloudSession } from './cloud-session';

const account = { userId: 'u1', sessionId: 's1', email: 'asha.rao@example.test', name: 'Asha Rao' };
const SIGNED_IN: AccessState = { kind: 'signed_in', account, online: true, offlineUntil: 1e15 };
const OFFLINE_TOO_LONG: AccessState = { kind: 'locked', reason: 'offline_too_long', account };

function setup(initial: AccessState) {
  let state = initial;
  let busy = false;
  let now = 1_000_000;
  const suspend = vi.fn(async () => { busy = false; });
  const views: AccessView[] = [];
  const cloud = { state: () => state, tick: async () => state, persistent: true } as unknown as CloudSession;
  const c = new AccessController({ cloud, api: () => ({ busy: () => busy, suspend }), server: () => 'http://192.168.1.20:8790', push: (v) => views.push(v), now: () => now });
  return {
    c, suspend, views,
    set: (s: AccessState) => { state = s; c.update(); },
    setBusy: (b: boolean) => { busy = b; },
    later: (ms: number) => { now += ms; },
  };
}

describe('AccessController', () => {
  it('is always open in a build without sign-in', () => {
    const views: AccessView[] = [];
    const c = new AccessController({ cloud: null, api: () => null, server: () => '', push: (v) => views.push(v) });
    c.update();
    expect(c.isOpen()).toBe(true);
    expect(views).toEqual([{ state: { kind: 'open' }, server: '', memoryOnly: false }]);
  });

  it('stops everything at once on signing out, even with agents running', () => {
    const t = setup(SIGNED_IN);
    t.c.update();
    t.setBusy(true);
    t.set({ kind: 'signed_out' });
    expect(t.c.isOpen()).toBe(false);
    expect(t.suspend).toHaveBeenCalledTimes(1);
    expect(t.views.at(-1)).toEqual({ state: { kind: 'signed_out' }, server: 'http://192.168.1.20:8790', memoryOnly: false });
  });

  it('stops at once when the admin turns access off or the clock is moved back', () => {
    for (const s of [{ kind: 'signed_out', reason: 'access_off' }, { kind: 'locked', reason: 'clock', account }] as AccessState[]) {
      const t = setup(SIGNED_IN);
      t.c.update();
      t.setBusy(true);
      t.set(s);
      expect(t.c.isOpen()).toBe(false);
      expect(t.suspend).toHaveBeenCalledTimes(1);
    }
  });

  it('lets running work finish after the offline time runs out, then locks', async () => {
    const t = setup(SIGNED_IN);
    t.c.update();
    t.setBusy(true);
    t.set(OFFLINE_TOO_LONG);
    expect(t.c.isOpen()).toBe(true);
    expect(t.suspend).not.toHaveBeenCalled();
    expect(t.views.at(-1)?.graceUntil).toBe(1_000_000 + GRACE_MS);
    t.later(60_000);
    t.setBusy(false);
    await t.c.tick();
    expect(t.c.isOpen()).toBe(false);
    expect(t.suspend).toHaveBeenCalledTimes(1);
    expect(t.views.at(-1)).toEqual({ state: OFFLINE_TOO_LONG, server: 'http://192.168.1.20:8790', memoryOnly: false });
  });

  it('gives running work 4 hours at most', async () => {
    const t = setup(SIGNED_IN);
    t.c.update();
    t.setBusy(true);
    t.set(OFFLINE_TOO_LONG);
    t.later(GRACE_MS - 1);
    await t.c.tick();
    expect(t.c.isOpen()).toBe(true);
    t.later(1);
    await t.c.tick();
    expect(t.c.isOpen()).toBe(false);
    expect(t.suspend).toHaveBeenCalledTimes(1);
  });

  it('gives no extra time when nothing was running', () => {
    const t = setup(SIGNED_IN);
    t.c.update();
    t.set(OFFLINE_TOO_LONG);
    expect(t.c.isOpen()).toBe(false);
    // Work can't start after the lock and so win time for itself.
    t.setBusy(true);
    expect(t.c.isOpen()).toBe(false);
  });

  it('opens again after a check gets through, and tells the window only about changes', () => {
    const t = setup(OFFLINE_TOO_LONG);
    t.c.update();
    t.c.update();
    expect(t.views).toHaveLength(1);
    t.set(SIGNED_IN);
    expect(t.c.isOpen()).toBe(true);
    expect(t.views).toHaveLength(2);
    expect(t.suspend).not.toHaveBeenCalled();
  });
});
