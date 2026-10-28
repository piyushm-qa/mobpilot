// Integration test — needs Playwright Chromium installed. Run with MOBPILOT_IT=1.
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RuntimeEnv } from '@mobpilot/appium-runner';
import { runPlaywrightTest } from './playwright-test';
import { LiveBrowser } from './live';

const enabled = process.env['MOBPILOT_IT'] === '1';
const rt: RuntimeEnv = {
  runtimeDir: resolve(__dirname, '../../../apps/desktop/runtime'),
  nodeBin: resolve(__dirname, '../../../node_modules/electron/dist/electron'),
  nodeEnv: { ELECTRON_RUN_AS_NODE: '1' },
};

const HTML = `<!doctype html><title>Shop</title><main><h1>Welcome</h1>
<label>Email <input name="email"></label><button onclick="document.querySelector('h1').textContent='Hi '+document.querySelector('input').value">Sign in</button></main>`;

describe.skipIf(!enabled)('Playwright runner (browser)', () => {
  let server: Server;
  let base = '';
  beforeAll(async () => {
    server = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end(HTML); });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });
  afterAll(() => { server.close(); });

  it('runs a page-object spec and collects traces', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-pw-'));
    try {
      const r = await runPlaywrightTest(rt, {
        workDir: dir,
        baseURL: base,
        entry: 'tests/login.spec.ts',
        files: {
          'pages/login.page.ts': `import type { Page } from '@playwright/test';
export class LoginPage {
  constructor(private readonly page: Page) {}
  async signIn(email: string) {
    await this.page.getByLabel('Email').fill(email);
    await this.page.getByRole('button', { name: 'Sign in' }).click();
  }
}`,
          'tests/login.spec.ts': `import { test, expect } from '@playwright/test';
import { LoginPage } from '../pages/login.page';
test.describe('Login', () => {
  test('TC_LOGIN_001 greets the user', async ({ page }) => {
    await page.goto('/');
    await new LoginPage(page).signIn('ana');
    await expect(page.getByRole('heading', { name: 'Hi ana' })).toBeVisible();
  });
  test('TC_LOGIN_002 fails on purpose', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Nope' })).toBeVisible({ timeout: 1000 });
  });
});`,
        },
      });
      expect(r.tests.map((t) => [t.title, t.status])).toEqual([
        ['Login › TC_LOGIN_001 greets the user', 'passed'],
        ['Login › TC_LOGIN_002 fails on purpose', 'failed'],
      ]);
      expect(r.status).toBe('failed');
      expect(r.tests[1]!.traceFile).toBeTruthy();
      await stat(r.tests[1]!.traceFile!);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it('drives a live headless page with role locators', async () => {
    const b = new LiveBrowser();
    try {
      await b.ensure(base);
      await b.act({ label: 'Email' }, { type: 'fill', value: 'bo' });
      await b.act({ role: 'button', name: 'Sign in' }, { type: 'click' });
      expect(await b.ariaSnapshot()).toContain('heading "Hi bo"');
      expect((await b.screenshot()).length).toBeGreaterThan(1000);
    } finally {
      await b.close();
    }
  }, 60_000);
});
