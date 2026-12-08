import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdbClient, DeviceEngine, IosEngine } from '@mobpilot/core-engine';
import { fakeIpa, riskyApk } from '@mobpilot/build-audit/src/testing';
import { createServer, type MobPilotServer } from './server';

const TOKEN = 'test-token';
const H = { 'x-mobpilot-token': TOKEN };
const UDID = '00008110-001A2C3E0E12801E';
const PASSWORD = 'Hunter2-cert-pass';

class FakeProc extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  kill(): boolean { this.exitCode = 0; this.emit('exit', 0); return true; }
}

const profile = (devices = [UDID]): string => '0\x82 <?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>'
  + '<key>Name</key><string>QA development</string><key>TeamName</key><string>Webmob QA</string>'
  + '<key>TeamIdentifier</key><array><string>ABCDE12345</string></array><key>ExpirationDate</key><date>2030-01-01T00:00:00Z</date>'
  + `<key>ProvisionedDevices</key><array>${devices.map((d) => `<string>${d}</string>`).join('')}<string>00008030-001A35E80C42802E</string></array>`
  + '<key>Entitlements</key><dict><key>application-identifier</key><string>ABCDE12345.com.webmob.*</string><key>get-task-allow</key><true/></dict>'
  + '</dict></plist>';

let dir: string;
let srv: MobPilotServer;
let picked: Set<string>;
let goIos: { args: string[]; env?: Record<string, string> }[];
let installError: string | undefined;
let alertOpen: boolean;
let answered: { path: string; body: unknown }[];

function iphone(): IosEngine {
  const run = async (args: string[], opts?: { env?: Record<string, string> }): Promise<string> => {
    goIos.push({ args, env: opts?.env });
    if (args[0] === 'list') return JSON.stringify({ deviceList: [{ Udid: UDID }] });
    if (args[0] === 'info') return JSON.stringify({ DeviceName: 'QA iPhone', ProductType: 'iPhone15,4', ProductVersion: '16.7' });
    if (args[0] === 'ui' && installError) throw new Error(installError);
    return '';
  };
  const json = (value: unknown, status = 200): Response => new Response(JSON.stringify({ value, sessionId: 'S1' }), { status });
  const http = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const path = `${u.pathname}${u.search}`;
    if (init?.method === 'POST' && path.includes('/alert/')) answered.push({ path, body: init.body ? JSON.parse(String(init.body)) as unknown : undefined });
    if (path === '/status') return json({ ready: true });
    if (path === '/session') return json({ sessionId: 'S1' });
    if (path === '/session/S1/window/size') return json({ width: 390, height: 844 });
    if (path === '/session/S1/wda/screen') return json({ scale: 3 });
    if (path === '/session/S1/alert/text') return alertOpen ? json('Allow “Farm” to use your location?') : json({ error: 'no such alert', message: 'No alert is open' }, 404);
    if (path === '/session/S1/wda/alert/buttons') return json(['Allow Once', 'Allow While Using App', 'Don’t Allow']);
    return json(null);
  }) as typeof fetch;
  return new IosEngine({ run, spawn: () => new FakeProc() as unknown as ChildProcess, wdaHttp: () => http, startTimeoutMs: 300 });
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-ios-api-'));
  picked = new Set();
  goIos = [];
  installError = undefined;
  alertOpen = false;
  answered = [];
  const engine = new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n')), undefined, iphone());
  srv = await createServer({
    workspaceRoot: join(dir, 'ws'), token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0', engine, watchIntervalMs: 60_000,
    runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    isUserChosenPath: (p) => picked.has(p),
  });
});
afterEach(async () => {
  await srv.app.close();
  await rm(dir, { recursive: true, force: true });
});

async function pick(name: string, content: string): Promise<string> {
  const p = join(dir, name);
  await writeFile(p, content, 'latin1');
  picked.add(p);
  return p;
}

const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload === undefined ? {} : { payload: payload as object }) });

