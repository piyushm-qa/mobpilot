// Integration test: the live page's Chrome process crashes, and the next call brings the page back.
// Needs Playwright Chromium, and the desktop runtime for the agent-browser case. Run with MOBPILOT_IT=1.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agentBrowserSpec, makeJsonCliRunner, type RuntimeEnv } from '@mobpilot/appium-runner';
import { AgentBrowserCli } from './agent-browser';
import { PageCrashedError } from './errors';
import { LiveBrowser, playwrightChromiumPath } from './live';

const rt: RuntimeEnv = { runtimeDir: resolve(__dirname, '../../../apps/desktop/runtime'), nodeBin: process.execPath };
const enabled = process.env['MOBPILOT_IT'] === '1';

/** Crashes the page's renderer the way an out-of-memory site would, and waits for Playwright to see it. */
async function crash(b: LiveBrowser): Promise<void> {
  const page = await b.ensure();
  const crashed = new Promise<void>((done) => page.once('crash', () => done()));
  await page.goto('chrome://crash').catch(() => undefined);
  await crashed;
}

describe.skipIf(!enabled)('LiveBrowser after the page crashes', () => {
  let server: Server;
  let base = '';
  let dir = '';

  beforeAll(async () => {
    server = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>Inbox</title><h1>Inbox</h1><button>Open message</button>'); });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}/inbox`;
    dir = await mkdtemp(join(tmpdir(), 'mp-crash-it-'));
    await writeFile(join(dir, 'config.json'), '{}');
  });

  afterAll(async () => {
    server?.close();
    await rm(dir, { recursive: true, force: true });
  });

  const drivers = {
    playwright: () => new LiveBrowser(),
    'agent-browser': () => {
      const run = makeJsonCliRunner('agent-browser', () => agentBrowserSpec(rt, { configPath: join(dir, 'config.json'), executablePath: playwrightChromiumPath() }));
      return new LiveBrowser(new AgentBrowserCli(run, `mobpilot-crash-it-${process.pid}`));
    },
  };

  for (const [name, make] of Object.entries(drivers)) {
    it(`${name}: reopens the page at its address, and the mirror and located actions work again`, async () => {
      const b = make();
      try {
        // A session cookie stands for "signed in": it must survive, so the same Chrome has to go on.
        await (await b.ensure(base)).evaluate(() => { (globalThis as any).document.cookie = 'sid=signed-in; path=/'; });
        await crash(b);
        // Before the fix every later call failed with "Target crashed" until MobPilot restarted.
        const shot = await b.screenshot();
        expect(shot.length).toBeGreaterThan(1000);
        expect(b.url()).toBe(base);
        expect(await b.act({ role: 'button', name: 'Open message' }, { type: 'text' })).toBe('Open message');
        expect(await (await b.ensure()).evaluate(() => (globalThis as any).document.cookie)).toContain('sid=signed-in');
        expect(b.console().map((e) => e.text).join('\n')).toMatch(/page crashed.*reopened/i);
      } finally {
        await b.close();
      }
    }, 120_000);
  }

  it('does not reopen a page that crashes again right away: it answers 503 with what is happening', async () => {
    const b = drivers.playwright();
    try {
      await b.ensure(base);
      await crash(b);
      await b.screenshot();
      await crash(b);
      const err = await b.screenshot().then(() => undefined, (e: unknown) => e);
      expect(err).toBeInstanceOf(PageCrashedError);
      expect((err as PageCrashedError).statusCode).toBe(503);
      expect((err as Error).message).toMatch(/crashed again/);
    } finally {
      await b.close();
    }
  }, 120_000);
});
