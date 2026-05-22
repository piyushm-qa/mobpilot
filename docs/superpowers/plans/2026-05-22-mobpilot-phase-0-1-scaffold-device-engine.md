# MobPilot Phase 0–1: Scaffold + Device Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Scaffold the MobPilot npm-workspaces monorepo and build the Android Device Engine behind a working Devices view — a runnable Electron app that discovers Android devices/emulators, reads device detail, mirrors screenshots, parses UI trees, and runs gestures.

**Architecture:** Three workspace packages — `@mobpilot/shared` (types), `@mobpilot/core-engine` (ADB-backed Device Engine), and `apps/desktop` (Electron + React). The Device Engine wraps the `adb` binary through an injectable runner function so all logic is unit-testable without a real device. The React renderer reaches the engine over Electron IPC via a `contextBridge` preload.

**Tech Stack:** Electron, electron-vite, React 18, TypeScript (strict, bundler resolution), Tailwind CSS v4, Zustand, fast-xml-parser, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-05-22-mobpilot-linux-design.md` (Phases 0 and 1).

**Refinement note:** The spec §13 lists `appium-adb`. This plan wraps the `adb` binary directly instead — `appium-adb` carries single-device-id state that fights multi-device use, and a thin runner is trivially mockable. The `adb` command set matches spec §5.1.

---

## File structure

```
mobpilot/
├─ package.json                       # workspaces root, scripts
├─ tsconfig.base.json                 # shared compiler options
├─ vitest.config.ts                   # test runner config
├─ .gitignore
├─ packages/
│  ├─ shared/
│  │  ├─ package.json
│  │  ├─ tsconfig.json
│  │  └─ src/index.ts                 # all shared types
│  └─ core-engine/
│     ├─ package.json
│     ├─ tsconfig.json
│     └─ src/
│        ├─ index.ts                  # public exports
│        ├─ device-engine.ts          # DeviceEngine class
│        ├─ adb/
│        │  ├─ exec.ts                # runAdb, AdbError, AdbRunner type
│        │  ├─ client.ts              # AdbClient
│        │  └─ test-utils.ts          # fakeRunner for tests
│        └─ parse/
│           ├─ bounds.ts              # parseBounds
│           ├─ ui-tree.ts             # parseUiTree
│           ├─ devices.ts             # parseDevices
│           ├─ props.ts               # parseGetprop, parseWmSize, parseWmDensity
│           └─ input.ts               # escapeInputText, KEYCODES
└─ apps/desktop/
   ├─ package.json
   ├─ tsconfig.json
   ├─ electron.vite.config.ts
   ├─ electron-builder.yml
   └─ src/
      ├─ main/
      │  ├─ index.ts                  # BrowserWindow lifecycle
      │  └─ ipc.ts                    # ipcMain handlers → DeviceEngine
      ├─ preload/
      │  └─ index.ts                  # contextBridge: window.mobpilot
      └─ renderer/
         ├─ index.html
         ├─ index.css                 # Tailwind entry
         ├─ main.tsx
         ├─ App.tsx                   # shell: sidebar + view switch
         ├─ types/window.d.ts         # window.mobpilot typing
         ├─ store/devices.ts          # Zustand store
         └─ views/
            ├─ DevicesView.tsx        # real view (Phase 1)
            ├─ DevicesView.test.tsx
            └─ Placeholder.tsx        # stub for the other 8 views
```

---

# Phase 0 — Scaffold

### Task 1: Monorepo root configuration

**Files:**
- Create: `package.json`
- Create: `tsconfig.base.json`
- Create: `vitest.config.ts`
- Create: `.gitignore`

- [ ] **Step 1: Create the root `package.json`**

```json
{
  "name": "mobpilot",
  "version": "0.1.0",
  "private": true,
  "workspaces": ["packages/*", "apps/*"],
  "scripts": {
    "dev": "npm -w mobpilot-desktop run dev",
    "build": "npm -w mobpilot-desktop run build",
    "package": "npm -w mobpilot-desktop run package",
    "test": "vitest run"
  },
  "devDependencies": {
    "typescript": "^5.6.0",
    "vitest": "^2.1.0",
    "jsdom": "^25.0.0",
    "@testing-library/react": "^16.0.0",
    "@testing-library/dom": "^10.4.0"
  }
}
```

- [ ] **Step 2: Create `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "react-jsx"
  }
}
```

- [ ] **Step 3: Create `vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
```

- [ ] **Step 4: Create `.gitignore`**

```
node_modules/
dist/
out/
.vite/
*.log
*.tsbuildinfo
```

- [ ] **Step 5: Commit**

```bash
git add package.json tsconfig.base.json vitest.config.ts .gitignore
git commit -m "chore: scaffold monorepo root config"
```

---

### Task 2: `@mobpilot/shared` types package

**Files:**
- Create: `packages/shared/package.json`
- Create: `packages/shared/tsconfig.json`
- Create: `packages/shared/src/index.ts`

- [ ] **Step 1: Create `packages/shared/package.json`**

```json
{
  "name": "@mobpilot/shared",
  "version": "0.1.0",
  "private": true,
  "main": "./src/index.ts",
  "types": "./src/index.ts"
}
```

- [ ] **Step 2: Create `packages/shared/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src"]
}
```

- [ ] **Step 3: Create `packages/shared/src/index.ts`**

```ts
export type Platform = 'android';

export type DeviceState = 'device' | 'offline' | 'unauthorized';

export interface Device {
  id: string;            // adb serial
  name: string;
  platform: Platform;
  state: DeviceState;
  isEmulator: boolean;
}

export interface Screen {
  width: number;
  height: number;
  density: number;
}

