import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProcessRunner } from '@mobpilot/ai-orchestrator';
import type { Artifact, RecordingState, Session } from '@mobpilot/shared';

// A recording must never outlive the agent that started it, and must never be lost: these tests drive the real API
// with a phone whose `screenrecord` behaves like Android's (one file on the phone, finished when it is interrupted).
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const PHONE = 'R5CT1234';
const VIDEO = Buffer.concat([Buffer.from('....ftypmp42'), Buffer.alloc(4096, 7)]);

class Child extends EventEmitter {
  exitCode: number | null = null;
  stdout = null;
  stderr = new EventEmitter();
  constructor(private readonly onKill: () => void) { super(); }
  kill(): boolean { this.onKill(); return true; }
  end(code: number): void { if (this.exitCode !== null) return; this.exitCode = code; this.emit('exit', code); this.emit('close', code); }
}

/** The phone, as adb sees it. */
const phone = {
  connected: true,
  /** Why `screenrecord` refuses to start, as the phone says it. */
  refuses: '',
  showTouches: '0',
  files: new Map<string, Buffer>(),
  recording: undefined as { file: string; child: Child } | undefined,
  /** Holds every copy from the phone until it resolves. */
  copying: undefined as Promise<void> | undefined,
  finish(code = 0): void {
    const r = this.recording;
    if (!r) return;
    this.recording = undefined;
    this.files.set(r.file, VIDEO);
    r.child.end(code);
  },
  record(file: string): Child {
    const child = new Child(() => phone.finish(1));
    if (this.refuses) setTimeout(() => { child.stderr.emit('data', Buffer.from(this.refuses)); child.end(1); }, 5);
    else this.recording = { file, child };
    return child;
  },
  reset(): void {
    Object.assign(this, { connected: true, refuses: '', showTouches: '0', files: new Map(), recording: undefined, copying: undefined });
  },
};

vi.mock('node:child_process', async (orig) => {
  const real = await orig<typeof import('node:child_process')>();
  const spawn = (cmd: string, args: string[], opts: object) => (args.includes('screenrecord') ? phone.record(args.at(-1)!) : real.spawn(cmd, args, opts));
  return { ...real, spawn, default: { ...real, spawn } };
});

/** One web portal's browser: records into the file it is given, and stops recording when it closes. */
const browser = {
  file: undefined as string | undefined,
  isRunning: () => true, activeTabKey: () => 'web-app', ensure: async () => undefined, url: () => 'https://shop.test/', title: async () => 'Shop',
  startRecording: async (file: string) => { browser.file = file; await writeFile(file, VIDEO); },
  stopRecording: async () => { const f = browser.file; if (!f) throw new Error('No recording in progress'); browser.file = undefined; return f; },
  recordingState: () => ({ recording: !!browser.file }),
};
vi.mock('@mobpilot/web-runner', async (orig) => ({
  ...(await orig<typeof import('@mobpilot/web-runner')>()),
  liveBrowser: () => browser,
  closeLiveBrowser: async () => { browser.file = undefined; },
}));

const { AdbClient, AdbError, DeviceEngine } = await import('@mobpilot/core-engine');
const { createServer } = await import('./server');
type Srv = Awaited<ReturnType<typeof createServer>>;

const adb = async (args: string[]): Promise<Buffer> => {
  if (args[0] === 'devices') return Buffer.from(`List of devices attached\n${phone.connected ? `${PHONE} device model:Pixel_8\n` : ''}`);
  if (!phone.connected) throw new AdbError(`device '${PHONE}' not found`, args, 1);
  const cmd = args.slice(2);
  const line = cmd.join(' ');
  if (cmd[0] === 'pull') {
    await phone.copying;
    const data = phone.files.get(cmd[1]!);
    if (!phone.connected || !data) throw new AdbError(phone.connected ? `remote object '${cmd[1]}' does not exist` : `device '${PHONE}' not found`, args, 1);
    await writeFile(cmd[2]!, data);
    return Buffer.from('1 file pulled');
  }
  if (line.startsWith('shell pkill')) { phone.finish(); return Buffer.from(''); }
  if (line.startsWith('shell rm')) { phone.files.delete(cmd.at(-1)!); return Buffer.from(''); }
  if (line.includes('settings get system show_touches')) return Buffer.from(phone.showTouches);
  if (line.includes('settings put system show_touches')) { phone.showTouches = cmd.at(-1)!; return Buffer.from(''); }
  if (line.startsWith('shell stat')) return Buffer.from(String(phone.files.get(cmd.at(-1)!)?.length ?? ''));
  if (line.startsWith('shell pidof')) return Buffer.from(phone.recording ? '4242' : '');
  return Buffer.from('');
};

