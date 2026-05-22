import { describe, it, expect } from 'vitest';
import type { KeyCode, Point, UiNode } from '@mobpilot/shared';
import { DslEngine, type DeviceController } from './engine';
import { uiNode } from '../adb/test-utils';

/** A recording fake DeviceController. `uiTree` returns `tree`. */
function fakeController(tree: UiNode = uiNode()): {
  ctrl: DeviceController;
  calls: string[];
} {
  const calls: string[] = [];
  const ctrl: DeviceController = {
    launchApp: async (_id: string, pkg: string) => { calls.push(`launch:${pkg}`); },
    killApp: async (_id: string, pkg: string) => { calls.push(`kill:${pkg}`); },
    tap: async (_id: string, x: number, y: number) => { calls.push(`tap:${x},${y}`); },
    swipe: async (_id: string, f: Point, t: Point) => {
      calls.push(`swipe:${f.x},${f.y}->${t.x},${t.y}`);
    },
    inputText: async (_id: string, text: string) => { calls.push(`text:${text}`); },
    pressKey: async (_id: string, key: KeyCode) => { calls.push(`key:${key}`); },
    uiTree: async () => tree,
  };
  return { ctrl, calls };
}

describe('DslEngine — simple actions', () => {
  it('runs open_app, press_key, swipe, delay and reports a passing run', async () => {
    const { ctrl, calls } = fakeController();
    const engine = new DslEngine(ctrl);
    const result = await engine.execute('EMU1', {
      version: 1,
      name: 'simple',
      steps: [
        { action: 'open_app', package: 'com.example' },
        { action: 'press_key', key: 'BACK' },
        { action: 'swipe', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } },
        { action: 'delay', ms: 1 },
      ],
    });
    expect(result.status).toBe('passed');
    expect(result.steps.map((s) => s.status)).toEqual(['passed', 'passed', 'passed', 'passed']);
    expect(calls).toEqual(['launch:com.example', 'key:BACK', 'swipe:1,2->3,4']);
  });

  it('rejects an invalid script', async () => {
    const { ctrl } = fakeController();
    const engine = new DslEngine(ctrl);
    await expect(engine.execute('EMU1', { version: 1, name: 'x', steps: [{ action: 'nope' }] }))
      .rejects.toThrow();
  });
});

describe('DslEngine — failure strategies', () => {
  it('aborts the run on the first failed step by default', async () => {
    const { ctrl } = fakeController();
    ctrl.launchApp = async () => { throw new Error('boom'); };
    const engine = new DslEngine(ctrl);
    const result = await engine.execute('EMU1', {
      version: 1,
      name: 'x',
      steps: [
        { action: 'open_app', package: 'a' },
        { action: 'press_key', key: 'HOME' },
      ],
    });
    expect(result.status).toBe('failed');
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]!.status).toBe('failed');
  });

  it('skip marks the step skipped and continues; the run still passes', async () => {
    const { ctrl } = fakeController();
    ctrl.launchApp = async () => { throw new Error('boom'); };
    const engine = new DslEngine(ctrl);
    const result = await engine.execute('EMU1', {
      version: 1,
      name: 'x',
      steps: [
        { action: 'open_app', package: 'a', onFailure: { strategy: 'skip' } },
        { action: 'press_key', key: 'HOME' },
      ],
    });
    expect(result.status).toBe('passed');
    expect(result.steps.map((s) => s.status)).toEqual(['skipped', 'passed']);
  });

  it('retry re-attempts a step until it succeeds', async () => {
    const { ctrl } = fakeController();
    let attempts = 0;
    ctrl.launchApp = async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('flaky');
    };
    const engine = new DslEngine(ctrl);
    const result = await engine.execute('EMU1', {
      version: 1,
      name: 'x',
      steps: [
        { action: 'open_app', package: 'a',
          onFailure: { strategy: 'retry', max: 3, backoffMs: 0 } },
      ],
    });
    expect(result.status).toBe('passed');
    expect(attempts).toBe(3);
  });
});
