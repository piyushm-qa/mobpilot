# MobPilot Phase 4: MCP Server + Claude CLI Orchestrator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the AI-agent integration — a publishable `mobpilot-mcp` MCP server that exposes the `:8686` API as Model Context Protocol tools, an AI Orchestrator that drives the Claude CLI headless and parses its `stream-json` output, and a `POST /api/v1/agent/run` SSE route that streams agent events.

**Architecture:** `@mobpilot/mcp-server` is a standalone stdio MCP server (built to `dist/`, runnable as `node dist/index.js`); its tools are thin HTTP clients of `127.0.0.1:8686`. `@mobpilot/ai-orchestrator` spawns the `claude` CLI in headless `stream-json` mode with the MCP server attached via `--mcp-config`, parses the NDJSON event stream into typed `AgentEvent`s, and exposes `runAgent()` as an async generator. The `/agent/run` route streams those events over SSE. Both new packages isolate their process/SDK boundaries behind injectable seams so all logic is unit-testable without spawning `claude` or a real device.

**Tech Stack:** `@modelcontextprotocol/sdk` (MCP), zod, Node `child_process`, Server-Sent Events, Vitest.

**Spec:** `docs/superpowers/specs/2026-05-22-mobpilot-linux-design.md` — §5.4, §5.5, §6, §9. Builds on Phases 0–3 (merged).

**Refinement notes:**
- The **Agent / Live-Test UI view** (spec roadmap Phase 4) is a separate follow-up plan; this plan is the backend it consumes via `/agent/run`.
- `mcp-server` is the first package compiled with `tsc` to `dist/` and run by `node` directly (the `claude` CLI spawns it). It therefore uses `"type": "module"` and `.js` extensions on relative imports. The other packages remain source-only (bundled by electron-vite / vitest).
- The MCP SDK is an external, versioned dependency. The SDK-specific glue in `server.ts` / `index.ts` is ~15 lines and isolated; if the installed `@modelcontextprotocol/sdk` version's API differs from the code shown, adapt that glue to the installed version's TypeScript types — but keep `api-client.ts` and `tools.ts` (the tested bulk) unchanged.
- `execute_dsl` returns the full `RunResult` (which contains the `StepResult[]` trace). Spec §9 prose says "`StepResult[]`"; the `RunResult` wrapper is the richer, correct shape — the tool description states this.
- Actually spawning the real `claude` CLI is an untested runtime boundary (like `execAdbRunner` / `spawnLines`); the orchestrator is tested with an injected fake process runner.

---

## File structure

```
mobpilot/
├─ package.json                        MODIFY — root build also builds mcp-server
├─ packages/
│  ├─ mcp-server/                       CREATE — standalone publishable MCP server
│  │  ├─ package.json                   name @mobpilot/mcp-server, bin mobpilot-mcp
│  │  ├─ tsconfig.json                  outDir dist
│  │  └─ src/
│  │     ├─ api-client.ts               ApiClient — typed fetch client of :8686
│  │     ├─ tools.ts                    buildTools(api) — 13 McpToolDef definitions
│  │     ├─ server.ts                   createMcpServer(apiBaseUrl)
│  │     └─ index.ts                    bin entry — stdio transport
│  ├─ ai-orchestrator/                  CREATE — Claude CLI orchestrator
│  │  ├─ package.json                   name @mobpilot/ai-orchestrator
│  │  ├─ tsconfig.json
│  │  └─ src/
│  │     ├─ stream-json.ts              parseAgentEvent — NDJSON → AgentEvent[]
│  │     ├─ config.ts                   buildMcpConfig, buildClaudeArgs
│  │     ├─ process.ts                  ProcessRunner type + spawnClaude
│  │     ├─ session.ts                  runAgent, AgentConfig
│  │     └─ index.ts                    public exports
│  └─ http-api/
│     ├─ package.json                   MODIFY — add @mobpilot/ai-orchestrator
│     └─ src/
│        ├─ routes/agent.ts             CREATE — POST /agent/run (SSE)
│        ├─ routes/dsl.ts               MODIFY — guard missing request body
│        └─ server.ts                   MODIFY — wire /agent/run, opts.agent
└─ apps/desktop/
   ├─ electron.vite.config.ts           MODIFY — bundle @mobpilot/ai-orchestrator
   └─ src/main/index.ts                 MODIFY — pass agent config
```

---

### Task 1: `@mobpilot/mcp-server` package skeleton

**Files:**
- Create: `packages/mcp-server/package.json`
- Create: `packages/mcp-server/tsconfig.json`
- Create: `packages/mcp-server/src/index.ts`

- [ ] **Step 1: Create `packages/mcp-server/package.json`**

```json
{
  "name": "@mobpilot/mcp-server",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "./dist/index.js",
  "bin": { "mobpilot-mcp": "./dist/index.js" },
  "scripts": {
    "build": "tsc -p tsconfig.json"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.0.0",
    "zod": "^3.23.0"
  }
}
```

- [ ] **Step 2: Create `packages/mcp-server/tsconfig.json`**

