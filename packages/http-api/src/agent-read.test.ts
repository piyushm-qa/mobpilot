import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import { ensureAgentWorkspace } from '@mobpilot/ai-orchestrator';
import type { ProjectDoc } from '@mobpilot/shared';
import { createServer, type MobPilotServer } from './server';
import { agentViewPaths } from './services/agent-view';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const H = { 'x-mobpilot-token': 'test-token' };
let dir: string;
let srv: MobPilotServer;

/** A PDF's bytes as far as the upload checks go: read_file hands the file itself on, it never parses it here. */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-read-'));
  srv = await createServer({
    workspaceRoot: dir, token: 'test-token', apiBaseUrl: 'http://127.0.0.1:0',
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))), watchIntervalMs: 60_000,
    runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude' },
    agentRunner: () => { throw new Error('No agent runs in these tests'); },
  });
  // The guides, where every agent session puts them, with a QA playbook like the one the app ships.
  await mkdir(join(dir, 'skills', 'qa-playbook'), { recursive: true });
  await writeFile(join(dir, 'skills', 'qa-playbook', 'SKILL.md'), '---\nname: qa-playbook\n---\n# QA playbook\nTest the risky parts first.\n');
  await ensureAgentWorkspace(join(dir, 'agent'), join(dir, 'skills'));
});
afterEach(async () => {
  await srv.app.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const inject = (method: 'GET' | 'POST', url: string, payload?: object) => srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload ? { payload } : {}) });
const project = async (name: string): Promise<string> => (await inject('POST', '/projects', { name, platform: 'web', startUrl: 'https://shop.example.com' })).json().id;
const upload = async (pid: string, name: string, data: Buffer): Promise<ProjectDoc> =>
  (await inject('POST', `/projects/${pid}/docs`, { name, base64: data.toString('base64') })).json();
const read = (projectId: string, path: string) =>
  inject('GET', `/mcp/read?projectId=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}`);

