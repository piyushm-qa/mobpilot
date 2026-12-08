import { mkdtemp, rm } from 'node:fs/promises';
import { get, type ClientRequest, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import type { ProcessRunner } from '@mobpilot/ai-orchestrator';
import { startServer } from './server';

const TOKEN = 'secret-token-0123456789';
let dir: string;
const clients: ClientRequest[] = [];

/** An agent that starts, then waits until it is stopped (the real CLI stays alive between turns). */
const idleAgent: ProcessRunner = () => {
  let release: () => void = () => {};
  const killed = new Promise<void>((r) => { release = r; });
  async function* lines(): AsyncGenerator<string> {
    yield JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-1' });
    await killed;
  }
  return { lines: lines(), send: () => {}, endInput: () => {}, kill: () => release(), exited: new Promise(() => {}) };
};

const start = async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-close-'));
  return startServer({
    port: 0, workspaceRoot: join(dir, 'ws'), logDir: join(dir, 'logs'), token: TOKEN,
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))),
    watchIntervalMs: 60_000, runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude' },
    agentRunner: idleAgent,
  });
};

/** Resolves with what close() did within 3 s. */
const closeWithin3s = (close: () => Promise<unknown>): Promise<string> =>
  Promise.race([close().then(() => 'closed'), new Promise<string>((r) => setTimeout(() => r('still open after 3 s'), 3000))]);

afterEach(async () => {
  for (const c of clients.splice(0)) c.destroy(); // a failed run must not leave the server waiting
  await rm(dir, { recursive: true, force: true });
});

/** Opens a live-update stream like the window's EventSource; `ended` settles when the server ends it. */
function openStream(url: string): Promise<{ status: number; ended: Promise<true> }> {
  return new Promise((resolve, reject) => {
    const req = get(url, { headers: { 'x-mobpilot-token': TOKEN, accept: 'text/event-stream' } }, (res: IncomingMessage) => {
      const ended = new Promise<true>((r) => { res.on('close', () => r(true)); res.on('error', () => r(true)); });
      res.resume();
      resolve({ status: res.statusCode ?? 0, ended });
    });
    req.on('error', reject);
    clients.push(req);
  });
}

describe('closing the API', () => {
  it('ends the open live-update streams instead of waiting on them, so MobPilot quits with its window open', async () => {
    const srv = await start();
    // The two streams every open window keeps.
    const streams = await Promise.all(['/api/v1/events', '/api/v1/live'].map((p) => openStream(`${srv.url}${p}`)));
    expect(streams.map((s) => s.status)).toEqual([200, 200]);

    expect(await closeWithin3s(() => srv.app.close())).toBe('closed');
    await Promise.all(streams.map((s) => s.ended));
  }, 20_000);

  it('stops the agents first, so one waiting for an answer does not hold the close for its 25 s poll', async () => {
    const srv = await start();
    const H = { 'x-mobpilot-token': TOKEN };
    const p = (await srv.app.inject({ method: 'POST', url: '/api/v1/projects', headers: H, payload: { name: 'Shop', platform: 'web', startUrl: 'https://shop.example.com' } })).json();
    const s = (await srv.app.inject({ method: 'POST', url: `/api/v1/projects/${p.id}/sessions`, headers: H, payload: { mode: 'chat', goal: 'hi' } })).json();
    const q = (await srv.app.inject({ method: 'POST', url: '/api/v1/mcp/ask', headers: H, payload: { projectId: p.id, sessionId: s.id, kind: 'question', question: 'Which account?' } })).json();
    // The agent's MCP server waits for the answer over a real connection.
    const poll = new Promise<{ cancelled?: boolean }>((resolve, reject) => {
      const req = get(`${srv.url}/api/v1/mcp/ask/${q.questionId}`, { headers: H }, (res) => {
        let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => resolve(JSON.parse(body)));
      });
      req.on('error', reject);
      clients.push(req);
    });
    await new Promise((r) => setTimeout(r, 200)); // the poll is in flight

    expect(await closeWithin3s(() => srv.app.close())).toBe('closed');
    expect((await poll).cancelled).toBe(true);
  }, 20_000);
});