This package is compiled to `dist/` and run by `node`, so it emits real JS.

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src",
    "noEmit": false
  },
  "include": ["src"],
  "exclude": ["src/**/*.test.ts"]
}
```

`exclude` keeps `.test.ts` files out of the `dist/` build (they import `vitest`, a dev-only dependency).

- [ ] **Step 3: Create a placeholder `packages/mcp-server/src/index.ts`**

```ts
export {};
```

- [ ] **Step 4: Install dependencies**

Run: `npm install`
Expected: completes; `@modelcontextprotocol/sdk` installed; `node_modules/@mobpilot/mcp-server` symlink exists.

- [ ] **Step 5: Commit**

```bash
git add packages/mcp-server package.json package-lock.json
git commit -m "chore(mcp-server): add package skeleton"
```

---

### Task 2: `ApiClient`

**Files:**
- Create: `packages/mcp-server/src/api-client.ts`
- Test: `packages/mcp-server/src/api-client.test.ts`

- [ ] **Step 1: Write the failing test**

The test runs a tiny `node:http` stub that records the path/method it received.

```ts
import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ApiClient } from './api-client.js';

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

/** Starts a stub HTTP server; resolves with its base URL and a request log. */
async function stub(handler: (method: string, url: string) => unknown): Promise<{
  url: string;
  seen: Array<{ method: string; url: string }>;
}> {
  const seen: Array<{ method: string; url: string }> = [];
  server = createServer((req, res) => {
    seen.push({ method: req.method ?? '', url: req.url ?? '' });
    const body = handler(req.method ?? '', req.url ?? '');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server!.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen };
}

describe('ApiClient', () => {
  it('listDevices GETs /api/v1/devices', async () => {
    const { url, seen } = await stub(() => [{ id: 'EMU1' }]);
    const client = new ApiClient(url);
    expect(await client.listDevices()).toEqual([{ id: 'EMU1' }]);
    expect(seen[0]).toEqual({ method: 'GET', url: '/api/v1/devices' });
  });

  it('executeDsl POSTs /api/v1/dsl/execute', async () => {
    const { url, seen } = await stub(() => ({ status: 'passed' }));
    const client = new ApiClient(url);
    const res = await client.executeDsl('EMU1', { version: 1, name: 'x', steps: [] });
    expect(res).toEqual({ status: 'passed' });
    expect(seen[0]).toEqual({ method: 'POST', url: '/api/v1/dsl/execute' });
  });

  it('URL-encodes path parameters', async () => {
    const { url, seen } = await stub(() => ({ ok: true }));
    const client = new ApiClient(url);
    await client.uninstallApp('EMU1', 'com.a/b');
    expect(seen[0]!.url).toBe('/api/v1/devices/EMU1/apps/com.a%2Fb');
  });

  it('throws on a non-2xx response', async () => {
    server = createServer((_req, res) => { res.statusCode = 500; res.end('boom'); });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server!.address() as AddressInfo;
    const client = new ApiClient(`http://127.0.0.1:${port}`);
    await expect(client.listDevices()).rejects.toThrow('API 500');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/mcp-server/src/api-client.test.ts`
Expected: FAIL — cannot find module `./api-client.js`.

- [ ] **Step 3: Create `packages/mcp-server/src/api-client.ts`**

```ts
const JSON_HEADERS = { 'content-type': 'application/json' };

/** Thin typed HTTP client of the MobPilot API on 127.0.0.1:8686. */
export class ApiClient {
  constructor(private readonly baseUrl: string) {}

  private async req(path: string, init?: RequestInit): Promise<Response> {
    const res = await fetch(`${this.baseUrl}/api/v1${path}`, init);
    if (!res.ok) {
      throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 500)}`);
    }
    return res;
  }

  private async json(path: string, init?: RequestInit): Promise<unknown> {
    return (await this.req(path, init)).json();
  }

  private post(path: string, body: unknown): Promise<unknown> {
    return this.json(path, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
  }

  listDevices(): Promise<unknown> {
    return this.json('/devices');
  }
  getDevice(id: string): Promise<unknown> {
    return this.json(`/devices/${encodeURIComponent(id)}`);
  }
  startBridge(id: string): Promise<unknown> {
    return this.json(`/devices/${encodeURIComponent(id)}/bridge`, { method: 'POST' });
  }
  stopBridge(id: string): Promise<unknown> {
    return this.json(`/devices/${encodeURIComponent(id)}/bridge`, { method: 'DELETE' });
  }
  async screenshot(id: string): Promise<Buffer> {
    const res = await this.req(`/devices/${encodeURIComponent(id)}/screenshot`);
    return Buffer.from(await res.arrayBuffer());
  }
  listApps(id: string): Promise<unknown> {
    return this.json(`/devices/${encodeURIComponent(id)}/apps`);
  }
  installApp(id: string, apkPath: string): Promise<unknown> {
    return this.post(`/devices/${encodeURIComponent(id)}/apps`, { apkPath });
  }
  uninstallApp(id: string, pkg: string): Promise<unknown> {
    return this.json(
      `/devices/${encodeURIComponent(id)}/apps/${encodeURIComponent(pkg)}`,
      { method: 'DELETE' },
    );
  }
  executeDsl(deviceId: string, script: unknown): Promise<unknown> {
    return this.post('/dsl/execute', { deviceId, script });
  }
  listProjects(): Promise<unknown> {
    return this.json('/projects');
  }
  runTest(projectId: string, name: string, deviceId: string): Promise<unknown> {
    return this.post(
      `/projects/${encodeURIComponent(projectId)}/tests/${encodeURIComponent(name)}/run`,
      { deviceId },
    );
  }
  listEmulators(): Promise<unknown> {
    return this.json('/emulators');
  }
  startEmulator(name: string): Promise<unknown> {
    return this.post('/emulators', { name });
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/mcp-server/src/api-client.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/mcp-server/src/api-client.ts packages/mcp-server/src/api-client.test.ts
git commit -m "feat(mcp-server): add ApiClient"
```

---

### Task 3: MCP tool definitions

**Files:**
- Create: `packages/mcp-server/src/tools.ts`
- Test: `packages/mcp-server/src/tools.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { buildTools } from './tools.js';
import type { ApiClient } from './api-client.js';

// A fake ApiClient that records calls and returns canned values.
function fakeApi(): { api: ApiClient; calls: string[] } {
  const calls: string[] = [];
  const api = {
    listDevices: async () => { calls.push('listDevices'); return [{ id: 'EMU1' }]; },
    executeDsl: async (d: string) => { calls.push(`executeDsl:${d}`); return { status: 'passed' }; },
    screenshot: async () => { calls.push('screenshot'); return Buffer.from([1, 2, 3]); },
  } as unknown as ApiClient;
  return { api, calls };
}

describe('buildTools', () => {
  it('exposes the expected tool names', () => {
    const names = buildTools(fakeApi().api).map((t) => t.name);
    expect(names).toContain('list_devices');
    expect(names).toContain('execute_dsl');
    expect(names).toContain('get_screenshot');
    expect(names).toContain('test_run');
    expect(names.length).toBe(13);
  });

  it('list_devices handler returns the API result as JSON text', async () => {
    const { api, calls } = fakeApi();
    const tool = buildTools(api).find((t) => t.name === 'list_devices')!;
    const result = await tool.handler({});
    expect(calls).toContain('listDevices');
    expect(result.content[0]).toEqual({ type: 'text', text: JSON.stringify([{ id: 'EMU1' }]) });
  });

  it('get_screenshot handler returns an image content block', async () => {
    const { api } = fakeApi();
    const tool = buildTools(api).find((t) => t.name === 'get_screenshot')!;
    const result = await tool.handler({ deviceId: 'EMU1' });
    expect(result.content[0]).toEqual({
      type: 'image', data: Buffer.from([1, 2, 3]).toString('base64'), mimeType: 'image/png',
    });
  });

  it('execute_dsl handler forwards deviceId and script', async () => {
    const { api, calls } = fakeApi();
    const tool = buildTools(api).find((t) => t.name === 'execute_dsl')!;
    const result = await tool.handler({ deviceId: 'EMU1', script: { version: 1 } });
    expect(calls).toContain('executeDsl:EMU1');
    expect(result.content[0]!.type).toBe('text');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/mcp-server/src/tools.test.ts`
Expected: FAIL — cannot find module `./tools.js`.

- [ ] **Step 3: Create `packages/mcp-server/src/tools.ts`**

```ts
import { z, type ZodRawShape } from 'zod';
import type { ApiClient } from './api-client.js';

export interface McpContent {
  type: 'text' | 'image';
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface McpResult {
  content: McpContent[];
}

export interface McpToolDef {
  name: string;
  description: string;
  inputShape: ZodRawShape;
  handler: (args: Record<string, unknown>) => Promise<McpResult>;
}

const text = (value: unknown): McpResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
});

const image = (png: Buffer): McpResult => ({
  content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }],
});

const deviceId = { deviceId: z.string().describe('adb device serial') };

/** Builds the MobPilot MCP tool set, bound to an ApiClient. */
export function buildTools(api: ApiClient): McpToolDef[] {
  return [
    {
      name: 'list_devices',
      description: 'List connected Android devices and emulators.',
      inputShape: {},
      handler: async () => text(await api.listDevices()),
    },
    {
      name: 'get_device',
      description: 'Get details for one device by serial.',
      inputShape: deviceId,
      handler: async (a) => text(await api.getDevice(a.deviceId as string)),
    },
    {
      name: 'start_bridge',
      description: 'Start the automation bridge on a device (required before automation).',
      inputShape: deviceId,
      handler: async (a) => text(await api.startBridge(a.deviceId as string)),
    },
    {
      name: 'stop_bridge',
      description: 'Stop the automation bridge on a device.',
      inputShape: deviceId,
      handler: async (a) => text(await api.stopBridge(a.deviceId as string)),
    },
    {
      name: 'get_screenshot',
      description: 'Capture a PNG screenshot of a device.',
      inputShape: deviceId,
      handler: async (a) => image(await api.screenshot(a.deviceId as string)),
    },
    {
      name: 'list_apps',
      description: 'List installed application package names on a device.',
      inputShape: deviceId,
      handler: async (a) => text(await api.listApps(a.deviceId as string)),
    },
    {
      name: 'install_app',
      description: 'Install an APK file onto a device.',
      inputShape: { ...deviceId, apkPath: z.string().describe('absolute path to the .apk') },
      handler: async (a) => text(await api.installApp(a.deviceId as string, a.apkPath as string)),
    },
    {
      name: 'uninstall_app',
      description: 'Uninstall an app from a device by package id.',
      inputShape: { ...deviceId, packageName: z.string() },
      handler: async (a) =>
        text(await api.uninstallApp(a.deviceId as string, a.packageName as string)),
    },
    {
      name: 'execute_dsl',
      description:
        'Run a .mob DSL script on a device. Returns a RunResult with the per-step trace.',
      inputShape: {
        ...deviceId,
        script: z.unknown().describe('a .mob script object (version, name, steps)'),
      },
      handler: async (a) => text(await api.executeDsl(a.deviceId as string, a.script)),
    },
    {
      name: 'test_list_projects',
      description: 'List on-disk .mob test projects and their test names.',
      inputShape: {},
      handler: async () => text(await api.listProjects()),
    },
    {
      name: 'test_run',
      description: 'Run a stored .mob test by project id and test name on a device.',
      inputShape: {
        ...deviceId,
        projectId: z.string(),
        testName: z.string(),
      },
      handler: async (a) =>
        text(await api.runTest(a.projectId as string, a.testName as string, a.deviceId as string)),
    },
    {
      name: 'list_emulators',
      description: 'List installed Android Virtual Devices (AVDs).',
      inputShape: {},
      handler: async () => text(await api.listEmulators()),
    },
    {
      name: 'start_emulator',
      description: 'Launch an Android emulator by AVD name.',
      inputShape: { name: z.string().describe('the AVD name') },
      handler: async (a) => text(await api.startEmulator(a.name as string)),
    },
  ];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/mcp-server/src/tools.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/mcp-server/src/tools.ts packages/mcp-server/src/tools.test.ts
git commit -m "feat(mcp-server): add MCP tool definitions"
```

---

### Task 4: MCP server factory + bin entry

**Files:**
- Create: `packages/mcp-server/src/server.ts`
- Modify: `packages/mcp-server/src/index.ts` (full replace)

This task contains the only `@modelcontextprotocol/sdk`-specific code. If the installed SDK version's `McpServer` / `server.tool()` / `StdioServerTransport` API differs from what is shown, adapt this file and `index.ts` to the installed version's TypeScript types — the SDK types are authoritative. Do NOT change `api-client.ts` or `tools.ts`.

- [ ] **Step 1: Create `packages/mcp-server/src/server.ts`**

```ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ApiClient } from './api-client.js';
import { buildTools } from './tools.js';

/** Builds an MCP server whose tools proxy the MobPilot API at `apiBaseUrl`. */
export function createMcpServer(apiBaseUrl: string): McpServer {
  const server = new McpServer({ name: 'mobpilot', version: '0.1.0' });
  const api = new ApiClient(apiBaseUrl);
  for (const tool of buildTools(api)) {
    server.tool(tool.name, tool.description, tool.inputShape, tool.handler);
  }
  return server;
}
```

- [ ] **Step 2: Replace `packages/mcp-server/src/index.ts` with the bin entry**

```ts
#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './server.js';

const apiBaseUrl = process.env['MOBPILOT_API'] ?? 'http://127.0.0.1:8686';

async function main(): Promise<void> {
  const server = createMcpServer(apiBaseUrl);
  await server.connect(new StdioServerTransport());
}

main().catch((err: unknown) => {
  console.error('mobpilot-mcp failed to start:', err);
  process.exit(1);
});
```

- [ ] **Step 3: Verify the package builds**

Run: `npm -w @mobpilot/mcp-server run build`
Expected: `tsc` completes with no errors; `packages/mcp-server/dist/index.js` exists.

If `tsc` reports errors against the SDK API, adapt `server.ts` / `index.ts` to the installed `@modelcontextprotocol/sdk` version (see the note at the top of this task), then re-run.

- [ ] **Step 4: Commit**

```bash
git add packages/mcp-server/src/server.ts packages/mcp-server/src/index.ts
git commit -m "feat(mcp-server): add server factory and stdio bin entry"
```

---

### Task 5: MCP end-to-end test

**Files:**
- Create: `packages/mcp-server/src/server.e2e.test.ts`

This test wires a real MCP `Client` to `createMcpServer` over the SDK's in-memory transport and calls a tool. It proves the SDK glue works. If the SDK's client/transport API differs from what is shown, adapt the test to the installed version.

- [ ] **Step 1: Write the test**

```ts
import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';

let httpStub: Server | undefined;

afterEach(() => {
  httpStub?.close();
  httpStub = undefined;
});

async function stubApi(): Promise<string> {
  httpStub = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify([{ id: 'EMU1', name: 'Pixel' }]));
  });
  await new Promise<void>((resolve) => httpStub!.listen(0, '127.0.0.1', resolve));
  const { port } = httpStub!.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

describe('MCP server (end to end)', () => {
  it('a client can list tools and call list_devices', async () => {
    const apiUrl = await stubApi();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcp = createMcpServer(apiUrl);
    await mcp.connect(serverTransport);

    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(clientTransport);

    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name)).toContain('list_devices');

    const result = await client.callTool({ name: 'list_devices', arguments: {} });
    const content = result.content as Array<{ type: string; text?: string }>;
    expect(content[0]!.type).toBe('text');
    expect(content[0]!.text).toContain('EMU1');

    await client.close();
  });
});
```

- [ ] **Step 2: Run the test**

Run: `npx vitest run packages/mcp-server/src/server.e2e.test.ts`
Expected: PASS (1 test). The MCP glue was built in Task 4; this should pass on first run. If it FAILS due to an SDK API mismatch, adapt `server.ts` / `index.ts` / this test to the installed `@modelcontextprotocol/sdk` version.

- [ ] **Step 3: Commit**

```bash
git add packages/mcp-server/src/server.e2e.test.ts
git commit -m "test(mcp-server): add end-to-end MCP client test"
```

---

### Task 6: `@mobpilot/ai-orchestrator` package skeleton

**Files:**
- Create: `packages/ai-orchestrator/package.json`
- Create: `packages/ai-orchestrator/tsconfig.json`
- Create: `packages/ai-orchestrator/src/index.ts`

- [ ] **Step 1: Create `packages/ai-orchestrator/package.json`**

This package is bundled by electron-vite (like `core-engine`), so it ships TypeScript source.

```json
{
  "name": "@mobpilot/ai-orchestrator",
  "version": "0.1.0",
  "private": true,
  "main": "./src/index.ts",
  "types": "./src/index.ts"
}
```

- [ ] **Step 2: Create `packages/ai-orchestrator/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src"]
}
```

- [ ] **Step 3: Create a placeholder `packages/ai-orchestrator/src/index.ts`**

```ts
export {};
```

- [ ] **Step 4: Install**

Run: `npm install`
Expected: completes; `node_modules/@mobpilot/ai-orchestrator` symlink exists.

- [ ] **Step 5: Commit**

```bash
git add packages/ai-orchestrator package-lock.json
git commit -m "chore(ai-orchestrator): add package skeleton"
```

---

### Task 7: `parseAgentEvent` — stream-json parser

**Files:**
- Create: `packages/ai-orchestrator/src/stream-json.ts`
- Test: `packages/ai-orchestrator/src/stream-json.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { parseAgentEvent } from './stream-json';

describe('parseAgentEvent', () => {
  it('parses a system/init line', () => {
    const events = parseAgentEvent(
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'abc' }),
    );
    expect(events).toEqual([{ kind: 'init', sessionId: 'abc' }]);
  });

  it('splits an assistant message into text and tool_use events', () => {
    const events = parseAgentEvent(JSON.stringify({
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Launching app' },
          { type: 'tool_use', id: 't1', name: 'execute_dsl', input: { deviceId: 'EMU1' } },
        ],
      },
    }));
    expect(events).toEqual([
      { kind: 'text', text: 'Launching app' },
      { kind: 'tool_use', toolName: 'execute_dsl', input: { deviceId: 'EMU1' } },
    ]);
  });

  it('parses a tool_result inside a user message', () => {
    const events = parseAgentEvent(JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', is_error: false,
            content: [{ type: 'text', text: 'done' }] },
        ],
      },
    }));
    expect(events).toEqual([{ kind: 'tool_result', isError: false, text: 'done' }]);
  });

  it('parses a result line', () => {
    const events = parseAgentEvent(
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'All passed' }),
    );
    expect(events).toEqual([{ kind: 'result', isError: false, summary: 'All passed' }]);
  });

  it('returns [] for blank lines and invalid JSON', () => {
    expect(parseAgentEvent('')).toEqual([]);
    expect(parseAgentEvent('not json')).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/ai-orchestrator/src/stream-json.test.ts`
Expected: FAIL — cannot find module `./stream-json`.

- [ ] **Step 3: Create `packages/ai-orchestrator/src/stream-json.ts`**

```ts
export type AgentEvent =
  | { kind: 'init'; sessionId: string }
  | { kind: 'text'; text: string }
  | { kind: 'tool_use'; toolName: string; input: unknown }
  | { kind: 'tool_result'; isError: boolean; text: string }
  | { kind: 'result'; isError: boolean; summary: string }
  | { kind: 'unknown'; raw: unknown };

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object';

/** Flattens a tool_result `content` field (string, or array of text blocks) to text. */
function extractText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => (isObj(b) && typeof b['text'] === 'string' ? b['text'] : ''))
      .join('');
  }
  return '';
}

/** Parses one NDJSON line from `claude --output-format stream-json` into AgentEvents. */
export function parseAgentEvent(line: string): AgentEvent[] {
  const trimmed = line.trim();
  if (trimmed.length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  // typeof [] === 'object', so reject arrays explicitly.
  if (!isObj(parsed) || Array.isArray(parsed)) return [];

  switch (parsed['type']) {
    case 'system':
      return parsed['subtype'] === 'init'
        ? [{ kind: 'init', sessionId: String(parsed['session_id'] ?? '') }]
        : [];
    case 'assistant': {
      const message = parsed['message'];
      const content = isObj(message) ? message['content'] : undefined;
      if (!Array.isArray(content)) return [];
      const events: AgentEvent[] = [];
      for (const block of content) {
        if (!isObj(block)) continue;
        if (block['type'] === 'text') {
          events.push({ kind: 'text', text: String(block['text'] ?? '') });
        } else if (block['type'] === 'tool_use') {
          events.push({
            kind: 'tool_use',
            toolName: String(block['name'] ?? ''),
            input: block['input'],
          });
        }
      }
      return events;
    }
    case 'user': {
      const message = parsed['message'];
      const content = isObj(message) ? message['content'] : undefined;
      if (!Array.isArray(content)) return [];
      const events: AgentEvent[] = [];
      for (const block of content) {
        if (isObj(block) && block['type'] === 'tool_result') {
          events.push({
            kind: 'tool_result',
            isError: Boolean(block['is_error']),
            text: extractText(block['content']),
          });
        }
      }
      return events;
    }
    case 'result':
      return [{
        kind: 'result',
        isError: Boolean(parsed['is_error']),
        summary: String(parsed['result'] ?? parsed['subtype'] ?? ''),
      }];
    default:
      return [{ kind: 'unknown', raw: parsed }];
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/ai-orchestrator/src/stream-json.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/ai-orchestrator/src/stream-json.ts packages/ai-orchestrator/src/stream-json.test.ts
git commit -m "feat(ai-orchestrator): add stream-json event parser"
```

---

### Task 8: Claude CLI config builders

**Files:**
- Create: `packages/ai-orchestrator/src/config.ts`
- Test: `packages/ai-orchestrator/src/config.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { buildMcpConfig, buildClaudeArgs } from './config';

describe('buildMcpConfig', () => {
  it('points an mcp server entry at the mcp-server path with the API env', () => {
    const config = buildMcpConfig('/opt/mobpilot-mcp/index.js', 'http://127.0.0.1:8686');
    expect(config).toEqual({
      mcpServers: {
        mobpilot: {
          command: 'node',
          args: ['/opt/mobpilot-mcp/index.js'],
          env: { MOBPILOT_API: 'http://127.0.0.1:8686' },
        },
      },
    });
  });
});

describe('buildClaudeArgs', () => {
  it('builds headless stream-json args with the mcp config attached', () => {
    const args = buildClaudeArgs('/tmp/mcp-abc.json');
    expect(args).toContain('--print');
    expect(args).toContain('--output-format');
    expect(args).toContain('stream-json');
    expect(args).toContain('--input-format');
    expect(args).toContain('--mcp-config');
    expect(args).toContain('/tmp/mcp-abc.json');
    expect(args).toContain('--allowedTools');
    const allowed = args[args.indexOf('--allowedTools') + 1];
    expect(allowed).toContain('mcp__mobpilot__');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/ai-orchestrator/src/config.test.ts`
Expected: FAIL — cannot find module `./config`.

- [ ] **Step 3: Create `packages/ai-orchestrator/src/config.ts`**

```ts
export interface McpConfig {
  mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
}

/** Builds the `--mcp-config` object that registers the mobpilot MCP server. */
export function buildMcpConfig(mcpServerPath: string, apiBaseUrl: string): McpConfig {
  return {
    mcpServers: {
      mobpilot: {
        command: 'node',
        args: [mcpServerPath],
        env: { MOBPILOT_API: apiBaseUrl },
      },
    },
  };
}

/** Builds the `claude` CLI arguments for a headless stream-json agent run. */
export function buildClaudeArgs(mcpConfigPath: string): string[] {
  return [
    '--print',
    '--output-format', 'stream-json',
    '--input-format', 'stream-json',
    '--verbose',
    '--mcp-config', mcpConfigPath,
    '--permission-mode', 'acceptEdits',
    '--allowedTools', 'mcp__mobpilot__*,Read,Write,Glob,Grep',
  ];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/ai-orchestrator/src/config.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/ai-orchestrator/src/config.ts packages/ai-orchestrator/src/config.test.ts
git commit -m "feat(ai-orchestrator): add Claude CLI config builders"
```

---

### Task 9: process runner seam

**Files:**
- Create: `packages/ai-orchestrator/src/process.ts`

`spawnClaude` spawns the real `claude` CLI, so it is not unit-tested directly (same policy as `execAdbRunner` / `spawnLines`); the `ProcessRunner` type is the seam that `runAgent` is tested against with a fake.

- [ ] **Step 1: Create `packages/ai-orchestrator/src/process.ts`**

```ts
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/**
 * Runs a command, writes `stdin` to it, and yields its stdout line by line.
 * When the consumer stops iterating, the `finally` block kills the process.
 */
export type ProcessRunner = (
  command: string,
  args: string[],
  stdin: string,
) => AsyncIterable<string>;

export async function* spawnClaude(
  command: string,
  args: string[],
  stdin: string,
): AsyncGenerator<string> {
  const proc = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  proc.stdin.write(stdin);
  proc.stdin.end();
  const rl = createInterface({ input: proc.stdout });
  try {
    for await (const line of rl) yield line;
  } finally {
    rl.close();
    proc.kill();
  }
}
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/ai-orchestrator/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add packages/ai-orchestrator/src/process.ts
git commit -m "feat(ai-orchestrator): add Claude process runner seam"
```

---

### Task 10: `runAgent` session driver

**Files:**
- Create: `packages/ai-orchestrator/src/session.ts`
- Test: `packages/ai-orchestrator/src/session.test.ts`
- Modify: `packages/ai-orchestrator/src/index.ts` (full replace)

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { runAgent, type AgentConfig } from './session';
import type { ProcessRunner } from './process';

const config: AgentConfig = {
  claudeBin: 'claude',
  mcpServerPath: '/opt/mobpilot-mcp/index.js',
  apiBaseUrl: 'http://127.0.0.1:8686',
};

describe('runAgent', () => {
  it('parses the claude stream into AgentEvents', async () => {
    const lines = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
      }),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok' }),
    ];
    const fakeRunner: ProcessRunner = async function* () {
      for (const l of lines) yield l;
    };
    const events = [];
    for await (const event of runAgent('test the login flow', config, fakeRunner)) {
      events.push(event);
    }
    expect(events).toEqual([
      { kind: 'init', sessionId: 's1' },
      { kind: 'text', text: 'hi' },
      { kind: 'result', isError: false, summary: 'ok' },
    ]);
  });

  it('passes the goal to the runner as a stream-json user message', async () => {
    let receivedStdin = '';
    let receivedArgs: string[] = [];
    const fakeRunner: ProcessRunner = async function* (_cmd, args, stdin) {
      receivedArgs = args;
      receivedStdin = stdin;
    };
    for await (const _ of runAgent('do the thing', config, fakeRunner)) { /* drain */ }
    expect(JSON.parse(receivedStdin.trim())).toEqual({
      type: 'user',
      message: { role: 'user', content: 'do the thing' },
    });
    expect(receivedArgs).toContain('--mcp-config');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/ai-orchestrator/src/session.test.ts`
Expected: FAIL — cannot find module `./session`.

- [ ] **Step 3: Create `packages/ai-orchestrator/src/session.ts`**

```ts
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildClaudeArgs, buildMcpConfig } from './config';
import { type ProcessRunner, spawnClaude } from './process';
import { type AgentEvent, parseAgentEvent } from './stream-json';

export interface AgentConfig {
  claudeBin: string;     // the `claude` executable (name or absolute path)
  mcpServerPath: string; // path to the built mobpilot-mcp entry (dist/index.js)
  apiBaseUrl: string;    // the MobPilot HTTP API base URL
}

/**
 * Runs the Claude CLI headless against a testing goal, with the mobpilot MCP
 * server attached, and yields parsed AgentEvents. The `runner` defaults to the
 * real `claude` spawner; tests inject a fake.
 */
export async function* runAgent(
  goal: string,
  config: AgentConfig,
  runner: ProcessRunner = spawnClaude,
): AsyncGenerator<AgentEvent> {
  const dir = await mkdtemp(join(tmpdir(), 'mobpilot-agent-'));
  const mcpConfigPath = join(dir, 'mcp.json');
  try {
    await writeFile(
      mcpConfigPath,
      JSON.stringify(buildMcpConfig(config.mcpServerPath, config.apiBaseUrl)),
    );
    const args = buildClaudeArgs(mcpConfigPath);
    const stdin = JSON.stringify({
      type: 'user',
      message: { role: 'user', content: goal },
    }) + '\n';
    for await (const line of runner(config.claudeBin, args, stdin)) {
      for (const event of parseAgentEvent(line)) yield event;
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
```

- [ ] **Step 4: Replace `packages/ai-orchestrator/src/index.ts`**

```ts
export { runAgent, type AgentConfig } from './session';
export type { AgentEvent } from './stream-json';
export { buildClaudeArgs, buildMcpConfig } from './config';
export { spawnClaude, type ProcessRunner } from './process';
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run packages/ai-orchestrator/src/session.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/ai-orchestrator/src/session.ts packages/ai-orchestrator/src/index.ts packages/ai-orchestrator/src/session.test.ts
git commit -m "feat(ai-orchestrator): add runAgent session driver"
```

---

### Task 11: `/agent/run` SSE route

**Files:**
- Modify: `packages/http-api/package.json`
- Create: `packages/http-api/src/routes/agent.ts`

- [ ] **Step 1: Add `@mobpilot/ai-orchestrator` to `packages/http-api/package.json`**

In the `dependencies` block, add the line so it reads:

```json
  "dependencies": {
    "@mobpilot/ai-orchestrator": "0.1.0",
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "fastify": "^5.0.0"
  }
```

- [ ] **Step 2: Run `npm install`**

Run: `npm install`
Expected: completes; `http-api` resolves `@mobpilot/ai-orchestrator`.

- [ ] **Step 3: Create `packages/http-api/src/routes/agent.ts`**

```ts
import type { FastifyInstance } from 'fastify';
import { runAgent, type AgentConfig } from '@mobpilot/ai-orchestrator';
import { sendSse } from '../sse';

/**
 * Registers `POST /api/v1/agent/run`. When `agentConfig` is undefined the route
 * still exists but responds 503 — the agent is not configured on this server.
 */
export function registerAgentRoutes(
  app: FastifyInstance,
  agentConfig: AgentConfig | undefined,
): void {
  app.post<{ Body: { goal?: unknown } }>('/api/v1/agent/run', (req, reply) => {
    if (!agentConfig) {
      void reply.status(503).send({ error: 'agent is not configured on this server' });
      return;
    }
    const goal = req.body?.goal;
    if (typeof goal !== 'string' || goal.trim().length === 0) {
      void reply.status(400).send({ error: 'request body must include a non-empty "goal"' });
      return;
    }
    reply.hijack();
    void sendSse(reply, runAgent(goal, agentConfig));
  });
}
```

- [ ] **Step 4: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0. (`routes/agent.ts` imports `@mobpilot/ai-orchestrator` and `../sse`; nothing imports it yet.)

- [ ] **Step 5: Commit**

```bash
git add packages/http-api/package.json packages/http-api/src/routes/agent.ts package-lock.json
git commit -m "feat(http-api): add /agent/run SSE route"
```

---

### Task 12: wire `/agent/run` into the server + guard the DSL body

**Files:**
- Modify: `packages/http-api/src/server.ts`
- Modify: `packages/http-api/src/routes/dsl.ts`
- Modify: `packages/http-api/src/server.test.ts`

- [ ] **Step 1: Append failing tests to `server.test.ts`**

```ts
describe('HTTP API — agent', () => {
  it('POST /api/v1/agent/run returns 503 when the agent is not configured', async () => {
    const app = testServer();
    const res = await app.inject({
      method: 'POST', url: '/api/v1/agent/run', payload: { goal: 'test login' },
    });
    expect(res.statusCode).toBe(503);
    await app.close();
  });

  it('POST /api/v1/dsl/execute returns 400 for a missing body', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'POST', url: '/api/v1/dsl/execute' });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: FAIL — `/agent/run` is 404 (not registered); `/dsl/execute` with no body is 500.

- [ ] **Step 3: Guard the request body in `packages/http-api/src/routes/dsl.ts`**

Change the `/dsl/execute` handler so a missing/!object body yields a `DslValidationError` (mapped to 400 by the existing error handler). The handler becomes:

```ts
  app.post<{ Body: { deviceId: string; script: unknown } }>(
    '/api/v1/dsl/execute',
    (req) => {
      const body = req.body;
      if (body === null || typeof body !== 'object') {
        const err = new Error('request body must be a JSON object with deviceId and script');
        err.name = 'DslValidationError';
        throw err;
      }
      return dslEngine.execute(body.deviceId, body.script);
    },
  );
```

- [ ] **Step 4: Wire `/agent/run` into `packages/http-api/src/server.ts`**

Add the imports at the top:

```ts
import type { AgentConfig } from '@mobpilot/ai-orchestrator';
import { registerAgentRoutes } from './routes/agent';
```

Add `agent` to the `ServerOptions` interface:

```ts
export interface ServerOptions {
  watchIntervalMs?: number;
  metricsIntervalMs?: number;
  projectsRoot?: string;
  agent?: AgentConfig;
}
```

In `createServer`, after the `registerDslRoutes(...)` line, add:

```ts
  registerAgentRoutes(app, opts.agent);
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: PASS — all server tests green, including the two new ones.

- [ ] **Step 6: Verify the package type-checks**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 7: Commit**

```bash
git add packages/http-api/src/server.ts packages/http-api/src/routes/dsl.ts packages/http-api/src/server.test.ts
git commit -m "feat(http-api): wire /agent/run and guard the DSL request body"
```

---

### Task 13: Electron app — agent configuration

**Files:**
- Modify: `apps/desktop/package.json`
- Modify: `apps/desktop/electron.vite.config.ts`
- Modify: `apps/desktop/src/main/index.ts`
- Modify: `package.json` (root — build mcp-server too)

- [ ] **Step 1: Add `@mobpilot/ai-orchestrator` to `apps/desktop/package.json`**

In the `dependencies` block, add it so it reads:

```json
  "dependencies": {
    "@mobpilot/ai-orchestrator": "0.1.0",
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/http-api": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "fastify": "^5.0.0"
  }
```

- [ ] **Step 2: Add `@mobpilot/ai-orchestrator` to the bundled-workspace list in `apps/desktop/electron.vite.config.ts`**

Change the `WORKSPACE` constant so it reads:

```ts
const WORKSPACE = [
  '@mobpilot/ai-orchestrator',
  '@mobpilot/core-engine',
  '@mobpilot/http-api',
  '@mobpilot/shared',
];
```

- [ ] **Step 3: Run `npm install`**

Run: `npm install`
Expected: completes.

- [ ] **Step 4: Pass the agent config in `apps/desktop/src/main/index.ts`**

Extend the existing `node:path` import to also bring in `resolve`:

```ts
import { join, resolve } from 'node:path';
```

In the `app.whenReady()` callback, where `startServer` is called, build and pass the `agent` config. Replace the `startServer(engine, 8686, { projectsRoot })` call (and keep the surrounding `.then`/`.catch`) so it reads:

```ts
  const projectsRoot = join(app.getPath('userData'), 'projects');
  mkdirSync(projectsRoot, { recursive: true });
  // The mobpilot-mcp server must be built (`npm run build`); its path can be
  // overridden via MOBPILOT_MCP_PATH (packaging wires this properly in a later phase).
  const mcpServerPath = process.env['MOBPILOT_MCP_PATH']
    ?? resolve(app.getAppPath(), '../../packages/mcp-server/dist/index.js');
  startServer(engine, 8686, {
    projectsRoot,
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

- [ ] **Step 5: Make the root `build` script build the MCP server first**

In the root `package.json`, change the `build` script so it builds `mcp-server` before the desktop app:

```json
    "build": "npm -w @mobpilot/mcp-server run build && npm -w mobpilot-desktop run build",
```

- [ ] **Step 6: Verify the build**

Run: `npm run build`
Expected: `mcp-server` compiles to `dist/`, then `electron-vite build` completes with no errors; `apps/desktop/out/` is produced.

- [ ] **Step 7: Run the full test suite**

Run: `npm test`
Expected: PASS — every package's suite green.

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/package.json apps/desktop/electron.vite.config.ts apps/desktop/src/main/index.ts package.json package-lock.json
git commit -m "feat(desktop): configure the AI agent and build the MCP server"
```

---

## Definition of done

- `npm test` passes — the `ApiClient`, the MCP tool set, the MCP end-to-end client test, the `stream-json` parser, the config builders, `runAgent`, and the `/agent/run` route are all covered.
- `npm run build` builds `mobpilot-mcp` to `dist/` and produces `apps/desktop/out/` with no errors.
- `@mobpilot/mcp-server` is a standalone publishable stdio MCP server exposing 13 tools that proxy the `:8686` API; it runs as `node packages/mcp-server/dist/index.js` (or `npx mobpilot-mcp` once published).
- The AI Orchestrator spawns the `claude` CLI headless with the MCP server attached and streams parsed `AgentEvent`s.
- `POST /api/v1/agent/run` streams agent events over SSE; `/dsl/execute` returns 400 (not 500) for a malformed body.
- The Electron app configures the agent and builds the MCP server as part of its build.

## Notes for later phases (not in scope here)

- The **Agent / Live-Test UI view** is the next plan — a chat transcript + mirrored device + tool-call timeline, consuming `POST /agent/run` over SSE.
- Phase 5 persists agent runs and `RunResult`s to SQLite for the Results view.
- Phase 7 packaging must bundle `packages/mcp-server/dist/` into the Electron app and resolve `mcpServerPath` to the packaged location (the `MOBPILOT_MCP_PATH` env override is the seam for this).
- A real end-to-end check (the `claude` CLI actually spawning, driving a device through MCP) requires Claude Code installed and authenticated and a connected device — it is a manual/runtime verification, not a unit test.
- Deferred MCP tools vs spec §9: `save_screenshot` (full-quality file export — `get_screenshot` already returns the PNG), `debug_app` (launch with stdout/stderr capture — needs a new `:8686` debug-launch endpoint first), and `test_get_active` (active project) are out of Phase 4 scope; add them once their underlying API endpoints exist.
