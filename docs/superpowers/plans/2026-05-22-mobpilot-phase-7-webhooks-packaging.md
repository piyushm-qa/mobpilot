# MobPilot Phase 7: Webhooks, Polish, Packaging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the last spec features — outbound webhooks (with retry/backoff), `stopEmulator`, port forwarding — and configure electron-builder so the desktop app ships as a real installable `.deb` / `.AppImage` / `.rpm`.

**Architecture:** A new `@mobpilot/webhooks` package owns three primitives — `EventBus` (pub/sub with an async-iterable adapter for SSE), `WebhookStore` (a single JSON file of registrations), `WebhookDispatcher` (subscribes to the bus and POSTs each event to every registration with exponential backoff). The HTTP API gains one `EventBus` per server: a singleton `DeviceWatcher` feeds device-connect/disconnect events into it, the bridge routes feed `bridge.up`/`bridge.down` into it, `/events` SSE consumes from it (replacing the per-request watcher), and the webhook dispatcher also subscribes. The Electron main process resolves `mcpServerPath` differently in `app.isPackaged` mode (under `process.resourcesPath`) and `electron-builder.yml` copies `mcp-server/dist/` into the packaged app via `extraResources`.

**Tech Stack:** `node:fs/promises`, `node:crypto`, Fastify 5, electron-builder 25, Vitest.

**Spec:** `docs/superpowers/specs/2026-05-22-mobpilot-linux-design.md` — §5.3, §5.4, §8, §19. Builds on Phases 0–6 (merged).

**Refinement notes:**
- The deferred **UI views** (Test Editor, Suites & Runs, Agent/Live-Test, Results, Metrics, Logs, Design, Settings) remain a separate follow-up plan after Phase 7 lands.
- **Bridge "down" event** is emitted when `stopBridge` is called. Detection of a *crashed* bridge is future work — Phase 1's lightweight readiness check has no crash detector.
- **`/events` SSE refactor**: the route now subscribes to the shared `EventBus` instead of constructing its own per-request `DeviceWatcher`. One watcher loop runs per server, not N. The Phase 2 final review flagged this explicitly as worth doing once subscriber count grows; webhooks make it grow.
- **Diff-result persistence** stays deferred — Phase 5/6 followups, not Phase 7.
- **Webhook signing** (HMAC of body) is out of scope for Phase 7 — webhooks fire from localhost to user-configured URLs the user trusts. A future hardening pass can add it.
- **Packaging verification:** `npm run build` is verified in tests; `npm run package` produces real installers but is a manual/CI step — not run in automated test (it takes minutes and may need a code-signing setup).

---

## File structure

```
mobpilot/
├─ packages/
│  ├─ shared/src/index.ts                 MODIFY — extend DeviceEventType
│  ├─ webhooks/                           CREATE — EventBus + WebhookStore + Dispatcher
│  │  ├─ package.json
│  │  ├─ tsconfig.json
│  │  └─ src/
│  │     ├─ event-bus.ts                  EventBus (pub/sub + async iterable)
│  │     ├─ store.ts                      WebhookStore (single JSON file)
│  │     ├─ dispatcher.ts                 WebhookDispatcher (POST + backoff)
│  │     └─ index.ts                      public exports
│  ├─ core-engine/src/
│  │  ├─ device-engine.ts                 MODIFY — forwardPort/reversePort/stopEmulator
│  │  └─ device-engine.test.ts            MODIFY — gesture-style tests for the three methods
│  └─ http-api/
│     ├─ package.json                     MODIFY — add @mobpilot/webhooks
│     └─ src/
│        ├─ routes/devices.ts             MODIFY — bridge routes emit bridge events
│        ├─ routes/events.ts              CREATE — extracted /events SSE (was inline)
│        ├─ routes/webhooks.ts            CREATE — webhook register/list/delete
│        ├─ routes/devices.ts             MODIFY — POST /devices/:id/forward
│        ├─ routes/emulators.ts           MODIFY — DELETE /emulators/:id
│        ├─ routes/streams.ts             MODIFY — drop the local /events handler
│        └─ server.ts                     MODIFY — create EventBus, start watcher feeder, wire dispatcher
└─ apps/desktop/
   ├─ electron-builder.yml                MODIFY — extraResources for mcp-server
   └─ src/main/index.ts                   MODIFY — app.isPackaged path resolution
```

---

### Task 1: extend `DeviceEventType` with bridge events

**Files:**
- Modify: `packages/shared/src/index.ts`

- [ ] **Step 1: Update the `DeviceEventType` union**

Find the existing `DeviceEventType` declaration and replace it with:

```ts
export type DeviceEventType =
  | 'device.connected'
  | 'device.disconnected'
  | 'bridge.up'
  | 'bridge.down';
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/shared/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add packages/shared/src/index.ts
git commit -m "feat(shared): add bridge.up and bridge.down to DeviceEventType"
```

---

### Task 2: `@mobpilot/webhooks` package skeleton

**Files:**
- Create: `packages/webhooks/package.json`
- Create: `packages/webhooks/tsconfig.json`
- Create: `packages/webhooks/src/index.ts`

- [ ] **Step 1: Create `packages/webhooks/package.json`**

