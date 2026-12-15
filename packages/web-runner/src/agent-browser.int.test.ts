// Integration test: real agent-browser driving Playwright's Chromium, with Playwright attached over CDP.
// Needs the desktop runtime installed (apps/desktop/runtime). Run with MOBPILOT_IT=1.
import { existsSync } from 'node:fs';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agentBrowserSpec, makeJsonCliRunner, type RuntimeEnv } from '@mobpilot/appium-runner';
import { AgentBrowserCli } from './agent-browser';
import { NoMatchError, WebInputError } from './errors';
import { LiveBrowser, playwrightChromiumPath } from './live';

const rt: RuntimeEnv = { runtimeDir: resolve(__dirname, '../../../apps/desktop/runtime'), nodeBin: process.execPath };
const enabled = process.env['MOBPILOT_IT'] === '1';

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in</title></head><body>
<h1>Sign in</h1>
<p>Static paragraph text the agent must still see.</p>
<label for="email">Email</label><input id="email" placeholder="you@example.com">
<label><input type="checkbox" id="remember"> Remember me</label>
<select id="plan" aria-label="Plan"><option value="free">Free</option><option value="pro">Pro</option></select>
<button id="go" onclick="console.error('probe-error ' + document.getElementById('email').value); document.getElementById('out').textContent = 'Typed: ' + document.getElementById('email').value;">Continue</button>
<a href="/next">Next page</a>
<div id="out" role="status"></div>
<img src="/missing.png" alt="broken">
<script>fetch('/api/fail?token=s3cret').catch(() => {});</script>
</body></html>`;

describe.skipIf(!enabled)('LiveBrowser with agent-browser', () => {
  let server: Server;
  let base = '';
  let dir = '';
  let b: LiveBrowser;
  let ab: AgentBrowserCli;

  beforeAll(async () => {
    server = createServer((q, r) => {
      if (q.url?.startsWith('/api/')) { r.writeHead(500, { 'content-type': 'application/json' }); r.end('{}'); return; }
      if (q.url === '/next') { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>Next</title><h1>Next</h1>'); return; }
      if (q.url === '/') { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(PAGE); return; }
      r.writeHead(404); r.end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    dir = await mkdtemp(join(tmpdir(), 'mp-ab-it-'));
    await writeFile(join(dir, 'config.json'), '{}');
    const run = makeJsonCliRunner('agent-browser', () => agentBrowserSpec(rt, { configPath: join(dir, 'config.json'), executablePath: playwrightChromiumPath() }));
    ab = new AgentBrowserCli(run, `mobpilot-web-it-${process.pid}`);
    b = new LiveBrowser(ab);
    await b.ensure(base);
  }, 120_000);

  afterAll(async () => {
    await b?.close();
    server?.close();
    await rm(dir, { recursive: true, force: true });
  }, 60_000);

  it('drives the page with agent-browser and snapshots it with refs', async () => {
    expect(b.driver()).toEqual({ driver: 'agent-browser' });
    expect(b.url()).toBe(base);
    const snap = await b.ariaSnapshot();
    expect(snap).toContain('Static paragraph text the agent must still see.');
    const email = /textbox "Email" \[(?:[^\]]*, )?ref=(e\d+)/.exec(snap)?.[1];
    expect(email).toBeTruthy();
    expect(await b.act({ ref: email! }, { type: 'fill', value: '--json' })).toBe(`fill ok (ref ${email})`);
    const page = await b.ensure();
    expect(await page.inputValue('#email')).toBe('--json');
  }, 60_000);

  it('locates like Playwright, acts with agent-browser and leaves no marker behind', async () => {
    expect(await b.act({ role: 'button', name: 'continue' }, { type: 'click' })).toBe('click ok (1 match)');
    expect(await b.act({ role: 'status' }, { type: 'text' })).toBe('Typed: --json');
    expect(await b.act({ label: 'plan' }, { type: 'select', value: 'pro' })).toBe('select ok (1 match)');
    const page = await b.ensure();
    expect(await page.locator('[data-mobpilot-target]').count()).toBe(0);
    await expect(b.act({ text: 'No such text' }, { type: 'click' })).rejects.toBeInstanceOf(NoMatchError);
  }, 60_000);

  it('logs console errors and failed requests, with credentials hidden', async () => {
    const log = b.console(100).map((e) => `${e.type}: ${e.text}`);
    expect(log).toContain('error: probe-error --json');
    expect(log.some((l) => /HTTP 500/.test(l) && l.includes('token=REDACTED'))).toBe(true);
    expect(log.some((l) => /missing\.png — HTTP 404/.test(l))).toBe(true);
  });

  it('takes mirror clicks and typing through agent-browser', async () => {
    const box = await b.boundingBox({ css: '#remember' });
    await b.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    const page = await b.ensure();
    expect(await page.isChecked('#remember')).toBe(true);
    const input = await b.boundingBox({ css: '#email' });
    await b.click(input!.x + 5, input!.y + input!.height / 2);
    await b.press('End');
    await b.type(' -v');
    expect(await page.inputValue('#email')).toBe('--json -v');
  }, 60_000);

  it('measures a fresh load: Web Vitals and that load\'s requests, without inventing values', async () => {
    const page = await b.ensure();
    await page.fill('#email', 'typed before measuring');
    const r = await b.performance();
    // The page was reloaded to measure it: what was typed is gone (the tool says so to the agent).
    expect(await page.inputValue('#email')).toBe('');
    expect(r.driver).toBe('agent-browser');
    expect(typeof r.vitals.fcpMs).toBe('number');
    expect(typeof r.vitals.ttfbMs).toBe('number');
    expect(r.failedRequests).toEqual(expect.arrayContaining([{ method: 'GET', url: `${base}api/fail?token=REDACTED`, status: 500 }]));
    for (const [k, v] of Object.entries(r.vitals)) if (v === undefined) expect(r.unavailable[k]).toBeTruthy();
    expect(r.unavailable['inpMs']).toMatch(/reloads the page/);
    // Each reading lists its own load's requests, not the ones before it.
    const again = await b.performance();
    expect(Date.parse(again.requestsSince)).toBeGreaterThan(Date.parse(r.requestsSince));
    expect(again.failedRequests).toEqual(r.failedRequests);
    expect(again.requestCount).toBe(r.requestCount);
  }, 60_000);

  it('screenshots and records the same Chrome', async () => {
    const png = await b.screenshot('png');
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    const video = join(dir, 'rec.webm');
    await b.startRecording(video);
    await b.act({ role: 'link', name: 'Next page' }, { type: 'hover' });
    await new Promise((r) => setTimeout(r, 700));
    expect(await b.stopRecording()).toBe(video);
    expect(existsSync(video) && (await stat(video)).size > 0).toBe(true);
  }, 60_000);

  it('rejects refs from an earlier page, and non-web URLs', async () => {
    const snap = await b.ariaSnapshot();
    const link = /link "Next page" \[(?:[^\]]*, )?ref=(e\d+)/.exec(snap)?.[1];
    await b.goto(`${base}next`);
    expect(await b.title()).toBe('Next');
    await expect(b.act({ ref: link! }, { type: 'click' })).rejects.toBeInstanceOf(NoMatchError);
    await expect(b.goto('file:///C:/Windows/win.ini')).rejects.toBeInstanceOf(WebInputError);
    await b.nav('back');
    expect(b.url()).toBe(base);
  }, 60_000);

  it('finishes the video and says so when the browser is closed while it records', async () => {
    const other = new LiveBrowser();
    const video = join(dir, 'closed.webm');
    let ended = 0;
    await other.ensure(base);
    await other.startRecording(video, () => { ended += 1; });
    await new Promise((r) => setTimeout(r, 700));

    await other.close();

    expect(ended).toBe(1);
    expect((await stat(video)).size).toBeGreaterThan(0);
    await expect(other.stopRecording()).rejects.toThrow('No recording in progress');
  }, 60_000);

  it('closes only its own session', async () => {
    await b.close();
    const list = await ab.call(['session', 'list']).catch(() => ({}));
    expect(JSON.stringify(list)).not.toContain(ab.session);
  }, 60_000);
});

describe.skipIf(!enabled)('LiveBrowser when agent-browser cannot run', () => {
  it('falls back to Playwright and says why', async () => {
    const missing: RuntimeEnv = { runtimeDir: join(tmpdir(), 'no-such-runtime'), nodeBin: process.execPath };
    const run = makeJsonCliRunner('agent-browser', () => ({ ...agentBrowserSpec(missing, { configPath: 'x' }), command: join(tmpdir(), 'no-such-runtime', 'agent-browser.exe') }));
    const b = new LiveBrowser(new AgentBrowserCli(run, 'mobpilot-web-missing'));
    const server = createServer((q, r) => {
      if (q.url === '/api/x') { r.writeHead(503); r.end(); return; }
      r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>P</title><h1>Hello</h1><script>fetch("/api/x")</script>');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    try {
      await b.ensure(url);
      expect(b.driver()).toMatchObject({ driver: 'playwright', reason: expect.stringMatching(/agent-browser can't run here/) });
      await expect(b.act({ ref: 'e1' }, { type: 'click' })).rejects.toBeInstanceOf(WebInputError);
      // The same fresh-load measurement with Playwright alone.
      const r = await b.performance();
      expect(r.driver).toBe('playwright');
      expect(typeof r.vitals.fcpMs).toBe('number');
      expect(r.failedRequests).toEqual([{ method: 'GET', url: `${url}api/x`, status: 503 }]);
      expect(r.unavailable['inpMs']).toBeTruthy();
    } finally {
      await b.close();
      server.close();
    }
  }, 60_000);
});