export interface DeviceDetail extends Device {
  model: string;
  manufacturer: string;
  androidVersion: string;
  apiLevel: number;
  screen: Screen;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface UiNode {
  text: string;
  resourceId: string;
  className: string;
  contentDesc: string;
  bounds: Bounds;
  clickable: boolean;
  enabled: boolean;
  focused: boolean;
  children: UiNode[];
}

export interface AppInfo {
  packageName: string;
}

export type KeyCode =
  | 'HOME' | 'BACK' | 'MENU' | 'POWER'
  | 'VOLUME_UP' | 'VOLUME_DOWN' | 'ENTER' | 'APP_SWITCH';

export interface BridgeStatus {
  deviceId: string;
  ready: boolean;
}

export interface Avd {
  name: string;
}
```

- [ ] **Step 4: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/shared/tsconfig.json`
Expected: no output, exit code 0.

- [ ] **Step 5: Commit**

```bash
git add packages/shared
git commit -m "feat(shared): add core domain types"
```

---

### Task 3: `@mobpilot/core-engine` package skeleton

**Files:**
- Create: `packages/core-engine/package.json`
- Create: `packages/core-engine/tsconfig.json`
- Create: `packages/core-engine/src/index.ts`

- [ ] **Step 1: Create `packages/core-engine/package.json`**

```json
{
  "name": "@mobpilot/core-engine",
  "version": "0.1.0",
  "private": true,
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "dependencies": {
    "@mobpilot/shared": "0.1.0",
    "fast-xml-parser": "^4.5.0"
  }
}
```

- [ ] **Step 2: Create `packages/core-engine/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src"]
}
```

- [ ] **Step 3: Create a placeholder `packages/core-engine/src/index.ts`**

```ts
export {};
```

- [ ] **Step 4: Install workspace dependencies**

Run: `npm install`
Expected: completes, `node_modules/@mobpilot/shared` exists as a symlink, `fast-xml-parser` installed.

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine package-lock.json
git commit -m "chore(core-engine): add package skeleton"
```

---

### Task 4: Electron app scaffold

**Files:**
- Create: `apps/desktop/package.json`
- Create: `apps/desktop/tsconfig.json`
- Create: `apps/desktop/electron.vite.config.ts`
- Create: `apps/desktop/electron-builder.yml`
- Create: `apps/desktop/src/main/index.ts`
- Create: `apps/desktop/src/preload/index.ts`
- Create: `apps/desktop/src/renderer/index.html`
- Create: `apps/desktop/src/renderer/main.tsx`
- Create: `apps/desktop/src/renderer/App.tsx`

- [ ] **Step 1: Create `apps/desktop/package.json`**

```json
{
  "name": "mobpilot-desktop",
  "version": "0.1.0",
  "private": true,
  "main": "./out/main/index.js",
  "scripts": {
    "dev": "electron-vite dev",
    "build": "electron-vite build",
    "package": "electron-vite build && electron-builder --config electron-builder.yml"
  },
  "dependencies": {
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "zustand": "^5.0.0"
  },
  "devDependencies": {
    "electron": "^33.0.0",
    "electron-vite": "^2.3.0",
    "electron-builder": "^25.1.0",
    "react": "^18.3.0",
    "react-dom": "^18.3.0",
    "@types/react": "^18.3.0",
    "@types/react-dom": "^18.3.0",
    "@vitejs/plugin-react": "^4.3.0",
    "tailwindcss": "^4.0.0",
    "@tailwindcss/vite": "^4.0.0"
  }
}
```

- [ ] **Step 2: Create `apps/desktop/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "noEmit": true, "composite": false },
  "include": ["src", "electron.vite.config.ts"]
}
```

- [ ] **Step 3: Create `apps/desktop/electron.vite.config.ts`**

The main/preload builds bundle the workspace packages (no `externalizeDepsPlugin`) so `@mobpilot/core-engine` TS source is compiled in. The renderer gets React + Tailwind v4.

```ts
import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The @mobpilot/* workspace packages ship TypeScript source, so they must be
// bundled into the main/preload output rather than externalized as require()s.
const WORKSPACE = ['@mobpilot/core-engine', '@mobpilot/shared'];

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: WORKSPACE })],
    build: {
      rollupOptions: { input: resolve(__dirname, 'src/main/index.ts') },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: WORKSPACE })],
    build: {
      rollupOptions: { input: resolve(__dirname, 'src/preload/index.ts') },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: {
      rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') },
    },
    plugins: [react(), tailwindcss()],
  },
});
```

- [ ] **Step 4: Create `apps/desktop/electron-builder.yml`**

```yaml
appId: run.mobpilot.app
productName: MobPilot
directories:
  output: dist
files:
  - out/**
linux:
  target: [AppImage, deb, rpm]
  category: Development
```

- [ ] **Step 5: Create `apps/desktop/src/main/index.ts`**

```ts
import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'MobPilot',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
    },
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

void app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
```

- [ ] **Step 6: Create `apps/desktop/src/preload/index.ts` (placeholder, filled in Task 17)**

```ts
import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('mobpilot', {});
```

- [ ] **Step 7: Create `apps/desktop/src/renderer/index.html`**

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>MobPilot</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 8: Create `apps/desktop/src/renderer/main.tsx`**

```tsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
```

- [ ] **Step 9: Create `apps/desktop/src/renderer/index.css`**

```css
@import "tailwindcss";
```

- [ ] **Step 10: Create a minimal `apps/desktop/src/renderer/App.tsx` (replaced in Task 5)**

```tsx
export default function App(): JSX.Element {
  return <h1 className="p-8 text-2xl font-bold">MobPilot</h1>;
}
```

- [ ] **Step 11: Install and run the app**

Run: `npm install && npm run dev`
Expected: an Electron window titled "MobPilot" opens showing the "MobPilot" heading. Close it (Ctrl+C in the terminal).

- [ ] **Step 12: Commit**

```bash
git add apps/desktop package-lock.json
git commit -m "feat(desktop): scaffold electron-vite app shell"
```

---

### Task 5: App shell — sidebar navigation + placeholder views

**Files:**
- Create: `apps/desktop/src/renderer/views/Placeholder.tsx`
- Modify: `apps/desktop/src/renderer/App.tsx` (full replace)

- [ ] **Step 1: Create `apps/desktop/src/renderer/views/Placeholder.tsx`**

```tsx
export function Placeholder({ name }: { name: string }): JSX.Element {
  return (
    <div className="flex h-full items-center justify-center text-slate-400">
      <span className="text-lg">{name} — coming soon</span>
    </div>
  );
}
```

- [ ] **Step 2: Replace `apps/desktop/src/renderer/App.tsx` with the shell**

```tsx
import { useState } from 'react';
import { Placeholder } from './views/Placeholder';

const VIEWS = [
  'Devices', 'Agent', 'Editor', 'Suites',
  'Results', 'Design', 'Metrics', 'Logs', 'Settings',
] as const;

type ViewName = (typeof VIEWS)[number];

export default function App(): JSX.Element {
  const [active, setActive] = useState<ViewName>('Devices');

  return (
    <div className="flex h-screen bg-slate-900 text-slate-100">
      <nav className="w-48 shrink-0 border-r border-slate-700 bg-slate-950 p-2">
        <div className="px-2 py-3 text-lg font-bold">MobPilot</div>
        {VIEWS.map((view) => (
          <button
            key={view}
            onClick={() => setActive(view)}
            className={`block w-full rounded px-3 py-2 text-left text-sm ${
              active === view ? 'bg-slate-700' : 'hover:bg-slate-800'
            }`}
          >
            {view}
          </button>
        ))}
      </nav>
      <main className="flex-1 overflow-auto">
        <Placeholder name={active} />
      </main>
    </div>
  );
}
```

- [ ] **Step 3: Run the app and verify navigation**

Run: `npm run dev`
Expected: window shows a left sidebar with 9 items; clicking each shows "<name> — coming soon". Close it.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src/renderer
git commit -m "feat(desktop): add app shell with sidebar navigation"
```

---

# Phase 1 — Device Engine + Devices view

### Task 6: ADB exec runner

**Files:**
- Create: `packages/core-engine/src/adb/exec.ts`
- Test: `packages/core-engine/src/adb/exec.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { AdbError } from './exec';

describe('AdbError', () => {
  it('carries the args and exit code', () => {
    const err = new AdbError('device offline', ['-s', 'X', 'shell', 'ls'], 1);
    expect(err.name).toBe('AdbError');
    expect(err.message).toBe('device offline');
    expect(err.args).toEqual(['-s', 'X', 'shell', 'ls']);
    expect(err.code).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/adb/exec.test.ts`
Expected: FAIL — cannot find module `./exec`.

- [ ] **Step 3: Create `packages/core-engine/src/adb/exec.ts`**

```ts
import { execFile } from 'node:child_process';

const MAX_BUFFER = 64 * 1024 * 1024;

export class AdbError extends Error {
  constructor(
    message: string,
    readonly args: string[],
    readonly code: number | string | null,
  ) {
    super(message);
    this.name = 'AdbError';
  }
}

/** Runs `adb <args>` and resolves with raw stdout bytes; rejects with AdbError. */
export type AdbRunner = (args: string[]) => Promise<Buffer>;

