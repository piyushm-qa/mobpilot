import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { AdbClient } from '../adb/client';
import { fakeRunner, argsInclude } from '../adb/test-utils';
import { DeviceEngine } from '../device-engine';
import { findMatches, rankLocators, walk } from '../locators';
import { BadRequestError } from '../validate';
import { friendly, goIosErrorText } from './goios';
import { IosEngine, modelName, wdaInstallError } from './ios-engine';
import { parseXmlPlist } from './profile';
import { parseIosSource } from './source';
import { parseSyslogLine } from './syslog';

const UDID = '00008110-001A2C3E0E12801E';

const SOURCE = `<?xml version="1.0" encoding="UTF-8"?>
<XCUIElementTypeApplication type="XCUIElementTypeApplication" name="Farm" label="Farm" enabled="true" visible="true" accessible="false" x="0" y="0" width="390" height="844" index="0">
  <XCUIElementTypeWindow type="XCUIElementTypeWindow" enabled="true" visible="true" accessible="false" x="0" y="0" width="390" height="844" index="0">
    <XCUIElementTypeStaticText type="XCUIElementTypeStaticText" value="Welcome back" name="Welcome back" label="Welcome back" enabled="true" visible="true" accessible="true" x="16" y="100" width="200" height="30" index="0"/>
    <XCUIElementTypeTextField type="XCUIElementTypeTextField" value="Email" name="email" label="Email address" enabled="true" visible="true" accessible="true" x="16" y="200" width="358" height="44" index="1"/>
    <XCUIElementTypeSecureTextField type="XCUIElementTypeSecureTextField" name="password" label="Password" enabled="true" visible="true" accessible="true" x="16" y="260" width="358" height="44" index="2"/>
    <XCUIElementTypeButton type="XCUIElementTypeButton" name="Log in" label="Log in" enabled="true" visible="true" accessible="true" x="16" y="700" width="358" height="50" index="3"/>
    <XCUIElementTypeSwitch type="XCUIElementTypeSwitch" value="1" name="remember" label="Remember me" enabled="true" visible="true" accessible="true" x="300" y="320" width="51" height="31" index="4"/>
    <XCUIElementTypeButton type="XCUIElementTypeButton" name="Hidden" label="Hidden" enabled="true" visible="false" accessible="true" x="16" y="2000" width="100" height="50" index="5"/>
  </XCUIElementTypeWindow>
</XCUIElementTypeApplication>`;

describe('iOS page source', () => {
  const root = parseIosSource(SOURCE, 3);
  const all: { cls: string; path: string }[] = [];
  walk(root, (n, path) => all.push({ cls: n.className, path }));
  const byLabel = (label: string) => {
    let found: ReturnType<typeof parseIosSource> | undefined;
    walk(root, (n) => { if (n.contentDesc === label) found = n; });
    return found!;
  };

  it('keeps document order and drops off-screen elements', () => {
    expect(all.map((a) => a.cls.replace('XCUIElementType', ''))).toEqual(['Application', 'Window', 'StaticText', 'TextField', 'SecureTextField', 'Button', 'Switch']);
  });

  it('maps attributes and scales points to screenshot pixels', () => {
    const field = byLabel('Email address');
    expect(field).toMatchObject({ resourceId: 'email', text: 'Email', clickable: true, bounds: { x: 48, y: 600, width: 1074, height: 132 } });
    expect(byLabel('Password').password).toBe(true);
    expect(byLabel('Remember me')).toMatchObject({ checkable: true, checked: true });
    // A name that only repeats the label is not an identifier.
    expect(byLabel('Log in').resourceId).toBe('');
    expect(byLabel('Welcome back')).toMatchObject({ text: 'Welcome back', clickable: false });
  });

  it('ranks iOS locators: identifier first, then predicate, class chain and XPath', () => {
    const email = byLabel('Email address');
    const ranked = rankLocators(root, email);
    expect(ranked[0]).toMatchObject({ strategy: 'accessibility id', value: 'email', matches: 1, wdio: '~email' });
    expect(ranked.map((r) => r.strategy)).toEqual(['accessibility id', '-ios predicate string', '-ios predicate string', '-ios class chain', 'xpath']);
    for (const r of ranked) expect(r.matches).toBe(1);
    // No identifier: WebDriverAgent's name is the label.
    expect(rankLocators(root, byLabel('Log in'))[0]).toMatchObject({ wdio: '~Log in', matches: 1 });
  });

  it('matches the predicate and class-chain forms agents write', () => {
    expect(findMatches(root, '-ios predicate string', "label == 'Log in' AND type == 'XCUIElementTypeButton'")).toHaveLength(1);
    expect(findMatches(root, '-ios predicate string', 'label CONTAINS[c] "email"')).toHaveLength(1);
    expect(findMatches(root, '-ios predicate string', 'label BEGINSWITH "Pass"')).toHaveLength(1);
    expect(findMatches(root, '-ios class chain', '**/XCUIElementTypeButton[`label == "Log in"`]')).toHaveLength(1);
    expect(findMatches(root, 'xpath', '//XCUIElementTypeTextField[@name="email"]')).toHaveLength(1);
    expect(findMatches(root, 'accessibility id', 'Remember me')).toHaveLength(0);
    expect(findMatches(root, 'accessibility id', 'remember')).toHaveLength(1);
    expect(findMatches(root, '-ios predicate string', 'nonsense ~~ 1')).toBeNull();
  });
});

