// MobPilot WebdriverIO harness.
//
// Runs a generated Appium spec (WebdriverIO + TypeScript, mocha-style
// describe/it, Page Objects) WITHOUT the full wdio testrunner, so it works
// under Electron's bundled Node with no system Node install. The spec sees the
// same globals the wdio testrunner provides (driver, browser, $, $$, expect),
// so an exported project runs the identical files under `npx wdio`.
//
// Usage: wdio-run.mjs <config.json>
//   config: { workDir, entry, outDir, appiumUrl, capabilities, testTimeoutMs }
// Writes <outDir>/results.json and <outDir>/*.png; streams progress lines to stdout.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { remote } from 'webdriverio';
import { expect as wdioExpect } from 'expect-webdriverio';

const cfg = JSON.parse(await readFile(process.argv[2], 'utf8'));
const outDir = resolve(cfg.outDir);
await mkdir(outDir, { recursive: true });

const log = (msg) => process.stdout.write(`${msg}\n`);

// ─── Bundle the spec + page objects into one ESM file ──────────────────────
const bundlePath = join(outDir, 'spec.bundle.mjs');
try {
  await esbuild.build({
    entryPoints: [join(cfg.workDir, cfg.entry)],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    outfile: bundlePath,
    sourcemap: 'inline',
    logLevel: 'silent',
    // The spec relies on globals; anything else it imports must be a real package.
    external: ['webdriverio', 'expect-webdriverio', '@wdio/globals', 'node:*'],
  });
} catch (err) {
  const message = (err.errors ?? []).map((e) => `${e.location?.file ?? ''}:${e.location?.line ?? ''} ${e.text}`).join('\n') || String(err);
  await writeFile(join(outDir, 'results.json'), JSON.stringify({ status: 'error', error: `Compile error:\n${message}`, tests: [] }));
  log(`✖ compile error\n${message}`);
  process.exit(2);
}

// ─── Minimal mocha-compatible BDD registry ──────────────────────────────────
function makeSuite(title, parent, skip = false) {
  return { title, parent, skip, tests: [], suites: [], before: [], after: [], beforeEach: [], afterEach: [] };
}
const rootSuite = makeSuite('', null);
let current = rootSuite;

function describe(title, fn) {
  const s = makeSuite(title, current, current.skip);
  current.suites.push(s);
  const prev = current;
  current = s;
  try { fn.call({ timeout() {}, retries() {} }); } finally { current = prev; }
}
describe.skip = (title, fn) => { describe(title, fn); current.suites.at(-1).skip = true; };
describe.only = describe;
function it(title, fn) { current.tests.push({ title, fn, skip: current.skip || !fn }); }
it.skip = (title, fn) => current.tests.push({ title, fn, skip: true });
it.only = it;
const hook = (name) => (fn) => current[name].push(fn);

Object.assign(globalThis, {
  describe, context: describe, it, specify: it, xit: it.skip, xdescribe: describe.skip,
  before: hook('before'), after: hook('after'),
  beforeEach: hook('beforeEach'), afterEach: hook('afterEach'),
});

// ─── Session ────────────────────────────────────────────────────────────────
const url = new URL(cfg.appiumUrl);
log(`▶ starting Appium session on ${cfg.capabilities['appium:udid'] ?? 'device'}`);
let driver;
try {
  driver = await remote({
    hostname: url.hostname,
    port: Number(url.port),
    path: url.pathname === '' ? '/' : url.pathname,
    logLevel: 'error',
    connectionRetryTimeout: 240_000,
    connectionRetryCount: 1,
    capabilities: cfg.capabilities,
  });
} catch (err) {
  const message = String(err?.message ?? err);
  await writeFile(join(outDir, 'results.json'), JSON.stringify({ status: 'error', error: `Could not start Appium session: ${message}`, tests: [] }));
  log(`✖ session error: ${message}`);
  process.exit(3);
}

Object.assign(globalThis, {
  driver,
  browser: driver,
  $: (sel) => driver.$(sel),
  $$: (sel) => driver.$$(sel),
  expect: wdioExpect,
});

