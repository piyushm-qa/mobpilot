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

  it('runs kill_app', async () => {
    const { ctrl, calls } = fakeController();
    const engine = new DslEngine(ctrl);
    const result = await engine.execute('EMU1', {
      version: 1, name: 'x', steps: [{ action: 'kill_app', package: 'com.example' }],
    });
    expect(result.status).toBe('passed');
    expect(calls).toEqual(['kill:com.example']);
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

  it('retry exhaustion fails the step and aborts the run', async () => {
    const { ctrl } = fakeController();
    ctrl.launchApp = async () => { throw new Error('always fails'); };
    const engine = new DslEngine(ctrl);
    const result = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [
        { action: 'open_app', package: 'a',
          onFailure: { strategy: 'retry', max: 2, backoffMs: 0 } },
        { action: 'press_key', key: 'HOME' },
      ],
    });
    expect(result.status).toBe('failed');
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]!.status).toBe('failed');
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

describe('DslEngine — predicate actions', () => {
  const tree = uiNode({
    children: [
      uiNode({ text: 'Sign in', bounds: { x: 0, y: 0, width: 200, height: 100 } }),
      uiNode({ resourceId: 'user', bounds: { x: 0, y: 200, width: 100, height: 50 } }),
    ],
  });

  it('tap resolves a predicate to the matched node centre', async () => {
    const { ctrl, calls } = fakeController(tree);
    const engine = new DslEngine(ctrl);
    const result = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'tap', predicate: { text: 'Sign in' } }],
    });
    expect(result.status).toBe('passed');
    expect(calls).toContain('tap:100,50');
  });

  it('tap uses explicit coordinates when given', async () => {
    const { ctrl, calls } = fakeController(tree);
    const engine = new DslEngine(ctrl);
    await engine.execute('EMU1', {
      version: 1, name: 'x', steps: [{ action: 'tap', x: 7, y: 9 }],
    });
    expect(calls).toContain('tap:7,9');
  });

  it('tap fails when the predicate matches nothing', async () => {
    const { ctrl } = fakeController(tree);
    const engine = new DslEngine(ctrl);
    const result = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'tap', predicate: { text: 'Missing' } }],
    });
    expect(result.status).toBe('failed');
    expect(result.steps[0]!.error).toContain('no node matched');
  });

  it('type taps the predicate node then inputs text', async () => {
    const { ctrl, calls } = fakeController(tree);
    const engine = new DslEngine(ctrl);
    await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'type', predicate: { resourceId: 'user' }, text: 'hello' }],
    });
    expect(calls).toEqual(['tap:50,225', 'text:hello']);
  });
});

describe('DslEngine — wait_for', () => {
  it('passes once a matching node appears, fails on timeout', async () => {
    // uiTree returns an empty tree twice, then a tree with the target.
    let poll = 0;
    const target = uiNode({ children: [uiNode({ text: 'Ready' })] });
    const { ctrl } = fakeController();
    ctrl.uiTree = async () => {
      poll += 1;
      return poll >= 3 ? target : uiNode();
    };
    const engine = new DslEngine(ctrl);

    const ok = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'wait_for', predicate: { text: 'Ready' }, timeoutMs: 2000 }],
    });
    expect(ok.status).toBe('passed');

    const timeout = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'wait_for', predicate: { text: 'NeverShows' }, timeoutMs: 80 }],
    });
    expect(timeout.status).toBe('failed');
    expect(timeout.steps[0]!.error).toContain('timed out');
  });
});

describe('DslEngine — assertions', () => {
  const tree = uiNode({
    children: [
      uiNode({ text: 'Dashboard', className: 'Header' }),
      uiNode({ text: 'Row', className: 'Item' }),
      uiNode({ text: 'Row', className: 'Item' }),
    ],
  });

  it('assert_exists passes when a node matches, fails when none does', async () => {
    const engine = new DslEngine(fakeController(tree).ctrl);
    const ok = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'assert_exists', predicate: { text: 'Dashboard' } }],
    });
    expect(ok.status).toBe('passed');
    const bad = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'assert_exists', predicate: { text: 'Nope' } }],
    });
    expect(bad.status).toBe('failed');
  });

  it('assert_count checks the number of matches', async () => {
    const engine = new DslEngine(fakeController(tree).ctrl);
    const ok = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'assert_count', predicate: { className: 'Item' }, count: 2 }],
    });
    expect(ok.status).toBe('passed');
    const bad = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'assert_count', predicate: { className: 'Item' }, count: 5 }],
    });
    expect(bad.status).toBe('failed');
    expect(bad.steps[0]!.error).toContain('expected 5');
  });

  it('assert_text compares the matched node text', async () => {
    const engine = new DslEngine(fakeController(tree).ctrl);
    const ok = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'assert_text', predicate: { className: 'Header' }, equals: 'Dashboard' }],
    });
    expect(ok.status).toBe('passed');
    const bad = await engine.execute('EMU1', {
      version: 1, name: 'x',
      steps: [{ action: 'assert_text', predicate: { className: 'Header' }, equals: 'Wrong' }],
    });
    expect(bad.status).toBe('failed');
  });
});
