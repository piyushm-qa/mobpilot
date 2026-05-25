# MobPilot Phase 6: Figma + Visual Diff Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the design-stage capability — fetch rendered frames from a Figma file and pixel-diff them against a live device screenshot — exposed as `GET /api/v1/figma/files/:key/nodes/:nodeId/image` and `POST /api/v1/visual-diff`.

**Architecture:** A new `@mobpilot/figma-diff` package wraps two concerns behind small, pure-JS dependencies: `compareImages(actual, reference)` uses `pixelmatch` + `pngjs` to produce a diff PNG and a mismatch ratio; `FigmaClient` is a typed `fetch` client of the Figma REST API. Two new HTTP routes wire those to the existing `DeviceEngine.screenshot`. Both new dependencies are pure JS — the project's zero-native-modules property is preserved.

**Tech Stack:** `pixelmatch` (pure JS, MIT), `pngjs` (pure JS), the Figma REST API, Fastify 5, Vitest.

**Spec:** `docs/superpowers/specs/2026-05-22-mobpilot-linux-design.md` — §5.6, §8, §11. Builds on Phases 0–5 (merged).

**Refinement notes:**
- The **Design UI view** (spec roadmap Phase 6) is a deferred follow-up plan, consistent with the other UI views.
- **Diff result persistence** (`diff_results` in spec §5.7) is also deferred — the routes return diff JSON synchronously without writing to disk. When Phase 5's note about non-fatal persistence is addressed, diff persistence can land beside it.
- **Image-size handling:** `compareImages` requires `actual` and `reference` to be the same dimensions and throws a named `ImageSizeMismatchError` otherwise — pixel comparison across dimensions is ambiguous, and any auto-resize is a frontend concern. The HTTP layer maps that error to 400 (caller-supplied images don't align), not 500.
- **Auth:** the Figma routes need a personal access token. The token is read from `FIGMA_TOKEN` (env) at server-start; if unset, the Figma routes return 503. (No per-request token override in v1.)

---

## File structure

```
mobpilot/
├─ packages/
│  ├─ figma-diff/                      CREATE — Figma client + pixel diff
│  │  ├─ package.json                  name @mobpilot/figma-diff
│  │  ├─ tsconfig.json
│  │  └─ src/
│  │     ├─ pixel-diff.ts              compareImages, DiffResult
│  │     ├─ figma.ts                   FigmaClient
│  │     └─ index.ts                   public exports
│  └─ http-api/
│     ├─ package.json                  MODIFY — add @mobpilot/figma-diff
│     └─ src/
│        ├─ routes/figma.ts            CREATE — /figma/.../image + /visual-diff
│        └─ server.ts                  MODIFY — wire figma opts, error mapping
└─ apps/desktop/
   ├─ electron.vite.config.ts          MODIFY — bundle @mobpilot/figma-diff
   └─ src/main/index.ts                MODIFY — pass FIGMA_TOKEN
```

---

### Task 1: `@mobpilot/figma-diff` package skeleton

**Files:**
- Create: `packages/figma-diff/package.json`
- Create: `packages/figma-diff/tsconfig.json`
- Create: `packages/figma-diff/src/index.ts`

- [ ] **Step 1: Create `packages/figma-diff/package.json`**

```json
{
  "name": "@mobpilot/figma-diff",
  "version": "0.1.0",
  "private": true,
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "dependencies": {
    "pixelmatch": "^7.0.0",
    "pngjs": "^7.0.0"
  },
  "devDependencies": {
    "@types/pngjs": "^6.0.5"
  }
}
```

(`pixelmatch` ships its own types; `pngjs` needs `@types/pngjs`. Both are pure JS — no native build.)

- [ ] **Step 2: Create `packages/figma-diff/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src"]
}
```

- [ ] **Step 3: Create a placeholder `packages/figma-diff/src/index.ts`**

```ts
export {};
```

- [ ] **Step 4: Install**

Run: `npm install`
Expected: completes; `node_modules/@mobpilot/figma-diff` symlink exists; `pixelmatch` and `pngjs` installed.

- [ ] **Step 5: Commit**

```bash
git add packages/figma-diff package-lock.json
git commit -m "chore(figma-diff): add package skeleton"
```

---

### Task 2: `compareImages` — pixel diff

**Files:**
- Create: `packages/figma-diff/src/pixel-diff.ts`
- Test: `packages/figma-diff/src/pixel-diff.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { PNG } from 'pngjs';
import { compareImages } from './pixel-diff';

/** Builds a tiny solid-color PNG buffer for testing. */
function solidPng(width: number, height: number, rgba: [number, number, number, number]): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    png.data[i * 4] = rgba[0];
    png.data[i * 4 + 1] = rgba[1];
    png.data[i * 4 + 2] = rgba[2];
    png.data[i * 4 + 3] = rgba[3];
  }
  return PNG.sync.write(png);
}

describe('compareImages', () => {
  it('reports zero mismatch for identical PNGs', () => {
    const a = solidPng(4, 4, [255, 0, 0, 255]);
    const result = compareImages(a, a);
    expect(result.width).toBe(4);
    expect(result.height).toBe(4);
    expect(result.mismatchPixels).toBe(0);
    expect(result.mismatchRatio).toBe(0);
    expect(result.diffPng.length).toBeGreaterThan(0);
  });

  it('reports every pixel mismatched for unrelated colors', () => {
    const red = solidPng(4, 4, [255, 0, 0, 255]);
    const blue = solidPng(4, 4, [0, 0, 255, 255]);
    const result = compareImages(red, blue);
    expect(result.mismatchPixels).toBe(16);
    expect(result.mismatchRatio).toBe(1);
  });

  it('throws ImageSizeMismatchError when dimensions differ', () => {
    const a = solidPng(2, 2, [0, 0, 0, 255]);
    const b = solidPng(4, 4, [0, 0, 0, 255]);
    expect(() => compareImages(a, b)).toThrowError(/image dimensions differ/);
    try {
      compareImages(a, b);
    } catch (err) {
      expect((err as Error).name).toBe('ImageSizeMismatchError');
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/figma-diff/src/pixel-diff.test.ts`
Expected: FAIL — cannot find module `./pixel-diff`.

- [ ] **Step 3: Create `packages/figma-diff/src/pixel-diff.ts`**

```ts
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

export interface DiffResult {
  width: number;
  height: number;
  mismatchPixels: number;
  mismatchRatio: number;  // 0.0–1.0 of all pixels
  diffPng: Buffer;
}

/**
 * Pixel-diffs two PNG buffers and returns the mismatch count plus a diff PNG.
 * Both images must be the same dimensions; otherwise an `ImageSizeMismatchError`
 * is thrown (the HTTP layer maps this to 400).
 */
export function compareImages(actual: Buffer, reference: Buffer): DiffResult {
  const a = PNG.sync.read(actual);
  const b = PNG.sync.read(reference);
  if (a.width !== b.width || a.height !== b.height) {
    const err = new Error(
      `image dimensions differ: ${a.width}x${a.height} vs ${b.width}x${b.height}`,
    );
    err.name = 'ImageSizeMismatchError';
    throw err;
  }
  const diff = new PNG({ width: a.width, height: a.height });
  const mismatchPixels = pixelmatch(
    a.data, b.data, diff.data, a.width, a.height,
    { threshold: 0.1 },
  );
  return {
    width: a.width,
    height: a.height,
    mismatchPixels,
    mismatchRatio: mismatchPixels / (a.width * a.height),
    diffPng: PNG.sync.write(diff),
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/figma-diff/src/pixel-diff.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/figma-diff/src/pixel-diff.ts packages/figma-diff/src/pixel-diff.test.ts
git commit -m "feat(figma-diff): add pixel-diff comparator"
```

---

### Task 3: `FigmaClient`

**Files:**
- Create: `packages/figma-diff/src/figma.ts`
- Test: `packages/figma-diff/src/figma.test.ts`

- [ ] **Step 1: Write the failing test**

The test runs a `node:http` stub server that serves both the Figma API metadata and the rendered PNG bytes.

```ts
import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PNG } from 'pngjs';
import { FigmaClient } from './figma';

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

function tinyPng(): Buffer {
  const png = new PNG({ width: 1, height: 1 });
  png.data.set([0, 255, 0, 255]);
  return PNG.sync.write(png);
}

async function stub(image: Buffer): Promise<{
  baseUrl: string;
  seenTokens: string[];
}> {
  const seenTokens: string[] = [];
  server = createServer((req, res) => {
    seenTokens.push(req.headers['x-figma-token'] as string ?? '');
    if (req.url === '/images/img.png') {
      res.setHeader('content-type', 'image/png');
      res.end(image);
      return;
    }
    res.setHeader('content-type', 'application/json');
    const imageUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/images/img.png`;
    res.end(JSON.stringify({ err: null, images: { '12:34': imageUrl } }));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server!.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}`, seenTokens };
}

describe('FigmaClient', () => {
  it('fetches a rendered PNG for a node using the token header', async () => {
    const image = tinyPng();
    const { baseUrl, seenTokens } = await stub(image);
    const client = new FigmaClient('tok-1', baseUrl);
    const png = await client.getImage('FILEKEY', '12:34');
    expect(png).toEqual(image);
    expect(seenTokens[0]).toBe('tok-1');
  });

  it('throws when the Figma API returns an err field', async () => {
    server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ err: 'invalid file key' }));
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server!.address() as AddressInfo;
    const client = new FigmaClient('tok', `http://127.0.0.1:${port}`);
    await expect(client.getImage('FK', 'N')).rejects.toThrow('invalid file key');
  });

  it('throws when the node has no rendered image', async () => {
    server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ err: null, images: { '12:34': null } }));
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server!.address() as AddressInfo;
    const client = new FigmaClient('tok', `http://127.0.0.1:${port}`);
    await expect(client.getImage('FK', '12:34')).rejects.toThrow('did not render');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/figma-diff/src/figma.test.ts`
Expected: FAIL — cannot find module `./figma`.

- [ ] **Step 3: Create `packages/figma-diff/src/figma.ts`**

```ts
interface FigmaImagesResponse {
  err: string | null;
  images: Record<string, string | null>;
}