/** How the agent's next turn ends; "[work]" keeps its first turn open until `agentEnds` is called. */
let agentEnds: (how: 'limit' | 'crash' | 'done') => void;
const agent: ProcessRunner = (_cmd, _args, _stdin) => {
  const queue: (string | Error | null)[] = [JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-1' })];
  let wake = (): void => {};
  const push = (...l: (string | Error | null)[]): void => { queue.push(...l); wake(); };
  agentEnds = (how) => {
    if (how === 'crash') push(new Error('Claude Code stopped unexpectedly'));
    else if (how === 'done') push(JSON.stringify({ type: 'result', is_error: false, result: 'ok' }));
    else {
      push(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 3600, rateLimitType: 'five_hour' } }),
        JSON.stringify({ type: 'result', is_error: true, result: "You've hit your 5-hour limit · resets 3:10pm" }));
    }
  };
  async function* lines(): AsyncGenerator<string> {
    for (;;) {
      const next = queue.shift();
      if (next === undefined) await new Promise<void>((r) => { wake = r; });
      else if (next === null) return;
      else if (next instanceof Error) throw next;
      else yield next;
    }
  }
  return { lines: lines(), send: () => {}, endInput: () => {}, kill: () => push(null), exited: Promise.resolve({ code: 0 }) };
};

const H = { 'x-mobpilot-token': 'test-token' };
let dir: string;
let srv: Srv;
let pid: string;
/** The timers set for about 3 minutes (the recording's limit): a test runs them instead of waiting. */
let limitTimers: (() => void)[];

const start = () => createServer({
  workspaceRoot: join(dir, 'ws'), token: 'test-token', apiBaseUrl: 'http://127.0.0.1:0', watchIntervalMs: 50,
  engine: new DeviceEngine(new AdbClient(adb)), runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
  agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude' }, agentRunner: agent,
});

async function call<T>(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object, session?: string): Promise<{ status: number; body: T & { error?: string } }> {
  const r = await srv.app.inject({ method, url: `/api/v1${url}`, headers: { ...H, ...(session ? { 'x-mobpilot-session': session, 'x-mobpilot-source': 'agent' } : {}) }, ...(payload ? { payload } : {}) });
  return { status: r.statusCode, body: (r.body ? r.json() : undefined) as T & { error?: string } };
}
const record = (session?: string, label = 'Spinner never ends') => call<RecordingState>('POST', `/devices/${PHONE}/recording`, { projectId: pid, label }, session);
const stopRecording = (session?: string) => call<{ artifact: Artifact }>('DELETE', `/devices/${PHONE}/recording`, undefined, session);
const state = async () => (await call<RecordingState>('GET', `/devices/${PHONE}/recording`)).body;
const videos = async () => (await call<Artifact[]>('GET', `/projects/${pid}/artifacts`)).body.filter((a) => a.kind === 'video');
async function waitFor(what: string, check: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 300; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error(`timed out: ${what}`);
}
const saved = (n = 1) => waitFor(`${n} video saved`, async () => (await videos()).length === n);
async function startAgent(): Promise<string> {
  const r = await call<Session>('POST', `/projects/${pid}/sessions`, { mode: 'chat', goal: 'Check the checkout', deviceId: PHONE });
  expect(r.status, r.body.error).toBeLessThan(300);
  return r.body.id;
}