```json
{
  "name": "@mobpilot/webhooks",
  "version": "0.1.0",
  "private": true,
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "dependencies": {
    "@mobpilot/shared": "0.1.0"
  }
}
```

- [ ] **Step 2: Create `packages/webhooks/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src"]
}
```

- [ ] **Step 3: Create a placeholder `packages/webhooks/src/index.ts`**

```ts
export {};
```

- [ ] **Step 4: Install**

Run: `npm install`
Expected: completes; `node_modules/@mobpilot/webhooks` symlink exists.

- [ ] **Step 5: Commit**

```bash
git add packages/webhooks package-lock.json
git commit -m "chore(webhooks): add package skeleton"
```

---

### Task 3: `EventBus`

**Files:**
- Create: `packages/webhooks/src/event-bus.ts`
- Test: `packages/webhooks/src/event-bus.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import type { DeviceEvent } from '@mobpilot/shared';
import { EventBus } from './event-bus';

const event: DeviceEvent = {
  type: 'device.connected',
  deviceId: 'EMU1',
  timestamp: '2026-05-22T10:00:00.000Z',
};

describe('EventBus', () => {
  it('delivers a published event to every active subscriber', () => {
    const bus = new EventBus();
    const received: DeviceEvent[] = [];
    bus.subscribe((e) => received.push(e));
    bus.subscribe((e) => received.push(e));
    bus.publish(event);
    expect(received).toHaveLength(2);
  });

  it('subscribe() returns an unsubscribe function that stops delivery', () => {
    const bus = new EventBus();
    const received: DeviceEvent[] = [];
    const unsubscribe = bus.subscribe((e) => received.push(e));
    bus.publish(event);
    unsubscribe();
    bus.publish(event);
    expect(received).toHaveLength(1);
  });

  it('watch() yields each published event then stops when the consumer breaks', async () => {
    const bus = new EventBus();
    const yielded: DeviceEvent[] = [];
    // Run watch in the background; publish two events; break.
    const consumer = (async () => {
      for await (const e of bus.watch()) {
        yielded.push(e);
        if (yielded.length >= 2) break;
      }
    })();
    // Schedule publishes on the next microtask so the consumer has subscribed.
    queueMicrotask(() => {
      bus.publish(event);
      bus.publish({ ...event, deviceId: 'EMU2' });
    });
    await consumer;
    expect(yielded.map((e) => e.deviceId)).toEqual(['EMU1', 'EMU2']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/webhooks/src/event-bus.test.ts`
Expected: FAIL — cannot find module `./event-bus`.

- [ ] **Step 3: Create `packages/webhooks/src/event-bus.ts`**

```ts
import type { DeviceEvent } from '@mobpilot/shared';

export type EventListener = (event: DeviceEvent) => void;

/** Synchronous pub/sub of DeviceEvents, with an async-iterable adapter. */
export class EventBus {
  private readonly listeners = new Set<EventListener>();

  publish(event: DeviceEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Yields every event published while the consumer is iterating. The
   * subscription is released when the consumer breaks / returns.
   */
  async *watch(): AsyncGenerator<DeviceEvent> {
    const queue: DeviceEvent[] = [];
    let notify: (() => void) | null = null;
    const unsubscribe = this.subscribe((event) => {
      queue.push(event);
      const wake = notify;
      notify = null;
      wake?.();
    });
    try {
      while (true) {
        if (queue.length > 0) {
          yield queue.shift()!;
          continue;
        }
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      unsubscribe();
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/webhooks/src/event-bus.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/webhooks/src/event-bus.ts packages/webhooks/src/event-bus.test.ts
git commit -m "feat(webhooks): add EventBus"
```

---

### Task 4: `WebhookStore`

**Files:**
- Create: `packages/webhooks/src/store.ts`
- Test: `packages/webhooks/src/store.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebhookStore, type WebhookRegistration } from './store';

let dir: string;
let path: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mobpilot-webhooks-'));
  path = join(dir, 'webhooks.json');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('WebhookStore', () => {
  it('register() returns the persisted record, list() reads them back', async () => {
    const store = new WebhookStore(path);
    const reg = await store.register('https://example.test/hook', { 'x-auth': 'tok' });
    expect(reg.id).toMatch(/[0-9a-f-]+/);
    expect(reg.url).toBe('https://example.test/hook');
    expect(reg.headers?.['x-auth']).toBe('tok');
    const list = await store.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe(reg.id);
  });

  it('list() returns [] when the file does not exist', async () => {
    const store = new WebhookStore(path);
    expect(await store.list()).toEqual([]);
  });

  it('remove() deletes by id and returns whether anything was removed', async () => {
    const store = new WebhookStore(path);
    const a = await store.register('https://a.test');
    await store.register('https://b.test');
    expect(await store.remove(a.id)).toBe(true);
    expect(await store.remove('not-an-id')).toBe(false);
    const remaining = await store.list();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.url).toBe('https://b.test');
  });

  it('rejects a non-uuid id from remove() (path safety)', async () => {
    const store = new WebhookStore(path);
    expect(await store.remove('../etc/passwd')).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/webhooks/src/store.test.ts`
Expected: FAIL — cannot find module `./store`.