export const execAdbRunner: AdbRunner = (args) =>
  new Promise<Buffer>((resolve, reject) => {
    execFile(
      'adb',
      args,
      { encoding: 'buffer', maxBuffer: MAX_BUFFER },
      (err, stdout, stderr) => {
        if (err) {
          const code = (err as NodeJS.ErrnoException).code ?? null;
          const detail = stderr.length > 0 ? stderr.toString('utf8').trim() : err.message;
          reject(new AdbError(detail, args, code));
          return;
        }
        resolve(stdout);
      },
    );
  });
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/adb/exec.test.ts`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/adb/exec.ts packages/core-engine/src/adb/exec.test.ts
git commit -m "feat(core-engine): add adb exec runner and AdbError"
```

---

### Task 7: `AdbClient` and `fakeRunner` test util

**Files:**
- Create: `packages/core-engine/src/adb/client.ts`
- Create: `packages/core-engine/src/adb/test-utils.ts`
- Test: `packages/core-engine/src/adb/client.test.ts`

- [ ] **Step 1: Create the `fakeRunner` test util**

```ts
import type { AdbRunner } from './exec';

export interface FakeRoute {
  match: (args: string[]) => boolean;
  out: string | Buffer;
}

/** Builds an AdbRunner that returns canned output for matching arg lists. */
export function fakeRunner(routes: FakeRoute[]): AdbRunner {
  return async (args: string[]): Promise<Buffer> => {
    const route = routes.find((r) => r.match(args));
    if (!route) throw new Error(`fakeRunner: no route for ${args.join(' ')}`);
    return typeof route.out === 'string' ? Buffer.from(route.out, 'utf8') : route.out;
  };
}

/** Matches when every fragment appears in the arg list, in order. */
export function argsInclude(...fragments: string[]) {
  return (args: string[]): boolean => {
    let i = 0;
    for (const a of args) if (a === fragments[i]) i++;
    return i === fragments.length;
  };
}
```

- [ ] **Step 2: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { AdbClient } from './client';
import { fakeRunner, argsInclude } from './test-utils';

