# MobPilot Phase 5: Reporting & Run History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist every `.mob` test run and expose run history — a `ReportStore` that saves each `RunResult`, HTTP routes to list/fetch runs, and an HTML report export.

**Architecture:** A new `@mobpilot/report-store` package persists each run as one JSON file in a directory (one record per run). The `/dsl/execute` and `/projects/:id/tests/:name/run` routes save their `RunResult` to the store as a side effect. New `GET /api/v1/runs`, `/runs/:id`, and `/runs/:id/report` routes serve the history and a rendered HTML report. The Electron app stores runs under `<userData>/runs`.

**Tech Stack:** `node:fs/promises` (JSON-file storage), `node:crypto` (`randomUUID`), Fastify 5, Vitest.

**Spec:** `docs/superpowers/specs/2026-05-22-mobpilot-linux-design.md` — §5.7, §8. Builds on Phases 0–4 (merged).

**Refinement notes:**
- Spec §13 names `better-sqlite3`. This plan uses a **JSON-file-per-run store** instead. Rationale: `better-sqlite3` is a native module that requires *different ABI builds* for Node (where Vitest runs) and Electron (where the app runs) — keeping both working is real build/test fragility. A JSON store covers the Phase 5 feature set (save a run, list history, fetch one, export a report) completely, is unit-testable with a temp directory exactly like `ProjectStore`, and preserves the project's zero-native-modules property. A SQL-backed store for large-history analytics can replace `ReportStore` later behind the same interface.
- The **Results / Metrics / Logs UI views** (spec roadmap Phase 5) are a deferred follow-up plan, consistent with the DSL and Agent UI views.
- Phase 5 persists `.mob`/test runs (`RunResult`s). **Agent-run history** (persisting `/agent/run` sessions) is deferred — the SSE route would need to collect events; a focused follow-up.
- Persistence is **opt-in** via `ServerOptions.reportsRoot`. When it is absent (as in existing tests) nothing is written — no filesystem pollution.

---

## File structure

```
mobpilot/
├─ packages/
│  ├─ report-store/                    CREATE — run-history persistence
│  │  ├─ package.json                  name @mobpilot/report-store
│  │  ├─ tsconfig.json
│  │  └─ src/
│  │     ├─ types.ts                   RunKind, RunRecord, RunRecordSummary
│  │     ├─ html.ts                    renderHtmlReport
│  │     ├─ store.ts                   ReportStore (save/list/get)
│  │     └─ index.ts                   public exports
│  └─ http-api/
│     ├─ package.json                  MODIFY — add @mobpilot/report-store
│     └─ src/
│        ├─ routes/reports.ts          CREATE — GET /runs, /runs/:id, /runs/:id/report
│        ├─ routes/dsl.ts              MODIFY — persist RunResults
│        └─ server.ts                  MODIFY — wire ReportStore, reportsRoot option
└─ apps/desktop/
   ├─ electron.vite.config.ts          MODIFY — bundle @mobpilot/report-store
   └─ src/main/index.ts                MODIFY — pass reportsRoot
```

---

### Task 1: `@mobpilot/report-store` package skeleton

**Files:**
- Create: `packages/report-store/package.json`
- Create: `packages/report-store/tsconfig.json`
- Create: `packages/report-store/src/index.ts`

- [ ] **Step 1: Create `packages/report-store/package.json`**

```json
{
  "name": "@mobpilot/report-store",
  "version": "0.1.0",
  "private": true,
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "dependencies": {
    "@mobpilot/shared": "0.1.0"
  }
}
```

- [ ] **Step 2: Create `packages/report-store/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src"]
}
```

- [ ] **Step 3: Create a placeholder `packages/report-store/src/index.ts`**

```ts
export {};
```

- [ ] **Step 4: Install**

Run: `npm install`
Expected: completes; `node_modules/@mobpilot/report-store` symlink exists.