describe('go-ios output', () => {
  it('reads the last error go-ios logged and says it plainly', () => {
    const stderr = [
      '{"level":"WARN","msg":"go-ios agent is not running"}',
      '{"level":"ERROR","msg":"failed getting device list","err":"dial tcp 127.0.0.1:27015: connectex: refused"}',
    ].join('\n');
    expect(goIosErrorText(stderr)).toMatch(/Apple Devices app/);
    expect(friendly('could not connect to lockdown')).toMatch(/Trust/);
  });

  it('parses syslog lines in both shapes', () => {
    expect(parseSyslogLine('Dec  8 13:27:19 iPhone SpringBoard(FrontBoard)[56] <Error>: Scene failed')).toEqual({
      timestamp: 'Dec  8 13:27:19', pid: 56, tid: 0, level: 'E', tag: 'SpringBoard(FrontBoard)', message: 'Scene failed',
    });
    expect(parseSyslogLine('{"process":"Farm","pid":12,"level":"Fault","message":"crash"}')).toMatchObject({ tag: 'Farm', level: 'F', message: 'crash' });
    expect(parseSyslogLine('garbage')).toBeNull();
  });

  it('names iPhones by model', () => {
    expect(modelName('iPhone15,4')).toBe('iPhone 15');
    expect(modelName('iPhone12,1')).toBe('iPhone 11');
    expect(modelName('iPhone18,4')).toBe('iPhone Air');
    expect(modelName('iPhone19,3')).toBe('iPhone 18 Pro Max');
    expect(modelName('iPhone19,7')).toBe('iPhone 18 Pro Max');
    expect(modelName('iPhone99,1')).toBe('iPhone (iPhone99,1)');
  });
});

// ─── Engine with a fake go-ios and a fake WebDriverAgent ──────────────────────

class FakeProc extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  constructor(readonly args: string[]) { super(); }
  kill(): boolean { if (this.exitCode === null) { this.exitCode = 0; this.emit('exit', 0); } return true; }
  exit(code: number, stderr = ''): void { if (stderr) this.stderr.write(stderr); setTimeout(() => { this.exitCode = code; this.emit('exit', code); }, 5); }
}

interface Rig { engine: IosEngine; spawned: FakeProc[]; posts: { path: string; body: unknown }[]; runs: string[][] }

