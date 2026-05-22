# MobPilot Phase 3: DSL Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the `.mob` DSL subsystem — a validated test-script schema, a `DslEngine` that executes scripts against a device, a project/test-file store, and the `POST /api/v1/dsl/execute` + `/api/v1/projects/*` HTTP routes.

**Architecture:** A zod schema in `@mobpilot/shared` defines and validates `.mob` scripts. A `DslEngine` in `@mobpilot/core-engine` walks the script's steps, resolving UI predicates against the live `uiTree` and driving a `DeviceController` (the subset of `DeviceEngine` it needs), applying per-step failure strategies, and returning a `RunResult` trace. A `ProjectStore` lists `.mob` files on disk. New routes register on the existing Fastify server.

**Tech Stack:** zod 3 (schema + validation), `node:fs/promises`, Fastify 5, Vitest.

**Spec:** `docs/superpowers/specs/2026-05-22-mobpilot-linux-design.md` — §5.2, §7, §8, §9. Builds on Phases 0–2 (merged).

**Refinement notes:**
- Spec §5.2 says the DSL is "validated with `ajv`". This plan uses **zod** instead — it gives runtime validation *and* the TypeScript types from one definition, and avoids hand-writing a large JSON Schema. (Phase 4's MCP SDK also uses zod.)
- The Phase 3 action set is **flat** (no nested steps). `if_exists` (conditional branching) is deferred — it adds recursion to the schema and executor and is better added once the core is proven. Web actions (`select_web_context`, `execute_js`) are deferred — web automation does not exist yet. `double_tap`/`long_press`/`scroll`/`drag` are deferred — `tap`/`swipe` cover Phase 3.
- Failure strategies: `abort`, `skip`, `retry`. `replan` (needs the AI agent, Phase 4) and `user` (needs UI) are deferred.
- The **Test Editor** and **Suites & Runs** UI views (spec roadmap Phase 3) are a separate follow-up plan; this plan is the backend they consume.

---

## File structure

```
mobpilot/
├─ packages/
│  ├─ shared/
│  │  ├─ package.json                MODIFY — add zod dependency
│  │  └─ src/
│  │     ├─ dsl.ts                   CREATE — zod schema + inferred DSL types + result types
│  │     └─ index.ts                 MODIFY — re-export ./dsl
│  ├─ core-engine/src/
│  │  ├─ adb/test-utils.ts           MODIFY — add uiNode() builder
│  │  ├─ dsl/
│  │  │  ├─ predicate.ts             CREATE — matchesPredicate, findNodes, center
│  │  │  ├─ substitute.ts            CREATE — substituteParams
│  │  │  └─ engine.ts                CREATE — DeviceController interface + DslEngine
│  │  ├─ project-store.ts            CREATE — ProjectStore
│  │  └─ index.ts                    MODIFY — export DslEngine, ProjectStore
│  └─ http-api/
│     ├─ package.json                (unchanged — zod arrives via @mobpilot/shared)
│     └─ src/
│        ├─ routes/dsl.ts            CREATE — /dsl/execute + /projects routes
│        └─ server.ts                MODIFY — wire DslEngine + ProjectStore, ZodError→400
└─ apps/desktop/src/main/index.ts    MODIFY — pass projectsRoot to startServer
```

---

### Task 1: `.mob` DSL schema and types

**Files:**
- Modify: `packages/shared/package.json`
- Create: `packages/shared/src/dsl.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/dsl.test.ts`

- [ ] **Step 1: Add the `zod` dependency to `packages/shared/package.json`**

Add a `dependencies` block (the file currently has none) so the file reads:

```json
{
  "name": "@mobpilot/shared",
  "version": "0.1.0",
  "private": true,
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "dependencies": {
    "zod": "^3.23.0"
  }
}
```

- [ ] **Step 2: Run `npm install`**

Run: `npm install`
Expected: completes; `zod` is installed.

- [ ] **Step 3: Write the failing test `packages/shared/src/dsl.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { mobScriptSchema } from './dsl';

describe('mobScriptSchema', () => {
  it('accepts a valid script', () => {
    const script = {
      version: 1,
      name: 'login',
      params: { user: 'demo' },
      steps: [
        { action: 'open_app', package: 'com.example' },
        { action: 'tap', predicate: { text: 'Sign in' } },
        { action: 'type', predicate: { resourceId: 'user' }, text: '${user}' },
        { action: 'assert_exists', predicate: { textContains: 'Dashboard' },
          onFailure: { strategy: 'retry', max: 3, backoffMs: 200 } },
      ],
    };
    expect(() => mobScriptSchema.parse(script)).not.toThrow();
  });

  it('rejects an unknown action', () => {
    const bad = { version: 1, name: 'x', steps: [{ action: 'fly' }] };
    expect(() => mobScriptSchema.parse(bad)).toThrow();
  });

  it('rejects a script with the wrong version', () => {
    const bad = { version: 2, name: 'x', steps: [] };
    expect(() => mobScriptSchema.parse(bad)).toThrow();
  });

  it('accepts a bare tap step — predicate/coordinates are validated by the engine at run time', () => {
    expect(() => mobScriptSchema.parse({
      version: 1, name: 'x', steps: [{ action: 'tap' }],
    })).not.toThrow();
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run packages/shared/src/dsl.test.ts`
Expected: FAIL — cannot find module `./dsl`.

- [ ] **Step 5: Create `packages/shared/src/dsl.ts`**

```ts
import { z } from 'zod';

export const predicateSchema = z.object({
  text: z.string().optional(),
  textContains: z.string().optional(),
  textRegex: z.string().optional(),
  resourceId: z.string().optional(),
  className: z.string().optional(),
  contentDesc: z.string().optional(),
  enabled: z.boolean().optional(),
  clickable: z.boolean().optional(),
});

const pointSchema = z.object({ x: z.number(), y: z.number() });

const keySchema = z.enum([
  'HOME', 'BACK', 'MENU', 'POWER',
  'VOLUME_UP', 'VOLUME_DOWN', 'ENTER', 'APP_SWITCH',
]);

export const failureStrategySchema = z.discriminatedUnion('strategy', [
  z.object({ strategy: z.literal('abort') }),
  z.object({ strategy: z.literal('skip') }),
  z.object({
    strategy: z.literal('retry'),
    max: z.number().int().positive(),
    backoffMs: z.number().int().nonnegative(),
  }),
]);

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('open_app'), package: z.string() }),
  z.object({ action: z.literal('kill_app'), package: z.string() }),
  z.object({
    action: z.literal('tap'),
    predicate: predicateSchema.optional(),
    x: z.number().optional(),
    y: z.number().optional(),
  }),
  z.object({
    action: z.literal('swipe'),
    from: pointSchema,
    to: pointSchema,
    durationMs: z.number().int().positive().optional(),
  }),
  z.object({
    action: z.literal('type'),
    predicate: predicateSchema.optional(),
    text: z.string(),
  }),
  z.object({ action: z.literal('press_key'), key: keySchema }),
  z.object({
    action: z.literal('wait_for'),
    predicate: predicateSchema,
    timeoutMs: z.number().int().positive().optional(),
  }),
  z.object({ action: z.literal('delay'), ms: z.number().int().nonnegative() }),
  z.object({ action: z.literal('assert_exists'), predicate: predicateSchema }),
  z.object({
    action: z.literal('assert_count'),
    predicate: predicateSchema,
    count: z.number().int().nonnegative(),
  }),
  z.object({
    action: z.literal('assert_text'),
    predicate: predicateSchema,
    equals: z.string(),
  }),
]);

export const stepSchema = z.intersection(
  actionSchema,
  z.object({ onFailure: failureStrategySchema.optional() }),
);

export const mobScriptSchema = z.object({
  version: z.literal(1),
  name: z.string(),
  params: z.record(z.string()).optional(),
  steps: z.array(stepSchema),
});

export type Predicate = z.infer<typeof predicateSchema>;
export type FailureStrategy = z.infer<typeof failureStrategySchema>;
export type Step = z.infer<typeof stepSchema>;
export type MobScript = z.infer<typeof mobScriptSchema>;

export type StepStatus = 'passed' | 'failed' | 'skipped';

export interface StepResult {
  action: string;
  status: StepStatus;
  durationMs: number;
  error?: string;
}

export interface RunResult {
  name: string;
  status: 'passed' | 'failed';
  steps: StepResult[];
  startedAt: string;   // ISO-8601
  durationMs: number;
}
```

- [ ] **Step 6: Re-export from `packages/shared/src/index.ts`**

Add this line at the end of `packages/shared/src/index.ts`:

```ts
export * from './dsl';
```

- [ ] **Step 7: Run test to verify it passes**

Run: `npx vitest run packages/shared/src/dsl.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 8: Commit**

```bash
git add packages/shared package-lock.json
git commit -m "feat(shared): add .mob DSL zod schema and types"
```

---

### Task 2: predicate matching

**Files:**
- Modify: `packages/core-engine/src/adb/test-utils.ts` (append a `uiNode` builder)
- Create: `packages/core-engine/src/dsl/predicate.ts`
- Test: `packages/core-engine/src/dsl/predicate.test.ts`

- [ ] **Step 1: Append the `uiNode` test-builder to `packages/core-engine/src/adb/test-utils.ts`**

```ts
import type { UiNode } from '@mobpilot/shared';

/** Builds a UiNode for tests, filling unspecified fields with defaults. */
export function uiNode(partial: Partial<UiNode> = {}): UiNode {
  return {
    text: '',
    resourceId: '',
    className: '',
    contentDesc: '',
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    clickable: false,
    enabled: true,
    focused: false,
    children: [],
    ...partial,
  };
}
```

(Add the `import type` at the top of the file with the other imports.)

- [ ] **Step 2: Write the failing test `packages/core-engine/src/dsl/predicate.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { matchesPredicate, findNodes, center } from './predicate';
import { uiNode } from '../adb/test-utils';

describe('matchesPredicate', () => {
  const btn = uiNode({
    text: 'Sign in', resourceId: 'com.app:id/btn',
    className: 'android.widget.Button', clickable: true,
  });

  it('matches on exact text, substring, regex, resourceId', () => {
    expect(matchesPredicate(btn, { text: 'Sign in' })).toBe(true);
    expect(matchesPredicate(btn, { text: 'Sign' })).toBe(false);
    expect(matchesPredicate(btn, { textContains: 'ign' })).toBe(true);
    expect(matchesPredicate(btn, { textRegex: '^Sign' })).toBe(true);
    expect(matchesPredicate(btn, { resourceId: 'com.app:id/btn' })).toBe(true);
  });

  it('ANDs multiple fields and matches booleans', () => {
    expect(matchesPredicate(btn, { text: 'Sign in', clickable: true })).toBe(true);
    expect(matchesPredicate(btn, { text: 'Sign in', clickable: false })).toBe(false);
  });

  it('an empty predicate matches anything', () => {
    expect(matchesPredicate(btn, {})).toBe(true);
  });
});

describe('findNodes', () => {
  it('collects all matching nodes depth-first', () => {
    const tree = uiNode({
      children: [
        uiNode({ text: 'A', className: 'Item' }),
        uiNode({ children: [uiNode({ text: 'B', className: 'Item' })] }),
        uiNode({ text: 'C', className: 'Other' }),
      ],
    });
    const items = findNodes(tree, { className: 'Item' });
    expect(items.map((n) => n.text)).toEqual(['A', 'B']);
  });
});

describe('center', () => {
  it('returns the midpoint of a bounds rect', () => {
    expect(center({ x: 10, y: 20, width: 100, height: 40 })).toEqual({ x: 60, y: 40 });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/dsl/predicate.test.ts`
Expected: FAIL — cannot find module `./predicate`.

- [ ] **Step 4: Create `packages/core-engine/src/dsl/predicate.ts`**

```ts
import type { Bounds, Point, Predicate, UiNode } from '@mobpilot/shared';

/** True when every set field of the predicate matches the node. */
export function matchesPredicate(node: UiNode, p: Predicate): boolean {
  if (p.text !== undefined && node.text !== p.text) return false;
  if (p.textContains !== undefined && !node.text.includes(p.textContains)) return false;
  if (p.textRegex !== undefined && !new RegExp(p.textRegex).test(node.text)) return false;
  if (p.resourceId !== undefined && node.resourceId !== p.resourceId) return false;
  if (p.className !== undefined && node.className !== p.className) return false;
  if (p.contentDesc !== undefined && node.contentDesc !== p.contentDesc) return false;
  if (p.enabled !== undefined && node.enabled !== p.enabled) return false;
  if (p.clickable !== undefined && node.clickable !== p.clickable) return false;
  return true;
}

/** Depth-first collection of every node matching the predicate. */
export function findNodes(root: UiNode, p: Predicate): UiNode[] {
  const out: UiNode[] = [];
  const visit = (n: UiNode): void => {
    if (matchesPredicate(n, p)) out.push(n);
    for (const child of n.children) visit(child);
  };
  visit(root);
  return out;
}

/** The midpoint of a bounds rectangle. */
export function center(b: Bounds): Point {
  return { x: b.x + Math.floor(b.width / 2), y: b.y + Math.floor(b.height / 2) };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/dsl/predicate.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/core-engine/src/dsl/predicate.ts packages/core-engine/src/dsl/predicate.test.ts packages/core-engine/src/adb/test-utils.ts
git commit -m "feat(core-engine): add DSL predicate matching"
```

---

### Task 3: parameter substitution

**Files:**
- Create: `packages/core-engine/src/dsl/substitute.ts`
- Test: `packages/core-engine/src/dsl/substitute.test.ts`

- [ ] **Step 1: Write the failing test `packages/core-engine/src/dsl/substitute.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import type { MobScript } from '@mobpilot/shared';
import { substituteParams } from './substitute';

describe('substituteParams', () => {
  it('replaces ${param} occurrences in string fields', () => {
    const script: MobScript = {
      version: 1,
      name: 'login',
      params: { user: 'demo', pkg: 'com.example' },
      steps: [
        { action: 'open_app', package: '${pkg}' },
        { action: 'type', predicate: { resourceId: 'u' }, text: '${user}' },
      ],
    };
    const out = substituteParams(script);
    expect(out.steps[0]).toEqual({ action: 'open_app', package: 'com.example' });
    expect((out.steps[1] as { text: string }).text).toBe('demo');
  });

  it('leaves unknown placeholders untouched and ignores non-string fields', () => {
    const script: MobScript = {
      version: 1,
      name: 'x',
      params: { a: '1' },
      steps: [{ action: 'delay', ms: 500 }, { action: 'open_app', package: '${missing}' }],
    };
    const out = substituteParams(script);
    expect((out.steps[0] as { ms: number }).ms).toBe(500);
    expect((out.steps[1] as { package: string }).package).toBe('${missing}');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/dsl/substitute.test.ts`
Expected: FAIL — cannot find module `./substitute`.

- [ ] **Step 3: Create `packages/core-engine/src/dsl/substitute.ts`**

```ts
import type { MobScript } from '@mobpilot/shared';

/**
 * Returns a deep copy of the script with every `${name}` placeholder in string
 * fields replaced by the matching `params` value. Unknown placeholders are left
 * verbatim. Non-string fields are untouched.
 */
export function substituteParams(script: MobScript): MobScript {
  const params = script.params ?? {};
  const sub = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return value.replace(/\$\{(\w+)\}/g, (match, key: string) => params[key] ?? match);
    }
    if (Array.isArray(value)) return value.map(sub);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, sub(v)]),
      );
    }
    return value;
  };
  return sub(script) as MobScript;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/dsl/substitute.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/dsl/substitute.ts packages/core-engine/src/dsl/substitute.test.ts
git commit -m "feat(core-engine): add DSL parameter substitution"
```

---

### Task 4: `DslEngine` core — execute, failure strategies, simple actions

**Files:**
- Create: `packages/core-engine/src/dsl/engine.ts`
- Test: `packages/core-engine/src/dsl/engine.test.ts`

- [ ] **Step 1: Write the failing test `packages/core-engine/src/dsl/engine.test.ts`**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/dsl/engine.test.ts`
Expected: FAIL — cannot find module `./engine`.

- [ ] **Step 3: Create `packages/core-engine/src/dsl/engine.ts`**

```ts
import type {
  KeyCode, MobScript, Point, RunResult, Step, StepResult, UiNode,
} from '@mobpilot/shared';
import { mobScriptSchema } from '@mobpilot/shared';
import { delay } from '../util';
import { substituteParams } from './substitute';

/** The subset of DeviceEngine that the DslEngine drives. */
export interface DeviceController {
  launchApp(id: string, pkg: string): Promise<void>;
  killApp(id: string, pkg: string): Promise<void>;
  tap(id: string, x: number, y: number): Promise<void>;
  swipe(id: string, from: Point, to: Point, durationMs?: number): Promise<void>;
  inputText(id: string, text: string): Promise<void>;
  pressKey(id: string, key: KeyCode): Promise<void>;
  uiTree(id: string): Promise<UiNode>;
}

export class DslEngine {
  constructor(private readonly engine: DeviceController) {}

  /** Validates, substitutes params, and runs the script; returns a RunResult. */
  async execute(deviceId: string, raw: unknown): Promise<RunResult> {
    const parsed = mobScriptSchema.safeParse(raw);
    if (!parsed.success) {
      // Named so the HTTP layer can map it to 400 without importing zod.
      const error = new Error(`invalid .mob script: ${parsed.error.message}`);
      error.name = 'DslValidationError';
      throw error;
    }
    const script: MobScript = substituteParams(parsed.data);
    const t0 = Date.now();
    const startedAt = new Date(t0).toISOString();
    const steps: StepResult[] = [];
    for (const step of script.steps) {
      const result = await this.runStep(deviceId, step);
      steps.push(result);
      // A 'failed' status only occurs for the abort/retry strategies (skip
      // yields 'skipped'); a genuine failure stops the run.
      if (result.status === 'failed') break;
    }
    const status = steps.some((s) => s.status === 'failed') ? 'failed' : 'passed';
    return { name: script.name, status, steps, startedAt, durationMs: Date.now() - t0 };
  }

  /** Runs one step, applying its failure strategy; never throws. */
  private async runStep(deviceId: string, step: Step): Promise<StepResult> {
    const fs = step.onFailure ?? { strategy: 'abort' as const };
    const maxAttempts = fs.strategy === 'retry' ? fs.max : 1;
    const t0 = Date.now();
    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        await this.dispatch(deviceId, step);
        return { action: step.action, status: 'passed', durationMs: Date.now() - t0 };
      } catch (err) {
        lastError = err;
        if (fs.strategy === 'retry' && attempt < maxAttempts - 1) {
          await delay(fs.backoffMs * 2 ** attempt);
        }
      }
    }
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    return {
      action: step.action,
      status: fs.strategy === 'skip' ? 'skipped' : 'failed',
      durationMs: Date.now() - t0,
      error: message,
    };
  }

  /** Executes a single step's action; throws on failure. */
  private async dispatch(deviceId: string, step: Step): Promise<void> {
    switch (step.action) {
      case 'open_app':
        return this.engine.launchApp(deviceId, step.package);
      case 'kill_app':
        return this.engine.killApp(deviceId, step.package);
      case 'press_key':
        return this.engine.pressKey(deviceId, step.key);
      case 'swipe':
        return this.engine.swipe(deviceId, step.from, step.to, step.durationMs);
      case 'delay':
        return delay(step.ms);
      default:
        // Unreachable after zod validation; the cast keeps it type-safe once
        // the switch covers every action (`step` narrows to `never`).
        throw new Error(
          `DSL action not implemented: ${(step as { action: string }).action}`,
        );
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/dsl/engine.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/dsl/engine.ts packages/core-engine/src/dsl/engine.test.ts
git commit -m "feat(core-engine): add DslEngine core with failure strategies"
```

---

### Task 5: `DslEngine` — predicate actions (`tap`, `type`)

**Files:**
- Modify: `packages/core-engine/src/dsl/engine.ts`
- Modify: `packages/core-engine/src/dsl/engine.test.ts`

- [ ] **Step 1: Append failing tests to `engine.test.ts`**

```ts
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/core-engine/src/dsl/engine.test.ts`
Expected: FAIL — `DSL action not implemented: tap`.

- [ ] **Step 3: Update `engine.ts`**

Add the import at the top:

```ts
import type { Predicate } from '@mobpilot/shared';
import { findNodes, center } from './predicate';
```

Add this private helper to the `DslEngine` class:

```ts
  /** Returns the first node matching the predicate, or throws. */
  private async resolveOne(deviceId: string, predicate: Predicate): Promise<UiNode> {
    const matches = findNodes(await this.engine.uiTree(deviceId), predicate);
    const node = matches[0];
    if (!node) throw new Error(`no node matched predicate ${JSON.stringify(predicate)}`);
    return node;
  }
```

Add these two `case`s to the `dispatch` switch, immediately before the `default:` case:

```ts
      case 'tap': {
        if (step.x !== undefined && step.y !== undefined) {
          return this.engine.tap(deviceId, step.x, step.y);
        }
        if (!step.predicate) {
          throw new Error('tap requires a predicate or x/y coordinates');
        }
        const node = await this.resolveOne(deviceId, step.predicate);
        const point = center(node.bounds);
        return this.engine.tap(deviceId, point.x, point.y);
      }
      case 'type': {
        if (step.predicate) {
          const node = await this.resolveOne(deviceId, step.predicate);
          const point = center(node.bounds);
          await this.engine.tap(deviceId, point.x, point.y);
        }
        return this.engine.inputText(deviceId, step.text);
      }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run packages/core-engine/src/dsl/engine.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/dsl/engine.ts packages/core-engine/src/dsl/engine.test.ts
git commit -m "feat(core-engine): add DSL tap and type actions"
```

---

### Task 6: `DslEngine` — `wait_for`

**Files:**
- Modify: `packages/core-engine/src/dsl/engine.ts`
- Modify: `packages/core-engine/src/dsl/engine.test.ts`

- [ ] **Step 1: Append a failing test to `engine.test.ts`**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/dsl/engine.test.ts`
Expected: FAIL — `DSL action not implemented: wait_for`.

- [ ] **Step 3: Update `engine.ts`**

Add this private helper to the `DslEngine` class:

```ts
  /** Polls the UI tree until the predicate matches or the timeout elapses. */
  private async waitFor(
    deviceId: string,
    predicate: Predicate,
    timeoutMs: number,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    const pollMs = 250;
    for (;;) {
      const matches = findNodes(await this.engine.uiTree(deviceId), predicate);
      if (matches.length > 0) return;
      if (Date.now() >= deadline) {
        throw new Error(`wait_for timed out after ${timeoutMs}ms`);
      }
      await delay(pollMs);
    }
  }
```

Add this `case` to the `dispatch` switch, before `default:`:

```ts
      case 'wait_for':
        return this.waitFor(deviceId, step.predicate, step.timeoutMs ?? 5000);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/dsl/engine.test.ts`
Expected: PASS (10 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/dsl/engine.ts packages/core-engine/src/dsl/engine.test.ts
git commit -m "feat(core-engine): add DSL wait_for action"
```

---

### Task 7: `DslEngine` — assertions

**Files:**
- Modify: `packages/core-engine/src/dsl/engine.ts`
- Modify: `packages/core-engine/src/dsl/engine.test.ts`

- [ ] **Step 1: Append failing tests to `engine.test.ts`**

```ts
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/core-engine/src/dsl/engine.test.ts`
Expected: FAIL — `DSL action not implemented: assert_exists`.

- [ ] **Step 3: Update `engine.ts`**

Add these three `case`s to the `dispatch` switch, before `default:`:

```ts
      case 'assert_exists': {
        const matches = findNodes(await this.engine.uiTree(deviceId), step.predicate);
        if (matches.length === 0) {
          throw new Error(`assert_exists: no node matched ${JSON.stringify(step.predicate)}`);
        }
        return;
      }
      case 'assert_count': {
        const matches = findNodes(await this.engine.uiTree(deviceId), step.predicate);
        if (matches.length !== step.count) {
          throw new Error(`assert_count: expected ${step.count}, found ${matches.length}`);
        }
        return;
      }
      case 'assert_text': {
        const node = await this.resolveOne(deviceId, step.predicate);
        if (node.text !== step.equals) {
          throw new Error(`assert_text: expected "${step.equals}", got "${node.text}"`);
        }
        return;
      }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run packages/core-engine/src/dsl/engine.test.ts`
Expected: PASS (13 tests).

- [ ] **Step 5: Run the full core-engine suite and type-check**

Run: `npx vitest run packages/core-engine`
Expected: PASS — all suites green.

Run: `npx tsc --noEmit -p packages/core-engine/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/core-engine/src/dsl/engine.ts packages/core-engine/src/dsl/engine.test.ts
git commit -m "feat(core-engine): add DSL assertion actions"
```

---

### Task 8: `ProjectStore`

**Files:**
- Create: `packages/core-engine/src/project-store.ts`
- Test: `packages/core-engine/src/project-store.test.ts`

- [ ] **Step 1: Write the failing test `packages/core-engine/src/project-store.test.ts`**

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectStore } from './project-store';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mobpilot-test-'));
  await mkdir(join(root, 'checkout'), { recursive: true });
  await writeFile(join(root, 'checkout', 'login.mob'), '{"version":1,"name":"login","steps":[]}');
  await writeFile(join(root, 'checkout', 'notes.txt'), 'ignore me');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('ProjectStore', () => {
  it('lists project directories and their .mob test names', async () => {
    const store = new ProjectStore(root);
    const projects = await store.listProjects();
    expect(projects).toEqual([{ id: 'checkout', name: 'checkout', tests: ['login'] }]);
  });

  it('returns an empty list when the root does not exist', async () => {
    const store = new ProjectStore(join(root, 'does-not-exist'));
    expect(await store.listProjects()).toEqual([]);
  });

  it('reads and JSON-parses a .mob file', async () => {
    const store = new ProjectStore(root);
    const script = await store.readScript('checkout', 'login');
    expect(script).toEqual({ version: 1, name: 'login', steps: [] });
  });

  it('rejects path-traversal in the project id or test name', async () => {
    const store = new ProjectStore(root);
    await expect(store.readScript('../etc', 'login')).rejects.toThrow('invalid');
    await expect(store.readScript('checkout', '../../secret')).rejects.toThrow('invalid');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/project-store.test.ts`
Expected: FAIL — cannot find module `./project-store`.

- [ ] **Step 3: Create `packages/core-engine/src/project-store.ts`**

```ts
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Project {
  id: string;
  name: string;
  tests: string[];   // .mob file names without the extension
}

// A project id / test name may only be alphanumerics, `_` and `-`. This
// allowlist rejects empty strings, `.`, `..`, path separators, and anything
// else that could escape or bypass the projects-root subdirectory mapping.
const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/;

function assertSafeSegment(segment: string): void {
  if (!SAFE_SEGMENT.test(segment)) {
    // Named so the HTTP layer maps a bad URL segment to 400, not 500.
    const error = new Error(`invalid path segment: ${segment}`);
    error.name = 'InvalidSegmentError';
    throw error;
  }
}

/** Lists `.mob` test projects under a root directory. */
export class ProjectStore {
  constructor(private readonly root: string) {}

  async listProjects(): Promise<Project[]> {
    let entries;
    try {
      entries = await readdir(this.root, { withFileTypes: true });
    } catch (err) {
      // A missing root is fine (no projects yet); anything else is a real error.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      return [];
    }
    const projects: Project[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const files = await readdir(join(this.root, entry.name));
      const tests = files
        .filter((f) => f.endsWith('.mob'))
        .map((f) => f.slice(0, -'.mob'.length))
        .sort();
      projects.push({ id: entry.name, name: entry.name, tests });
    }
    return projects.sort((a, b) => a.id.localeCompare(b.id));
  }

  /** Reads a `.mob` file and returns the parsed (unvalidated) JSON. */
  async readScript(projectId: string, name: string): Promise<unknown> {
    assertSafeSegment(projectId);
    assertSafeSegment(name);
    const filePath = join(this.root, projectId, `${name}.mob`);
    try {
      return JSON.parse(await readFile(filePath, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        // Named so the HTTP layer maps a missing test file to 404.
        const e = new Error(`test not found: ${projectId}/${name}`);
        e.name = 'TestNotFoundError';
        throw e;
      }
      throw err;
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/project-store.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/project-store.ts packages/core-engine/src/project-store.test.ts
git commit -m "feat(core-engine): add ProjectStore for .mob files"
```

---

### Task 9: export the DSL API from core-engine

**Files:**
- Modify: `packages/core-engine/src/index.ts`

- [ ] **Step 1: Replace `packages/core-engine/src/index.ts`**

```ts
export { DeviceEngine } from './device-engine';
export { DeviceWatcher } from './device-watcher';
export { AdbClient } from './adb/client';
export { AdbError } from './adb/exec';
export { DslEngine, type DeviceController } from './dsl/engine';
export { ProjectStore, type Project } from './project-store';
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/core-engine/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add packages/core-engine/src/index.ts
git commit -m "feat(core-engine): export DslEngine and ProjectStore"
```

---

### Task 10: DSL HTTP routes

**Files:**
- Create: `packages/http-api/src/routes/dsl.ts`

- [ ] **Step 1: Create `packages/http-api/src/routes/dsl.ts`**

```ts
import type { FastifyInstance } from 'fastify';
import type { DslEngine, ProjectStore } from '@mobpilot/core-engine';

export function registerDslRoutes(
  app: FastifyInstance,
  dslEngine: DslEngine,
  projectStore: ProjectStore,
): void {
  app.post<{ Body: { deviceId: string; script: unknown } }>(
    '/api/v1/dsl/execute',
    (req) => dslEngine.execute(req.body.deviceId, req.body.script),
  );

  app.get('/api/v1/projects', () => projectStore.listProjects());

  app.post<{ Params: { id: string; name: string }; Body: { deviceId: string } }>(
    '/api/v1/projects/:id/tests/:name/run',
    async (req) => {
      const script = await projectStore.readScript(req.params.id, req.params.name);
      return dslEngine.execute(req.body.deviceId, script);
    },
  );
}
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0. (`routes/dsl.ts` imports only Fastify types and `@mobpilot/core-engine`; nothing imports it yet.)

- [ ] **Step 3: Commit**

```bash
git add packages/http-api/src/routes/dsl.ts
git commit -m "feat(http-api): add DSL execute and project routes"
```

---

### Task 11: wire DSL routes into the server

**Files:**
- Modify: `packages/http-api/src/server.ts`
- Modify: `packages/http-api/src/server.test.ts`

- [ ] **Step 1: Append failing tests to `server.test.ts`**

```ts
describe('HTTP API — DSL', () => {
  it('POST /api/v1/dsl/execute runs a script and returns a RunResult', async () => {
    const app = testServer();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/dsl/execute',
      payload: {
        deviceId: 'EMU1',
        script: { version: 1, name: 'noop', steps: [{ action: 'delay', ms: 1 }] },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('passed');
    expect(res.json().name).toBe('noop');
    await app.close();
  });

  it('maps an invalid script to a 400', async () => {
    const app = testServer();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/dsl/execute',
      payload: { deviceId: 'EMU1', script: { version: 1, name: 'x', steps: [{ action: 'fly' }] } },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it('GET /api/v1/projects returns an array', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects' });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
    await app.close();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: FAIL — `POST /api/v1/dsl/execute` returns 404 (route not registered).

- [ ] **Step 3: Update `packages/http-api/src/server.ts`**

Add the imports at the top:

```ts
import { DslEngine, ProjectStore } from '@mobpilot/core-engine';
import { registerDslRoutes } from './routes/dsl';
```

Change `ServerOptions` to add a `projectsRoot`:

```ts
export interface ServerOptions {
  watchIntervalMs?: number;
  metricsIntervalMs?: number;
  projectsRoot?: string;
}
```

(If `ServerOptions` is currently `export type ServerOptions = StreamOptions;`, replace that line with the interface above. The new `ServerOptions` is structurally a superset of `StreamOptions`, so `opts` is still accepted by `registerStreamRoutes`. Drop the now-unused `type StreamOptions` from the `./routes/streams` import — keep only `registerStreamRoutes`.)

Replace the `setErrorHandler` call so DSL/project errors map to the right status:

```ts
  app.setErrorHandler((err, _req, reply) => {
    // Fastify 5 types the error param as `unknown`; narrow before reading fields.
    const message = err instanceof Error ? err.message : String(err);
    const name = err instanceof Error ? err.name : '';
    // 400: invalid .mob script or bad path segment. 404: project/test not found.
    let status = 500;
    if (name === 'DslValidationError' || name === 'InvalidSegmentError') status = 400;
    else if (name === 'TestNotFoundError') status = 404;
    void reply.status(status).send({ error: message });
  });
```

`DslEngine.execute` names a bad-script error `DslValidationError`; `ProjectStore`
names a bad path segment `InvalidSegmentError` and a missing test `TestNotFoundError`.

In `createServer`, after the existing `registerStreamRoutes(app, engine, opts)` line, add:

```ts
  const dslEngine = new DslEngine(engine);
  const projectStore = new ProjectStore(opts.projectsRoot ?? './mobpilot-projects');
  registerDslRoutes(app, dslEngine, projectStore);
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Verify the package type-checks**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/http-api/src/server.ts packages/http-api/src/server.test.ts
git commit -m "feat(http-api): wire DSL routes and ZodError-to-400 handling"
```

---

### Task 12: project-run route integration test

**Files:**
- Create: `packages/http-api/src/dsl-projects.test.ts`

- [ ] **Step 1: Write the test `packages/http-api/src/dsl-projects.test.ts`**

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeviceEngine, AdbClient } from '@mobpilot/core-engine';
import { fakeRunner, argsInclude } from '@mobpilot/core-engine/src/adb/test-utils';
import { createServer } from './server';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mobpilot-proj-'));
  await mkdir(join(root, 'smoke'), { recursive: true });
  await writeFile(
    join(root, 'smoke', 'launch.mob'),
    JSON.stringify({
      version: 1,
      name: 'launch',
      steps: [{ action: 'delay', ms: 1 }],
    }),
  );
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function serverWithProjects() {
  // The engine never reaches adb for a delay-only script, but a runner is required.
  const engine = new DeviceEngine(
    new AdbClient(fakeRunner([{ match: argsInclude('devices'), out: '' }])),
  );
  return createServer(engine, { projectsRoot: root });
}

describe('project test runs', () => {
  it('lists the project and its tests', async () => {
    const app = serverWithProjects();
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects' });
    expect(res.json()).toEqual([{ id: 'smoke', name: 'smoke', tests: ['launch'] }]);
    await app.close();
  });

  it('runs a stored .mob test by project and name', async () => {
    const app = serverWithProjects();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/projects/smoke/tests/launch/run',
      payload: { deviceId: 'EMU1' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe('launch');
    expect(res.json().status).toBe('passed');
    await app.close();
  });
});
```

- [ ] **Step 2: Run test to verify it passes**

Run: `npx vitest run packages/http-api/src/dsl-projects.test.ts`
Expected: PASS (2 tests). The DSL routes were wired in Task 11, so this integration test should pass on first run. If it FAILS, fix the defect in `routes/dsl.ts` or `server.ts`.

- [ ] **Step 3: Run the full suite**

Run: `npm test`
Expected: PASS — every package's suite green.

- [ ] **Step 4: Commit**

```bash
git add packages/http-api/src/dsl-projects.test.ts
git commit -m "test(http-api): add project test-run integration test"
```

---

### Task 13: Electron app — projects directory

**Files:**
- Modify: `apps/desktop/src/main/index.ts`

- [ ] **Step 1: Update `apps/desktop/src/main/index.ts`**

Add the imports at the top (alongside the existing `node:path` import):

```ts
import { mkdirSync } from 'node:fs';
```

In the `app.whenReady()` callback, replace the `startServer(engine)` call with a version that passes a `projectsRoot` under the app's user-data directory:

```ts
  const projectsRoot = join(app.getPath('userData'), 'projects');
  mkdirSync(projectsRoot, { recursive: true });
  startServer(engine, 8686, { projectsRoot })
    .then((srv) => {
      httpServer = srv;
      console.log('MobPilot HTTP API listening on http://127.0.0.1:8686');
    })
    .catch((err: unknown) => {
      console.error('Failed to start MobPilot HTTP API:', err);
    });
```

(The rest of the `whenReady` callback — `new DeviceEngine()`, `registerIpc`, `createWindow`, the `activate` handler — stays unchanged.)

- [ ] **Step 2: Verify the app builds**

Run: `npm run build`
Expected: `electron-vite build` completes with no errors; `apps/desktop/out/` produced.

- [ ] **Step 3: Run the full test suite**

Run: `npm test`
Expected: PASS — every suite green.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src/main/index.ts
git commit -m "feat(desktop): serve .mob projects from the user-data directory"
```

---

## Definition of done

- `npm test` passes — the DSL schema, predicate matching, parameter substitution, the `DslEngine` (all actions + failure strategies), the `ProjectStore`, and the DSL HTTP routes are all covered.
- `npm run build` produces `apps/desktop/out/` with no errors.
- `POST /api/v1/dsl/execute` validates a `.mob` script (zod → 400 on bad input) and runs it against a device, returning a `RunResult`.
- `GET /api/v1/projects` and `POST /api/v1/projects/:id/tests/:name/run` serve the on-disk `.mob` project store.
- The Electron app serves projects from `<userData>/projects`.

## Notes for later phases (not in scope here)

- **Test Editor + Suites & Runs UI views** (spec roadmap Phase 3) are the next plan — a Monaco `.mob` editor and a run-history view, both consuming these routes.
- Phase 4 (MCP server + Claude CLI orchestrator) exposes `execute_dsl` / `test_run` MCP tools that call `POST /dsl/execute` and the project routes.
- Deferred DSL features: `if_exists` conditional branching, `double_tap`/`long_press`/`scroll`/`drag`, web actions (`select_web_context`/`execute_js`), `capture`, `assert_screen_changed`, and the `replan`/`user` failure strategies.
- Phase 5 persists each `RunResult` to SQLite for the Results view.
