// Integration test: one browser tab per project URL, switched without reloading. Needs Playwright Chromium, and
// the desktop runtime for the agent-browser case. Run with MOBPILOT_IT=1.
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agentBrowserSpec, makeJsonCliRunner, type RuntimeEnv } from '@mobpilot/appium-runner';
import { AgentBrowserCli } from './agent-browser';
import { LiveBrowser, playwrightChromiumPath } from './live';

const rt: RuntimeEnv = { runtimeDir: resolve(__dirname, '../../../apps/desktop/runtime'), nodeBin: process.execPath };
const enabled = process.env['MOBPILOT_IT'] === '1';

// Each page counts its loads in sessionStorage, which a reload keeps: a count of 1 means the tab never reloaded.
const page = (name: string, body: string) => `<!doctype html><title>${name}</title><h1>${name}</h1>${body}
<script>sessionStorage.loads = (+sessionStorage.loads || 0) + 1; document.title = '${name} ' + sessionStorage.loads; console.log('${name} loaded');</script>`;

describe.skipIf(!enabled)('LiveBrowser tabs, one per project URL', () => {
  let server: Server;
  let app = '';
  let admin = '';
  let dir = '';

  beforeAll(async () => {
    server = createServer((q, r) => {
      r.setHeader('content-type', 'text/html');
      r.end(q.url === '/admin' ? page('Admin', '<button>Approve</button>') : page('Shop', '<label>Search <input name="q"></label>'));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    app = `${origin}/app`;
    admin = `${origin}/admin`;
    dir = await mkdtemp(join(tmpdir(), 'mp-tabs-it-'));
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
      return new LiveBrowser(new AgentBrowserCli(run, `mobpilot-tabs-it-${process.pid}`));
    },
  };

  for (const [name, make] of Object.entries(drivers)) {
    it(`${name}: switches between the web app and the admin panel and comes back to the page as it was left`, async () => {
      const b = make();
      try {
        await b.ensure(app, 'web-app');
        await b.act({ label: 'Search' }, { type: 'fill', value: 'red shoes' });
        await b.startRecording(join(dir, `${name}.webm`));

        await b.openTab('admin-panel', admin);
        expect(b.url()).toBe(admin);
        expect(await b.act({ role: 'button', name: 'Approve' }, { type: 'text' })).toBe('Approve');
        expect((await b.screenshot()).length).toBeGreaterThan(1000);

        await b.openTab('web-app', app);
        expect(b.url()).toBe(app);
        // Not reloaded: loaded once, and what was typed is still there.
        expect(await b.title()).toBe('Shop 1');
        expect(await (await b.ensure()).evaluate(() => (globalThis as any).document.querySelector('input').value)).toBe('red shoes');
        expect(b.openTabs()).toEqual([
          { key: 'web-app', url: app, active: true },
          { key: 'admin-panel', url: admin, active: false },
        ]);

        // Back to the admin panel: also as it was left.
        await b.openTab('admin-panel', admin);
        expect(await b.title()).toBe('Admin 1');
        expect(b.activeTabKey()).toBe('admin-panel');

        // Each tab's console lines are its own.
        const adminLog = b.console(100, 'admin-panel').map((e) => e.text).join('\n');
        expect(adminLog).toContain('Admin loaded');
        expect(adminLog).not.toContain('Shop loaded');

        // The recording started on the web app stops there, though another tab is in front.
        const file = await b.stopRecording();
        expect((await stat(file)).size).toBeGreaterThan(0);
      } finally {
        await b.close();
      }
    }, 120_000);
  }
});

// Team runs: each portal of a project has its own browser, so two agents can test two portals at the same time.
describe.skipIf(!enabled)('LiveBrowser per portal, two at once', () => {
  let server: Server;
  let app = '';
  let admin = '';
  let dir = '';

  beforeAll(async () => {
    server = createServer((q, r) => {
      r.setHeader('content-type', 'text/html');
      // The admin panel signs its user in with a cookie on the same site as the web app.
      r.end(q.url === '/admin'
        ? page('Admin', '<button onclick="this.textContent=\'Approved\'">Approve</button><script>document.cookie="who=admin; path=/"</script>')
        : page('Shop', '<label>Search <input name="q"></label>'));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    app = `${origin}/app`;
    admin = `${origin}/admin`;
    dir = await mkdtemp(join(tmpdir(), 'mp-portals-it-'));
    await writeFile(join(dir, 'config.json'), '{}');
  });

  afterAll(async () => {
    server?.close();
    await rm(dir, { recursive: true, force: true });
  });

  const drivers = {
    playwright: () => [new LiveBrowser(), new LiveBrowser()] as const,
    'agent-browser': () => {
      const run = makeJsonCliRunner('agent-browser', () => agentBrowserSpec(rt, { configPath: join(dir, 'config.json'), executablePath: playwrightChromiumPath() }));
      return [
        new LiveBrowser(new AgentBrowserCli(run, `mobpilot-portals-it-${process.pid}-web-app`)),
        new LiveBrowser(new AgentBrowserCli(run, `mobpilot-portals-it-${process.pid}-admin-panel`)),
      ] as const;
    },
  };

  for (const [name, make] of Object.entries(drivers)) {
    it(`${name}: two portals act at the same time without touching each other, each with its own sign-in`, async () => {
      const [web, adm] = make();
      try {
        await Promise.all([web.ensure(app, 'web-app'), adm.ensure(admin, 'admin-panel')]);
        // Both agents act at once, three times over.
        for (let i = 0; i < 3; i++) {
          await Promise.all([
            web.act({ label: 'Search' }, { type: 'fill', value: `shoes ${i}` }),
            adm.act({ role: 'button' }, { type: 'text' }),
          ]);
        }
        await adm.act({ role: 'button', name: 'Approve' }, { type: 'click' });

        expect(web.url()).toBe(app);
        expect(adm.url()).toBe(admin);
        expect(await (await web.ensure()).evaluate(() => (globalThis as any).document.querySelector('input').value)).toBe('shoes 2');
        expect(await adm.act({ role: 'button' }, { type: 'text' })).toBe('Approved');
        // The admin's sign-in cookie stays in the admin panel's browser.
        expect(await (await adm.ensure()).evaluate(() => (globalThis as any).document.cookie)).toContain('who=admin');
        expect(await (await web.ensure()).evaluate(() => (globalThis as any).document.cookie)).not.toContain('who=admin');
      } finally {
        await Promise.all([web.close(), adm.close()]);
      }
    }, 120_000);
  }
});