function rig(opts: { version?: string; ready?: boolean; wdaBundleId?: string; trusted?: boolean; onSpawn?: (p: FakeProc) => void; loopbackReachable?: boolean; startTimeoutMs?: number } = {}): Rig {
  const spawned: FakeProc[] = [];
  let wdaArgs: string[] = [];
  const posts: { path: string; body: unknown }[] = [];
  const runs: string[][] = [];
  let tunnelUp = false;
  const run = async (args: string[]): Promise<string> => {
    runs.push(args);
    if (args[0] === 'list') return JSON.stringify({ deviceList: [{ Udid: UDID, ProductType: 'iPhone15,4', ProductVersion: opts.version ?? '16.7' }] });
    if (args[0] === 'info') {
      if (opts.trusted === false) throw new Error('could not connect to lockdown');
      return JSON.stringify({ DeviceName: "QA's iPhone", ProductType: 'iPhone15,4', ProductVersion: opts.version ?? '16.7' });
    }
    if (args[0] === 'tunnel' && args[1] === 'ls') return tunnelUp ? JSON.stringify([{ udid: UDID }]) : '[]';
    if (args[0] === 'apps') return args.includes('--system') ? JSON.stringify([{ CFBundleIdentifier: 'com.apple.Preferences', CFBundleDisplayName: 'Settings' }])
      : JSON.stringify([{ CFBundleIdentifier: 'com.farm.app', CFBundleDisplayName: 'Farm', ApplicationType: 'User' }]);
    return '';
  };
  const spawn = (args: string[]): ChildProcess => {
    const p = new FakeProc(args);
    if (args[0] === 'tunnel') tunnelUp = true;
    if (args[0] === 'runwda') wdaArgs = args;
    spawned.push(p);
    opts.onSpawn?.(p);
    return p as unknown as ChildProcess;
  };
  const json = (value: unknown, status = 200): Response => new Response(JSON.stringify({ value, sessionId: 'S1' }), { status });
  const http = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const path = `${u.pathname}${u.search}`;
    // WebDriverAgent bound to the phone's loopback address, on a phone where USB connections can't reach it.
    if (opts.loopbackReachable === false && wdaArgs.includes('--env=USE_IP=127.0.0.1')) return Promise.reject(new Error('Nothing answered on port 8100 of the iPhone.'));
    const body = init?.body ? JSON.parse(String(init.body)) as unknown : undefined;
    if (init?.method === 'POST') posts.push({ path, body });
    if (path === '/status') return opts.ready === false ? Promise.reject(new Error('ECONNREFUSED')) : json({ ready: true });
    if (path === '/session') return json({ sessionId: 'S1' });
    if (path === '/session/S1/window/size') return json({ width: 390, height: 844 });
    if (path === '/session/S1/wda/screen') return json({ scale: 3 });
    if (path === '/screenshot') return json(Buffer.from('PNG!').toString('base64'));
    if (path === '/source?format=xml') return json(SOURCE);
    if (path === '/session/S1/alert/text') return json({ error: 'no such alert', message: 'An attempt was made to operate on a modal dialog when one was not open' }, 404);
    return json(null);
  }) as typeof fetch;
  const engine = new IosEngine({ run, spawn, wdaHttp: () => http, wdaBundleId: () => opts.wdaBundleId, startTimeoutMs: opts.startTimeoutMs ?? 300, loopbackGraceMs: 50 });
  return { engine, spawned, posts, runs };
}