- [ ] **Step 3: Create `packages/webhooks/src/store.ts`**

```ts
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface WebhookRegistration {
  id: string;
  url: string;
  headers?: Record<string, string>;
  savedAt: string;
}

/** Defends `remove(id)` against path-traversal-style ids in URL parameters. */
const SAFE_ID = /^[A-Za-z0-9-]+$/;

/** Persists webhook registrations as a single JSON array file. */
export class WebhookStore {
  constructor(private readonly filePath: string) {}

  async list(): Promise<WebhookRegistration[]> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as WebhookRegistration[]) : [];
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }

  async register(url: string, headers?: Record<string, string>): Promise<WebhookRegistration> {
    const list = await this.list();
    const record: WebhookRegistration = {
      id: randomUUID(),
      url,
      ...(headers ? { headers } : {}),
      savedAt: new Date().toISOString(),
    };
    list.push(record);
    await this.write(list);
    return record;
  }

  async remove(id: string): Promise<boolean> {
    if (!SAFE_ID.test(id)) return false;
    const list = await this.list();
    const next = list.filter((r) => r.id !== id);
    if (next.length === list.length) return false;
    await this.write(next);
    return true;
  }

  private async write(list: WebhookRegistration[]): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(list, null, 2), 'utf8');
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/webhooks/src/store.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/webhooks/src/store.ts packages/webhooks/src/store.test.ts
git commit -m "feat(webhooks): add WebhookStore"
```

---

### Task 5: `WebhookDispatcher`

**Files:**
- Create: `packages/webhooks/src/dispatcher.ts`
- Test: `packages/webhooks/src/dispatcher.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DeviceEvent } from '@mobpilot/shared';
import { EventBus } from './event-bus';
import { WebhookDispatcher } from './dispatcher';
import type { WebhookRegistration, WebhookStore } from './store';

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

async function stubReceiver(handler: (body: string) => number): Promise<{
  url: string;
  received: string[];
}> {
  const received: string[] = [];
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      received.push(body);
      res.statusCode = handler(body);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server!.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/hook`, received };
}

/** Builds a fake store backed by an in-memory array. */
function fakeStore(initial: WebhookRegistration[] = []): WebhookStore {
  const list: WebhookRegistration[] = [...initial];
  return {
    list: async () => list,
    register: async () => list[0]!,
    remove: async () => false,
  } as unknown as WebhookStore;
}

const event: DeviceEvent = {
  type: 'device.connected', deviceId: 'EMU1', timestamp: '2026-05-22T10:00:00.000Z',
};