/**
 * A minimal Figma REST client. Fetches the rendered PNG for one node from a
 * Figma file using a personal access token sent as the `X-Figma-Token` header.
 */
export class FigmaClient {
  constructor(
    private readonly token: string,
    private readonly baseUrl: string = 'https://api.figma.com/v1',
  ) {}

  async getImage(fileKey: string, nodeId: string, scale = 1): Promise<Buffer> {
    const url = `${this.baseUrl}/images/${encodeURIComponent(fileKey)}`
      + `?ids=${encodeURIComponent(nodeId)}&format=png&scale=${scale}`;
    const meta = await this.req<FigmaImagesResponse>(url);
    if (meta.err) throw new Error(`Figma API: ${meta.err}`);
    const imageUrl = meta.images[nodeId];
    if (!imageUrl) throw new Error(`Figma did not render node ${nodeId}`);
    const res = await fetch(imageUrl);
    if (!res.ok) throw new Error(`Figma image fetch failed: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  private async req<T>(url: string): Promise<T> {
    const res = await fetch(url, { headers: { 'X-Figma-Token': this.token } });
    if (!res.ok) {
      throw new Error(`Figma API ${res.status}: ${(await res.text()).slice(0, 500)}`);
    }
    return (await res.json()) as T;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/figma-diff/src/figma.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/figma-diff/src/figma.ts packages/figma-diff/src/figma.test.ts
git commit -m "feat(figma-diff): add FigmaClient"
```

---

### Task 4: figma-diff package exports

**Files:**
- Modify: `packages/figma-diff/src/index.ts` (full replace)

- [ ] **Step 1: Replace `packages/figma-diff/src/index.ts`**

```ts
export { compareImages, type DiffResult } from './pixel-diff';
export { FigmaClient } from './figma';
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/figma-diff/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add packages/figma-diff/src/index.ts
git commit -m "feat(figma-diff): export the public API"
```

---

### Task 5: HTTP routes — figma image + visual-diff

**Files:**
- Modify: `packages/http-api/package.json`
- Create: `packages/http-api/src/routes/figma.ts`

- [ ] **Step 1: Update `packages/http-api/package.json`**

Add `@mobpilot/figma-diff` to `dependencies`, and add a `devDependencies` block with `pngjs` — the visual-diff tests (in Task 6) build small PNGs to send through the route, so the test-only dependency is declared here explicitly rather than borrowed from a transitive dep:

```json
  "dependencies": {
    "@mobpilot/ai-orchestrator": "0.1.0",
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/figma-diff": "0.1.0",
    "@mobpilot/report-store": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "fastify": "^5.0.0"
  },
  "devDependencies": {
    "pngjs": "^7.0.0",
    "@types/pngjs": "^6.0.5"
  }
```

- [ ] **Step 2: Run `npm install`**

Run: `npm install`
Expected: completes.

- [ ] **Step 3: Create `packages/http-api/src/routes/figma.ts`**

```ts
import type { FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';
import { type FigmaClient, compareImages } from '@mobpilot/figma-diff';

type Reference =
  | { kind: 'base64'; data: string }
  | { kind: 'figma'; fileKey: string; nodeId: string };

interface DiffBody {
  deviceId: string;
  reference: Reference;
}

function isReference(value: unknown): value is Reference {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v['kind'] === 'base64') return typeof v['data'] === 'string';
  if (v['kind'] === 'figma') {
    return typeof v['fileKey'] === 'string' && typeof v['nodeId'] === 'string';
  }
  return false;
}

export function registerFigmaRoutes(
  app: FastifyInstance,
  engine: DeviceEngine,
  figma: FigmaClient | undefined,
): void {
  app.get<{ Params: { key: string; nodeId: string } }>(
    '/api/v1/figma/files/:key/nodes/:nodeId/image',
    async (req, reply) => {
      if (!figma) {
        return reply.status(503).send({ error: 'figma token not configured' });
      }
      const png = await figma.getImage(req.params.key, req.params.nodeId);
      return reply.type('image/png').send(png);
    },
  );

  app.post<{ Body: DiffBody }>('/api/v1/visual-diff', async (req, reply) => {
    const body = req.body;
    if (body === null || typeof body !== 'object' || Array.isArray(body)
        || typeof body.deviceId !== 'string'
        || !isReference(body.reference)) {
      return reply.status(400).send({
        error: 'body must be { deviceId, reference: { kind: "base64" | "figma", ... } }',
      });
    }

    let reference: Buffer;
    if (body.reference.kind === 'base64') {
      reference = Buffer.from(body.reference.data, 'base64');
    } else {
      if (!figma) {
        return reply.status(503).send({ error: 'figma token not configured' });
      }
      reference = await figma.getImage(body.reference.fileKey, body.reference.nodeId);
    }

    const actual = await engine.screenshot(body.deviceId);
    const result = compareImages(actual, reference);
    return {
      width: result.width,
      height: result.height,
      mismatchPixels: result.mismatchPixels,
      mismatchRatio: result.mismatchRatio,
      diffImageBase64: result.diffPng.toString('base64'),
    };
  });
}
```

- [ ] **Step 4: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 5: Commit**

```bash
git add packages/http-api/package.json packages/http-api/src/routes/figma.ts package-lock.json
git commit -m "feat(http-api): add figma image and visual-diff routes"
```

---

### Task 6: wire figma routes into createServer + map ImageSizeMismatchError to 400 + tests

**Files:**
- Modify: `packages/http-api/src/server.ts`
- Modify: `packages/http-api/src/server.test.ts`

- [ ] **Step 1: Append failing tests to `server.test.ts`**

```ts
import { PNG } from 'pngjs';

function solidPngBase64(rgba: [number, number, number, number]): string {
  const png = new PNG({ width: 2, height: 2 });
  for (let i = 0; i < 4; i++) {
    png.data[i * 4] = rgba[0];
    png.data[i * 4 + 1] = rgba[1];
    png.data[i * 4 + 2] = rgba[2];
    png.data[i * 4 + 3] = rgba[3];
  }
  return PNG.sync.write(png).toString('base64');
}

describe('HTTP API — visual-diff', () => {
  it('POST /api/v1/visual-diff with a base64 reference returns a diff', async () => {
    // The fake engine returns the same PNG bytes for screenshot.
    const enginePng = Buffer.from(solidPngBase64([255, 0, 0, 255]), 'base64');
    const engine = testEngine();
    engine.screenshot = async () => enginePng;
    const app = createServer(engine, {});

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/visual-diff',
      payload: {
        deviceId: 'EMU1',
        reference: { kind: 'base64', data: solidPngBase64([255, 0, 0, 255]) },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().mismatchPixels).toBe(0);
    expect(res.json().mismatchRatio).toBe(0);
    expect(typeof res.json().diffImageBase64).toBe('string');
    await app.close();
  });

  it('POST /api/v1/visual-diff returns 400 when image dimensions differ', async () => {
    const engine = testEngine();
    // 2x2 red screenshot
    engine.screenshot = async () => Buffer.from(solidPngBase64([255, 0, 0, 255]), 'base64');
    const app = createServer(engine, {});

    // 1x1 reference — different size
    const png = new PNG({ width: 1, height: 1 });
    png.data.set([0, 255, 0, 255]);
    const refBase64 = PNG.sync.write(png).toString('base64');

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/visual-diff',
      payload: { deviceId: 'EMU1', reference: { kind: 'base64', data: refBase64 } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('image dimensions differ');
    await app.close();
  });

  it('GET /api/v1/figma/.../image returns 503 when figma is not configured', async () => {
    const app = testServer();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/figma/files/KEY/nodes/12%3A34/image',
    });
    expect(res.statusCode).toBe(503);
    await app.close();
  });

  it('POST /api/v1/visual-diff returns 400 for a malformed body', async () => {
    const app = testServer();
    const res = await app.inject({
      method: 'POST', url: '/api/v1/visual-diff', payload: { deviceId: 'EMU1' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: FAIL — `/api/v1/visual-diff` and `/api/v1/figma/...` return 404 (routes not registered) and `ImageSizeMismatchError` returns 500 (no mapping).

- [ ] **Step 3: Update `packages/http-api/src/server.ts`**

Add the imports at the top:

```ts
import { FigmaClient } from '@mobpilot/figma-diff';
import { registerFigmaRoutes } from './routes/figma';
```

Add a `figma` option to `ServerOptions`:

```ts
export interface ServerOptions {
  watchIntervalMs?: number;
  metricsIntervalMs?: number;
  projectsRoot?: string;
  reportsRoot?: string;
  agent?: AgentConfig;
  figma?: { token: string };
}
```

Update the error handler so `ImageSizeMismatchError` maps to 400:

```ts
  app.setErrorHandler((err, _req, reply) => {
    const message = err instanceof Error ? err.message : String(err);
    const name = err instanceof Error ? err.name : '';
    let status = 500;
    if (name === 'DslValidationError'
        || name === 'InvalidSegmentError'
        || name === 'ImageSizeMismatchError') {
      status = 400;
    } else if (name === 'TestNotFoundError') {
      status = 404;
    }
    void reply.status(status).send({ error: message });
  });
```

In `createServer`, after the existing route registrations, build the figma client and register the routes:

```ts
  const figmaClient = opts.figma ? new FigmaClient(opts.figma.token) : undefined;
  registerFigmaRoutes(app, engine, figmaClient);
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: PASS — all server tests green, including the four new visual-diff tests.

- [ ] **Step 5: Verify the package type-checks and run the full suite**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0.

Run: `npm test`
Expected: PASS — every package's suite green.

- [ ] **Step 6: Commit**

```bash
git add packages/http-api/src/server.ts packages/http-api/src/server.test.ts
git commit -m "feat(http-api): wire figma routes and map image-size errors to 400"
```

---

### Task 7: Electron app — Figma token

**Files:**
- Modify: `apps/desktop/package.json`
- Modify: `apps/desktop/electron.vite.config.ts`
- Modify: `apps/desktop/src/main/index.ts`

- [ ] **Step 1: Add `@mobpilot/figma-diff` to `apps/desktop/package.json`**

In the `dependencies` block, add the line so it reads:

```json
  "dependencies": {
    "@mobpilot/ai-orchestrator": "0.1.0",
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/figma-diff": "0.1.0",
    "@mobpilot/http-api": "0.1.0",
    "@mobpilot/report-store": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "fastify": "^5.0.0"
  }
```

- [ ] **Step 2: Add `@mobpilot/figma-diff` to the `WORKSPACE` list in `apps/desktop/electron.vite.config.ts`**

Change the `WORKSPACE` constant so it reads:

```ts
const WORKSPACE = [
  '@mobpilot/ai-orchestrator',
  '@mobpilot/core-engine',
  '@mobpilot/figma-diff',
  '@mobpilot/http-api',
  '@mobpilot/report-store',
  '@mobpilot/shared',
];
```

- [ ] **Step 3: Run `npm install`**

Run: `npm install`
Expected: completes.

- [ ] **Step 4: Pass the Figma token in `apps/desktop/src/main/index.ts`**

In the `startServer` options object, add a `figma` field that is set only when the `FIGMA_TOKEN` env var is present. Insert this line just before the `agent: {...}` line:

```ts
    figma: process.env['FIGMA_TOKEN']
      ? { token: process.env['FIGMA_TOKEN'] }
      : undefined,
```

(The rest of the `startServer` call is unchanged.)

- [ ] **Step 5: Verify the build**

Run: `npm run build`
Expected: completes with no errors; `apps/desktop/out/` is produced.

- [ ] **Step 6: Run the full test suite**

Run: `npm test`
Expected: PASS — every suite green.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/package.json apps/desktop/electron.vite.config.ts apps/desktop/src/main/index.ts package-lock.json
git commit -m "feat(desktop): wire the Figma token from the environment"
```

---

## Definition of done

- `npm test` passes — `compareImages`, `FigmaClient` (against a Node HTTP stub), and the new visual-diff routes are all covered.
- `npm run build` produces `apps/desktop/out/` with no errors.
- `GET /api/v1/figma/files/:key/nodes/:nodeId/image` returns a PNG when a `FIGMA_TOKEN` is configured; 503 otherwise.
- `POST /api/v1/visual-diff` accepts either an inline base64 reference or a Figma `{fileKey, nodeId}` reference, captures a device screenshot, and returns `{ width, height, mismatchPixels, mismatchRatio, diffImageBase64 }`. Image-size mismatch → 400. Malformed body → 400.
- The Electron app passes `FIGMA_TOKEN` (when set) through to `startServer`.

## Notes for later phases (not in scope here)

- **Design UI view** — pulls Figma frames beside live device screenshots with the diff overlay rendered from `diffImageBase64`. A deferred follow-up plan.
- **Diff result persistence** (`diff_results` in spec §5.7) — extend `ReportStore` or add a sibling `DiffStore`. Also a natural moment to address the Phase-5 note that persistence failure should not sink a successful run.
- **Image resize/scale** to bridge a device's pixel-density screen against a smaller Figma frame is a frontend concern; out of Phase 6.
- **Per-request Figma token override** (instead of the server-wide env var) — straightforward additive change to the routes when needed.