describe('IosEngine', () => {
  it('lists iPhones by model, and an untrusted one as unauthorized', async () => {
    expect(await rig().engine.listDevices()).toEqual([{ id: UDID, name: 'iPhone 15', platform: 'ios', state: 'device', isEmulator: false }]);
    expect((await rig({ trusted: false }).engine.listDevices())[0]!.state).toBe('unauthorized');
  });

  it('starts WebDriverAgent once, on the phone loopback address, with no port forward, and taps in points', async () => {
    const { engine, spawned, posts } = rig();
    await Promise.all([engine.tap(UDID, 300, 600), engine.screenshot(UDID)]);
    expect(spawned.map((p) => p.args)).toEqual([['runwda', `--udid=${UDID}`, '--env=USE_IP=127.0.0.1']]);
    const tap = posts.find((p) => p.path === '/session/S1/actions')!.body as { actions: { actions: { x?: number; y?: number }[] }[] };
    expect(tap.actions[0]!.actions[0]).toMatchObject({ x: 100, y: 200 }); // 300,600 px at 3x
    const detail = await engine.getDevice(UDID);
    expect(detail).toMatchObject({ platform: 'ios', iosVersion: '16.7', manufacturer: 'Apple', screen: { width: 1170, height: 2532 } });
  });

  it('reads the phone details without starting WebDriverAgent unless the screen size is asked for', async () => {
    const { engine, spawned } = rig();
    expect(await engine.getDevice(UDID)).toMatchObject({ platform: 'ios', model: 'iPhone 15', screen: { width: 0, height: 0 } });
    expect(spawned).toHaveLength(0);
    expect((await engine.getDevice(UDID, { screen: true })).screen).toMatchObject({ width: 1170, height: 2532 });
    expect(spawned).toHaveLength(1);
  });

  it('runs a WebDriverAgent signed with its own bundle ID', async () => {
    const { engine, spawned } = rig({ wdaBundleId: 'com.webmob.WebDriverAgentRunner.xctrunner' });
    await engine.screenshot(UDID);
    expect(spawned[0]!.args).toEqual(['runwda', `--udid=${UDID}`, '--bundleid=com.webmob.WebDriverAgentRunner.xctrunner',
      '--testrunnerbundleid=com.webmob.WebDriverAgentRunner.xctrunner', '--xctestconfig=WebDriverAgentRunner.xctest', '--env=USE_IP=127.0.0.1']);
  });

  it('restarts WebDriverAgent on all its addresses when USB cannot reach the loopback one', async () => {
    const { engine, spawned } = rig({ loopbackReachable: false });
    expect(await engine.screenshot(UDID)).toEqual(Buffer.from('PNG!'));
    expect(spawned.map((p) => p.args)).toEqual([['runwda', `--udid=${UDID}`, '--env=USE_IP=127.0.0.1'], ['runwda', `--udid=${UDID}`]]);
    expect(spawned[0]!.exitCode).not.toBeNull(); // the first one was stopped
    // Remembered for the phone: the next start skips the loopback attempt.
    spawned[1]!.kill();
    await engine.screenshot(UDID);
    expect(spawned[2]!.args).toEqual(['runwda', `--udid=${UDID}`]);
  });

  it('gives up on the loopback address soon after WebDriverAgent reports it is up', async () => {
    const { engine, spawned } = rig({
      loopbackReachable: false,
      startTimeoutMs: 10_000, // without the "server is up" line this would wait the full 10 s
      onSpawn: (p) => { if (p.args[0] === 'runwda') setTimeout(() => p.stdout.write('{"msg":"ServerURLHere->http://10.0.0.5:8100<-ServerURLHere"}\n'), 5); },
    });
    const t0 = Date.now();
    await engine.screenshot(UDID);
    expect(spawned).toHaveLength(2);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('opens the userspace tunnel first on iOS 17 and later', async () => {
    const { engine, spawned } = rig({ version: '17.4' });
    await engine.screenshot(UDID);
    expect(spawned[0]!.args).toEqual(['tunnel', 'start', '--userspace']);
  });

  it('explains a missing WebDriverAgent instead of hanging', async () => {
    const { engine } = rig({
      ready: false,
      onSpawn: (p) => { if (p.args[0] === 'runwda') p.exit(1, '{"level":"ERROR","msg":"runwda failed","err":"ApplicationLookup: no app with bundle id com.facebook.WebDriverAgentRunner.xctrunner"}\n'); },
    });
    await expect(engine.screenshot(UDID)).rejects.toThrow(/WebDriverAgent is not installed on this iPhone/);
  });

  it('has no Back button, and says what to do instead', async () => {
    const { engine } = rig();
    await expect(engine.pressKey(UDID, 'BACK')).rejects.toBeInstanceOf(BadRequestError);
    await expect(engine.pressKey(UDID, 'BACK')).rejects.toThrow(/swipe right from the left edge/);
  });

  it('reports no pop-up when WebDriverAgent says there is none', async () => {
    expect(await rig().engine.alert(UDID)).toBeNull();
  });

  it('lists user apps first, then system apps', async () => {
    expect(await rig().engine.listApps(UDID)).toEqual([
      { packageName: 'com.farm.app', name: 'Farm', system: false },
      { packageName: 'com.apple.Preferences', name: 'Settings', system: true },
    ]);
  });

  it('rejects ids and bundle IDs that could read as options', async () => {
    const { engine } = rig();
    await expect(engine.launchApp(UDID, '--path=/etc')).rejects.toBeInstanceOf(BadRequestError);
    await expect(engine.installApp('--udid=x', 'a.ipa')).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe('DeviceEngine with iPhones', () => {
  const adb = (devices: string | Error) => new AdbClient(fakeRunner([
    { match: argsInclude('devices', '-l'), out: typeof devices === 'string' ? devices : '' },
    { match: argsInclude('shell', 'input', 'tap'), out: '' },
  ]));

  it('lists Android and iPhones together, and sends each id to its own engine', async () => {
    const { engine: ios, posts } = rig();
    const e = new DeviceEngine(adb('List of devices attached\nemulator-5554 device model:Pixel\n'), undefined, ios);
    expect((await e.listDevices()).map((d) => `${d.platform}:${d.id}`)).toEqual(['android:emulator-5554', `ios:${UDID}`]);
    await e.tap(UDID, 30, 60);
    expect(posts.some((p) => p.path === '/session/S1/actions')).toBe(true);
    await e.tap('emulator-5554', 1, 2); // through adb: the fake runner answers
    expect(e.isIos(UDID)).toBe(true);
    expect(e.isIos('emulator-5554')).toBe(false);
  });

  it('still lists iPhones when adb is missing', async () => {
    const failing = new AdbClient(async () => { throw new Error('spawn adb ENOENT'); });
    const e = new DeviceEngine(failing, undefined, rig().engine);
    expect((await e.listDevices()).map((d) => d.platform)).toEqual(['ios']);
  });

  it('says plainly what an iPhone cannot do', async () => {
    const e = new DeviceEngine(adb(''), undefined, rig().engine);
    await expect(e.pullPackage(UDID, 'com.farm.app', '.')).rejects.toThrow(/\.ipa/);
    await expect(e.setPermission(UDID, 'com.farm.app', 'camera', true)).rejects.toThrow(/Settings/);
    expect(await e.setShowTouches(UDID, true)).toBe(false);
  });
});

describe('WebDriverAgent install', () => {
  const PASSWORD = 's3cret-Pa55';
  const profile = (o: { devices?: string[]; expires?: string; development?: boolean } = {}): Buffer => Buffer.from(
    '0\x82\x0b\x42 signed data <?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>'
    + '<key>Name</key><string>QA development</string><key>TeamIdentifier</key><array><string>ABCDE12345</string></array>'
    + `<key>ExpirationDate</key><date>${o.expires ?? '2030-01-01T00:00:00Z'}</date>`
    + `<key>ProvisionedDevices</key><array>${(o.devices ?? [UDID]).map((d) => `<string>${d}</string>`).join('')}</array>`
    + '<key>Entitlements</key><dict><key>application-identifier</key><string>ABCDE12345.com.webmob.*</string>'
    + `<key>get-task-allow</key>${o.development === false ? '<false/>' : '<true/>'}</dict></dict></plist> signature`, 'latin1');

  async function setup(failWith?: string, o?: Parameters<typeof profile>[0]) {
    const dir = await mkdtemp(join(tmpdir(), 'mp-wda-'));
    const profilePath = join(dir, 'development.mobileprovision');
    await writeFile(profilePath, profile(o));
    const calls: { args: string[]; env?: Record<string, string> }[] = [];
    const run = async (args: string[], opts?: { env?: Record<string, string> }): Promise<string> => {
      calls.push({ args, env: opts?.env });
      if (args[0] === 'ui' && failWith) throw new Error(failWith);
      return '';
    };
    const engine = new IosEngine({ run, spawn: () => { throw new Error('nothing should start'); } });
    return { engine, calls, files: { p12Path: join(dir, 'development.p12'), profilePath, password: PASSWORD } };
  }

  // go-ios 1.3.2 ignores P12_PASSWORD when signing (checked against the real binary with a dummy .p12):
  // only --p12password reaches it, so the password set in the environment was never used.
  it('gives go-ios the password with --p12password, the only way it reads one, and names the bundle ID', async () => {
    const { engine, calls, files } = await setup();
    expect(await engine.installWda(UDID, files)).toMatchObject({ bundleId: 'com.webmob.WebDriverAgentRunner.xctrunner', profile: { name: 'QA development', teamId: 'ABCDE12345' } });
    const ui = calls.find((c) => c.args[0] === 'ui')!;
    expect(ui.args).toEqual(['ui', 'install', 'wda', `--p12file=${files.p12Path}`, `--profile=${files.profilePath}`, '--bundleid=com.webmob.WebDriverAgentRunner.xctrunner', `--udid=${UDID}`, `--p12password=${PASSWORD}`]);
    expect(ui.env).toBeUndefined();
  });

  it('adds no password flag when the certificate has no password', async () => {
    const { engine, calls, files } = await setup();
    await engine.installWda(UDID, { ...files, password: undefined });
    expect(calls.find((c) => c.args[0] === 'ui')!.args.some((a) => a.startsWith('--p12password'))).toBe(false);
  });

  it('never repeats the password in an error', async () => {
    const wrong = await setup(`failed to load signing identity: failed to decode P12: pkcs12: decryption password incorrect (${PASSWORD})`);
    const err1 = await wrong.engine.installWda(UDID, wrong.files).catch((e: Error) => e);
    expect((err1 as Error).message).toMatch(/^The certificate password is wrong\./);
    expect((err1 as Error).message).not.toContain(PASSWORD);
    const other = await setup(`signing failed for ${PASSWORD} somewhere`);
    const err = await other.engine.installWda(UDID, other.files).catch((e: Error) => e);
    expect(err).toBeInstanceOf(BadRequestError);
    expect((err as Error).message).toContain('WebDriverAgent was not installed');
    expect((err as Error).message).not.toContain(PASSWORD);
  });

  it('says the password is wrong only when go-ios says so, and shows other certificate errors as they are', () => {
    expect(wdaInstallError('failed to decode P12: pkcs12: decryption password incorrect', true)).toMatch(/^The certificate password is wrong\./);
    expect(wdaInstallError('failed to decode P12: pkcs12: decryption password incorrect', false)).toMatch(/^This certificate has a password\./);
    expect(wdaInstallError('failed to decode P12: pkcs12: unknown digest algorithm', true)).toBe('WebDriverAgent was not installed: failed to decode P12: pkcs12: unknown digest algorithm');
    expect(wdaInstallError('no signing identity matches the profile', true)).toMatch(/^WebDriverAgent was not installed: no signing identity/);
  });

  it('checks the profile before anything is installed', async () => {
    for (const [o, problem] of [
      [{ devices: ['00008030-001A35E80C42802E'] }, /does not include this iPhone/],
      [{ expires: '2020-01-01T00:00:00Z' }, /expired on 2020-01-01/],
      [{ development: false }, /not a development profile/],
    ] as [Parameters<typeof profile>[0], RegExp][]) {
      const { engine, calls, files } = await setup(undefined, o);
      await expect(engine.installWda(UDID, files)).rejects.toThrow(problem);
      expect(calls.some((c) => c.args[0] === 'ui')).toBe(false);
    }
  });
});