- [ ] **Step 5: Commit**

```bash
git add packages/report-store package-lock.json
git commit -m "chore(report-store): add package skeleton"
```

---

### Task 2: record types + HTML report renderer

**Files:**
- Create: `packages/report-store/src/types.ts`
- Create: `packages/report-store/src/html.ts`
- Test: `packages/report-store/src/html.test.ts`

- [ ] **Step 1: Create `packages/report-store/src/types.ts`**

```ts
import type { RunResult } from '@mobpilot/shared';

export type RunKind = 'dsl' | 'project-test';

/** A persisted test run. */
export interface RunRecord {
  id: string;          // uuid
  kind: RunKind;
  deviceId: string;
  result: RunResult;
  savedAt: string;     // ISO-8601
}

/** The list-view projection of a RunRecord (no per-step detail). */
export interface RunRecordSummary {
  id: string;
  kind: RunKind;
  deviceId: string;
  name: string;
  status: 'passed' | 'failed';
  savedAt: string;
  durationMs: number;
}
```

- [ ] **Step 2: Write the failing test `packages/report-store/src/html.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { renderHtmlReport } from './html';
import type { RunRecord } from './types';

const record: RunRecord = {
  id: 'run-1',
  kind: 'dsl',
  deviceId: 'EMU1',
  savedAt: '2026-05-22T10:00:00.000Z',
  result: {
    name: 'login flow',
    status: 'failed',
    startedAt: '2026-05-22T10:00:00.000Z',
    durationMs: 1234,
    steps: [
      { action: 'open_app', status: 'passed', durationMs: 200 },
      { action: 'tap', status: 'failed', durationMs: 50, error: 'no node matched <b>x</b>' },
    ],
  },
};

describe('renderHtmlReport', () => {
  it('renders the run name, status, device and a row per step', () => {
    const html = renderHtmlReport(record);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('login flow');
    expect(html).toContain('failed');
    expect(html).toContain('EMU1');
    expect(html).toContain('open_app');
    expect(html).toContain('tap');
  });

  it('HTML-escapes user-controlled text to prevent injection', () => {
    const html = renderHtmlReport(record);
    expect(html).toContain('no node matched &lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('<b>x</b>');
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run packages/report-store/src/html.test.ts`
Expected: FAIL — cannot find module `./html`.

- [ ] **Step 4: Create `packages/report-store/src/html.ts`**

