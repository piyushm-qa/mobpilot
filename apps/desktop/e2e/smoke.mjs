// End-to-end smoke test of the built desktop app (run `electron-vite build` first).
//
//   node e2e/smoke.mjs                      # UI + Appium/Playwright runs
//   MOBPILOT_E2E_AGENT=1 node e2e/smoke.mjs # also a live Claude agent round-trip
//
// Uses a throwaway profile (MOBPILOT_USER_DATA), so the first-run guide shows.
// Android steps need a booted device/emulator; screenshots go to $E2E_OUT.
import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
const out = resolve(process.env.E2E_OUT ?? join(appDir, 'e2e', 'out'));
const withAgent = process.env.MOBPILOT_E2E_AGENT === '1';
await mkdir(out, { recursive: true });

// A tiny site for the web project.
const site = createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(`<!doctype html><title>Acme Shop</title><main><h1>Acme Shop</h1>
    <label>Email <input name="email" type="email"></label>
    <button onclick="document.querySelector('#msg').textContent='Please enter a valid email'">Sign in</button>
    <p id="msg" role="status"></p></main>`);
}).listen(0, '127.0.0.1');
await new Promise((r) => site.once('listening', r));
const siteUrl = `http://127.0.0.1:${site.address().port}/`;

const userData = await mkdtemp(join(tmpdir(), 'mobpilot-e2e-'));
const app = await electron.launch({ args: [appDir], cwd: appDir, env: { ...process.env, MOBPILOT_USER_DATA: userData } });
const page = await app.firstWindow();
page.setDefaultTimeout(30_000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

let n = 0;
const shot = (name) => page.screenshot({ path: join(out, `${String(++n).padStart(2, '0')}-${name}.png`) });
const step = async (name, fn) => {
  const t = Date.now();
  try {
    await fn();
    console.log(`✔ ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    await shot(`FAILED-${name.replace(/\W+/g, '_')}`).catch(() => {});
    console.error(`✖ ${name}\n  ${e.message.split('\n').slice(0, 6).join('\n  ')}`);
    throw e;
  }
};

const nav = (label) => page.getByRole('button', { name: label, exact: true }).first().click();

try {
  await step('first-run guide opens', async () => {
    await page.setViewportSize?.({ width: 1440, height: 900 });
    await page.getByText('Welcome to MobPilot').waitFor();
    await shot('setup-welcome');
  });

  await step('environment doctor lists checks', async () => {
    await page.getByRole('button', { name: 'Get started' }).click();
    await page.getByText('Check your environment').waitFor();
    await page.getByText('Claude Code CLI', { exact: true }).waitFor();
    await page.getByText('Appium + UiAutomator2', { exact: true }).waitFor();
    await shot('setup-environment');
  });

  await step('device step shows the emulator', async () => {
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByText('Connect an Android device').waitFor();
    await page.getByText('Detected devices').waitFor();
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.getByText('Refreshing…').waitFor();
    await page.getByText('ready', { exact: true }).first().waitFor();
    await shot('setup-device');
  });

  await step('create an Android project from the guide', async () => {
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByPlaceholder('e.g. Shopper app — release 4.2').fill('Android Settings');
    // Pick from the installed-apps dropdown (system apps are behind the toggle).
    await page.getByText('Select the app under test…').click();
    await page.getByRole('switch', { name: 'Show system apps' }).click();
    await page.getByPlaceholder('Search installed apps or type a package…').fill('com.android.settings');
    await shot('setup-app-picker');
    await page.getByRole('button', { name: /com\.android\.settings$/ }).first().click();
    await page.getByRole('button', { name: 'Create & open Studio' }).click();
    await page.getByRole('tab', { name: 'Agent' }).waitFor();
  });

  await step('studio mirrors the device', async () => {
    await page.getByAltText('Device screen').waitFor({ timeout: 45_000 });
    await page.getByRole('button', { name: 'Launch app' }).click();
    await page.waitForTimeout(2500);
    await page.getByText('Start testing with the agent').waitFor();
    await shot('studio-android-new-session');
  });

  await step('kickoff asks for documents when none exist', async () => {
    await page.getByText('Do you have project documents?').waitFor();
    await page.getByRole('button', { name: 'Continue without documents' }).click();
    await page.getByRole('button', { name: 'Start session' }).waitFor();
  });

  await step('inspector ranks locators', async () => {
    await page.getByRole('tab', { name: 'Inspector' }).click();
    await page.getByRole('button', { name: 'Capture screen' }).click();
    const node = page.locator('.font-mono .text-accent').first();
    await node.waitFor({ timeout: 45_000 });
    await node.click();
    await page.getByText('Ranked locators').waitFor();
    await page.getByText(/unique|matches/).first().waitFor();
    await shot('studio-inspector');
  });

  await step('logcat streams', async () => {
    await page.getByRole('tab', { name: 'Logcat' }).click();
    await page.locator('.font-mono .text-fg-2').first().waitFor({ timeout: 20_000 });
    await shot('studio-logcat');
  });

  await step('manual test case', async () => {
    await nav('Test cases');
    await page.getByRole('button', { name: 'Add case' }).first().click();
    await page.getByRole('dialog').getByRole('textbox').first().fill('Verify the Settings home screen opens');
    await page.getByPlaceholder('Tap **Sign in**').fill('Launch the Settings app');
    await page.getByPlaceholder('Error "Invalid email or password" is shown under the form').fill('The Settings list with a search bar is displayed');
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await page.getByText('TC_GEN_001').waitFor();
    await shot('testcases');
  });

  await step('Appium script runs on the device from the UI', async () => {
    await nav('Scripts');
    await page.getByRole('button', { name: 'Start from a template' }).click();
    await page.getByPlaceholder('Login').fill('Settings home');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.locator('.monaco-editor').waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await page.getByText('Run output').waitFor();
    await page.getByText(/1\/1 passed/).waitFor({ timeout: 240_000 });
    await shot('scripts-appium-run');
  });

  await step('run history, test case synced to passed', async () => {
    await page.getByRole('button', { name: 'Open run' }).click();
    await page.getByRole('button', { name: 'HTML report' }).waitFor();
    await shot('runs');
    await nav('Test cases');
    await page.locator('tr', { hasText: 'TC_GEN_001' }).getByText('passed').waitFor();
  });

  if (withAgent) {
    await step('agent asks a question and continues after the answer', async () => {
      await nav('Studio');
      await page.getByRole('tab', { name: 'Agent' }).click();
      const newBtn = page.getByRole('button', { name: 'New session' });
      if (await newBtn.isVisible()) await newBtn.click();
      await page.getByText('Ask the agent').click();
      await page.getByPlaceholder(/Reproduce the crash/).fill(
        'Smoke test of the MobPilot tools. Do exactly this and nothing else: 1) call mcp__mobpilot__get_context; ' +
        '2) call mcp__mobpilot__ask_user with question "Which screen should I check?" and options "Wi-Fi" and "Battery"; ' +
        '3) reply with one sentence naming the option I chose. Do not save test cases, scripts or bugs.');
      await page.getByRole('button', { name: 'Start session' }).click();
      await page.getByText('Which screen should I check?').waitFor({ timeout: 180_000 });
      await shot('agent-question');
      await page.getByRole('button', { name: 'Battery' }).click();
      await page.getByText('Answered').waitFor();
      await page.getByText('Turn complete').last().waitFor({ timeout: 180_000 });
      await page.locator('.prose-mp', { hasText: /Battery/ }).last().waitFor();
      await shot('agent-answered');
    });
  }

  await step('web project: live browser + Playwright run', async () => {
    await nav('Projects');
    await page.getByRole('button', { name: 'New project' }).first().click();
    await page.getByPlaceholder('e.g. Shopper app — release 4.2').fill('Acme Shop');
    await page.getByText('Website / web app').click();
    await page.getByPlaceholder('https://staging.example.com').fill(siteUrl);
    await page.getByRole('button', { name: 'Create project' }).click();
    await page.getByRole('button', { name: 'Close' }).last().click();
    await page.getByText('Acme Shop').first().click();
    await page.getByAltText('Browser').waitFor({ timeout: 60_000 });
    await page.getByRole('tab', { name: 'Inspector' }).click();
    await page.getByText(/button "Sign in"/).waitFor();
    await shot('studio-web-inspector');
    await nav('Scripts');
    await page.getByRole('button', { name: 'Start from a template' }).click();
    await page.getByPlaceholder('Login').fill('Home');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.locator('.monaco-editor').waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await page.getByText(/1\/1 passed/).waitFor({ timeout: 180_000 });
    await shot('scripts-playwright-run');
  });

  await step('devices and settings', async () => {
    await nav('Devices');
    await page.getByText('emulator-5554').first().waitFor();
    await shot('devices');
    await nav('Settings');
    await page.getByText('Android SDK location').waitFor();
    await shot('settings');
    await page.getByRole('button', { name: 'Integrations' }).click();
    await page.getByText('Jira Cloud').waitFor();
    await page.keyboard.press('Control+k');
    await page.getByRole('dialog', { name: 'Search and jump' }).waitFor();
    await shot('command-palette');
    await page.keyboard.press('Escape');
  });

  const real = errors.filter((e) => !/ResizeObserver|Download the React DevTools/.test(e));
  if (real.length) { console.error('Renderer errors:\n  ' + real.join('\n  ')); process.exitCode = 1; }
  else console.log(`\nAll steps passed · screenshots in ${out}`);
} catch {
  process.exitCode = 1;
} finally {
  await app.close().catch(() => {});
  site.close();
}