describe('WebhookDispatcher', () => {
  it('POSTs each event to every registration with content-type json', async () => {
    const { url, received } = await stubReceiver(() => 200);
    const bus = new EventBus();
    const store = fakeStore([
      { id: '1', url, savedAt: '' },
      { id: '2', url, savedAt: '' },
    ]);
    const dispatcher = new WebhookDispatcher(bus, store, { initialDelayMs: 1 });
    const stop = dispatcher.start();
    bus.publish(event);
    await new Promise((r) => setTimeout(r, 30));
    stop();
    expect(received).toHaveLength(2);
    expect(JSON.parse(received[0]!)).toMatchObject({ type: 'device.connected', deviceId: 'EMU1' });
  });

  it('retries a failing endpoint up to 4 attempts with exponential backoff', async () => {
    let attempts = 0;
    const { url } = await stubReceiver(() => { attempts += 1; return 500; });
    const bus = new EventBus();
    const store = fakeStore([{ id: '1', url, savedAt: '' }]);
    const dispatcher = new WebhookDispatcher(bus, store, { initialDelayMs: 1 });
    const stop = dispatcher.start();
    bus.publish(event);
    await new Promise((r) => setTimeout(r, 100));
    stop();
    expect(attempts).toBe(4);
  });

  it('sends custom headers from the registration', async () => {
    let seenAuth = '';
    server = createServer((req, res) => {
      seenAuth = (req.headers['x-auth'] as string) ?? '';
      res.statusCode = 200;
      res.end();
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server!.address() as AddressInfo;
    const bus = new EventBus();
    const store = fakeStore([
      { id: '1', url: `http://127.0.0.1:${port}/hook`, headers: { 'x-auth': 'tok' }, savedAt: '' },
    ]);
    const dispatcher = new WebhookDispatcher(bus, store, { initialDelayMs: 1 });
    const stop = dispatcher.start();
    bus.publish(event);
    await new Promise((r) => setTimeout(r, 30));
    stop();
    expect(seenAuth).toBe('tok');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/webhooks/src/dispatcher.test.ts`
Expected: FAIL — cannot find module `./dispatcher`.

- [ ] **Step 3: Create `packages/webhooks/src/dispatcher.ts`**

```ts
import type { DeviceEvent } from '@mobpilot/shared';
import type { EventBus } from './event-bus';
import type { WebhookRegistration, WebhookStore } from './store';

export interface DispatcherOptions {
  /** First retry delay; later attempts double it (default 100ms). */
  initialDelayMs?: number;
  /** Maximum attempts including the first try (default 4). */
  maxAttempts?: number;
}

/** Subscribes to an EventBus and POSTs each event to every WebhookStore entry. */
export class WebhookDispatcher {
  private readonly initialDelayMs: number;
  private readonly maxAttempts: number;

  constructor(
    private readonly bus: EventBus,
    private readonly store: WebhookStore,
    options: DispatcherOptions = {},
  ) {
    this.initialDelayMs = options.initialDelayMs ?? 100;
    this.maxAttempts = options.maxAttempts ?? 4;
  }

  /** Starts the subscription. Returns a function that stops it. */
  start(): () => void {
    return this.bus.subscribe((event) => {
      void this.fanOut(event);
    });
  }

  private async fanOut(event: DeviceEvent): Promise<void> {
    const registrations = await this.store.list();
    await Promise.all(registrations.map((reg) => this.deliver(reg, event)));
  }

  private async deliver(reg: WebhookRegistration, event: DeviceEvent): Promise<void> {
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      try {
        const res = await fetch(reg.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(reg.headers ?? {}) },
          body: JSON.stringify(event),
        });
        if (res.ok) return;
        if (attempt === this.maxAttempts - 1) {
          console.error(`webhook ${reg.url} failed after ${this.maxAttempts} attempts: HTTP ${res.status}`);
          return;
        }
      } catch (err) {
        if (attempt === this.maxAttempts - 1) {
          console.error(`webhook ${reg.url} threw after ${this.maxAttempts} attempts:`, err);
          return;
        }
      }
      await new Promise<void>((r) => setTimeout(r, this.initialDelayMs * 2 ** attempt));
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/webhooks/src/dispatcher.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/webhooks/src/dispatcher.ts packages/webhooks/src/dispatcher.test.ts
git commit -m "feat(webhooks): add WebhookDispatcher with retry/backoff"
```

---

### Task 6: webhooks package exports

**Files:**
- Modify: `packages/webhooks/src/index.ts` (full replace)

- [ ] **Step 1: Replace `packages/webhooks/src/index.ts`**

```ts
export { EventBus, type EventListener } from './event-bus';
export { WebhookStore, type WebhookRegistration } from './store';
export { WebhookDispatcher, type DispatcherOptions } from './dispatcher';
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/webhooks/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add packages/webhooks/src/index.ts
git commit -m "feat(webhooks): export the public API"
```

---

### Task 7: refactor `/events` to a shared `EventBus` + start a singleton watcher feeder

**Files:**
- Modify: `packages/http-api/package.json` (add `@mobpilot/webhooks` dep)
- Create: `packages/http-api/src/event-source.ts`
- Modify: `packages/http-api/src/routes/streams.ts`
- Modify: `packages/http-api/src/server.ts`

- [ ] **Step 1: Add `@mobpilot/webhooks` to `packages/http-api/package.json`**

Insert into `dependencies` (alphabetical) so the block reads:

```json
  "dependencies": {
    "@mobpilot/ai-orchestrator": "0.1.0",
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/figma-diff": "0.1.0",
    "@mobpilot/report-store": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "@mobpilot/webhooks": "0.1.0",
    "fastify": "^5.0.0"
  }
```

- [ ] **Step 2: Run `npm install`**

Run: `npm install`
Expected: completes.

- [ ] **Step 3: Create `packages/http-api/src/event-source.ts`**

This module owns the lifecycle of the singleton DeviceWatcher → EventBus feeder.

```ts
import type { DeviceEngine } from '@mobpilot/core-engine';
import { DeviceWatcher } from '@mobpilot/core-engine';
import type { EventBus } from '@mobpilot/webhooks';

export interface FeederOptions {
  watchIntervalMs?: number;
}

/**
 * Runs a long-lived `DeviceWatcher` and republishes every event onto the bus.
 * Returns a stop function that cancels the watch loop.
 */
export function startDeviceFeeder(
  engine: DeviceEngine,
  bus: EventBus,
  opts: FeederOptions = {},
): () => void {
  let stopped = false;
  const watcher = new DeviceWatcher(() => engine.listDevices(), opts.watchIntervalMs);
  const iterator = watcher.watch();
  void (async () => {
    for await (const event of iterator) {
      if (stopped) break;
      bus.publish(event);
    }
  })();
  return () => {
    stopped = true;
    void iterator.return?.(undefined);
  };
}
```

- [ ] **Step 4: Replace the `/events` SSE handler in `packages/http-api/src/routes/streams.ts`**

`registerStreamRoutes` currently constructs a per-request `DeviceWatcher` for `/events`. Replace that route's body so it streams from the shared `EventBus`. The function signature gains an `EventBus`:

```ts
import type { FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';
import type { EventBus } from '@mobpilot/webhooks';
import type { LogFilter, LogLevel } from '@mobpilot/shared';
import { sendSse } from '../sse';

interface LogQuery {
  level?: LogLevel;
  tag?: string;
  process?: string;
  message?: string;
}

function toLogFilter(q: LogQuery): LogFilter {
  const filter: LogFilter = {};
  if (q.level) filter.level = q.level;
  if (q.tag) filter.tag = q.tag;
  if (q.message) filter.message = q.message;
  if (q.process) {
    const pid = Number(q.process);
    if (!Number.isNaN(pid)) filter.process = pid;
  }
  return filter;
}

export interface StreamOptions {
  watchIntervalMs?: number;
  metricsIntervalMs?: number;
}

export function registerStreamRoutes(
  app: FastifyInstance,
  engine: DeviceEngine,
  bus: EventBus,
  opts: StreamOptions,
): void {
  app.get<{ Params: { id: string }; Querystring: LogQuery }>(
    '/api/v1/devices/:id/logs',
    (req, reply) => {
      reply.hijack();
      void sendSse(reply, engine.streamLogcat(req.params.id, toLogFilter(req.query)));
    },
  );

  app.get<{ Params: { id: string }; Querystring: { package?: string } }>(
    '/api/v1/devices/:id/metrics',
    (req, reply) => {
      reply.hijack();
      void sendSse(reply, engine.streamMetrics(req.params.id, req.query.package, opts.metricsIntervalMs));
    },
  );

  app.get('/api/v1/events', (_req, reply) => {
    reply.hijack();
    void sendSse(reply, bus.watch());
  });
}
```

(The `watchIntervalMs` option is unused here — it now belongs to the singleton feeder configured in `server.ts`. Keep it in `StreamOptions` for backwards compatibility; remove the unused-import lint nag by deleting the `DeviceWatcher` import from this file.)

- [ ] **Step 5: Wire the `EventBus` + feeder + new arg in `packages/http-api/src/server.ts`**

Add the imports at the top:

```ts
import { EventBus } from '@mobpilot/webhooks';
import { startDeviceFeeder } from './event-source';
```

In `createServer`, after `app = Fastify(...)` and before the route registrations, construct the bus and start the feeder:

```ts
  const bus = new EventBus();
  const stopFeeder = startDeviceFeeder(engine, bus, { watchIntervalMs: opts.watchIntervalMs });
  app.addHook('onClose', async () => {
    stopFeeder();
  });
```

Then change the `registerStreamRoutes` call so it passes the bus:

```ts
  registerStreamRoutes(app, engine, bus, opts);
```

- [ ] **Step 6: Run the full test suite**

Run: `npm test`
Expected: PASS — every package's suite green. The pre-existing `/events` end-to-end test in `sse.e2e.test.ts` should still pass because the singleton feeder picks up the first poll of the fake `listDevices` and publishes `device.connected`, which the test reads.

- [ ] **Step 7: Verify type-check**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 8: Commit**

```bash
git add packages/http-api/package.json packages/http-api/src/event-source.ts packages/http-api/src/routes/streams.ts packages/http-api/src/server.ts package-lock.json
git commit -m "refactor(http-api): /events streams from a shared EventBus"
```

---

### Task 8: bridge routes emit bridge events; webhook routes + dispatcher

**Files:**
- Modify: `packages/http-api/src/routes/devices.ts`
- Create: `packages/http-api/src/routes/webhooks.ts`
- Modify: `packages/http-api/src/server.ts`
- Test: `packages/http-api/src/server.test.ts`

- [ ] **Step 1: Append failing tests to `server.test.ts`**

```ts
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir as osTmpdir } from 'node:os';
import { join } from 'node:path';

describe('HTTP API — webhooks', () => {
  let webhooksDir: string;
  let webhooksPath: string;

  beforeEach(async () => {
    webhooksDir = await mkdtemp(join(osTmpdir(), 'mobpilot-webhooks-test-'));
    webhooksPath = join(webhooksDir, 'webhooks.json');
  });

  afterEach(async () => {
    await rm(webhooksDir, { recursive: true, force: true });
  });

  it('POST /api/v1/webhooks registers, GET lists, DELETE removes', async () => {
    const app = createServer(testEngine(), { webhooksFile: webhooksPath });
    const create = await app.inject({
      method: 'POST', url: '/api/v1/webhooks',
      payload: { url: 'https://example.test/hook' },
    });
    expect(create.statusCode).toBe(200);
    const id = create.json().id as string;
    expect(id).toMatch(/[0-9a-f-]+/);

    const list = await app.inject({ method: 'GET', url: '/api/v1/webhooks' });
    expect(list.json()).toHaveLength(1);

    const remove = await app.inject({ method: 'DELETE', url: `/api/v1/webhooks/${id}` });
    expect(remove.statusCode).toBe(200);

    const empty = await app.inject({ method: 'GET', url: '/api/v1/webhooks' });
    expect(empty.json()).toEqual([]);

    await app.close();
  });

  it('POST /api/v1/webhooks returns 400 for a missing url', async () => {
    const app = createServer(testEngine(), { webhooksFile: webhooksPath });
    const res = await app.inject({
      method: 'POST', url: '/api/v1/webhooks', payload: {},
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: FAIL — `/api/v1/webhooks` is 404.

- [ ] **Step 3: Emit bridge events from the bridge routes in `packages/http-api/src/routes/devices.ts`**

`registerDeviceRoutes` gains an optional `EventBus` parameter. When `startBridge`/`stopBridge` succeed, publish `bridge.up`/`bridge.down`. Change the function signature and the two bridge handlers:

```ts
import type { EventBus } from '@mobpilot/webhooks';
// ...existing imports...

export function registerDeviceRoutes(
  app: FastifyInstance,
  engine: DeviceEngine,
  bus: EventBus | undefined,
): void {
  app.get('/api/v1/devices', () => engine.listDevices());

  app.get<{ Params: { id: string } }>(
    '/api/v1/devices/:id',
    (req) => engine.getDevice(req.params.id),
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/devices/:id/bridge',
    async (req) => {
      const status = await engine.startBridge(req.params.id);
      bus?.publish({
        type: 'bridge.up', deviceId: req.params.id,
        timestamp: new Date().toISOString(),
      });
      return status;
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/devices/:id/bridge',
    (req) => {
      // stopBridge is synchronous; bridgeStatus reflects the post-stop state.
      engine.stopBridge(req.params.id);
      bus?.publish({
        type: 'bridge.down', deviceId: req.params.id,
        timestamp: new Date().toISOString(),
      });
      return engine.bridgeStatus(req.params.id);
    },
  );

  // ...the rest of the existing routes (screenshot, ui-tree, input, apps×4) unchanged...
}
```

(Leave the rest of the file's route handlers exactly as they are.)

- [ ] **Step 4: Create `packages/http-api/src/routes/webhooks.ts`**

```ts
import type { FastifyInstance } from 'fastify';
import type { WebhookStore } from '@mobpilot/webhooks';

interface RegisterBody {
  url?: unknown;
  headers?: unknown;
}

export function registerWebhookRoutes(app: FastifyInstance, store: WebhookStore): void {
  app.post<{ Body: RegisterBody }>('/api/v1/webhooks', async (req, reply) => {
    const body = req.body;
    if (body === null || typeof body !== 'object'
        || typeof body.url !== 'string' || body.url.length === 0) {
      return reply.status(400).send({ error: 'body must include a non-empty "url"' });
    }
    const headers = body.headers && typeof body.headers === 'object'
      ? (body.headers as Record<string, string>)
      : undefined;
    return store.register(body.url, headers);
  });

  app.get('/api/v1/webhooks', () => store.list());

  app.delete<{ Params: { id: string } }>(
    '/api/v1/webhooks/:id',
    async (req, reply) => {
      const removed = await store.remove(req.params.id);
      if (!removed) {
        return reply.status(404).send({ error: 'webhook not found' });
      }
      return { ok: true };
    },
  );
}
```

- [ ] **Step 5: Update `packages/http-api/src/server.ts`**

Add the imports:

```ts
import { WebhookStore, WebhookDispatcher } from '@mobpilot/webhooks';
import { registerWebhookRoutes } from './routes/webhooks';
```

Add `webhooksFile` to `ServerOptions`:

```ts
export interface ServerOptions {
  watchIntervalMs?: number;
  metricsIntervalMs?: number;
  projectsRoot?: string;
  reportsRoot?: string;
  webhooksFile?: string;
  agent?: AgentConfig;
  figma?: { token: string };
}
```

In `createServer`, after the `EventBus` is created, wire the webhook store + dispatcher when `opts.webhooksFile` is set. Replace the `registerDeviceRoutes(app, engine)` call with the bus-aware version, and add the new wiring:

```ts
  registerDeviceRoutes(app, engine, bus);

  // ... existing emulator/stream/dsl/agent/figma registrations remain ...

  if (opts.webhooksFile) {
    const webhookStore = new WebhookStore(opts.webhooksFile);
    registerWebhookRoutes(app, webhookStore);
    const dispatcher = new WebhookDispatcher(bus, webhookStore);
    const stopDispatcher = dispatcher.start();
    app.addHook('onClose', async () => stopDispatcher());
  }
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: PASS — all server tests green, including the two new webhook tests.

- [ ] **Step 7: Run the full suite and type-check**

Run: `npm test`
Expected: PASS — every suite green.

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 8: Commit**

```bash
git add packages/http-api/src/routes/devices.ts packages/http-api/src/routes/webhooks.ts packages/http-api/src/server.ts packages/http-api/src/server.test.ts
git commit -m "feat(http-api): bridge events + webhook routes + dispatcher"
```

---

### Task 9: `forwardPort`, `reversePort`, `stopEmulator` in the engine

**Files:**
- Modify: `packages/core-engine/src/device-engine.ts`
- Modify: `packages/core-engine/src/device-engine.test.ts`

- [ ] **Step 1: Append failing tests to `device-engine.test.ts`**

```ts
describe('DeviceEngine — port forwarding and stop emulator', () => {
  it('forwardPort runs `forward tcp:<local> tcp:<remote>`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args; return Buffer.alloc(0);
    }));
    await e.forwardPort('EMU1', 8080, 9090);
    expect(seen).toEqual(['-s', 'EMU1', 'forward', 'tcp:8080', 'tcp:9090']);
  });

  it('reversePort runs `reverse tcp:<local> tcp:<remote>`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args; return Buffer.alloc(0);
    }));
    await e.reversePort('EMU1', 8081, 9091);
    expect(seen).toEqual(['-s', 'EMU1', 'reverse', 'tcp:8081', 'tcp:9091']);
  });

  it('stopEmulator runs `emu kill` on the serial', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args; return Buffer.alloc(0);
    }));
    await e.stopEmulator('emulator-5554');
    expect(seen).toEqual(['-s', 'emulator-5554', 'emu', 'kill']);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: FAIL — `e.forwardPort is not a function`.

- [ ] **Step 3: Add three methods to `device-engine.ts`**

Add inside the `DeviceEngine` class (a sensible spot is just after `startEmulator`):

```ts
  async forwardPort(id: string, localPort: number, remotePort: number): Promise<void> {
    await this.adb.run(['-s', id, 'forward', `tcp:${localPort}`, `tcp:${remotePort}`]);
  }

  async reversePort(id: string, localPort: number, remotePort: number): Promise<void> {
    await this.adb.run(['-s', id, 'reverse', `tcp:${localPort}`, `tcp:${remotePort}`]);
  }

  async stopEmulator(id: string): Promise<void> {
    await this.adb.run(['-s', id, 'emu', 'kill']);
  }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: PASS — all device-engine tests green, including the three new ones.

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/device-engine.ts packages/core-engine/src/device-engine.test.ts
git commit -m "feat(core-engine): add forwardPort, reversePort, and stopEmulator"
```

---

### Task 10: HTTP routes for forwarding and `stopEmulator`

**Files:**
- Modify: `packages/http-api/src/routes/devices.ts`
- Modify: `packages/http-api/src/routes/emulators.ts`
- Modify: `packages/http-api/src/server.test.ts`

- [ ] **Step 1: Append failing tests to `server.test.ts`**

```ts
describe('HTTP API — port forwarding and emulator stop', () => {
  it('POST /devices/:id/forward calls engine.forwardPort', async () => {
    const engine = testEngine();
    let seen: { id?: string; local?: number; remote?: number } = {};
    engine.forwardPort = async (id, local, remote) => {
      seen = { id, local, remote };
    };
    const app = createServer(engine, {});
    const res = await app.inject({
      method: 'POST', url: '/api/v1/devices/EMU1/forward',
      payload: { localPort: 8080, remotePort: 9090 },
    });
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual({ id: 'EMU1', local: 8080, remote: 9090 });
    await app.close();
  });

  it('DELETE /emulators/:id calls engine.stopEmulator', async () => {
    const engine = testEngine();
    let killed = '';
    engine.stopEmulator = async (id) => {
      killed = id;
    };
    const app = createServer(engine, {});
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/emulators/emulator-5554' });
    expect(res.statusCode).toBe(200);
    expect(killed).toBe('emulator-5554');
    await app.close();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: FAIL — both routes return 404.

- [ ] **Step 3: Add the forward route to `packages/http-api/src/routes/devices.ts`**

Inside `registerDeviceRoutes`, append (after the existing app launch route):

```ts
  app.post<{ Params: { id: string }; Body: { localPort?: unknown; remotePort?: unknown } }>(
    '/api/v1/devices/:id/forward',
    async (req, reply) => {
      const { localPort, remotePort } = req.body;
      if (typeof localPort !== 'number' || typeof remotePort !== 'number') {
        return reply.status(400).send({ error: 'body must include numeric localPort and remotePort' });
      }
      await engine.forwardPort(req.params.id, localPort, remotePort);
      return { ok: true };
    },
  );
```

- [ ] **Step 4: Add the DELETE route to `packages/http-api/src/routes/emulators.ts`**

Append inside `registerEmulatorRoutes`:

```ts
  app.delete<{ Params: { id: string } }>(
    '/api/v1/emulators/:id',
    async (req) => {
      await engine.stopEmulator(req.params.id);
      return { ok: true };
    },
  );
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: PASS.

Run: `npm test`
Expected: PASS — every package's suite green.

- [ ] **Step 6: Commit**

```bash
git add packages/http-api/src/routes/devices.ts packages/http-api/src/routes/emulators.ts packages/http-api/src/server.test.ts
git commit -m "feat(http-api): add port forwarding and emulator stop routes"
```

---

### Task 11: Electron app — packaged `mcpServerPath` + bundle `mcp-server`

**Files:**
- Modify: `apps/desktop/package.json` (add `@mobpilot/webhooks` dep)
- Modify: `apps/desktop/electron.vite.config.ts` (add `@mobpilot/webhooks` to WORKSPACE)
- Modify: `apps/desktop/electron-builder.yml` (extraResources for mcp-server)
- Modify: `apps/desktop/src/main/index.ts` (app.isPackaged path + webhooksFile)

- [ ] **Step 1: Add `@mobpilot/webhooks` to the desktop dependencies**

In `apps/desktop/package.json`, the `dependencies` block becomes:

```json
  "dependencies": {
    "@mobpilot/ai-orchestrator": "0.1.0",
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/figma-diff": "0.1.0",
    "@mobpilot/http-api": "0.1.0",
    "@mobpilot/report-store": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "@mobpilot/webhooks": "0.1.0",
    "fastify": "^5.0.0"
  }
```

- [ ] **Step 2: Add `@mobpilot/webhooks` to the bundled-workspace list**

In `apps/desktop/electron.vite.config.ts`, the `WORKSPACE` constant becomes:

```ts
const WORKSPACE = [
  '@mobpilot/ai-orchestrator',
  '@mobpilot/core-engine',
  '@mobpilot/figma-diff',
  '@mobpilot/http-api',
  '@mobpilot/report-store',
  '@mobpilot/shared',
  '@mobpilot/webhooks',
];
```

- [ ] **Step 3: Update `apps/desktop/electron-builder.yml`** to ship `mcp-server/dist`

Replace the file contents with:

```yaml
appId: run.mobpilot.app
productName: MobPilot
directories:
  output: dist
files:
  - out/**
extraResources:
  - from: ../../packages/mcp-server/dist
    to: mcp-server
    filter: ["**/*"]
linux:
  target: [AppImage, deb, rpm]
  category: Development
```

(`extraResources` copies the built MCP server into the packaged app under `resources/mcp-server/` — outside the asar so node can spawn it.)

- [ ] **Step 4: Resolve `mcpServerPath` differently when packaged + pass `webhooksFile`**

In `apps/desktop/src/main/index.ts`, the `whenReady` callback's path resolution becomes:

```ts
  const projectsRoot = join(app.getPath('userData'), 'projects');
  mkdirSync(projectsRoot, { recursive: true });
  const reportsRoot = join(app.getPath('userData'), 'runs');
  mkdirSync(reportsRoot, { recursive: true });
  const webhooksFile = join(app.getPath('userData'), 'webhooks.json');

  const defaultMcpPath = app.isPackaged
    ? join(process.resourcesPath, 'mcp-server', 'index.js')
    : resolve(app.getAppPath(), '../../packages/mcp-server/dist/index.js');
  const mcpServerPath = process.env['MOBPILOT_MCP_PATH'] ?? defaultMcpPath;

  startServer(engine, 8686, {
    projectsRoot,
    reportsRoot,
    webhooksFile,
    figma: process.env['FIGMA_TOKEN']
      ? { token: process.env['FIGMA_TOKEN'] }
      : undefined,
    agent: {
      claudeBin: process.env['MOBPILOT_CLAUDE_BIN'] ?? 'claude',
      mcpServerPath,
      apiBaseUrl: 'http://127.0.0.1:8686',
    },
  })
    .then((srv) => {
      httpServer = srv;
      console.log('MobPilot HTTP API listening on http://127.0.0.1:8686');
    })
    .catch((err: unknown) => {
      console.error('Failed to start MobPilot HTTP API:', err);
    });
```

(`webhooksFile` is computed and passed; `defaultMcpPath` branches on `app.isPackaged`. The rest of the `whenReady` body is unchanged.)

- [ ] **Step 5: Verify the build**

Run: `npm install`
Run: `npm run build`
Expected: builds `packages/mcp-server/dist/` then `apps/desktop/out/` with no errors.

- [ ] **Step 6: Run the full test suite**

Run: `npm test`
Expected: PASS — every suite green.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/package.json apps/desktop/electron.vite.config.ts apps/desktop/electron-builder.yml apps/desktop/src/main/index.ts package-lock.json
git commit -m "feat(desktop): packaged mcpServerPath, webhooks file, bundle mcp-server"
```

---

## Definition of done

- `npm test` passes — `EventBus`, `WebhookStore`, `WebhookDispatcher` (against a stub server), the new webhook + forward + emulator-stop routes, the three new engine methods, and the existing suite are all covered.
- `npm run build` builds `packages/mcp-server/dist/` and `apps/desktop/out/` with no errors.
- `POST /api/v1/webhooks` / `GET /api/v1/webhooks` / `DELETE /api/v1/webhooks/:id` register/list/remove subscribers; events flow into `WebhookDispatcher` (4-attempt exponential backoff) from a singleton `EventBus` fed by `DeviceWatcher` and the bridge routes.
- `/api/v1/events` SSE streams from the shared `EventBus` (one watcher loop per server, not per request); device-connect/disconnect AND bridge.up/bridge.down all flow through.
- Engine has `forwardPort`, `reversePort`, `stopEmulator`; `POST /api/v1/devices/:id/forward` and `DELETE /api/v1/emulators/:id` expose them.
- The Electron app passes `webhooksFile` to the server, and resolves `mcpServerPath` correctly in `app.isPackaged` mode (under `process.resourcesPath`).
- `electron-builder.yml` ships `packages/mcp-server/dist/` as `extraResources`; running `npm run package` produces `.deb` / `.AppImage` / `.rpm` installers (manual verification).

## Notes after Phase 7

- **`npm run package`** produces installers — not automated here. CI can run it; a manual verification is the natural next step.
- **The UI views** (Test Editor + Suites & Runs + Agent/Live-Test + Results + Metrics + Logs + Design + Settings) are the major remaining frontend chunk — they consume the now-complete backend.
- **`reportStore.save()` failure** still sinks `/dsl/execute` to 500 (a Phase 5 follow-up note). Consider making persistence non-fatal in the same follow-up that adds diff-result persistence.
- **Webhook signing (HMAC)** is a future hardening pass.
- **Bridge crash detection** (auto-emit `bridge.down` when the bridge dies) is future work — Phase 1's lightweight bridge has no crash detector.
- **Fastify body limit** is still the default 1 MiB; consider an explicit `bodyLimit` plus PNG dimension caps for `compareImages` as part of an API hardening pass.