```ts
import type { RunRecord } from './types';

const ESCAPES: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (c) => ESCAPES[c] ?? c);
}

/** Renders a self-contained HTML report for one persisted run. */
export function renderHtmlReport(record: RunRecord): string {
  const { result } = record;
  const rows = result.steps
    .map((step, index) => `
      <tr class="${step.status}">
        <td>${index + 1}</td>
        <td>${escapeHtml(step.action)}</td>
        <td>${step.status}</td>
        <td>${step.durationMs}ms</td>
        <td>${escapeHtml(step.error ?? '')}</td>
      </tr>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(result.name)} — MobPilot run report</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 2rem; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid #ccc; padding: 6px 10px; text-align: left; }
    tr.failed { background: #fdecea; }
    tr.passed { background: #eafaf0; }
    tr.skipped { background: #fff8e1; }
  </style>
</head>
<body>
  <h1>${escapeHtml(result.name)} — ${result.status}</h1>
  <p>Device: ${escapeHtml(record.deviceId)} ·
     ${escapeHtml(record.savedAt)} ·
     ${result.durationMs}ms ·
     kind: ${record.kind}</p>
  <table>
    <thead><tr><th>#</th><th>Action</th><th>Status</th><th>Duration</th><th>Error</th></tr></thead>
    <tbody>${rows}
    </tbody>
  </table>
</body>
</html>`;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run packages/report-store/src/html.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/report-store/src/types.ts packages/report-store/src/html.ts packages/report-store/src/html.test.ts
git commit -m "feat(report-store): add record types and HTML report renderer"
```

---

### Task 3: `ReportStore`

**Files:**
- Create: `packages/report-store/src/store.ts`
- Test: `packages/report-store/src/store.test.ts`

- [ ] **Step 1: Write the failing test `packages/report-store/src/store.test.ts`**

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunResult } from '@mobpilot/shared';
import { ReportStore } from './store';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mobpilot-runs-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function result(name: string, status: 'passed' | 'failed'): RunResult {
  return {
    name, status,
    startedAt: '2026-05-22T10:00:00.000Z',
    durationMs: 100,
    steps: [{ action: 'delay', status: 'passed', durationMs: 1 }],
  };
}

describe('ReportStore', () => {
  it('save() writes a record and returns it with an id and savedAt', async () => {
    const store = new ReportStore(root);
    const record = await store.save('dsl', 'EMU1', result('a', 'passed'));
    expect(record.id).toMatch(/[0-9a-f-]+/);
    expect(record.kind).toBe('dsl');
    expect(record.deviceId).toBe('EMU1');
    expect(typeof record.savedAt).toBe('string');
  });

  it('list() returns summaries newest-first', async () => {
    const store = new ReportStore(root);
    const first = await store.save('dsl', 'EMU1', result('first', 'passed'));
    await new Promise((r) => setTimeout(r, 5));
    const second = await store.save('project-test', 'EMU2', result('second', 'failed'));
    const list = await store.list();
    expect(list.map((s) => s.id)).toEqual([second.id, first.id]);
    expect(list[0]).toMatchObject({ name: 'second', status: 'failed', deviceId: 'EMU2' });
  });

  it('get() returns the full record, or null for a missing or unsafe id', async () => {
    const store = new ReportStore(root);
    const saved = await store.save('dsl', 'EMU1', result('x', 'passed'));
    const got = await store.get(saved.id);
    expect(got?.result.name).toBe('x');
    expect(await store.get('does-not-exist')).toBeNull();
    expect(await store.get('../etc/passwd')).toBeNull();
  });

  it('list() returns [] when the root does not exist', async () => {
    const store = new ReportStore(join(root, 'missing'));
    expect(await store.list()).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/report-store/src/store.test.ts`
Expected: FAIL — cannot find module `./store`.

- [ ] **Step 3: Create `packages/report-store/src/store.ts`**

```ts
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunResult } from '@mobpilot/shared';
import type { RunKind, RunRecord, RunRecordSummary } from './types';

/** Blocks path-traversal via the `id` URL parameter — run ids are uuids. */
const SAFE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Persists test runs as one JSON file per run under a root directory. */
export class ReportStore {
  constructor(private readonly root: string) {}

  async save(kind: RunKind, deviceId: string, result: RunResult): Promise<RunRecord> {
    await mkdir(this.root, { recursive: true });
    const record: RunRecord = {
      id: randomUUID(),
      kind,
      deviceId,
      result,
      savedAt: new Date().toISOString(),
    };
    await writeFile(
      join(this.root, `${record.id}.json`),
      JSON.stringify(record, null, 2),
      'utf8',
    );
    return record;
  }

  async list(): Promise<RunRecordSummary[]> {
    let files: string[];
    try {
      files = await readdir(this.root);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const summaries: RunRecordSummary[] = [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      let raw: string;
      try {
        raw = await readFile(join(this.root, file), 'utf8');
      } catch (err) {
        // a run file deleted between readdir and read — skip it
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw err;
      }
      const record = JSON.parse(raw) as RunRecord;
      summaries.push({
        id: record.id,
        kind: record.kind,
        deviceId: record.deviceId,
        name: record.result.name,
        status: record.result.status,
        savedAt: record.savedAt,
        durationMs: record.result.durationMs,
      });
    }
    return summaries.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  async get(id: string): Promise<RunRecord | null> {
    if (!SAFE_ID.test(id)) return null;
    try {
      return JSON.parse(
        await readFile(join(this.root, `${id}.json`), 'utf8'),
      ) as RunRecord;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/report-store/src/store.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/report-store/src/store.ts packages/report-store/src/store.test.ts
git commit -m "feat(report-store): add ReportStore"
```

---

### Task 4: report-store package exports

**Files:**
- Modify: `packages/report-store/src/index.ts` (full replace)

- [ ] **Step 1: Replace `packages/report-store/src/index.ts`**

```ts
export { ReportStore } from './store';
export { renderHtmlReport } from './html';
export type { RunKind, RunRecord, RunRecordSummary } from './types';
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/report-store/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add packages/report-store/src/index.ts
git commit -m "feat(report-store): export the public API"
```

---

### Task 5: report HTTP routes

**Files:**
- Modify: `packages/http-api/package.json`
- Create: `packages/http-api/src/routes/reports.ts`

- [ ] **Step 1: Add `@mobpilot/report-store` to `packages/http-api/package.json`**

In the `dependencies` block, add it so it reads:

```json
  "dependencies": {
    "@mobpilot/ai-orchestrator": "0.1.0",
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/report-store": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "fastify": "^5.0.0"
  }
```

- [ ] **Step 2: Run `npm install`**

Run: `npm install`
Expected: completes; `http-api` resolves `@mobpilot/report-store`.

- [ ] **Step 3: Create `packages/http-api/src/routes/reports.ts`**

```ts
import type { FastifyInstance } from 'fastify';
import { type ReportStore, renderHtmlReport } from '@mobpilot/report-store';

/**
 * Registers the run-history routes. When `store` is undefined the routes still
 * exist: `/runs` returns an empty list and the detail routes return 404.
 */
export function registerReportRoutes(
  app: FastifyInstance,
  store: ReportStore | undefined,
): void {
  app.get('/api/v1/runs', () => (store ? store.list() : []));

  app.get<{ Params: { id: string } }>(
    '/api/v1/runs/:id',
    async (req, reply) => {
      const record = store ? await store.get(req.params.id) : null;
      if (!record) {
        return reply.status(404).send({ error: 'run not found' });
      }
      return record;
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/runs/:id/report',
    async (req, reply) => {
      const record = store ? await store.get(req.params.id) : null;
      if (!record) {
        return reply.status(404).send({ error: 'run not found' });
      }
      return reply.type('text/html').send(renderHtmlReport(record));
    },
  );
}
```

- [ ] **Step 4: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0. (`routes/reports.ts` imports `@mobpilot/report-store` and Fastify types; nothing imports it yet.)

- [ ] **Step 5: Commit**

```bash
git add packages/http-api/package.json packages/http-api/src/routes/reports.ts package-lock.json
git commit -m "feat(http-api): add run-history routes"
```

---

### Task 6: wire reporting into the server and persist runs

**Files:**
- Modify: `packages/http-api/src/server.ts`
- Modify: `packages/http-api/src/routes/dsl.ts`
- Modify: `packages/http-api/src/server.test.ts`

- [ ] **Step 1: Append failing tests to `server.test.ts`**

```ts
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('HTTP API — run history', () => {
  it('GET /api/v1/runs is an empty array when reporting is unconfigured', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/runs' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
    await app.close();
  });

  it('persists a dsl run and serves it back via /runs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mobpilot-runs-test-'));
    try {
      const app = createServer(testEngine(), { reportsRoot: root });
      const run = await app.inject({
        method: 'POST',
        url: '/api/v1/dsl/execute',
        payload: {
          deviceId: 'EMU1',
          script: { version: 1, name: 'noop', steps: [{ action: 'delay', ms: 1 }] },
        },
      });
      expect(run.statusCode).toBe(200);

      const list = await app.inject({ method: 'GET', url: '/api/v1/runs' });
      expect(list.json()).toHaveLength(1);
      expect(list.json()[0]).toMatchObject({ name: 'noop', status: 'passed', kind: 'dsl' });

      const id = list.json()[0].id;
      const detail = await app.inject({ method: 'GET', url: `/api/v1/runs/${id}` });
      expect(detail.json().result.name).toBe('noop');

      const report = await app.inject({ method: 'GET', url: `/api/v1/runs/${id}/report` });
      expect(report.headers['content-type']).toContain('text/html');
      expect(report.body).toContain('noop');

      await app.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('GET /api/v1/runs/:id returns 404 for an unknown id', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/runs/nope' });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});
```

This test uses a `testEngine()` helper. If `server.test.ts` does not already export/define a standalone `testEngine()` (separate from `testServer()`), add one — extract the `DeviceEngine` construction the existing `testServer()` helper uses into a `testEngine()` function and have `testServer()` call it. The `DeviceEngine` is built with a `fakeRunner` `AdbClient` (a `delay`-only `.mob` script never touches adb, so any runner works).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: FAIL — `/api/v1/runs` is 404 (routes not registered).

- [ ] **Step 3: Persist runs in `packages/http-api/src/routes/dsl.ts`**

Change `registerDslRoutes` to accept an optional `ReportStore` and save each `RunResult`. The full file becomes:

```ts
import type { FastifyInstance } from 'fastify';
import type { DslEngine, ProjectStore } from '@mobpilot/core-engine';
import type { ReportStore } from '@mobpilot/report-store';

export function registerDslRoutes(
  app: FastifyInstance,
  dslEngine: DslEngine,
  projectStore: ProjectStore,
  reportStore: ReportStore | undefined,
): void {
  app.post<{ Body: { deviceId: string; script: unknown } }>(
    '/api/v1/dsl/execute',
    async (req) => {
      const body = req.body;
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        const err = new Error('request body must be a JSON object with deviceId and script');
        err.name = 'DslValidationError';
        throw err;
      }
      const result = await dslEngine.execute(body.deviceId, body.script);
      if (reportStore) await reportStore.save('dsl', body.deviceId, result);
      return result;
    },
  );

  app.get('/api/v1/projects', () => projectStore.listProjects());

  app.post<{ Params: { id: string; name: string }; Body: { deviceId: string } }>(
    '/api/v1/projects/:id/tests/:name/run',
    async (req) => {
      const script = await projectStore.readScript(req.params.id, req.params.name);
      const result = await dslEngine.execute(req.body.deviceId, script);
      if (reportStore) await reportStore.save('project-test', req.body.deviceId, result);
      return result;
    },
  );
}
```

- [ ] **Step 4: Wire reporting into `packages/http-api/src/server.ts`**

Add the imports at the top:

```ts
import { ReportStore } from '@mobpilot/report-store';
import { registerReportRoutes } from './routes/reports';
```

Add `reportsRoot` to the `ServerOptions` interface:

```ts
export interface ServerOptions {
  watchIntervalMs?: number;
  metricsIntervalMs?: number;
  projectsRoot?: string;
  reportsRoot?: string;
  agent?: AgentConfig;
}
```

In `createServer`, build the store and update the route registrations. Replace the `registerDslRoutes(...)` line and add the report routes:

```ts
  const reportStore = opts.reportsRoot ? new ReportStore(opts.reportsRoot) : undefined;
  registerDslRoutes(app, dslEngine, projectStore, reportStore);
  registerReportRoutes(app, reportStore);
```

(`dslEngine` and `projectStore` are already constructed above this point — leave those lines as they are.)

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: PASS — all server tests green, including the three new run-history tests.

- [ ] **Step 6: Verify the package type-checks and run the full suite**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0.

Run: `npm test`
Expected: PASS — every package's suite green.

- [ ] **Step 7: Commit**

```bash
git add packages/http-api/src/server.ts packages/http-api/src/routes/dsl.ts packages/http-api/src/server.test.ts
git commit -m "feat(http-api): persist runs and serve run history"
```

---

### Task 7: Electron app — runs directory

**Files:**
- Modify: `apps/desktop/package.json`
- Modify: `apps/desktop/electron.vite.config.ts`
- Modify: `apps/desktop/src/main/index.ts`

- [ ] **Step 1: Add `@mobpilot/report-store` to `apps/desktop/package.json`**

In the `dependencies` block, add it so it reads:

```json
  "dependencies": {
    "@mobpilot/ai-orchestrator": "0.1.0",
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/http-api": "0.1.0",
    "@mobpilot/report-store": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "fastify": "^5.0.0"
  }
```

- [ ] **Step 2: Add `@mobpilot/report-store` to the `WORKSPACE` list in `apps/desktop/electron.vite.config.ts`**

Change the `WORKSPACE` constant so it reads:

```ts
const WORKSPACE = [
  '@mobpilot/ai-orchestrator',
  '@mobpilot/core-engine',
  '@mobpilot/http-api',
  '@mobpilot/report-store',
  '@mobpilot/shared',
];
```

- [ ] **Step 3: Run `npm install`**

Run: `npm install`
Expected: completes.

- [ ] **Step 4: Pass `reportsRoot` in `apps/desktop/src/main/index.ts`**

In the `app.whenReady()` callback, where `projectsRoot` is computed and `startServer` is called, add a `runsRoot` and pass it. The `startServer` options object gains `reportsRoot`:

```ts
  const projectsRoot = join(app.getPath('userData'), 'projects');
  mkdirSync(projectsRoot, { recursive: true });
  const reportsRoot = join(app.getPath('userData'), 'runs');
  mkdirSync(reportsRoot, { recursive: true });
  const mcpServerPath = process.env['MOBPILOT_MCP_PATH']
    ?? resolve(app.getAppPath(), '../../packages/mcp-server/dist/index.js');
  startServer(engine, 8686, {
    projectsRoot,
    reportsRoot,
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

(The only changes are the two new `reportsRoot` lines and adding `reportsRoot` to the options object — everything else in the callback is unchanged.)

- [ ] **Step 5: Verify the build**

Run: `npm run build`
Expected: completes with no errors; `apps/desktop/out/` is produced.

- [ ] **Step 6: Run the full test suite**

Run: `npm test`
Expected: PASS — every suite green.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/package.json apps/desktop/electron.vite.config.ts apps/desktop/src/main/index.ts package-lock.json
git commit -m "feat(desktop): persist run history under the user-data directory"
```

---

## Definition of done

- `npm test` passes — `renderHtmlReport`, the `ReportStore` (save/list/get + traversal guard + missing-root), and the run-history HTTP routes are all covered.
- `npm run build` produces `apps/desktop/out/` with no errors.
- Every `.mob`/test run executed via `/dsl/execute` or `/projects/:id/tests/:name/run` is persisted (when `reportsRoot` is configured).
- `GET /api/v1/runs` lists run history newest-first; `/runs/:id` returns the full record; `/runs/:id/report` returns a rendered HTML report; unknown ids return 404.
- The Electron app stores runs under `<userData>/runs`.

## Notes for later phases (not in scope here)

- The **Results / Metrics / Logs UI views** are the next UI plan — a run-history table, a run-detail view embedding the HTML report, the live metrics dashboard, and the logcat viewer.
- **Agent-run history**: persisting `/agent/run` sessions (goal + collected `AgentEvent`s + outcome) — the SSE route would tee events into the `ReportStore`. A focused follow-up.
- If large-history SQL analytics are needed, `ReportStore` can be reimplemented over SQLite behind the same `save`/`list`/`get` interface; no consumer changes required.
- Phase 6 (Figma + visual diff) will persist `diff_results` — likely an extension of `ReportStore` or a sibling store.