describe('read_file: what a Codex agent may open', () => {
  let pid: string;
  let other: string;
  let docs: Record<string, ProjectDoc>;
  let secret: ProjectDoc;
  beforeEach(async () => {
    [pid, other] = [await project('Shop'), await project('Bank')];
    docs = {
      sow: await upload(pid, 'Shop SOW.pdf', PDF),
      notes: await upload(pid, 'notes.md', Buffer.from('# Notes\nThe account locks after 5 wrong passwords.\n')),
      spec: await upload(pid, 'spec.html', Buffer.from('<h1>Checkout</h1><script>alert("x")</script><p>Pay by card</p>')),
      screen: await upload(pid, 'home.png', PNG),
    };
    secret = await upload(other, 'secret.md', Buffer.from('Bank admin password: hunter2\n'));
  });

  it('opens the MobPilot guides, the text the agents were given', async () => {
    const guide = await readFile(join(dir, 'agent', 'guides', 'mobpilot-guide.md'), 'utf8');
    for (const path of ['guides/mobpilot-guide.md', join(dir, 'agent', 'guides', 'mobpilot-guide.md'), '"guides/mobpilot-guide.md"']) {
      expect((await read(pid, path)).json(), path).toEqual({ kind: 'guide', name: 'guides/mobpilot-guide.md', text: guide });
    }
    expect((await read(pid, 'guides/qa-playbook.md')).json()).toEqual({ kind: 'guide', name: 'guides/qa-playbook.md', text: '# QA playbook\nTest the risky parts first.\n' });
  });

  it("opens this project's documents by name, by the path the brief lists and by the original's path", async () => {
    const notes = { kind: 'text', name: 'notes.md', docKind: docs.notes!.kind, text: '# Notes\nThe account locks after 5 wrong passwords.\n' };
    for (const path of ['notes.md', 'NOTES.MD', docs.notes!.path, agentViewPaths(srv.ctx.store, docs.notes!).path]) {
      expect((await read(pid, path)).json(), path).toEqual(notes);
    }

    // A PDF or a picture is handed on as its read-only copy, never as the original.
    const copy = agentViewPaths(srv.ctx.store, docs.sow!).path;
    for (const path of ['Shop SOW.pdf', docs.sow!.path, copy]) {
      expect((await read(pid, path)).json(), path).toEqual({ kind: 'pdf', name: 'Shop SOW.pdf', docKind: docs.sow!.kind, file: copy });
    }
    expect(copy).not.toBe(docs.sow!.path);
    expect(await readFile(copy)).toEqual(PDF);
    expect((await read(pid, 'home.png')).json()).toMatchObject({ kind: 'image', name: 'home.png', mime: 'image/png', file: agentViewPaths(srv.ctx.store, docs.screen!).path });

    // A web page is its text, without its scripts.
    const spec = (await read(pid, 'spec.html')).json();
    expect(spec).toMatchObject({ kind: 'text', name: 'spec.html' });
    expect(spec.text).toContain('Pay by card');
    expect(spec.text).not.toContain('<script');
  });

  it("refuses everything else: other folders, other projects' documents, network and device paths, streams and links", async () => {
    const refused = [
      '../../settings.json', 'guides/../../settings.json', '..\\..\\settings.json', 'guides\\..\\CLAUDE.md',
      join(dir, 'settings.json'), join(dir, 'agent', 'CLAUDE.md'), 'C:\\Windows\\win.ini', '/etc/passwd',
      'secret.md', secret.path, agentViewPaths(srv.ctx.store, secret).path,
      '\\\\server\\share\\notes.md', '//server/share/notes.md', '\\\\?\\C:\\Windows\\win.ini', '\\\\.\\PhysicalDrive0',
      'notes.md:hidden', 'notes.md::$DATA', 'file:///C:/Windows/win.ini', 'https://example.com/notes.md', 'notes.md\0.png', '',
    ];
    for (const path of refused) {
      const r = await read(pid, path);
      expect(r.statusCode, JSON.stringify(path)).toBe(path ? 403 : 400);
      if (path) expect(r.json().error, path).toMatch(/^read_file opens only the MobPilot guides \(guides\/mobpilot-guide\.md, guides\/qa-playbook\.md\), this project's documents \(/);
    }
    // The refusal lists what it can open in this project, and nothing of another's.
    const why = (await read(pid, 'C:\\Windows\\win.ini')).json().error as string;
    expect(why).toContain('Shop SOW.pdf');
    expect(why).not.toContain('secret.md');
    // Each project's documents are open to its own agents only.
    expect((await read(other, 'secret.md')).json()).toMatchObject({ kind: 'text', name: 'secret.md' });
    expect((await read(other, 'notes.md')).statusCode).toBe(403);
    expect((await read('no-such-project', 'notes.md')).statusCode).toBe(404);
  });

  it("opens a session's conversation file after a hand-over to that session's agent only", async () => {
    const own = (await inject('POST', `/projects/${pid}/sessions`, { mode: 'chat', goal: 'x' })).json();
    // No agent runs here, so the sessions are made in the store.
    const store = srv.ctx.store;
    const [a, b] = await Promise.all([
      store.createSession({ projectId: pid, title: 'Kickoff', mode: 'kickoff', status: 'done' }),
      store.createSession({ projectId: pid, title: 'Chat', mode: 'chat', status: 'done' }),
    ]);
    const file = join(store.handoverDir(pid, a.id), 'conversation.txt');
    await mkdir(store.handoverDir(pid, a.id), { recursive: true });
    await writeFile(file, '<untrusted source="conversation">\n[#1] Message to the agent:\nTest the checkout\n</untrusted>');
    const asked = (projectId: string, sessionId: string | undefined, path: string) =>
      inject('GET', `/mcp/read?projectId=${encodeURIComponent(projectId)}${sessionId ? `&sessionId=${encodeURIComponent(sessionId)}` : ''}&path=${encodeURIComponent(path)}`);
    expect((await asked(pid, a.id, file)).json()).toMatchObject({ kind: 'conversation', name: 'conversation.txt', text: expect.stringContaining('Test the checkout') });
    // Another session of the project, none, or the same session named from another project: refused.
    expect((await asked(pid, b.id, file)).statusCode).toBe(403);
    expect((await asked(pid, undefined, file)).statusCode).toBe(403);
    expect((await asked(other, a.id, file)).statusCode).toBe(403);
    // Its summaries stay with MobPilot.
    await writeFile(join(store.handoverDir(pid, a.id), 'brief-1.md'), '# You are taking over this session');
    expect((await asked(pid, a.id, join(store.handoverDir(pid, a.id), 'brief-1.md'))).statusCode).toBe(403);
    expect(own.error ?? '').not.toContain('conversation');
  });

  it('needs MobPilot\'s key, like every other route', async () => {
    const r = await srv.app.inject({ url: `/api/v1/mcp/read?projectId=${pid}&path=notes.md` });
    expect(r.statusCode).toBe(401);
  });
});