describe('AdbClient', () => {
  it('run() returns stdout as utf8 text', async () => {
    const adb = new AdbClient(
      fakeRunner([{ match: argsInclude('devices'), out: 'List of devices\n' }]),
    );
    expect(await adb.run(['devices'])).toBe('List of devices\n');
  });

  it('shell() prefixes -s <serial> shell', async () => {
    const adb = new AdbClient(
      fakeRunner([
        { match: argsInclude('-s', 'EMU1', 'shell', 'echo'), out: 'hi\n' },
      ]),
    );
    expect(await adb.shell('EMU1', ['echo', 'hi'])).toBe('hi\n');
  });

  it('shellRaw() returns raw bytes from exec-out', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const adb = new AdbClient(
      fakeRunner([{ match: argsInclude('exec-out', 'screencap'), out: png }]),
    );
    expect(await adb.shellRaw('EMU1', ['screencap', '-p'])).toEqual(png);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/adb/client.test.ts`
Expected: FAIL — cannot find module `./client`.

- [ ] **Step 4: Create `packages/core-engine/src/adb/client.ts`**

```ts
import { type AdbRunner, execAdbRunner } from './exec';

export class AdbClient {
  constructor(private readonly runner: AdbRunner = execAdbRunner) {}

  /** Run `adb <args>`, return stdout as text. */
  async run(args: string[]): Promise<string> {
    return (await this.runner(args)).toString('utf8');
  }

  /** Run `adb <args>`, return stdout as raw bytes. */
  runRaw(args: string[]): Promise<Buffer> {
    return this.runner(args);
  }

  /** Run `adb -s <serial> shell <cmd...>`, return text. */
  shell(serial: string, cmd: string[]): Promise<string> {
    return this.run(['-s', serial, 'shell', ...cmd]);
  }

  /** Run `adb -s <serial> exec-out <cmd...>`, return raw bytes (binary-safe). */
  shellRaw(serial: string, cmd: string[]): Promise<Buffer> {
    return this.runRaw(['-s', serial, 'exec-out', ...cmd]);
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/adb/client.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/core-engine/src/adb/client.ts packages/core-engine/src/adb/client.test.ts packages/core-engine/src/adb/test-utils.ts
git commit -m "feat(core-engine): add AdbClient and fakeRunner test util"
```

---

### Task 8: `parseBounds`

**Files:**
- Create: `packages/core-engine/src/parse/bounds.ts`
- Test: `packages/core-engine/src/parse/bounds.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { parseBounds } from './bounds';

describe('parseBounds', () => {
  it('parses an Android bounds string into x/y/width/height', () => {
    expect(parseBounds('[0,0][1080,2400]')).toEqual({
      x: 0, y: 0, width: 1080, height: 2400,
    });
  });

  it('computes width/height from a non-origin rect', () => {
    expect(parseBounds('[100,200][300,500]')).toEqual({
      x: 100, y: 200, width: 200, height: 300,
    });
  });

  it('returns a zero rect for an unparseable string', () => {
    expect(parseBounds('')).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/parse/bounds.test.ts`
Expected: FAIL — cannot find module `./bounds`.

- [ ] **Step 3: Create `packages/core-engine/src/parse/bounds.ts`**

```ts
import type { Bounds } from '@mobpilot/shared';

const RE = /\[(\d+),(\d+)]\[(\d+),(\d+)]/;

export function parseBounds(raw: string): Bounds {
  const m = RE.exec(raw);
  if (!m) return { x: 0, y: 0, width: 0, height: 0 };
  const x1 = Number(m[1]);
  const y1 = Number(m[2]);
  const x2 = Number(m[3]);
  const y2 = Number(m[4]);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/parse/bounds.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/parse/bounds.ts packages/core-engine/src/parse/bounds.test.ts
git commit -m "feat(core-engine): add parseBounds"
```

---

### Task 9: `parseUiTree`

**Files:**
- Create: `packages/core-engine/src/parse/ui-tree.ts`
- Test: `packages/core-engine/src/parse/ui-tree.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { parseUiTree } from './ui-tree';

const XML = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout"
        content-desc="" clickable="false" enabled="true" focused="false"
        bounds="[0,0][1080,2400]">
    <node index="0" text="Sign in" resource-id="com.app:id/btn"
          class="android.widget.Button" content-desc="submit"
          clickable="true" enabled="true" focused="false"
          bounds="[40,100][1040,260]" />
  </node>
</hierarchy>`;

describe('parseUiTree', () => {
  it('produces a synthetic root with the top node as a child', () => {
    const root = parseUiTree(XML);
    expect(root.className).toBe('hierarchy');
    expect(root.children).toHaveLength(1);
  });

  it('normalizes node attributes and booleans', () => {
    const btn = parseUiTree(XML).children[0]!.children[0]!;
    expect(btn.text).toBe('Sign in');
    expect(btn.resourceId).toBe('com.app:id/btn');
    expect(btn.className).toBe('android.widget.Button');
    expect(btn.contentDesc).toBe('submit');
    expect(btn.clickable).toBe(true);
    expect(btn.enabled).toBe(true);
    expect(btn.bounds).toEqual({ x: 40, y: 100, width: 1000, height: 160 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/parse/ui-tree.test.ts`
Expected: FAIL — cannot find module `./ui-tree`.

- [ ] **Step 3: Create `packages/core-engine/src/parse/ui-tree.ts`**

```ts
import { XMLParser } from 'fast-xml-parser';
import type { UiNode } from '@mobpilot/shared';
import { parseBounds } from './bounds';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

interface RawNode {
  '@_text'?: string;
  '@_resource-id'?: string;
  '@_class'?: string;
  '@_content-desc'?: string;
  '@_bounds'?: string;
  '@_clickable'?: string;
  '@_enabled'?: string;
  '@_focused'?: string;
  node?: RawNode | RawNode[];
}

function toArray(v: RawNode | RawNode[] | undefined): RawNode[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

function normalize(n: RawNode): UiNode {
  return {
    text: n['@_text'] ?? '',
    resourceId: n['@_resource-id'] ?? '',
    className: n['@_class'] ?? '',
    contentDesc: n['@_content-desc'] ?? '',
    bounds: parseBounds(n['@_bounds'] ?? ''),
    clickable: n['@_clickable'] === 'true',
    enabled: n['@_enabled'] === 'true',
    focused: n['@_focused'] === 'true',
    children: toArray(n.node).map(normalize),
  };
}

export function parseUiTree(xml: string): UiNode {
  const doc = parser.parse(xml) as { hierarchy?: { node?: RawNode | RawNode[] } };
  return {
    text: '',
    resourceId: '',
    className: 'hierarchy',
    contentDesc: '',
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    clickable: false,
    enabled: true,
    focused: false,
    children: toArray(doc.hierarchy?.node).map(normalize),
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/parse/ui-tree.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/parse/ui-tree.ts packages/core-engine/src/parse/ui-tree.test.ts
git commit -m "feat(core-engine): add parseUiTree"
```

---

### Task 10: `parseDevices`

**Files:**
- Create: `packages/core-engine/src/parse/devices.ts`
- Test: `packages/core-engine/src/parse/devices.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { parseDevices } from './devices';

const OUT = `List of devices attached
emulator-5554          device product:sdk_gphone64 model:sdk_gphone64_x86_64 device:emu64x transport_id:1
ABCD1234XYZ            device product:panther model:Pixel_7 device:panther transport_id:2
99887766               unauthorized transport_id:3
`;

describe('parseDevices', () => {
  it('parses all device rows and skips the header', () => {
    expect(parseDevices(OUT)).toHaveLength(3);
  });

  it('flags emulators by serial prefix and reads the model name', () => {
    const emu = parseDevices(OUT)[0]!;
    expect(emu.id).toBe('emulator-5554');
    expect(emu.isEmulator).toBe(true);
    expect(emu.name).toBe('sdk_gphone64_x86_64');
    expect(emu.state).toBe('device');
  });

  it('handles devices with no model and reports the state', () => {
    const unauth = parseDevices(OUT)[2]!;
    expect(unauth.id).toBe('99887766');
    expect(unauth.isEmulator).toBe(false);
    expect(unauth.name).toBe('99887766');
    expect(unauth.state).toBe('unauthorized');
  });

  it('returns an empty list when no devices are attached', () => {
    expect(parseDevices('List of devices attached\n')).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/parse/devices.test.ts`
Expected: FAIL — cannot find module `./devices`.

- [ ] **Step 3: Create `packages/core-engine/src/parse/devices.ts`**

```ts
import type { Device, DeviceState } from '@mobpilot/shared';

// Unrecognised adb states (recovery, sideload, connecting, …) are treated as offline.
function toState(raw: string): DeviceState {
  if (raw === 'device' || raw === 'offline' || raw === 'unauthorized') return raw;
  return 'offline';
}

export function parseDevices(stdout: string): Device[] {
  return stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('List of devices'))
    .map((line): Device => {
      const [serial, state, ...rest] = line.split(/\s+/);
      const id = serial ?? '';
      const props = new Map<string, string>();
      for (const part of rest) {
        const idx = part.indexOf(':');
        if (idx > 0) props.set(part.slice(0, idx), part.slice(idx + 1));
      }
      return {
        id,
        name: props.get('model') ?? id,
        platform: 'android',
        state: toState(state ?? ''),
        isEmulator: id.startsWith('emulator-'),
      };
    });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/parse/devices.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/parse/devices.ts packages/core-engine/src/parse/devices.test.ts
git commit -m "feat(core-engine): add parseDevices"
```

---

### Task 11: device property parsers

**Files:**
- Create: `packages/core-engine/src/parse/props.ts`
- Test: `packages/core-engine/src/parse/props.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { parseGetprop, parseWmSize, parseWmDensity } from './props';

describe('parseGetprop', () => {
  it('parses [key]: [value] lines into a map', () => {
    const map = parseGetprop('[ro.product.model]: [Pixel 7]\n[ro.build.version.sdk]: [34]\n');
    expect(map.get('ro.product.model')).toBe('Pixel 7');
    expect(map.get('ro.build.version.sdk')).toBe('34');
  });

  it('ignores lines that do not match', () => {
    expect(parseGetprop('garbage line\n').size).toBe(0);
  });
});

describe('parseWmSize', () => {
  it('reads a physical size', () => {
    expect(parseWmSize('Physical size: 1080x2400')).toEqual({ width: 1080, height: 2400 });
  });

  it('prefers an override size when present', () => {
    expect(parseWmSize('Physical size: 1080x2400\nOverride size: 720x1280'))
      .toEqual({ width: 720, height: 1280 });
  });
});

describe('parseWmDensity', () => {
  it('reads a density number', () => {
    expect(parseWmDensity('Physical density: 420')).toBe(420);
  });

  it('prefers an override density when present', () => {
    expect(parseWmDensity('Physical density: 420\nOverride density: 240')).toBe(240);
  });

  it('defaults to 0 when absent', () => {
    expect(parseWmDensity('')).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/parse/props.test.ts`
Expected: FAIL — cannot find module `./props`.

- [ ] **Step 3: Create `packages/core-engine/src/parse/props.ts`**

```ts
const PROP_RE = /^\[(.+?)]:\s*\[(.*)]$/;

export function parseGetprop(stdout: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const m = PROP_RE.exec(line.trim());
    if (m) map.set(m[1]!, m[2]!);
  }
  return map;
}

export function parseWmSize(stdout: string): { width: number; height: number } {
  // Last match wins so an "Override size" line takes precedence over "Physical size".
  const all = [...stdout.matchAll(/(\d+)x(\d+)/g)];
  const last = all.at(-1);
  if (!last) return { width: 0, height: 0 };
  return { width: Number(last[1]), height: Number(last[2]) };
}

export function parseWmDensity(stdout: string): number {
  // Last match wins so an "Override density" line takes precedence over "Physical density".
  const all = [...stdout.matchAll(/(\d+)/g)];
  const last = all.at(-1);
  return last ? Number(last[1]) : 0;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/parse/props.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/parse/props.ts packages/core-engine/src/parse/props.test.ts
git commit -m "feat(core-engine): add device property parsers"
```

---

### Task 12: `DeviceEngine` — `listDevices` and `getDevice`

**Files:**
- Create: `packages/core-engine/src/device-engine.ts`
- Test: `packages/core-engine/src/device-engine.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { AdbClient } from './adb/client';
import { fakeRunner, argsInclude } from './adb/test-utils';
import { DeviceEngine } from './device-engine';

function engine(routes: Parameters<typeof fakeRunner>[0]): DeviceEngine {
  return new DeviceEngine(new AdbClient(fakeRunner(routes)));
}

describe('DeviceEngine.listDevices', () => {
  it('returns parsed devices from `adb devices -l`', async () => {
    const e = engine([
      {
        match: argsInclude('devices', '-l'),
        out: 'List of devices attached\nemulator-5554 device model:Pixel\n',
      },
    ]);
    const devices = await e.listDevices();
    expect(devices).toHaveLength(1);
    expect(devices[0]!.id).toBe('emulator-5554');
  });
});

describe('DeviceEngine.getDevice', () => {
  it('combines getprop, wm size and wm density into a DeviceDetail', async () => {
    const e = engine([
      {
        match: argsInclude('-s', 'EMU1', 'shell', 'getprop'),
        out: '[ro.product.model]: [Pixel 7]\n[ro.product.manufacturer]: [Google]\n'
          + '[ro.build.version.release]: [14]\n[ro.build.version.sdk]: [34]\n',
      },
      { match: argsInclude('-s', 'EMU1', 'shell', 'wm', 'size'), out: 'Physical size: 1080x2400' },
      { match: argsInclude('-s', 'EMU1', 'shell', 'wm', 'density'), out: 'Physical density: 420' },
    ]);
    const d = await e.getDevice('EMU1');
    expect(d.model).toBe('Pixel 7');
    expect(d.manufacturer).toBe('Google');
    expect(d.androidVersion).toBe('14');
    expect(d.apiLevel).toBe(34);
    expect(d.screen).toEqual({ width: 1080, height: 2400, density: 420 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: FAIL — cannot find module `./device-engine`.

- [ ] **Step 3: Create `packages/core-engine/src/device-engine.ts`**

```ts
import type { Device, DeviceDetail } from '@mobpilot/shared';
import { AdbClient } from './adb/client';
import { parseDevices } from './parse/devices';
import { parseGetprop, parseWmSize, parseWmDensity } from './parse/props';

export class DeviceEngine {
  constructor(private readonly adb: AdbClient = new AdbClient()) {}

  async listDevices(): Promise<Device[]> {
    return parseDevices(await this.adb.run(['devices', '-l']));
  }

  async getDevice(id: string): Promise<DeviceDetail> {
    const props = parseGetprop(await this.adb.shell(id, ['getprop']));
    const size = parseWmSize(await this.adb.shell(id, ['wm', 'size']));
    const density = parseWmDensity(await this.adb.shell(id, ['wm', 'density']));
    const model = props.get('ro.product.model') ?? id;
    return {
      id,
      name: model,
      platform: 'android',
      state: 'device',
      isEmulator: id.startsWith('emulator-'),
      model,
      manufacturer: props.get('ro.product.manufacturer') ?? 'unknown',
      androidVersion: props.get('ro.build.version.release') ?? 'unknown',
      apiLevel: Number(props.get('ro.build.version.sdk') ?? 0),
      screen: { width: size.width, height: size.height, density },
    };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/device-engine.ts packages/core-engine/src/device-engine.test.ts
git commit -m "feat(core-engine): add DeviceEngine listDevices and getDevice"
```

---

### Task 13: `DeviceEngine` — `screenshot` and `uiTree`

**Files:**
- Modify: `packages/core-engine/src/device-engine.ts`
- Modify: `packages/core-engine/src/device-engine.test.ts`

- [ ] **Step 1: Add failing tests to `device-engine.test.ts`**

Append inside the file (after the existing `describe` blocks):

```ts
describe('DeviceEngine.screenshot', () => {
  it('returns raw PNG bytes from `exec-out screencap -p`', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]);
    const e = engine([
      { match: argsInclude('-s', 'EMU1', 'exec-out', 'screencap', '-p'), out: png },
    ]);
    expect(await e.screenshot('EMU1')).toEqual(png);
  });
});

describe('DeviceEngine.uiTree', () => {
  it('dumps and parses the UI hierarchy', async () => {
    const xml = '<hierarchy rotation="0"><node class="android.widget.Button" '
      + 'text="OK" bounds="[0,0][100,50]" clickable="true" enabled="true" '
      + 'focused="false" /></hierarchy>';
    const e = engine([
      { match: argsInclude('-s', 'EMU1', 'shell', 'uiautomator', 'dump'), out: xml },
    ]);
    const root = await e.uiTree('EMU1');
    expect(root.children[0]!.text).toBe('OK');
    expect(root.children[0]!.clickable).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: FAIL — `e.screenshot is not a function`.

- [ ] **Step 3: Add the methods to `device-engine.ts`**

Add the import at the top:

```ts
import type { UiNode } from '@mobpilot/shared';
import { parseUiTree } from './parse/ui-tree';
```

Add inside the `DeviceEngine` class:

```ts
  async screenshot(id: string): Promise<Buffer> {
    return this.adb.shellRaw(id, ['screencap', '-p']);
  }

  async uiTree(id: string): Promise<UiNode> {
    const xml = await this.adb.shell(id, ['uiautomator', 'dump', '/dev/tty']);
    return parseUiTree(xml);
  }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/device-engine.ts packages/core-engine/src/device-engine.test.ts
git commit -m "feat(core-engine): add screenshot and uiTree"
```

---

### Task 14: `DeviceEngine` — gestures

**Files:**
- Create: `packages/core-engine/src/parse/input.ts`
- Test: `packages/core-engine/src/parse/input.test.ts`
- Modify: `packages/core-engine/src/device-engine.ts`
- Modify: `packages/core-engine/src/device-engine.test.ts`

- [ ] **Step 1: Write the failing test for input helpers**

```ts
import { describe, it, expect } from 'vitest';
import { escapeInputText, KEYCODES } from './input';

describe('escapeInputText', () => {
  it('replaces spaces with %s for `adb shell input text`', () => {
    expect(escapeInputText('hello world')).toBe('hello%sworld');
  });

  it('backslash-escapes shell-significant characters', () => {
    expect(escapeInputText('a(b)c')).toBe('a\\(b\\)c');
  });
});

describe('KEYCODES', () => {
  it('maps named keys to Android key codes', () => {
    expect(KEYCODES.HOME).toBe(3);
    expect(KEYCODES.BACK).toBe(4);
    expect(KEYCODES.ENTER).toBe(66);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/parse/input.test.ts`
Expected: FAIL — cannot find module `./input`.

- [ ] **Step 3: Create `packages/core-engine/src/parse/input.ts`**

```ts
import type { KeyCode } from '@mobpilot/shared';

export const KEYCODES: Record<KeyCode, number> = {
  HOME: 3,
  BACK: 4,
  MENU: 82,
  POWER: 26,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  ENTER: 66,
  APP_SWITCH: 187,
};

const SPECIAL = /[()<>|;&*\\~"'`$]/g;

/** Escapes text for `adb shell input text`: spaces become %s, shell chars escaped. */
export function escapeInputText(text: string): string {
  return text.replace(SPECIAL, (c) => `\\${c}`).replace(/ /g, '%s');
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/parse/input.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Add failing gesture tests to `device-engine.test.ts`**

Append:

```ts
describe('DeviceEngine gestures', () => {
  it('tap issues `input tap x y`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.alloc(0);
    }));
    await e.tap('EMU1', 12, 34);
    expect(seen).toEqual(['-s', 'EMU1', 'shell', 'input', 'tap', '12', '34']);
  });

  it('swipe issues `input swipe` with a duration', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.alloc(0);
    }));
    await e.swipe('EMU1', { x: 1, y: 2 }, { x: 3, y: 4 }, 250);
    expect(seen).toEqual(
      ['-s', 'EMU1', 'shell', 'input', 'swipe', '1', '2', '3', '4', '250'],
    );
  });

  it('pressKey maps a named key to its keyevent code', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.alloc(0);
    }));
    await e.pressKey('EMU1', 'BACK');
    expect(seen).toEqual(['-s', 'EMU1', 'shell', 'input', 'keyevent', '4']);
  });
});
```

- [ ] **Step 6: Run tests to verify they fail**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: FAIL — `e.tap is not a function`.

- [ ] **Step 7: Add gesture methods to `device-engine.ts`**

Add the imports at the top:

```ts
import type { KeyCode, Point } from '@mobpilot/shared';
import { KEYCODES, escapeInputText } from './parse/input';
```

Add inside the `DeviceEngine` class:

```ts
  async tap(id: string, x: number, y: number): Promise<void> {
    await this.adb.shell(id, ['input', 'tap', String(x), String(y)]);
  }

  async swipe(id: string, from: Point, to: Point, durationMs = 300): Promise<void> {
    await this.adb.shell(id, [
      'input', 'swipe',
      String(from.x), String(from.y), String(to.x), String(to.y),
      String(durationMs),
    ]);
  }

  async inputText(id: string, text: string): Promise<void> {
    await this.adb.shell(id, ['input', 'text', escapeInputText(text)]);
  }

  async pressKey(id: string, key: KeyCode): Promise<void> {
    await this.adb.shell(id, ['input', 'keyevent', String(KEYCODES[key])]);
  }
```

- [ ] **Step 8: Run tests to verify they pass**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 9: Commit**

```bash
git add packages/core-engine/src/parse/input.ts packages/core-engine/src/parse/input.test.ts packages/core-engine/src/device-engine.ts packages/core-engine/src/device-engine.test.ts
git commit -m "feat(core-engine): add gesture actions"
```

---

### Task 15: `DeviceEngine` — app management

**Files:**
- Modify: `packages/core-engine/src/device-engine.ts`
- Modify: `packages/core-engine/src/device-engine.test.ts`

- [ ] **Step 1: Add failing tests to `device-engine.test.ts`**

Append:

```ts
describe('DeviceEngine.listApps', () => {
  it('parses `pm list packages` output, stripping the prefix', async () => {
    const e = engine([
      {
        match: argsInclude('-s', 'EMU1', 'shell', 'pm', 'list', 'packages'),
        out: 'package:com.android.settings\npackage:com.example.app\n',
      },
    ]);
    const apps = await e.listApps('EMU1');
    expect(apps).toEqual([
      { packageName: 'com.android.settings' },
      { packageName: 'com.example.app' },
    ]);
  });
});

describe('DeviceEngine app lifecycle', () => {
  it('installApp runs `install -r <apk>`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.from('Success\n');
    }));
    await e.installApp('EMU1', '/tmp/app.apk');
    expect(seen).toEqual(['-s', 'EMU1', 'install', '-r', '/tmp/app.apk']);
  });

  it('killApp runs `am force-stop <pkg>`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.alloc(0);
    }));
    await e.killApp('EMU1', 'com.example.app');
    expect(seen).toEqual(
      ['-s', 'EMU1', 'shell', 'am', 'force-stop', 'com.example.app'],
    );
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: FAIL — `e.listApps is not a function`.

- [ ] **Step 3: Add app-management methods to `device-engine.ts`**

Add `AppInfo` to the existing `@mobpilot/shared` type import. Then add inside the class:

```ts
  async listApps(id: string): Promise<AppInfo[]> {
    const out = await this.adb.shell(id, ['pm', 'list', 'packages']);
    return out
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('package:'))
      .map((l) => ({ packageName: l.slice('package:'.length) }));
  }

  async installApp(id: string, apkPath: string): Promise<void> {
    await this.adb.run(['-s', id, 'install', '-r', apkPath]);
  }

  async uninstallApp(id: string, pkg: string): Promise<void> {
    await this.adb.run(['-s', id, 'uninstall', pkg]);
  }

  async launchApp(id: string, pkg: string): Promise<void> {
    await this.adb.shell(id, [
      'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1',
    ]);
  }

  async killApp(id: string, pkg: string): Promise<void> {
    await this.adb.shell(id, ['am', 'force-stop', pkg]);
  }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: PASS (10 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/device-engine.ts packages/core-engine/src/device-engine.test.ts
git commit -m "feat(core-engine): add app management actions"
```

---

### Task 16: `DeviceEngine` — bridge and AVD manager

The Phase 1 "bridge" is a lightweight readiness check: confirm the device is online and `uiautomator` responds, then record status in memory. A richer instrumentation-server bridge is future work (spec §21).

**Files:**
- Create: `packages/core-engine/src/avd.ts`
- Test: `packages/core-engine/src/avd.test.ts`
- Modify: `packages/core-engine/src/device-engine.ts`
- Modify: `packages/core-engine/src/device-engine.test.ts`

- [ ] **Step 1: Write the failing test for AVD listing**

```ts
import { describe, it, expect } from 'vitest';
import { parseAvdList } from './avd';

describe('parseAvdList', () => {
  it('parses one AVD name per line', () => {
    expect(parseAvdList('Pixel_7_API_34\nPixel_Tablet_API_33\n')).toEqual([
      { name: 'Pixel_7_API_34' },
      { name: 'Pixel_Tablet_API_33' },
    ]);
  });

  it('returns an empty list when there are no AVDs', () => {
    expect(parseAvdList('')).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/avd.test.ts`
Expected: FAIL — cannot find module `./avd`.

- [ ] **Step 3: Create `packages/core-engine/src/avd.ts`**

```ts
import { execFile, spawn } from 'node:child_process';
import type { Avd } from '@mobpilot/shared';

export function parseAvdList(stdout: string): Avd[] {
  return stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((name) => ({ name }));
}

/** Lists installed AVDs via the `emulator` binary; resolves [] if unavailable. */
export function listAvds(): Promise<Avd[]> {
  return new Promise((resolve) => {
    execFile('emulator', ['-list-avds'], (err, stdout) => {
      resolve(err ? [] : parseAvdList(stdout));
    });
  });
}

/** Launches an emulator detached so it outlives this process call. */
export function startEmulator(name: string): void {
  const child = spawn('emulator', ['@' + name], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/avd.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Add failing bridge tests to `device-engine.test.ts`**

Append:

```ts
describe('DeviceEngine bridge', () => {
  it('startBridge marks a device ready after uiautomator responds', async () => {
    const e = engine([
      {
        match: argsInclude('-s', 'EMU1', 'shell', 'uiautomator', 'dump'),
        out: '<hierarchy rotation="0"></hierarchy>',
      },
    ]);
    const status = await e.startBridge('EMU1');
    expect(status).toEqual({ deviceId: 'EMU1', ready: true });
    expect(e.bridgeStatus('EMU1').ready).toBe(true);
  });

  it('stopBridge clears the recorded status', async () => {
    const e = engine([
      {
        match: argsInclude('-s', 'EMU1', 'shell', 'uiautomator', 'dump'),
        out: '<hierarchy rotation="0"></hierarchy>',
      },
    ]);
    await e.startBridge('EMU1');
    e.stopBridge('EMU1');
    expect(e.bridgeStatus('EMU1').ready).toBe(false);
  });
});
```

- [ ] **Step 6: Run tests to verify they fail**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: FAIL — `e.startBridge is not a function`.

- [ ] **Step 7: Add bridge + AVD methods to `device-engine.ts`**

Add these imports at the top of `device-engine.ts` (the `avd` exports are aliased to avoid clashing with the engine's own method names):

```ts
import type { Avd, BridgeStatus } from '@mobpilot/shared';
import { listAvds as listInstalledAvds, startEmulator as spawnEmulator } from './avd';
```

Add a private field and these methods to the `DeviceEngine` class:

```ts
  private readonly bridges = new Map<string, boolean>();

  async startBridge(id: string): Promise<BridgeStatus> {
    await this.adb.shell(id, ['uiautomator', 'dump', '/dev/tty']);
    this.bridges.set(id, true);
    return { deviceId: id, ready: true };
  }

  stopBridge(id: string): void {
    this.bridges.delete(id);
  }

  bridgeStatus(id: string): BridgeStatus {
    return { deviceId: id, ready: this.bridges.get(id) ?? false };
  }

  listAvds(): Promise<Avd[]> {
    return listInstalledAvds();
  }

  startEmulator(name: string): void {
    spawnEmulator(name);
  }
```

- [ ] **Step 8: Run tests to verify they pass**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: PASS (12 tests).

- [ ] **Step 9: Update `packages/core-engine/src/index.ts` to export the public API**

```ts
export { DeviceEngine } from './device-engine';
export { AdbClient } from './adb/client';
export { AdbError } from './adb/exec';
```

- [ ] **Step 10: Run the full core-engine test suite**

Run: `npx vitest run packages/core-engine`
Expected: PASS — all suites green (exec, client, bounds, ui-tree, devices, props, input, avd, device-engine).

- [ ] **Step 11: Commit**

```bash
git add packages/core-engine/src
git commit -m "feat(core-engine): add bridge readiness and AVD manager"
```

---

### Task 17: IPC layer — main handlers, preload bridge, window typing

**Files:**
- Create: `apps/desktop/src/main/ipc.ts`
- Modify: `apps/desktop/src/main/index.ts`
- Modify: `apps/desktop/src/preload/index.ts` (full replace)
- Create: `apps/desktop/src/renderer/types/window.d.ts`

- [ ] **Step 1: Create `apps/desktop/src/main/ipc.ts`**

```ts
import { ipcMain } from 'electron';
import { DeviceEngine } from '@mobpilot/core-engine';

export function registerIpc(engine: DeviceEngine): void {
  ipcMain.handle('devices:list', () => engine.listDevices());
  ipcMain.handle('devices:get', (_e, id: string) => engine.getDevice(id));
  ipcMain.handle('devices:screenshot', async (_e, id: string) =>
    (await engine.screenshot(id)).toString('base64'),
  );
  ipcMain.handle('devices:startBridge', (_e, id: string) => engine.startBridge(id));
  ipcMain.handle('devices:stopBridge', (_e, id: string) => {
    engine.stopBridge(id);
    return engine.bridgeStatus(id);
  });
  ipcMain.handle('emulators:list', () => engine.listAvds());
  ipcMain.handle('emulators:start', (_e, name: string) => {
    engine.startEmulator(name);
  });
}
```

- [ ] **Step 2: Wire `registerIpc` into `apps/desktop/src/main/index.ts`**

Add the imports near the top:

```ts
import { DeviceEngine } from '@mobpilot/core-engine';
import { registerIpc } from './ipc';
```

Change the `app.whenReady()` block to register IPC before creating the window:

```ts
void app.whenReady().then(() => {
  registerIpc(new DeviceEngine());
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
```

- [ ] **Step 3: Replace `apps/desktop/src/preload/index.ts`**

```ts
import { contextBridge, ipcRenderer } from 'electron';
import type { Avd, BridgeStatus, DeviceDetail, Device } from '@mobpilot/shared';

const api = {
  listDevices: (): Promise<Device[]> => ipcRenderer.invoke('devices:list'),
  getDevice: (id: string): Promise<DeviceDetail> =>
    ipcRenderer.invoke('devices:get', id),
  screenshot: (id: string): Promise<string> =>
    ipcRenderer.invoke('devices:screenshot', id),
  startBridge: (id: string): Promise<BridgeStatus> =>
    ipcRenderer.invoke('devices:startBridge', id),
  stopBridge: (id: string): Promise<BridgeStatus> =>
    ipcRenderer.invoke('devices:stopBridge', id),
  listEmulators: (): Promise<Avd[]> => ipcRenderer.invoke('emulators:list'),
  startEmulator: (name: string): Promise<void> =>
    ipcRenderer.invoke('emulators:start', name),
};

export type MobpilotApi = typeof api;

contextBridge.exposeInMainWorld('mobpilot', api);
```

- [ ] **Step 4: Create `apps/desktop/src/renderer/types/window.d.ts`**

```ts
import type { MobpilotApi } from '../../preload';

declare global {
  interface Window {
    mobpilot: MobpilotApi;
  }
}

export {};
```

- [ ] **Step 5: Verify the app still builds**

Run: `npm run build`
Expected: `electron-vite build` completes with no errors; `apps/desktop/out/` is produced.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src
git commit -m "feat(desktop): add IPC layer bridging renderer to DeviceEngine"
```

---

### Task 18: Devices view — store, component, test, wiring

**Files:**
- Create: `apps/desktop/src/renderer/store/devices.ts`
- Create: `apps/desktop/src/renderer/views/DevicesView.tsx`
- Create: `apps/desktop/src/renderer/views/DevicesView.test.tsx`
- Modify: `apps/desktop/src/renderer/App.tsx`

- [ ] **Step 1: Create the Zustand store `apps/desktop/src/renderer/store/devices.ts`**

```ts
import { create } from 'zustand';
import type { Avd, Device } from '@mobpilot/shared';

interface DevicesState {
  devices: Device[];
  emulators: Avd[];
  loading: boolean;
  screenshot: string | null;
  refresh: () => Promise<void>;
  takeScreenshot: (id: string) => Promise<void>;
  bootEmulator: (name: string) => Promise<void>;
}

export const useDevicesStore = create<DevicesState>((set) => ({
  devices: [],
  emulators: [],
  loading: false,
  screenshot: null,
  refresh: async () => {
    set({ loading: true });
    try {
      const [devices, emulators] = await Promise.all([
        window.mobpilot.listDevices(),
        window.mobpilot.listEmulators(),
      ]);
      set({ devices, emulators });
    } finally {
      set({ loading: false });
    }
  },
  takeScreenshot: async (id: string) => {
    const b64 = await window.mobpilot.screenshot(id);
    set({ screenshot: `data:image/png;base64,${b64}` });
  },
  bootEmulator: async (name: string) => {
    await window.mobpilot.startEmulator(name);
  },
}));
```

- [ ] **Step 2: Write the failing test `apps/desktop/src/renderer/views/DevicesView.test.tsx`**

```tsx
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { DevicesView } from './DevicesView';
import { useDevicesStore } from '../store/devices';

beforeEach(() => {
  useDevicesStore.setState({
    devices: [], emulators: [], loading: false, screenshot: null,
  });
  window.mobpilot = {
    listDevices: vi.fn().mockResolvedValue([
      { id: 'emulator-5554', name: 'Pixel 7', platform: 'android',
        state: 'device', isEmulator: true },
    ]),
    listEmulators: vi.fn().mockResolvedValue([{ name: 'Pixel_7_API_34' }]),
    getDevice: vi.fn(),
    screenshot: vi.fn(),
    startBridge: vi.fn(),
    stopBridge: vi.fn(),
    startEmulator: vi.fn(),
  };
});

describe('DevicesView', () => {
  it('lists devices returned by the engine after refresh', async () => {
    render(<DevicesView />);
    await waitFor(() => {
      expect(screen.getByText('Pixel 7')).toBeDefined();
    });
    expect(window.mobpilot.listDevices).toHaveBeenCalled();
  });

  it('shows available emulators', async () => {
    render(<DevicesView />);
    await waitFor(() => {
      expect(screen.getByText('Pixel_7_API_34')).toBeDefined();
    });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run apps/desktop/src/renderer/views/DevicesView.test.tsx`
Expected: FAIL — cannot find module `./DevicesView`.

- [ ] **Step 4: Create `apps/desktop/src/renderer/views/DevicesView.tsx`**

```tsx
import { useEffect } from 'react';
import { useDevicesStore } from '../store/devices';

export function DevicesView(): JSX.Element {
  const {
    devices, emulators, loading, screenshot,
    refresh, takeScreenshot, bootEmulator,
  } = useDevicesStore();

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="flex h-full gap-4 p-6">
      <div className="flex-1">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-semibold">Devices</h2>
          <button
            onClick={() => void refresh()}
            className="rounded bg-slate-700 px-3 py-1 text-sm hover:bg-slate-600"
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {devices.length === 0 && !loading && (
          <p className="text-sm text-slate-400">No devices connected.</p>
        )}

        <ul className="space-y-2">
          {devices.map((d) => (
            <li
              key={d.id}
              className="flex items-center justify-between rounded border border-slate-700 bg-slate-800 px-3 py-2"
            >
              <div>
                <div className="font-medium">{d.name}</div>
                <div className="text-xs text-slate-400">
                  {d.id} · {d.state} {d.isEmulator ? '· emulator' : ''}
                </div>
              </div>
              <button
                onClick={() => void takeScreenshot(d.id)}
                disabled={d.state !== 'device'}
                className="rounded bg-indigo-600 px-3 py-1 text-sm hover:bg-indigo-500 disabled:opacity-40"
              >
                Screenshot
              </button>
            </li>
          ))}
        </ul>

        <h3 className="mb-2 mt-6 text-sm font-semibold text-slate-300">
          Emulators
        </h3>
        <ul className="space-y-2">
          {emulators.map((e) => (
            <li
              key={e.name}
              className="flex items-center justify-between rounded border border-slate-700 bg-slate-800 px-3 py-2"
            >
              <span className="text-sm">{e.name}</span>
              <button
                onClick={() => void bootEmulator(e.name)}
                className="rounded bg-emerald-700 px-3 py-1 text-sm hover:bg-emerald-600"
              >
                Launch
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="w-80 shrink-0 rounded border border-slate-700 bg-slate-950 p-3">
        <h3 className="mb-2 text-sm font-semibold text-slate-300">Preview</h3>
        {screenshot ? (
          <img src={screenshot} alt="device screen" className="w-full rounded" />
        ) : (
          <p className="text-xs text-slate-500">
            Take a screenshot to preview a device.
          </p>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run apps/desktop/src/renderer/views/DevicesView.test.tsx`
Expected: PASS (2 tests).

- [ ] **Step 6: Wire `DevicesView` into `App.tsx`**

Add the import at the top of `apps/desktop/src/renderer/App.tsx`:

```tsx
import { DevicesView } from './views/DevicesView';
```

Replace the `<main>` element's body so the Devices view is real and the rest stay placeholders:

```tsx
      <main className="flex-1 overflow-auto">
        {active === 'Devices' ? <DevicesView /> : <Placeholder name={active} />}
      </main>
```

- [ ] **Step 7: Run the full test suite**

Run: `npm test`
Expected: PASS — all core-engine and desktop suites green.

- [ ] **Step 8: Run the app and verify end-to-end**

Run: `npm run dev`
Expected: the Devices view loads, lists any connected device/emulator (start one first with `emulator -list-avds` then launch from the UI), and the Screenshot button shows a live device image. Close the app.

- [ ] **Step 9: Commit**

```bash
git add apps/desktop/src/renderer
git commit -m "feat(desktop): add Devices view wired to the Device Engine"
```

---

## Definition of done

- `npm test` passes — all core-engine parsers, the `AdbClient`, and the `DeviceEngine` are unit-tested via the injectable runner; the `DevicesView` renders against a mocked `window.mobpilot`.
- `npm run dev` launches an Electron window with a 9-item sidebar; the Devices view discovers Android devices/emulators, launches AVDs, and previews live screenshots.
- `npm run build` produces `apps/desktop/out/` with no errors.
- The codebase is ready for Phase 2 (Core HTTP API on `:8686`), which will reuse `DeviceEngine` unchanged behind Fastify routes.

---

## Notes for the Phase 2 plan (not in scope here)

- Phase 2 wraps this same `DeviceEngine` in a Fastify server on `127.0.0.1:8686` and adds SSE for logs/metrics — the engine gains `streamLogcat` and `streamMetrics` async iterators.
- The `@mobpilot/shared` package will grow the `.mob` DSL types and JSON schema when Phase 3 begins; they are intentionally omitted now (YAGNI).
- A richer on-device bridge (UiAutomator instrumentation server) replaces the readiness-check `startBridge` if continuous accessibility events are needed.
