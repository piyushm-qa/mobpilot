# MobPilot Phase 2: Core HTTP API + SSE Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expose the existing `DeviceEngine` over a localhost HTTP API on `127.0.0.1:8686/api/v1` (REST + Server-Sent Events), so the Electron UI, the future MCP server, and any CI client all talk to one contract.

**Architecture:** A new `@mobpilot/http-api` workspace package builds a Fastify server around the `DeviceEngine` from Phase 1. The engine gains streaming methods (`streamLogcat`, `streamMetrics`) and a `DeviceWatcher` for connect/disconnect events; all three feed hand-rolled SSE endpoints. REST routes wrap the existing engine methods. The Electron main process constructs one shared `DeviceEngine` and starts the server on launch.

**Tech Stack:** Fastify 5, Node `child_process.spawn` (streaming) + `readline`, Server-Sent Events (hand-rolled), Vitest.

**Spec:** `docs/superpowers/specs/2026-05-22-mobpilot-linux-design.md` — §5.1, §5.3, §8, §10. Builds on the Phase 0–1 plan (already merged).

**Refinement notes:**
- `/dsl/execute`, `/projects/*` (Phase 3) and `/webhooks` (Phase 7) are **out of scope** — Phase 2 covers device REST endpoints, emulator endpoints, and the three SSE channels only.
- The `/events` SSE channel carries device connect/disconnect only. Bridge up/down events are deferred (bridge state is already query-able via the bridge endpoints); this avoids a cross-cutting event hub.
- Phase 2 metrics cover CPU %, app memory (PSS), and battery (level + temperature). FPS/jank from `gfxinfo` is deferred — it needs a reset+sample cycle better suited to its own task. `MetricSample` omits it (YAGNI; add later).

---

## File structure

```
mobpilot/
├─ packages/
│  ├─ shared/src/index.ts            MODIFY — add Phase 2 types
│  ├─ core-engine/src/
│  │  ├─ util.ts                     CREATE — delay()
│  │  ├─ adb/stream.ts               CREATE — LineStreamer, spawnLines
│  │  ├─ adb/test-utils.ts           MODIFY — add take()
│  │  ├─ parse/logcat.ts             CREATE — parseLogLine, matchesFilter
│  │  ├─ parse/metrics.ts            CREATE — parseCpuTotal, parseBattery, parseMeminfoTotal
│  │  ├─ device-engine.ts            MODIFY — streamLogcat, sampleMetrics, streamMetrics
│  │  ├─ device-watcher.ts           CREATE — DeviceWatcher
│  │  └─ index.ts                    MODIFY — export DeviceWatcher
│  └─ http-api/                      CREATE — new workspace package
│     ├─ package.json
│     ├─ tsconfig.json
│     └─ src/
│        ├─ index.ts                 public exports
│        ├─ server.ts                createServer, startServer
│        ├─ sse.ts                   sendSse helper
│        └─ routes/
│           ├─ devices.ts            device REST routes
│           ├─ emulators.ts          emulator REST routes
│           └─ streams.ts            SSE routes (logs, metrics, events)
└─ apps/desktop/
   ├─ package.json                   MODIFY — add @mobpilot/http-api, fastify
   ├─ electron.vite.config.ts        MODIFY — add @mobpilot/http-api to WORKSPACE
   └─ src/main/index.ts              MODIFY — start server, share one engine
```

---

### Task 1: Phase 2 shared types

**Files:**
- Modify: `packages/shared/src/index.ts` (append)

- [ ] **Step 1: Append the Phase 2 types to `packages/shared/src/index.ts`**

Add at the end of the file:

```ts
export type LogLevel = 'V' | 'D' | 'I' | 'W' | 'E' | 'F';

/** Ordinal severity for LogLevel — higher means more severe. */
export const LOG_LEVEL_ORDER: Record<LogLevel, number> = {
  V: 0, D: 1, I: 2, W: 3, E: 4, F: 5,
};

export interface LogLine {
  timestamp: string;   // "MM-DD HH:MM:SS.mmm" as adb emits it
  pid: number;
  tid: number;
  level: LogLevel;
  tag: string;
  message: string;
}

export interface LogFilter {
  level?: LogLevel;    // minimum severity to include
  tag?: string;        // substring match on tag
  process?: number;    // exact pid match
  message?: string;    // substring match on message
}

export interface MetricSample {
  timestamp: string;          // ISO-8601
  cpuPercent: number;         // total system CPU usage
  memoryMb: number | null;    // app PSS in MB; null when no package is given
  batteryLevel: number;       // 0–100
  batteryTemperature: number; // degrees Celsius
}

export type DeviceEventType = 'device.connected' | 'device.disconnected';

export interface DeviceEvent {
  type: DeviceEventType;
  timestamp: string;   // ISO-8601
  deviceId: string;
}

export type InputCommand =
  | { action: 'tap'; x: number; y: number }
  | { action: 'swipe'; from: Point; to: Point; durationMs?: number }
  | { action: 'text'; text: string }
  | { action: 'key'; key: KeyCode };
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/shared/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add packages/shared/src/index.ts
git commit -m "feat(shared): add Phase 2 types (logs, metrics, events, input)"
```

---

### Task 2: `delay` utility