describe('iPhone set-up API', () => {
  it('previews a picked profile without listing the team’s other devices', async () => {
    const path = await pick('dev.mobileprovision', profile());
    const r = await call('POST', '/ios/profile', { path, udid: UDID });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      profile: { name: 'QA development', teamName: 'Webmob QA', teamId: 'ABCDE12345', appId: 'com.webmob.*', expires: '2030-01-01T00:00:00.000Z', development: true, deviceCount: 2, allDevices: false },
      bundleId: 'com.webmob.WebDriverAgentRunner.xctrunner',
      includesDevice: true,
      problem: null,
    });
    expect(r.body).not.toContain('00008030-001A35E80C42802E');
    const other = await call('POST', '/ios/profile', { path: await pick('other.mobileprovision', profile(['00008101-000A1B2C3D4E5F60'])), udid: UDID });
    expect(other.json()).toMatchObject({ includesDevice: false, problem: expect.stringMatching(/does not include this iPhone/) });
  });

  it('accepts signing files only from the file picker, never from the workspace', async () => {
    const ws = join(dir, 'ws', 'dev.mobileprovision');
    await mkdir(join(dir, 'ws'), { recursive: true });
    await writeFile(ws, profile(), 'latin1');
    expect((await call('POST', '/ios/profile', { path: ws })).statusCode).toBe(403);
    expect((await call('POST', '/ios/profile', { path: join(dir, 'nowhere.mobileprovision') })).statusCode).toBe(403);
    expect((await call('POST', '/ios/profile', { path: await pick('dev.p12', 'x') })).statusCode).toBe(400);
    const notProfile = await call('POST', '/ios/profile', { path: await pick('fake.mobileprovision', 'just text') });
    expect(notProfile.statusCode).toBe(400);
    expect(notProfile.json().error).toMatch(/not a provisioning profile/);
    const install = await call('POST', '/ios/wda/install', { udid: UDID, p12Path: join(dir, 'ws', 'dev.p12'), profilePath: await pick('dev.mobileprovision', profile()) });
    expect(install.statusCode).toBe(403);
    expect(goIos.some((c) => c.args[0] === 'ui')).toBe(false);
  });

  it('installs WebDriverAgent, saves its bundle ID, and never stores the password', async () => {
    const p12Path = await pick('dev.p12', 'certificate');
    const profilePath = await pick('dev.mobileprovision', profile());
    const r = await call('POST', '/ios/wda/install', { udid: UDID, p12Path, profilePath, password: PASSWORD });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ bundleId: 'com.webmob.WebDriverAgentRunner.xctrunner', profile: { name: 'QA development' } });
    // go-ios reads the certificate password only from --p12password (it ignores P12_PASSWORD when signing).
    const ui = goIos.find((c) => c.args[0] === 'ui')!;
    expect(ui.args.at(-1)).toBe(`--p12password=${PASSWORD}`);
    expect((await call('GET', '/settings')).json().wdaBundleId).toBe('com.webmob.WebDriverAgentRunner.xctrunner');
    expect(JSON.stringify((await call('GET', '/settings')).json())).not.toContain(PASSWORD);
  });

  it('never sends the password back when the install fails', async () => {
    installError = `failed to sign with ${PASSWORD}: no identity`;
    const r = await call('POST', '/ios/wda/install', { udid: UDID, p12Path: await pick('dev.p12', 'c'), profilePath: await pick('dev.mobileprovision', profile()), password: PASSWORD });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toMatch(/WebDriverAgent was not installed/);
    expect(r.body).not.toContain(PASSWORD);
    installError = 'failed to decode P12: pkcs12: decryption password incorrect';
    const wrong = await call('POST', '/ios/wda/install', { udid: UDID, p12Path: await pick('dev.p12', 'c'), profilePath: await pick('dev.mobileprovision', profile()), password: PASSWORD });
    expect(wrong.json().error).toMatch(/^The certificate password is wrong\./);
    expect(wrong.body).not.toContain(PASSWORD);
  });

  it('rejects ids that are not iPhones and unknown fields', async () => {
    const files = { p12Path: await pick('dev.p12', 'c'), profilePath: await pick('dev.mobileprovision', profile()) };
    expect((await call('POST', '/ios/wda/install', { udid: '--udid=x', ...files })).statusCode).toBe(400);
    expect((await call('POST', '/ios/wda/install', { udid: UDID, ...files, extra: 1 })).statusCode).toBe(400);
  });
});

