// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

vi.mock('../../lib/api', () => ({ apiUrl: (path: string) => path }));
const { useFrames } = await import('./useFrames');

const ANDROID = '/devices/00121646T001219/screenshot';
const IPHONE = '/devices/00008030-0006142A3AF9402E/screenshot';
const notFound = () => new Response(JSON.stringify({ error: "error: device '00121646T001219' not found" }), { status: 502 });

let pending: Array<{ path: string; reject: (e: Error) => void }> = [];

beforeEach(() => {
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); pending = []; });

describe('useFrames when the device changes', () => {
  it("drops the last device's error while the new device's first frame loads", async () => {
    vi.stubGlobal('fetch', vi.fn((path: string) => (path === ANDROID
      ? Promise.resolve(notFound())
      : new Promise<Response>((_res, reject) => { pending.push({ path, reject }); }))));
    const { result, rerender } = renderHook(({ path }) => useFrames(path), { initialProps: { path: ANDROID } });
    await waitFor(() => expect(result.current.error).toMatch(/00121646T001219/));

    rerender({ path: IPHONE });
    await waitFor(() => expect(pending.some((p) => p.path === IPHONE)).toBe(true));
    expect(result.current.error).toBeNull();
  });

  it('ignores an answer for the device it just left', async () => {
    vi.stubGlobal('fetch', vi.fn((path: string) => new Promise<Response>((_res, reject) => { pending.push({ path, reject }); })));
    const { result, rerender } = renderHook(({ path }) => useFrames(path), { initialProps: { path: ANDROID } });
    await waitFor(() => expect(pending.some((p) => p.path === ANDROID)).toBe(true));

    rerender({ path: IPHONE });
    await waitFor(() => expect(pending.some((p) => p.path === IPHONE)).toBe(true));
    await act(async () => { pending.find((p) => p.path === ANDROID)!.reject(new Error("error: device '00121646T001219' not found")); });
    expect(result.current.error).toBeNull();
  });
});

describe('useFrames on a screen that does not change', () => {
  it('should keep the picture it has and slow down, and look at once after an action', async () => {
    let picture = 'one';
    const urls: string[] = [];
    const revoked: string[] = [];
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: () => { const u = `blob:${urls.length + 1}`; urls.push(u); return u; },
      revokeObjectURL: (u: string) => { revoked.push(u); },
    }));
    const taken = vi.fn(async () => new Response(new TextEncoder().encode(picture), { status: 200, headers: { 'content-type': 'image/jpeg' } }));
    vi.stubGlobal('fetch', taken);
    const { result, rerender } = renderHook(({ nudge }) => useFrames(ANDROID, { nudge, minIntervalMs: 20 }), { initialProps: { nudge: 0 } });
    await waitFor(() => expect(result.current.src).toBe('blob:1'));
    await waitFor(() => expect(taken).toHaveBeenCalledTimes(2));

    // The same picture: not drawn again, and no third one for a while.
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(urls).toEqual(['blob:1']);
    expect(taken).toHaveBeenCalledTimes(2);

    picture = 'two';
    rerender({ nudge: 1 });
    await waitFor(() => expect(result.current.src).toBe('blob:2'));
    expect(revoked).toContain('blob:1');
  });
});