beforeEach(async () => {
  phone.reset();
  browser.file = undefined;
  limitTimers = [];
  const real = globalThis.setTimeout;
  vi.stubGlobal('setTimeout', Object.assign((fn: () => void, ms?: number, ...a: unknown[]) => {
    if (ms && ms > 170_000 && ms < 200_000) limitTimers.push(fn);
    return real(fn, ms, ...a);
  }, real));
  dir = await mkdtemp(join(tmpdir(), 'mp-rec-'));
  srv = await start();
  pid = (await call<{ id: string }>('POST', '/projects', { name: 'Shop', platform: 'android', appPackage: 'com.shop.app', webUrls: [{ kind: 'web', url: 'https://shop.test/' }] })).body.id;
});
afterEach(async () => {
  phone.copying = undefined;
  await srv.app.close();
  await srv.ctx.agents.settled();
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe('a recording the agent started, when the agent stops', () => {
  it('should stop and be saved when the agent reaches its usage limit', async () => {
    const sid = await startAgent();
    expect((await record(sid)).body.recording).toBe(true);

    agentEnds('limit');

    await saved();
    expect((await state()).recording).toBe(false);
    expect(phone.recording).toBeUndefined();
    const [video] = await videos();
    expect(video).toMatchObject({ mime: 'video/mp4', label: 'Spinner never ends' });
    expect(await readFile(srv.ctx.store.artifactPath(video!))).toEqual(VIDEO);
  });

  it('should stop and be saved when the agent closes unexpectedly', async () => {
    const sid = await startAgent();
    await record(sid);

    agentEnds('crash');

    await saved();
    expect((await state()).recording).toBe(false);
  });

  it('should stop and be saved when the user stops the agent', async () => {
    const sid = await startAgent();
    await record(sid);

    await call('POST', `/projects/${pid}/sessions/${sid}/stop`);

    await saved();
    expect((await state()).recording).toBe(false);
  });

  it('should turn the phone\'s "Show taps" off again', async () => {
    const sid = await startAgent();
    await record(sid);
    expect(phone.showTouches).toBe('1');

    agentEnds('limit');

    await saved();
    await waitFor('show taps is off', () => phone.showTouches === '0');
  });

  it('should go on while the agent waits for an answer', async () => {
    const sid = await startAgent();
    await record(sid);
    await call('POST', '/mcp/ask', { projectId: pid, sessionId: sid, kind: 'question', question: 'Which account?' });
    await waitFor('the agent waits', async () => (await call<{ session: Session }>('GET', `/projects/${pid}/sessions/${sid}`)).body.session.status === 'waiting');
    await new Promise((r) => setTimeout(r, 100));
    expect((await state()).recording).toBe(true);
  });

  it('should leave a recording the user started alone', async () => {
    const sid = await startAgent();
    await record();

    agentEnds('limit');
    await waitFor('the agent is done', async () => (await call<{ session: Session }>('GET', `/projects/${pid}/sessions/${sid}`)).body.session.status === 'done');
    await new Promise((r) => setTimeout(r, 100));

    expect((await state()).recording).toBe(true);
  });

  it("should not give another agent's saved video to an agent that records nothing", async () => {
    const sid = await startAgent();
    await record(sid);
    agentEnds('limit');
    await saved();

    expect((await stopRecording('ses_someone_else')).status).toBe(409);
  });

  it('should give the agent its video when it asks to stop a recording that was already saved', async () => {
    const sid = await startAgent();
    await record(sid);
    agentEnds('done');
    await saved();

    const r = await stopRecording(sid);

    expect(r.status, r.body.error).toBe(200);
    expect(r.body.artifact.id).toBe((await videos())[0]!.id);
  });
});

describe('a recording that reaches its 3-minute limit', () => {
  it('should give the same video to a Stop pressed while it is still being copied from the phone', async () => {
    await record();
    let copied = (): void => {};
    phone.copying = new Promise<void>((r) => { copied = r; });

    for (const t of limitTimers) t();
    await waitFor('the phone stopped', () => !phone.recording);
    const stop = stopRecording();
    await new Promise((r) => setTimeout(r, 50));
    copied();

    const r = await stop;
    expect(r.status, r.body.error).toBe(200);
    expect(await videos()).toEqual([r.body.artifact]);
  });

  it('should give the saved video to a Stop pressed just after it', async () => {
    await record();
    for (const t of limitTimers) t();
    await saved();

    const r = await stopRecording();

    expect(r.status, r.body.error).toBe(200);
    expect(await videos()).toEqual([r.body.artifact]);
  });

  it('should be saved when the phone ends it by itself before that', async () => {
    await record();

    phone.finish();

    await saved();
    expect((await state()).recording).toBe(false);
  });
});

describe('a recording that could not be copied from the phone', () => {
  it('should stay on the phone and be saved with the next try', async () => {
    await record();
    phone.connected = false;

    const failed = await stopRecording();
    expect(failed.status).toBe(502);
    expect(failed.body.error).toMatch(/still on the phone/i);
    expect(await state()).toMatchObject({ recording: false, unsaved: expect.stringMatching(/still on the phone/i) });
    expect(await videos()).toEqual([]);

    phone.finish(); // the phone ends the recording when its cable is pulled
    phone.connected = true;
    const r = await stopRecording();

    expect(r.status, r.body.error).toBe(200);
    expect((await state()).unsaved).toBeUndefined();
    expect(await videos()).toEqual([r.body.artifact]);
    expect([...phone.files.keys()]).toEqual([]);
  });

  it('should be saved by itself when the phone is connected again', async () => {
    await record();
    phone.connected = false;
    await stopRecording();
    phone.finish();
    await new Promise((r) => setTimeout(r, 120)); // the watcher sees it gone

    phone.connected = true;

    await saved();
  });

  it('should not be lost to a new recording', async () => {
    await record(undefined, 'First');
    phone.connected = false;
    await stopRecording();
    phone.finish();
    phone.connected = true;

    await record(undefined, 'Second');
    await stopRecording();

    await saved(2);
    expect((await videos()).map((v) => v.label).sort()).toEqual(['First', 'Second']);
  });
});

describe('a recording when MobPilot closes', () => {
  it('should be saved before it closes', async () => {
    await record();

    await srv.app.close();
    srv = await start();

    expect(await videos()).toHaveLength(1);
    expect(phone.showTouches).toBe('0');
  });

  it('should be saved at the next start when MobPilot or the PC stopped without closing', async () => {
    await record();
    const gone = srv;
    // The same workspace, opened again without the first one closing: what is left after a power cut. A process that
    // is gone hears nothing from the phone and saves nothing.
    phone.recording!.child.removeAllListeners();
    vi.spyOn(gone.ctx.recordings, 'closeAll').mockResolvedValue();
    srv = await start();

    await saved();
    expect((await videos())[0]).toMatchObject({ label: 'Spinner never ends' });
    expect(phone.showTouches).toBe('0');
    await gone.app.close();
    expect(await videos()).toHaveLength(1);
  });
});

describe('a recording of a web portal', () => {
  it('should be saved when its browser is closed first', async () => {
    expect((await call('POST', `/web/${pid}/recording?tab=web-app`, { label: 'Menu flickers' })).status).toBe(200);

    await call('DELETE', `/web/${pid}?tab=web-app`);
    const r = await call<{ artifact: Artifact }>('DELETE', `/web/${pid}/recording?tab=web-app`);

    expect(r.status, r.body.error).toBe(200);
    expect(await videos()).toEqual([r.body.artifact]);
    expect(r.body.artifact).toMatchObject({ mime: 'video/webm', label: 'Menu flickers' });
  });
});

describe('a recording the phone refuses to start', () => {
  it("should say why, in the phone's own words", async () => {
    phone.refuses = 'ERROR: unable to configure video/avc codec at 1080x2400 (err=-22)';

    const r = await record();

    expect(r.status).toBe(502);
    expect(r.body.error).toContain('unable to configure video/avc codec at 1080x2400');
    expect((await state()).recording).toBe(false);
    expect(phone.showTouches).toBe('0');
  });
});