**Files:**
- Create: `packages/core-engine/src/util.ts`
- Test: `packages/core-engine/src/util.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { delay } from './util';

describe('delay', () => {
  it('resolves after at least the requested time', async () => {
    const start = Date.now();
    await delay(20);
    expect(Date.now() - start).toBeGreaterThanOrEqual(15);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/util.test.ts`
Expected: FAIL — cannot find module `./util`.

- [ ] **Step 3: Create `packages/core-engine/src/util.ts`**

```ts
/** Resolves after `ms` milliseconds. */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/util.test.ts`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/util.ts packages/core-engine/src/util.test.ts
git commit -m "feat(core-engine): add delay utility"
```

---

### Task 3: `parseLogLine`

**Files:**
- Create: `packages/core-engine/src/parse/logcat.ts`
- Test: `packages/core-engine/src/parse/logcat.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { parseLogLine } from './logcat';

describe('parseLogLine', () => {
  it('parses a threadtime-format logcat line', () => {
    const line = parseLogLine(
      '05-22 13:45:01.123  1234  5678 I ActivityManager: Start proc',
    );
    expect(line).toEqual({
      timestamp: '05-22 13:45:01.123',
      pid: 1234,
      tid: 5678,
      level: 'I',
      tag: 'ActivityManager',
      message: 'Start proc',
    });
  });

  it('parses an error-level line', () => {
    const line = parseLogLine(
      '05-22 13:45:02.456  1234  5678 E AndroidRuntime: FATAL EXCEPTION: main',
    );
    expect(line?.level).toBe('E');
    expect(line?.message).toBe('FATAL EXCEPTION: main');
  });

  it('returns null for non-log lines', () => {
    expect(parseLogLine('--------- beginning of main')).toBeNull();
    expect(parseLogLine('')).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/parse/logcat.test.ts`
Expected: FAIL — cannot find module `./logcat`.

- [ ] **Step 3: Create `packages/core-engine/src/parse/logcat.ts`**

```ts
import type { LogLine, LogLevel } from '@mobpilot/shared';

const LINE_RE =
  /^(\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEF])\s+(.*?):\s?(.*)$/;

export function parseLogLine(raw: string): LogLine | null {
  const m = LINE_RE.exec(raw);
  if (!m) return null;
  return {
    timestamp: m[1]!,
    pid: Number(m[2]),
    tid: Number(m[3]),
    level: m[4] as LogLevel,
    tag: m[5]!.trim(),
    message: m[6]!,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/parse/logcat.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/parse/logcat.ts packages/core-engine/src/parse/logcat.test.ts
git commit -m "feat(core-engine): add parseLogLine"
```

---

### Task 4: `matchesFilter`

**Files:**
- Modify: `packages/core-engine/src/parse/logcat.ts`
- Modify: `packages/core-engine/src/parse/logcat.test.ts`

- [ ] **Step 1: Append failing tests to `logcat.test.ts`**

Update the imports at the top of the file: extend the `./logcat` import to include `matchesFilter`, and add a `LogLine` type import:
```ts
import { parseLogLine, matchesFilter } from './logcat';
import type { LogLine } from '@mobpilot/shared';
```

Then append this to the end of the file:

```ts
const SAMPLE: LogLine = {
  timestamp: '05-22 13:45:01.123', pid: 1234, tid: 5678,
  level: 'I', tag: 'ActivityManager', message: 'Start proc',
};

describe('matchesFilter', () => {
  it('passes everything for an empty filter', () => {
    expect(matchesFilter(SAMPLE, {})).toBe(true);
  });

  it('treats level as a minimum severity', () => {
    expect(matchesFilter(SAMPLE, { level: 'I' })).toBe(true);
    expect(matchesFilter(SAMPLE, { level: 'W' })).toBe(false);
    expect(matchesFilter({ ...SAMPLE, level: 'E' }, { level: 'W' })).toBe(true);
  });

  it('matches tag and message as substrings and pid exactly', () => {
    expect(matchesFilter(SAMPLE, { tag: 'Activity' })).toBe(true);
    expect(matchesFilter(SAMPLE, { tag: 'Nope' })).toBe(false);
    expect(matchesFilter(SAMPLE, { message: 'proc' })).toBe(true);
    expect(matchesFilter(SAMPLE, { process: 1234 })).toBe(true);
    expect(matchesFilter(SAMPLE, { process: 9999 })).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/core-engine/src/parse/logcat.test.ts`
Expected: FAIL — `matchesFilter` is not exported.

- [ ] **Step 3: Append `matchesFilter` to `logcat.ts`**

Add `LogFilter` and `LOG_LEVEL_ORDER` to the existing import from `@mobpilot/shared`, then append:

```ts
export function matchesFilter(line: LogLine, filter: LogFilter): boolean {
  if (filter.level && LOG_LEVEL_ORDER[line.level] < LOG_LEVEL_ORDER[filter.level]) {
    return false;
  }
  if (filter.tag && !line.tag.includes(filter.tag)) return false;
  if (filter.message && !line.message.includes(filter.message)) return false;
  if (filter.process !== undefined && line.pid !== filter.process) return false;
  return true;
}
```

The full import line at the top of `logcat.ts` becomes:
```ts
import type { LogLine, LogLevel, LogFilter } from '@mobpilot/shared';
import { LOG_LEVEL_ORDER } from '@mobpilot/shared';
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run packages/core-engine/src/parse/logcat.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/parse/logcat.ts packages/core-engine/src/parse/logcat.test.ts
git commit -m "feat(core-engine): add logcat matchesFilter"
```

---

### Task 5: metrics parsers

**Files:**
- Create: `packages/core-engine/src/parse/metrics.ts`
- Test: `packages/core-engine/src/parse/metrics.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { parseCpuTotal, parseBattery, parseMeminfoTotal } from './metrics';

describe('parseCpuTotal', () => {
  it('reads the TOTAL percentage from dumpsys cpuinfo', () => {
    const out = 'CPU usage from 12000ms to 0ms ago:\n'
      + '  3% 1234/system_server: 2% user + 1% kernel\n'
      + '12% TOTAL: 8% user + 3.5% kernel + 0% iowait';
    expect(parseCpuTotal(out)).toBe(12);
  });

  it('defaults to 0 when no TOTAL line is present', () => {
    expect(parseCpuTotal('garbage')).toBe(0);
  });
});

describe('parseBattery', () => {
  it('reads level and converts tenths-of-degree temperature', () => {
    const out = 'Current Battery Service state:\n  level: 85\n'
      + '  scale: 100\n  temperature: 320\n';
    expect(parseBattery(out)).toEqual({ level: 85, temperature: 32 });
  });

  it('defaults missing fields to 0', () => {
    expect(parseBattery('')).toEqual({ level: 0, temperature: 0 });
  });
});

describe('parseMeminfoTotal', () => {
  it('reads TOTAL PSS in KB and returns rounded MB', () => {
    const out = '   App Summary\n              TOTAL PSS:   152340            '
      + 'TOTAL RSS:   234112       TOTAL SWAP (KB):        0\n';
    expect(parseMeminfoTotal(out)).toBe(149);   // round(152340/1024)
  });

  it('returns null when no TOTAL PSS line is present', () => {
    expect(parseMeminfoTotal('garbage')).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/parse/metrics.test.ts`
Expected: FAIL — cannot find module `./metrics`.

- [ ] **Step 3: Create `packages/core-engine/src/parse/metrics.ts`**

```ts
export function parseCpuTotal(stdout: string): number {
  const m = /([\d.]+)%\s+TOTAL/.exec(stdout);
  return m ? Number(m[1]) : 0;
}

export function parseBattery(stdout: string): { level: number; temperature: number } {
  const level = /\blevel:\s*(\d+)/.exec(stdout);
  const temp = /\btemperature:\s*(\d+)/.exec(stdout);
  return {
    level: level ? Number(level[1]) : 0,
    // dumpsys reports temperature in tenths of a degree Celsius.
    temperature: temp ? Number(temp[1]) / 10 : 0,
  };
}

export function parseMeminfoTotal(stdout: string): number | null {
  const m = /TOTAL PSS:\s+(\d+)/.exec(stdout);
  if (!m) return null;
  return Math.round(Number(m[1]) / 1024);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/parse/metrics.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/parse/metrics.ts packages/core-engine/src/parse/metrics.test.ts
git commit -m "feat(core-engine): add metrics parsers"
```

---

### Task 6: `spawnLines` streamer

**Files:**
- Create: `packages/core-engine/src/adb/stream.ts`

This module wraps a long-running `adb` process (e.g. `logcat`) as an async line stream. The real `spawnLines` shells out to a live process, so it is not unit-tested directly (same policy as `execAdbRunner` and `listAvds`); the `LineStreamer` type is the seam that higher-level code is tested against with fakes.

- [ ] **Step 1: Create `packages/core-engine/src/adb/stream.ts`**

```ts
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/** Streams stdout lines from a long-running `adb` invocation. */
export type LineStreamer = (args: string[]) => AsyncIterable<string>;

/**
 * Spawns `adb <args>` and yields its stdout line by line. When the consumer
 * stops iterating (break / return), the `finally` block kills the process.
 */
export async function* spawnLines(args: string[]): AsyncGenerator<string> {
  const proc = spawn('adb', args);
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

Run: `npx tsc --noEmit -p packages/core-engine/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add packages/core-engine/src/adb/stream.ts
git commit -m "feat(core-engine): add spawnLines streamer"
```

---

### Task 7: `take` test helper

**Files:**
- Modify: `packages/core-engine/src/adb/test-utils.ts` (append)

- [ ] **Step 1: Append `take` to `test-utils.ts`**

```ts
/** Collects the first `n` items from an async iterable, then stops it. */
export async function take<T>(source: AsyncIterable<T>, n: number): Promise<T[]> {
  const out: T[] = [];
  if (n <= 0) return out;
  for await (const item of source) {
    out.push(item);
    if (out.length >= n) break;
  }
  return out;
}
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/core-engine/tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add packages/core-engine/src/adb/test-utils.ts
git commit -m "test(core-engine): add take async-iterable test helper"
```

---

### Task 8: `DeviceEngine.streamLogcat`

**Files:**
- Modify: `packages/core-engine/src/device-engine.ts`
- Modify: `packages/core-engine/src/device-engine.test.ts`

- [ ] **Step 1: Append a failing test to `device-engine.test.ts`**

Add these imports to the top of the file:
```ts
import { take } from './adb/test-utils';
import type { LineStreamer } from './adb/stream';
```

Then append this `describe` block to the end of the file:

```ts
describe('DeviceEngine.streamLogcat', () => {
  it('parses and filters logcat lines from the injected streamer', async () => {
    const lines = [
      '--------- beginning of main',
      '05-22 13:45:01.123  1234  1234 I ActivityManager: started',
      '05-22 13:45:02.456  1234  5678 E AndroidRuntime: crashed',
    ];
    const streamer: LineStreamer = async function* () {
      for (const l of lines) yield l;
    };
    const e = new DeviceEngine(new AdbClient(fakeRunner([])), streamer);
    const got = await take(e.streamLogcat('EMU1', { level: 'E' }), 1);
    expect(got).toHaveLength(1);
    expect(got[0]!.level).toBe('E');
    expect(got[0]!.message).toBe('crashed');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: FAIL — `e.streamLogcat is not a function`.

- [ ] **Step 3: Update `device-engine.ts`**

Add the imports at the top:

```ts
import type { LogLine, LogFilter } from '@mobpilot/shared';
import { type LineStreamer, spawnLines } from './adb/stream';
import { parseLogLine, matchesFilter } from './parse/logcat';
```

Change the constructor to accept an injectable streamer (default `spawnLines`):

```ts
  constructor(
    private readonly adb: AdbClient = new AdbClient(),
    private readonly streamer: LineStreamer = spawnLines,
  ) {}
```

Add this method inside the `DeviceEngine` class:

```ts
  async *streamLogcat(id: string, filter: LogFilter = {}): AsyncGenerator<LogLine> {
    const source = this.streamer(['-s', id, 'logcat', '-v', 'threadtime']);
    for await (const raw of source) {
      const line = parseLogLine(raw);
      if (line && matchesFilter(line, filter)) yield line;
    }
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: PASS (16 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/device-engine.ts packages/core-engine/src/device-engine.test.ts
git commit -m "feat(core-engine): add streamLogcat"
```

---

### Task 9: `DeviceEngine.sampleMetrics` and `streamMetrics`

**Files:**
- Modify: `packages/core-engine/src/device-engine.ts`
- Modify: `packages/core-engine/src/device-engine.test.ts`

- [ ] **Step 1: Append failing tests to `device-engine.test.ts`**

```ts
describe('DeviceEngine metrics', () => {
  const cpuOut = '12% TOTAL: 8% user + 3.5% kernel';
  const batteryOut = 'level: 85\ntemperature: 320\n';
  const memOut = '   App Summary\n   TOTAL PSS:   152340   TOTAL RSS: 1\n';

  it('sampleMetrics combines cpu, battery and (with a package) memory', async () => {
    const e = engine([
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'cpuinfo'), out: cpuOut },
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'battery'), out: batteryOut },
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'meminfo'), out: memOut },
    ]);
    const sample = await e.sampleMetrics('EMU1', 'com.example.app');
    expect(sample.cpuPercent).toBe(12);
    expect(sample.batteryLevel).toBe(85);
    expect(sample.batteryTemperature).toBe(32);
    expect(sample.memoryMb).toBe(149);
    expect(typeof sample.timestamp).toBe('string');
  });

  it('sampleMetrics reports null memory when no package is given', async () => {
    const e = engine([
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'cpuinfo'), out: cpuOut },
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'battery'), out: batteryOut },
    ]);
    const sample = await e.sampleMetrics('EMU1');
    expect(sample.memoryMb).toBeNull();
  });

  it('streamMetrics yields samples on the given interval', async () => {
    const e = engine([
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'cpuinfo'), out: cpuOut },
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'battery'), out: batteryOut },
    ]);
    const got = await take(e.streamMetrics('EMU1', undefined, 5), 2);
    expect(got).toHaveLength(2);
    expect(got[0]!.cpuPercent).toBe(12);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: FAIL — `e.sampleMetrics is not a function`.

- [ ] **Step 3: Update `device-engine.ts`**

Add the imports at the top:

```ts
import type { MetricSample } from '@mobpilot/shared';
import { parseCpuTotal, parseBattery, parseMeminfoTotal } from './parse/metrics';
import { delay } from './util';
```

Add these methods inside the `DeviceEngine` class:

```ts
  async sampleMetrics(id: string, pkg?: string): Promise<MetricSample> {
    const cpu = parseCpuTotal(await this.adb.shell(id, ['dumpsys', 'cpuinfo']));
    const battery = parseBattery(await this.adb.shell(id, ['dumpsys', 'battery']));
    const memoryMb = pkg
      ? parseMeminfoTotal(await this.adb.shell(id, ['dumpsys', 'meminfo', pkg]))
      : null;
    return {
      timestamp: new Date().toISOString(),
      cpuPercent: cpu,
      memoryMb,
      batteryLevel: battery.level,
      batteryTemperature: battery.temperature,
    };
  }

  async *streamMetrics(
    id: string,
    pkg?: string,
    intervalMs = 1000,
  ): AsyncGenerator<MetricSample> {
    while (true) {
      yield await this.sampleMetrics(id, pkg);
      await delay(intervalMs);
    }
  }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run packages/core-engine/src/device-engine.test.ts`
Expected: PASS (19 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/core-engine/src/device-engine.ts packages/core-engine/src/device-engine.test.ts
git commit -m "feat(core-engine): add sampleMetrics and streamMetrics"
```

---

### Task 10: `DeviceWatcher`

**Files:**
- Create: `packages/core-engine/src/device-watcher.ts`
- Test: `packages/core-engine/src/device-watcher.test.ts`
- Modify: `packages/core-engine/src/index.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import type { Device } from '@mobpilot/shared';
import { DeviceWatcher } from './device-watcher';
import { take } from './adb/test-utils';

function dev(id: string): Device {
  return { id, name: id, platform: 'android', state: 'device', isEmulator: true };
}

describe('DeviceWatcher', () => {
  it('emits connected for new devices and disconnected for vanished ones', async () => {
    const polls: Device[][] = [[dev('A')], [dev('A'), dev('B')], [dev('B')]];
    let i = 0;
    const listDevices = async (): Promise<Device[]> =>
      polls[Math.min(i++, polls.length - 1)]!;
    const watcher = new DeviceWatcher(listDevices, 5);
    const events = await take(watcher.watch(), 3);
    expect(events[0]).toMatchObject({ type: 'device.connected', deviceId: 'A' });
    expect(events[1]).toMatchObject({ type: 'device.connected', deviceId: 'B' });
    expect(events[2]).toMatchObject({ type: 'device.disconnected', deviceId: 'A' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/core-engine/src/device-watcher.test.ts`
Expected: FAIL — cannot find module `./device-watcher`.

- [ ] **Step 3: Create `packages/core-engine/src/device-watcher.ts`**

```ts
import type { Device, DeviceEvent } from '@mobpilot/shared';
import { delay } from './util';

/** Polls a device list and emits connect/disconnect events on changes. */
export class DeviceWatcher {
  constructor(
    private readonly listDevices: () => Promise<Device[]>,
    private readonly intervalMs = 2000,
  ) {}

  async *watch(): AsyncGenerator<DeviceEvent> {
    let known = new Set<string>();
    while (true) {
      const current = new Set((await this.listDevices()).map((d) => d.id));
      for (const id of current) {
        if (!known.has(id)) yield this.event('device.connected', id);
      }
      for (const id of known) {
        if (!current.has(id)) yield this.event('device.disconnected', id);
      }
      known = current;
      await delay(this.intervalMs);
    }
  }

  private event(type: DeviceEvent['type'], deviceId: string): DeviceEvent {
    return { type, deviceId, timestamp: new Date().toISOString() };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/core-engine/src/device-watcher.test.ts`
Expected: PASS (1 test).

- [ ] **Step 5: Export `DeviceWatcher` from `packages/core-engine/src/index.ts`**

Replace the file contents with:

```ts
export { DeviceEngine } from './device-engine';
export { DeviceWatcher } from './device-watcher';
export { AdbClient } from './adb/client';
export { AdbError } from './adb/exec';
```

- [ ] **Step 6: Run the full core-engine suite**

Run: `npx vitest run packages/core-engine`
Expected: PASS — all suites green.

- [ ] **Step 7: Commit**

```bash
git add packages/core-engine/src/device-watcher.ts packages/core-engine/src/device-watcher.test.ts packages/core-engine/src/index.ts
git commit -m "feat(core-engine): add DeviceWatcher and export it"
```

---

### Task 11: `@mobpilot/http-api` package skeleton

**Files:**
- Create: `packages/http-api/package.json`
- Create: `packages/http-api/tsconfig.json`
- Create: `packages/http-api/src/index.ts`

- [ ] **Step 1: Create `packages/http-api/package.json`**

```json
{
  "name": "@mobpilot/http-api",
  "version": "0.1.0",
  "private": true,
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "dependencies": {
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "fastify": "^5.0.0"
  }
}
```

- [ ] **Step 2: Create `packages/http-api/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src"]
}
```

- [ ] **Step 3: Create a placeholder `packages/http-api/src/index.ts`**

```ts
export {};
```

- [ ] **Step 4: Install the new workspace package**

Run: `npm install`
Expected: completes; `fastify` installed; `node_modules/@mobpilot/http-api` exists as a symlink.

- [ ] **Step 5: Commit**

```bash
git add packages/http-api package.json package-lock.json
git commit -m "chore(http-api): add package skeleton"
```

---

### Task 12: SSE helper

**Files:**
- Create: `packages/http-api/src/sse.ts`
- Test: `packages/http-api/src/sse.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import type { FastifyReply } from 'fastify';
import { sendSse } from './sse';

// Minimal stand-in for a Fastify reply: a `raw` object exposing only the
// http.ServerResponse members that sendSse uses.
function fakeReply(): { reply: FastifyReply; chunks: string[] } {
  const chunks: string[] = [];
  const raw = {
    headersSent: false,
    writeHead(): void {},
    write(chunk: string): void {
      chunks.push(chunk);
    },
    end(): void {},
    on(): void {},
  };
  return { reply: { raw } as unknown as FastifyReply, chunks };
}

describe('sendSse', () => {
  it('writes each item from the source as an SSE data frame', async () => {
    const { reply, chunks } = fakeReply();
    async function* source(): AsyncGenerator<{ n: number }> {
      yield { n: 1 };
      yield { n: 2 };
    }
    await sendSse(reply, source());
    const body = chunks.join('');
    expect(body).toContain('data: {"n":1}\n\n');
    expect(body).toContain('data: {"n":2}\n\n');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/http-api/src/sse.test.ts`
Expected: FAIL — cannot find module `./sse`.

- [ ] **Step 3: Create `packages/http-api/src/sse.ts`**

```ts
import type { FastifyReply } from 'fastify';

/**
 * Streams an async iterable to the client as Server-Sent Events. The caller
 * must have already invoked `reply.hijack()`. When the client disconnects,
 * the source iterator's `return()` runs so upstream resources are released.
 */
export async function sendSse(
  reply: FastifyReply,
  source: AsyncIterable<unknown>,
): Promise<void> {
  const raw = reply.raw;
  if (!raw.headersSent) {
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
  }
  const iterator = source[Symbol.asyncIterator]();
  raw.on('close', () => {
    void iterator.return?.(undefined);
  });
  try {
    while (true) {
      const { value, done } = await iterator.next();
      if (done) break;
      raw.write(`data: ${JSON.stringify(value)}\n\n`);
    }
  } catch (err) {
    raw.write(`event: error\ndata: ${JSON.stringify(String(err))}\n\n`);
  } finally {
    raw.end();
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/http-api/src/sse.test.ts`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add packages/http-api/src/sse.ts packages/http-api/src/sse.test.ts
git commit -m "feat(http-api): add SSE helper"
```

---

### Task 13: device REST routes

**Files:**
- Create: `packages/http-api/src/routes/devices.ts`

- [ ] **Step 1: Create `packages/http-api/src/routes/devices.ts`**

```ts
import type { FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';
import type { InputCommand } from '@mobpilot/shared';

async function dispatchInput(
  engine: DeviceEngine,
  id: string,
  cmd: InputCommand,
): Promise<void> {
  switch (cmd.action) {
    case 'tap':
      return engine.tap(id, cmd.x, cmd.y);
    case 'swipe':
      return engine.swipe(id, cmd.from, cmd.to, cmd.durationMs);
    case 'text':
      return engine.inputText(id, cmd.text);
    case 'key':
      return engine.pressKey(id, cmd.key);
  }
}

export function registerDeviceRoutes(app: FastifyInstance, engine: DeviceEngine): void {
  app.get('/api/v1/devices', () => engine.listDevices());

  app.get<{ Params: { id: string } }>(
    '/api/v1/devices/:id',
    (req) => engine.getDevice(req.params.id),
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/devices/:id/bridge',
    (req) => engine.startBridge(req.params.id),
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/devices/:id/bridge',
    (req) => {
      engine.stopBridge(req.params.id);
      return engine.bridgeStatus(req.params.id);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/devices/:id/screenshot',
    async (req, reply) => {
      const png = await engine.screenshot(req.params.id);
      return reply.type('image/png').send(png);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/devices/:id/ui-tree',
    (req) => engine.uiTree(req.params.id),
  );

  app.post<{ Params: { id: string }; Body: InputCommand }>(
    '/api/v1/devices/:id/input',
    async (req) => {
      await dispatchInput(engine, req.params.id, req.body);
      return { ok: true };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/devices/:id/apps',
    (req) => engine.listApps(req.params.id),
  );

  app.post<{ Params: { id: string }; Body: { apkPath: string } }>(
    '/api/v1/devices/:id/apps',
    async (req) => {
      await engine.installApp(req.params.id, req.body.apkPath);
      return { ok: true };
    },
  );

  app.delete<{ Params: { id: string; pkg: string } }>(
    '/api/v1/devices/:id/apps/:pkg',
    async (req) => {
      await engine.uninstallApp(req.params.id, req.params.pkg);
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string; pkg: string } }>(
    '/api/v1/devices/:id/apps/:pkg/launch',
    async (req) => {
      await engine.launchApp(req.params.id, req.params.pkg);
      return { ok: true };
    },
  );
}
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0. (`routes/devices.ts` imports only Fastify types and the already-built `@mobpilot/core-engine` / `@mobpilot/shared` packages.)

- [ ] **Step 3: Commit**

```bash
git add packages/http-api/src/routes/devices.ts
git commit -m "feat(http-api): add device REST routes"
```

---

### Task 14: emulator + stream routes

**Files:**
- Create: `packages/http-api/src/routes/emulators.ts`
- Create: `packages/http-api/src/routes/streams.ts`

- [ ] **Step 1: Create `packages/http-api/src/routes/emulators.ts`**

```ts
import type { FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';

export function registerEmulatorRoutes(app: FastifyInstance, engine: DeviceEngine): void {
  app.get('/api/v1/emulators', () => engine.listAvds());

  app.post<{ Body: { name: string } }>('/api/v1/emulators', (req) => {
    engine.startEmulator(req.body.name);
    return { ok: true };
  });
}
```

- [ ] **Step 2: Create `packages/http-api/src/routes/streams.ts`**

```ts
import type { FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';
import { DeviceWatcher } from '@mobpilot/core-engine';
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
  if (q.process) filter.process = Number(q.process);
  return filter;
}

export interface StreamOptions {
  watchIntervalMs?: number;
  metricsIntervalMs?: number;
}

export function registerStreamRoutes(
  app: FastifyInstance,
  engine: DeviceEngine,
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
      void sendSse(
        reply,
        engine.streamMetrics(req.params.id, req.query.package, opts.metricsIntervalMs),
      );
    },
  );

  app.get('/api/v1/events', (_req, reply) => {
    reply.hijack();
    const watcher = new DeviceWatcher(() => engine.listDevices(), opts.watchIntervalMs);
    void sendSse(reply, watcher.watch());
  });
}
```

- [ ] **Step 3: Verify it type-checks**

Run: `npx tsc --noEmit -p packages/http-api/tsconfig.json`
Expected: no output, exit 0. (`streams.ts` imports `../sse` and `@mobpilot/core-engine`; `emulators.ts` imports `@mobpilot/core-engine` — all resolvable.)

- [ ] **Step 4: Commit**

```bash
git add packages/http-api/src/routes/emulators.ts packages/http-api/src/routes/streams.ts
git commit -m "feat(http-api): add emulator and SSE stream routes"
```

---

### Task 15: server factory + REST integration test

**Files:**
- Create: `packages/http-api/src/server.ts`
- Modify: `packages/http-api/src/index.ts`
- Test: `packages/http-api/src/server.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { DeviceEngine, AdbClient } from '@mobpilot/core-engine';
import { fakeRunner, argsInclude } from '@mobpilot/core-engine/src/adb/test-utils';
import { createServer } from './server';

function testServer() {
  const engine = new DeviceEngine(
    new AdbClient(
      fakeRunner([
        {
          match: argsInclude('devices', '-l'),
          out: 'List of devices attached\nemulator-5554 device model:Pixel\n',
        },
      ]),
    ),
  );
  return createServer(engine, {});
}

describe('HTTP API', () => {
  it('GET /api/v1/health returns ok', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });

  it('GET /api/v1/devices returns the parsed device list', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/devices' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveLength(1);
    expect(res.json()[0].id).toBe('emulator-5554');
    await app.close();
  });

  it('maps an engine error to a 500 with an error message', async () => {
    const engine = new DeviceEngine(
      new AdbClient(async () => {
        throw new Error('device offline');
      }),
    );
    const app = createServer(engine, {});
    const res = await app.inject({ method: 'GET', url: '/api/v1/devices' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toBe('device offline');
    await app.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: FAIL — cannot find module `./server`.

- [ ] **Step 3: Create `packages/http-api/src/server.ts`**

```ts
import Fastify, { type FastifyInstance } from 'fastify';
import type { DeviceEngine } from '@mobpilot/core-engine';
import { registerDeviceRoutes } from './routes/devices';
import { registerEmulatorRoutes } from './routes/emulators';
import { registerStreamRoutes, type StreamOptions } from './routes/streams';

export type ServerOptions = StreamOptions;

/** Builds the MobPilot HTTP API around a DeviceEngine (does not listen). */
export function createServer(engine: DeviceEngine, opts: ServerOptions = {}): FastifyInstance {
  const app = Fastify({ logger: false });

  app.setErrorHandler((err, _req, reply) => {
    // Fastify 5 types the error param as `unknown`; narrow before reading .message.
    const message = err instanceof Error ? err.message : String(err);
    void reply.status(500).send({ error: message });
  });

  app.get('/api/v1/health', () => ({ status: 'ok' }));
  registerDeviceRoutes(app, engine);
  registerEmulatorRoutes(app, engine);
  registerStreamRoutes(app, engine, opts);

  return app;
}

/** Builds the server and binds it to 127.0.0.1:<port>. */
export async function startServer(
  engine: DeviceEngine,
  port = 8686,
  opts: ServerOptions = {},
): Promise<FastifyInstance> {
  const app = createServer(engine, opts);
  await app.listen({ host: '127.0.0.1', port });
  return app;
}
```

- [ ] **Step 4: Replace `packages/http-api/src/index.ts`**

```ts
export { createServer, startServer, type ServerOptions } from './server';
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run packages/http-api/src/server.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/http-api/src/server.ts packages/http-api/src/index.ts packages/http-api/src/server.test.ts
git commit -m "feat(http-api): add server factory with REST integration tests"
```

---

### Task 16: SSE end-to-end test

**Files:**
- Create: `packages/http-api/src/sse.e2e.test.ts`

This test binds a real socket and uses `fetch` so the full hijack → `reply.raw` → SSE → client-disconnect path is exercised. It is an integration test added after Tasks 12–15, not a red-green unit — it characterizes the SSE wiring those tasks built.

- [ ] **Step 1: Write the test**

```ts
import { describe, it, expect } from 'vitest';
import type { AddressInfo } from 'node:net';
import { DeviceEngine, AdbClient } from '@mobpilot/core-engine';
import { fakeRunner, argsInclude } from '@mobpilot/core-engine/src/adb/test-utils';
import { createServer } from './server';

describe('SSE /api/v1/events', () => {
  it('streams a device.connected event then stops on client disconnect', async () => {
    const engine = new DeviceEngine(
      new AdbClient(
        fakeRunner([
          {
            match: argsInclude('devices', '-l'),
            out: 'List of devices attached\nemulator-5554 device model:Pixel\n',
          },
        ]),
      ),
    );
    const app = createServer(engine, { watchIntervalMs: 20 });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;

    const controller = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/events`, {
      signal: controller.signal,
    });
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const reader = res.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    expect(text).toContain('"type":"device.connected"');
    expect(text).toContain('"deviceId":"emulator-5554"');

    controller.abort();
    await reader.cancel().catch(() => {});
    await app.close();
  });
});
```

- [ ] **Step 2: Run the test**

Run: `npx vitest run packages/http-api/src/sse.e2e.test.ts`
Expected: PASS (1 test). The SSE path was built in Tasks 12–15, so this should pass on first run. **If it FAILS, that is a real defect** in `sse.ts`, `routes/streams.ts`, or `server.ts` — diagnose and fix it there before continuing.

- [ ] **Step 3: Run the full suite**

Run: `npm test`
Expected: PASS — every package's suite green.

- [ ] **Step 4: Commit**

```bash
git add packages/http-api/src/sse.e2e.test.ts
git commit -m "test(http-api): add SSE end-to-end test"
```

---

### Task 17: start the HTTP server in the Electron app

**Files:**
- Modify: `apps/desktop/package.json`
- Modify: `apps/desktop/electron.vite.config.ts`
- Modify: `apps/desktop/src/main/index.ts`

- [ ] **Step 1: Add dependencies to `apps/desktop/package.json`**

In the `dependencies` block, add `@mobpilot/http-api` and `fastify` so the block reads:

```json
  "dependencies": {
    "@mobpilot/core-engine": "0.1.0",
    "@mobpilot/http-api": "0.1.0",
    "@mobpilot/shared": "0.1.0",
    "fastify": "^5.0.0"
  },
```

- [ ] **Step 2: Add `@mobpilot/http-api` to the bundled-workspace list in `apps/desktop/electron.vite.config.ts`**

Change the `WORKSPACE` constant so it reads:

```ts
const WORKSPACE = ['@mobpilot/core-engine', '@mobpilot/http-api', '@mobpilot/shared'];
```

- [ ] **Step 3: Run `npm install`**

Run: `npm install`
Expected: completes; `apps/desktop` now resolves `@mobpilot/http-api`.

- [ ] **Step 4: Update `apps/desktop/src/main/index.ts` to start the server with one shared engine**

Replace the entire file with:

```ts
import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';
import type { FastifyInstance } from 'fastify';
import { DeviceEngine } from '@mobpilot/core-engine';
import { startServer } from '@mobpilot/http-api';
import { registerIpc } from './ipc';

let httpServer: FastifyInstance | null = null;

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'MobPilot',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // required: the preload reaches Node built-ins (child_process) via @mobpilot/core-engine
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
  // One DeviceEngine instance backs both the IPC layer and the HTTP API.
  const engine = new DeviceEngine();
  registerIpc(engine);
  createWindow();
  // Start the HTTP API in the background so the window appears immediately;
  // a bind failure is logged but must not prevent the UI from opening.
  startServer(engine)
    .then((srv) => {
      httpServer = srv;
      console.log('MobPilot HTTP API listening on http://127.0.0.1:8686');
    })
    .catch((err: unknown) => {
      console.error('Failed to start MobPilot HTTP API:', err);
    });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  void httpServer?.close();
});
```

- [ ] **Step 5: Verify the app builds**

Run: `npm run build`
Expected: `electron-vite build` completes with no errors; `apps/desktop/out/` is produced.

- [ ] **Step 6: Run the full test suite**

Run: `npm test`
Expected: PASS — every suite green.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/package.json apps/desktop/electron.vite.config.ts apps/desktop/src/main/index.ts package-lock.json
git commit -m "feat(desktop): start the HTTP API on launch with a shared engine"
```

---

## Definition of done

- `npm test` passes — the new logcat/metrics parsers, `streamLogcat`/`streamMetrics`, `DeviceWatcher`, the SSE helper, the REST routes, and the SSE end-to-end test are all covered.
- `npm run build` produces `apps/desktop/out/` with no errors.
- The Electron app constructs a single `DeviceEngine`, registers IPC against it, and starts the Fastify API on `127.0.0.1:8686`.
- `GET /api/v1/devices`, the device/emulator REST endpoints, and the `logs`/`metrics`/`events` SSE channels are all served.
- The codebase is ready for Phase 3 (DSL engine), which adds `/api/v1/dsl/execute` and the `.mob` project/test endpoints to this same server.

## Notes for the Phase 3 plan (not in scope here)

- Phase 3 adds the `.mob` DSL types + JSON schema to `@mobpilot/shared`, a `DslEngine` in `@mobpilot/core-engine` that drives `DeviceEngine`, and `POST /api/v1/dsl/execute` + `/api/v1/projects/*` routes on this server.
- The `setErrorHandler` in `server.ts` may want to distinguish device-not-found (404) from other failures once the DSL engine surfaces typed errors.
- FPS/jank metrics (`dumpsys gfxinfo` framestats) remain deferred; add a `fps` field to `MetricSample` when implemented.
