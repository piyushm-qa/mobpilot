import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import { createServer, type MobPilotServer } from './server';

const TOKEN = 'test-token';
const H = { 'x-mobpilot-token': TOKEN };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
let dir: string;
let srv: MobPilotServer;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-api-img-'));
  const engine = new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n')));
  srv = await createServer({
    workspaceRoot: dir, token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0', engine, watchIntervalMs: 60_000,
    runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
  });
});
afterEach(async () => {
  await srv.app.close();
  await rm(dir, { recursive: true, force: true });
});

async function sessionWithScreenshot() {
  const p = (await srv.app.inject({ method: 'POST', url: '/api/v1/projects', headers: H, payload: { name: 'Shop', platform: 'android', appPackage: 'com.shop', module: 'login' } })).json();
  const s = await srv.ctx.store.createSession({ projectId: p.id, title: 'Kickoff', mode: 'kickoff', status: 'done' });
  await srv.ctx.store.appendEvent(p.id, s.id, { kind: 'tool_use', toolUseId: 'tu_1', toolName: 'mcp__mobpilot__screenshot', input: {} });
  await srv.ctx.store.appendEvent(p.id, s.id, { kind: 'tool_result', toolUseId: 'tu_1', isError: false, text: 'Screen', images: [{ data: PNG.toString('base64'), mimeType: 'image/png' }] });
  return { base: `/api/v1/projects/${p.id}/sessions/${s.id}` };
}

describe('session screenshots', () => {
  it('sends the session without image data and serves each screenshot by its file name', async () => {
    const { base } = await sessionWithScreenshot();
    const detail = await srv.app.inject({ url: base, headers: H });
    expect(detail.statusCode).toBe(200);
    expect(detail.body).not.toContain(PNG.toString('base64'));
    expect(detail.json().events[1].images).toEqual([{ mimeType: 'image/png', file: '1-0.png' }]);

    const img = await srv.app.inject({ url: `${base}/images/1-0.png`, headers: H });
    expect(img.statusCode).toBe(200);
    expect(img.rawPayload).toEqual(PNG);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['x-content-type-options']).toBe('nosniff');
    expect(img.headers['content-security-policy']).toContain('sandbox');
  });

  it('works with the token in the query, as an <img> sends it, and refuses requests without it', async () => {
    const { base } = await sessionWithScreenshot();
    expect((await srv.app.inject({ url: `${base}/images/1-0.png?token=${TOKEN}` })).statusCode).toBe(200);
    expect((await srv.app.inject({ url: `${base}/images/1-0.png` })).statusCode).toBe(401);
    expect((await srv.app.inject({ url: `${base}/images/1-0.png?token=wrong` })).statusCode).toBe(401);
  });

  it('refuses names that are not screenshots it saved, and paths out of the folder', async () => {
    const { base } = await sessionWithScreenshot();
    for (const name of ['..%2F..%2Fproject.json', '..%5C..%5Cproject.json', '1-0.svg', '1-0.html', 'x.png']) {
      const res = await srv.app.inject({ url: `${base}/images/${name}`, headers: H });
      expect(res.statusCode, name).toBe(400);
    }
    expect((await srv.app.inject({ url: `${base}/images/9-0.png`, headers: H })).statusCode).toBe(404);
    expect((await srv.app.inject({ url: `${base.replace(/ses_[^/]+$/, 'ses_missing_00000000')}/images/1-0.png`, headers: H })).statusCode).toBe(404);
  });
});
