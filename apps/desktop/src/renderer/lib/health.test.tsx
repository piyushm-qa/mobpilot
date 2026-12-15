// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

const invalidateAll = vi.fn();
vi.mock('./api', () => ({ API_BASE: 'http://127.0.0.1:8686' }));
vi.mock('./query', () => ({ invalidateAll: () => invalidateAll() }));
const { useServiceHealth } = await import('./health');

/** What the next checks answer: true = healthy, false = no connection. */
let answers: boolean[] = [];
const ok = () => Promise.resolve(new Response('{}', { status: 200 }));
const refused = () => Promise.reject(new TypeError('Failed to fetch'));
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  invalidateAll.mockReset();
  answers = [];
  vi.stubGlobal('fetch', vi.fn(() => ((answers.shift() ?? true) ? ok() : refused())));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('useServiceHealth', () => {
  it('should not report a lost service for one or two late answers, nor reload every list', async () => {
    answers = [true, false, false, true];
    const { result } = renderHook(() => useServiceHealth());
    await pass(12_000);
    expect(result.current.online).toBe(true);
    expect(invalidateAll).not.toHaveBeenCalled();
  });

  it('should report a service that stays away within seconds, and reload once it is back', async () => {
    answers = [true, false, false, false, false];
    const { result } = renderHook(() => useServiceHealth());
    await pass(5000 + 3000);
    expect(result.current.online).toBe(false);

    await pass(6000);
    expect(result.current.online).toBe(true);
    expect(invalidateAll).toHaveBeenCalledTimes(1);
  });

  it('should not count a check whose own timer came late: the window was busy, not the service', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('fetch', vi.fn(() => { now += 9000; return Promise.reject(new DOMException('timed out', 'TimeoutError')); }));
    const { result } = renderHook(() => useServiceHealth());
    await pass(20_000);
    expect(result.current.online).toBe(true);
  });
});
