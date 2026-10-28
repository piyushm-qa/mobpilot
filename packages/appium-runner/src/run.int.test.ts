// Integration test — needs a running emulator/device. Run with:
//   MOBPILOT_IT=1 MOBPILOT_IT_DEVICE=emulator-5554 npx vitest run packages/appium-runner
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AppiumServer } from './server';
import { runWdioScript } from './run';
import type { RuntimeEnv } from './runtime';

const enabled = process.env['MOBPILOT_IT'] === '1';
const deviceId = process.env['MOBPILOT_IT_DEVICE'] ?? 'emulator-5554';

const rt: RuntimeEnv = {
  runtimeDir: resolve(__dirname, '../../../apps/desktop/runtime'),
  nodeBin: resolve(__dirname, '../../../node_modules/electron/dist/electron'),
  nodeEnv: { ELECTRON_RUN_AS_NODE: '1' },
  androidHome: process.env['ANDROID_HOME'],
  javaHome: process.env['JAVA_HOME'],
};

describe.skipIf(!enabled)('runWdioScript (device)', () => {
  const appium = new AppiumServer(rt, 4799);
  afterAll(() => appium.stop());

  it('runs a page-object spec against Android Settings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-wdio-'));
    try {
      const result = await runWdioScript(rt, appium, {
        workDir: join(dir, 'work'),
        outDir: join(dir, 'out'),
        entry: 'specs/settings.e2e.ts',
        files: {
          'pages/settings.page.ts': `
class SettingsPage {
  get searchOrTitle() { return $('android=new UiSelector().textContains("Settings")'); }
  get anyList() { return $('android=new UiSelector().scrollable(true)'); }
}
export default new SettingsPage();`,
          'specs/settings.e2e.ts': `
import settings from '../pages/settings.page';
describe('Settings', () => {
  it('TC_SET_001 opens the Settings home', async () => {
    await expect(settings.anyList).toBeDisplayed({ wait: 20000 });
  });
  it('TC_SET_002 intentionally fails', async () => {
    await expect($('~definitely-missing')).toBeDisplayed({ wait: 1000 });
  });
});`,
        },
        target: { deviceId, appPackage: 'com.android.settings', appActivity: '.Settings' },
        onOutput: (s) => process.stdout.write(s),
      });
      expect(result.error).toBeUndefined();
      expect(result.tests.map((t) => t.status)).toEqual(['passed', 'failed']);
      expect(result.status).toBe('failed');
      expect(result.screenshots.length).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