try {
  await import(pathToFileURL(bundlePath).href);
} catch (err) {
  await driver.deleteSession().catch(() => {});
  const message = String(err?.stack ?? err);
  await writeFile(join(outDir, 'results.json'), JSON.stringify({ status: 'error', error: `Spec failed to load: ${message}`, tests: [] }));
  log(`✖ load error: ${message}`);
  process.exit(4);
}

// ─── Execute ────────────────────────────────────────────────────────────────
const results = [];
const timeoutMs = cfg.testTimeoutMs ?? 120_000;
let shot = 0;

function withTimeout(promise, ms, label) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${label} timed out after ${ms} ms`)), ms); }),
  ]);
}

async function screenshot(name) {
  try {
    const b64 = await driver.takeScreenshot();
    const file = `${String(++shot).padStart(3, '0')}-${name.replace(/[^\w-]+/g, '_').slice(0, 60)}.png`;
    await writeFile(join(outDir, file), Buffer.from(b64, 'base64'));
    return file;
  } catch {
    return undefined;
  }
}

const chain = (s) => { const out = []; for (let c = s; c; c = c.parent) out.unshift(c); return out; };
const fullTitle = (s, t) => [...chain(s).map((x) => x.title).filter(Boolean), t].join(' › ');

async function runSuite(s) {
  if (s.skip) {
    const mark = (x) => { x.tests.forEach((t) => results.push({ title: fullTitle(x, t.title), status: 'skipped', durationMs: 0 })); x.suites.forEach(mark); };
    mark(s);
    return;
  }
  let hookError;
  for (const h of s.before) {
    try { await withTimeout(Promise.resolve(h()), timeoutMs, 'before hook'); } catch (e) { hookError = e; break; }
  }
  for (const t of s.tests) {
    const title = fullTitle(s, t.title);
    if (t.skip) { results.push({ title, status: 'skipped', durationMs: 0 }); log(`- ${title}`); continue; }
    if (hookError) {
      results.push({ title, status: 'failed', durationMs: 0, error: `before hook failed: ${hookError.message}` });
      log(`✖ ${title}`);
      continue;
    }
    const started = Date.now();
    let error;
    try {
      for (const c of chain(s)) for (const h of c.beforeEach) await withTimeout(Promise.resolve(h()), timeoutMs, 'beforeEach hook');
      await withTimeout(Promise.resolve(t.fn.call({ timeout() {}, retries() {} })), timeoutMs, `"${t.title}"`);
    } catch (e) {
      error = e;
    }
    try {
      for (const c of chain(s).reverse()) for (const h of c.afterEach) await withTimeout(Promise.resolve(h()), timeoutMs, 'afterEach hook');
    } catch (e) {
      error ??= e;
    }
    const file = await screenshot(title);
    const entry = { title, status: error ? 'failed' : 'passed', durationMs: Date.now() - started, screenshot: file };
    if (error) entry.error = String(error.message ?? error).slice(0, 4000);
    results.push(entry);
    log(`${error ? '✖' : '✔'} ${title} (${entry.durationMs} ms)${error ? `\n    ${entry.error.split('\n')[0]}` : ''}`);
  }
  for (const child of s.suites) await runSuite(child);
  for (const h of s.after) {
    try { await withTimeout(Promise.resolve(h()), timeoutMs, 'after hook'); } catch (e) { log(`! after hook failed: ${e.message}`); }
  }
}

let fatal;
try {
  await runSuite(rootSuite);
} catch (e) {
  fatal = e;
} finally {
  await driver.deleteSession().catch(() => {});
}

const failed = results.filter((r) => r.status === 'failed').length;
const status = fatal ? 'error' : results.length === 0 ? 'error' : failed > 0 ? 'failed' : 'passed';
await writeFile(join(outDir, 'results.json'), JSON.stringify({
  status,
  error: fatal ? String(fatal.stack ?? fatal) : results.length === 0 ? 'The spec registered no tests (missing describe/it?).' : undefined,
  tests: results,
}, null, 2));
log(`${status === 'passed' ? '✔' : '✖'} ${results.length - failed}/${results.length} passed`);
process.exit(status === 'passed' ? 0 : 1);
