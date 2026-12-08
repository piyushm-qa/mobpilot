import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import { NoMatchError } from '@mobpilot/web-runner';
import { createServer, tokenMatches, type MobPilotServer } from './server';
import { pruneOldLogs } from './logging';

const TOKEN = 'secret-token-0123456789';
let dir: string;
let srv: MobPilotServer;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-log-'));
  srv = await createServer({
    workspaceRoot: join(dir, 'ws'), logDir: join(dir, 'logs'), token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0',
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))),
    watchIntervalMs: 60_000, runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
  });
  // A route that fails unexpectedly, with the token inside the error message.
  srv.app.get('/api/v1/__boom', async () => { throw new Error(`database exploded near ${TOKEN} password=hunter22`); });
  // What the live browser throws when a locator matches nothing: the agent's input, not a crash.
  srv.app.get('/api/v1/__nomatch', async () => { throw new NoMatchError('no element matches the target on http://shop.test/ (waited 5 s). Call web_snapshot to see the page\'s roles and names.'); });
});
afterEach(async () => {
  await srv.app.close();
  await rm(dir, { recursive: true, force: true });
});

describe('API logging and errors', () => {
  it('hides internal 500 details from callers but logs them, redacted, with the request id', async () => {
    const r = await srv.app.inject({ url: `/api/v1/__boom?token=${TOKEN}` });
    expect(r.statusCode).toBe(500);
    const body = r.json();
    expect(body.error).toBe('Internal error. Details are in the MobPilot log.');
    expect(body.requestId).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain('exploded');

    await srv.app.close(); // flush the log file
    const [file] = await readdir(join(dir, 'logs'));
    const log = await readFile(join(dir, 'logs', file!), 'utf8');
    expect(log).toContain('database exploded');
    expect(log).toContain(body.requestId);
    expect(log).not.toContain(TOKEN);        // not in the URL, not in the error
    expect(log).not.toContain('hunter22');
    expect(log).toContain('token=[REDACTED]');
  });

  it('keeps user-facing messages for known errors (4xx, 502, 503)', async () => {
    const r = await srv.app.inject({ method: 'POST', url: '/api/v1/projects', headers: { 'x-mobpilot-token': TOKEN }, payload: { name: 'x', platform: 'android' } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain('appPackage');
  });

  it('tells the agent when a web locator matches nothing, instead of hiding it as an internal error', async () => {
    const r = await srv.app.inject({ url: '/api/v1/__nomatch', headers: { 'x-mobpilot-token': TOKEN } });
    expect(r.statusCode).toBe(404);
    expect(r.json().error).toContain('no element matches the target');
    expect(r.json().error).toContain('Call web_snapshot');
  });
});

describe('tokenMatches', () => {
  it('accepts only the exact token', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches(TOKEN.slice(0, -1), TOKEN)).toBe(false);
    expect(tokenMatches(`${TOKEN}x`, TOKEN)).toBe(false);
    expect(tokenMatches(undefined, TOKEN)).toBe(false);
    expect(tokenMatches(['a'], TOKEN)).toBe(false);
  });
});

describe('pruneOldLogs', () => {
  it('deletes daily API logs older than 14 days and nothing else', async () => {
    const logs = join(dir, 'old');
    await rm(logs, { recursive: true, force: true });
    await (await import('node:fs/promises')).mkdir(logs);
    for (const n of ['api-2026-01-01.log', 'api-2026-11-01.log', 'notes.txt']) await writeFile(join(logs, n), 'x');
    const old = new Date('2026-01-02T00:00:00Z');
    await utimes(join(logs, 'api-2026-01-01.log'), old, old);
    await utimes(join(logs, 'notes.txt'), old, old);
    pruneOldLogs(logs, new Date('2026-11-06T00:00:00Z'));
    expect((await readdir(logs)).sort()).toEqual(['api-2026-11-01.log', 'notes.txt']);
  });
});
