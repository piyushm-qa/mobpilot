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