describe('iPhone pop-ups API', () => {
  it('reads the open pop-up and answers it with one of its own buttons', async () => {
    expect((await call('GET', `/devices/${UDID}/alert`)).json()).toEqual({ alert: null });
    expect((await call('POST', `/devices/${UDID}/alert`, { accept: true })).statusCode).toBe(404);
    alertOpen = true;
    expect((await call('GET', `/devices/${UDID}/alert`)).json()).toEqual({ alert: { text: 'Allow “Farm” to use your location?', buttons: ['Allow Once', 'Allow While Using App', 'Don’t Allow'] } });
    const bad = await call('POST', `/devices/${UDID}/alert`, { accept: true, button: 'Always' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/no .Always. button/);
    const ok = await call('POST', `/devices/${UDID}/alert`, { accept: true, button: 'Allow Once' });
    expect(ok.statusCode).toBe(200);
    expect(answered).toEqual([{ path: '/session/S1/alert/accept', body: { name: 'Allow Once' } }]);
  });
});

describe('iPhone limits and wording', () => {
  const iosProject = { name: 'Farm', platform: 'android', iosBundleId: 'com.farm.ios', module: 'login' };

  it('writes the bug environment line for an iPhone: model, iOS version and the iOS bundle ID', async () => {
    const project = (await call('POST', '/projects', { ...iosProject, appPackage: 'com.farm' })).json();
    const r = await call('POST', `/projects/${project.id}/bugs`, { title: 'Crash on login', severity: 'High', deviceId: UDID, steps: ['Open the app'], expected: 'Login screen', actual: 'Crash' });
    expect(r.statusCode).toBe(200);
    expect(r.json().environment).toBe('Apple iPhone 15 · iOS 16.7 · com.farm.ios · Dev');
  });

  it('refuses screen recording and Appium script runs on an iPhone, with what to do instead', async () => {
    const project = (await call('POST', '/projects', iosProject)).json();
    const rec = await call('POST', `/devices/${UDID}/recording`, { projectId: project.id });
    expect(rec.statusCode).toBe(400);
    expect(rec.json().error).toMatch(/Screen Recording/);
    const script = (await call('POST', `/projects/${project.id}/scripts`, { name: 'login', framework: 'appium-wdio', files: { 'specs/login.e2e.ts': 'x' }, entry: 'specs/login.e2e.ts' })).json();
    const run = await call('POST', `/projects/${project.id}/scripts/${script.id}/run`, { deviceId: UDID });
    expect(run.statusCode).toBe(400);
    expect(run.json().error).toMatch(/on an iPhone, Appium needs a Mac/);
  });

  it('leaves Appium scripts out of a regression pass on an iPhone, but not on Android', async () => {
    const { sessionReach, frameworkReachable } = await import('./services/passes');
    const project = { platform: 'android', appPackage: 'com.farm', iosBundleId: 'com.farm.ios' } as never;
    expect(frameworkReachable('appium-wdio', sessionReach(project, { deviceId: UDID }))).toBe(false);
    expect(sessionReach(project, { deviceId: UDID }).app).toBe(true); // the agent still runs the cases
    expect(frameworkReachable('appium-wdio', sessionReach(project, { deviceId: 'emulator-5554' }))).toBe(true);
  });
});

describe('iPhone build audit', () => {
  const project = async () => (await call('POST', '/projects', { name: 'Shop', platform: 'android', appPackage: 'com.acme.shop', iosBundleId: 'com.acme.shop', module: 'login' })).json();
  const waitJob = async (base: string) => {
    for (let i = 0; i < 200; i++) {
      const j = (await call('GET', `${base}/job`)).json();
      if (!j.running) return j;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('audit did not finish');
  };
  const ipaFile = async () => {
    const ipa = join(dir, 'Shop.ipa');
    await writeFile(ipa, fakeIpa({ info: { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } } }));
    return ipa;
  };

  it("audits an .ipa chosen in the file picker, and gives the agent the audit for its device's platform", async () => {
    const p = await project();
    const base = `/projects/${p.id}/audits`;
    const ipa = await ipaFile();
    expect((await call('POST', base, { path: ipa })).statusCode).toBe(403); // not picked, outside the workspace
    picked.add(ipa);
    expect((await call('POST', base, { path: ipa })).statusCode).toBe(202);
    const job = await waitJob(base);
    expect(job.error).toBeUndefined();
    expect((await call('GET', base)).json()[0]).toMatchObject({ platform: 'ios', app: { packageName: 'com.acme.shop', versionName: '1.2.0', build: '42', minimumOS: '16.0' } });
    expect((await call('GET', `${base}/${job.auditId}/report.md`)).body).toContain('| Bundle ID | com.acme.shop |');

    const onIphone = (await call('GET', `/mcp/audit?projectId=${p.id}&deviceId=${UDID}`)).json();
    expect(onIphone.text).toMatch(/iOS 16\.0\+/);
    expect(onIphone.note).toBeUndefined();
    expect((await call('GET', `/mcp/context?projectId=${p.id}&deviceId=${UDID}`)).json().buildAudit).toMatchObject({ auditId: job.auditId, platform: 'ios' });
    // On an Android device the iOS audit says nothing about the build under test.
    expect((await call('GET', `/mcp/context?projectId=${p.id}&deviceId=emulator-5554`)).json().buildAudit).toMatch(/none yet/);

    // Asked to re-audit on the iPhone, the agent gets the latest iOS audit and why it can't refresh it.
    const refresh = (await call('GET', `/mcp/audit?projectId=${p.id}&deviceId=${UDID}&refresh=1`)).json();
    expect(refresh.note).toMatch(/can't re-audit the installed build/);
    expect(refresh.text).toMatch(/iOS 16\.0\+/);
  });

  it('on an iPhone, asks for the .ipa instead of trying to copy the app off the phone', async () => {
    const p = await project();
    const r = (await call('GET', `/mcp/audit?projectId=${p.id}&deviceId=${UDID}`)).json();
    expect(r.text).toBeUndefined();
    expect(r.note).toMatch(/can't copy an app off an iPhone.*choose the build's \.ipa file in the Build audit screen/s);
    const base = `/projects/${p.id}/audits`;
    await call('POST', base, { deviceId: UDID });
    expect((await waitJob(base)).error).toMatch(/can't copy an app off an iPhone/);
    expect(goIos.filter((c) => c.args[0] !== 'list' && c.args[0] !== 'info')).toEqual([]);

    const iosOnly = (await call('POST', '/projects', { name: 'Farm', platform: 'android', iosBundleId: 'com.farm.ios', module: 'login' })).json();
    await call('POST', `/projects/${iosOnly.id}/audits`, {});
    expect((await waitJob(`/projects/${iosOnly.id}/audits`)).error).toMatch(/Choose the build's \.ipa file/);
  });

  it('keeps decisions on the iOS build when an Android build of the same app was audited in between', async () => {
    const p = await project();
    const base = `/projects/${p.id}/audits`;
    const ipa = await ipaFile();
    const apk = join(dir, 'Shop.apk');
    await writeFile(apk, riskyApk());
    picked.add(ipa);
    picked.add(apk);
    await call('POST', base, { path: ipa });
    const first = await waitJob(base);
    const fid = 'ios.ats.arbitrary-loads';
    const put = await srv.app.inject({ method: 'PUT', url: `/api/v1${base}/${first.auditId}/findings/${fid}`, headers: H, payload: { status: 'accepted', note: 'Legacy CDN' } });
    expect(put.statusCode).toBe(200);
    await call('POST', base, { apkPath: apk }); // the older field name still works
    expect((await waitJob(base)).error).toBeUndefined();
    await call('POST', base, { path: ipa });
    const third = await waitJob(base);
    const audit = (await call('GET', `${base}/${third.auditId}`)).json();
    expect(audit.findings.find((f: { id: string }) => f.id === fid)).toMatchObject({ status: 'accepted', note: 'Legacy CDN' });
  });
});
