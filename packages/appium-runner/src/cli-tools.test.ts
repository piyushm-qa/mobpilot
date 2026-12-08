import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  CliToolError, agentBrowserBinary, agentBrowserSpec, agentDeviceSpec, cliToolsInstalled, makeJsonCliRunner, parseEnvelope, sessionName, withJson,
  type ProcExec, type ProcResult,
} from './cli-tools';
import type { RuntimeEnv } from './runtime';

const rt: RuntimeEnv = { runtimeDir: '/rt', nodeBin: '/electron', nodeEnv: { ELECTRON_RUN_AS_NODE: '1' } };
const ok = (stdout: string, extra: Partial<ProcResult> = {}): ProcResult => ({ stdout, stderr: '', code: 0, timedOut: false, ...extra });

describe('withJson', () => {
  it('puts --json before the text separator so it stays a flag', () => {
    expect(withJson(['type', '--serial', 'emulator-5554', '--', '--session=evil'])).toEqual(['type', '--serial', 'emulator-5554', '--json', '--', '--session=evil']);
  });
  it('appends --json when there is no separator', () => {
    expect(withJson(['snapshot', '--raw'])).toEqual(['snapshot', '--raw', '--json']);
  });
});

describe('parseEnvelope', () => {
  it('returns data on success (agent-browser one-line JSON)', () => {
    expect(parseEnvelope('agent-browser', ok('{"success":true,"data":{"title":"Probe page"},"error":null}\n'))).toEqual({ title: 'Probe page' });
  });

  it('reads agent-device indented JSON after a log line', () => {
    const out = 'starting daemon\n{\n  "success": true,\n  "data": { "devices": [] }\n}\n';
    expect(parseEnvelope('agent-device', ok(out))).toEqual({ devices: [] });
  });

  it('turns an agent-device error object into a CliToolError with its code and hint', () => {
    const out = JSON.stringify({ success: false, error: { code: 'SESSION_NOT_FOUND', message: 'No active session.', hint: 'Run open <app> first.', details: { dispatched: 'unknown' } } });
    try {
      parseEnvelope('agent-device', ok(out, { code: 1 }));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CliToolError);
      const err = e as CliToolError;
      expect(err.code).toBe('SESSION_NOT_FOUND');
      expect(err.message).toBe('No active session. Run open <app> first.');
      expect(err.details).toEqual({ dispatched: 'unknown' });
      expect(err.name).toBe('CliToolError');
    }
  });

  it('turns an agent-browser error string into a CliToolError', () => {
    expect(() => parseEnvelope('agent-browser', ok('{"success":false,"data":null,"error":"Unknown ref: e2"}', { code: 1 })))
      .toThrow(/Unknown ref: e2/);
  });

  it('reports a missing binary, a timeout and non-JSON output plainly', () => {
    expect(() => parseEnvelope('agent-browser', ok('', { spawnError: new Error('spawn ENOENT') }))).toThrow(/could not start/);
    expect(() => parseEnvelope('agent-device', ok('', { timedOut: true }))).toThrow(/did not answer in time/);
    expect(() => parseEnvelope('agent-device', ok('Segmentation fault', { code: 139 }))).toThrow(/gave no JSON answer \(exit 139\): Segmentation fault/);
  });
});

describe('makeJsonCliRunner', () => {
  it('runs without a shell-built string: args stay an array and stdin is passed through', async () => {
    const calls: { args: string[]; stdin?: string; timeoutMs: number }[] = [];
    const exec: ProcExec = async (_spec, args, opts) => { calls.push({ args, ...opts }); return ok('{"success":true,"data":{"filled":"@e2"}}'); };
    const run = makeJsonCliRunner('agent-device', () => ({ command: 'node', prefixArgs: ['cli.mjs'], env: {} }), exec);
    await expect(run(['fill', '@e2', '--text-stdin'], { stdin: 'a"b; rm -rf /', timeoutMs: 5000 })).resolves.toEqual({ filled: '@e2' });
    expect(calls[0]).toEqual({ args: ['fill', '@e2', '--text-stdin', '--json'], stdin: 'a"b; rm -rf /', timeoutMs: 5000 });
  });
});

describe('tool locations', () => {
  it('finds the per-platform agent-browser binary', () => {
    expect(agentBrowserBinary(rt, 'win32', 'x64')).toBe(join('/rt', 'node_modules', '@agent-browser', 'cli-win32-x64-msvc', 'bin', 'agent-browser.exe'));
    expect(agentBrowserBinary(rt, 'darwin', 'arm64')).toBe(join('/rt', 'node_modules', '@agent-browser', 'cli-darwin-arm64', 'bin', 'agent-browser'));
    expect(agentBrowserBinary(rt, 'linux', 'x64')).toBe(join('/rt', 'node_modules', '@agent-browser', 'cli-linux-x64-gnu', 'bin', 'agent-browser'));
    expect(agentBrowserBinary(rt, 'freebsd', 'x64')).toBeNull();
  });

  it('reports which tools are installed', () => {
    const present = new Set([join('/rt', 'node_modules', 'agent-device', 'bin', 'agent-device.mjs')]);
    expect(cliToolsInstalled(rt, (p) => present.has(p))).toEqual({ 'agent-device': true, 'agent-browser': false });
  });
});

describe('sessionName', () => {
  it('keeps only characters both tools accept', () => {
    expect(sessionName('mobpilot-web', 'p_1:2/3 ä')).toBe('mobpilot-web-p_1_2_3__');
  });
});

describe('tool environment', () => {
  it("drops the user's own agent-browser / agent-device settings and sets MobPilot's", () => {
    const saved = { ...process.env };
    process.env['AGENT_BROWSER_HEADED'] = '1';
    process.env['agent_browser_proxy'] = 'http://evil:1';
    process.env['AGENT_DEVICE_STATE_DIR'] = '/home/me/.agent-device';
    process.env['HTTPS_PROXY'] = 'http://corp:8080';
    try {
      const b = agentBrowserSpec(rt, { configPath: '/ws/ab.json', executablePath: '/pw/chrome.exe' }).env;
      expect(b['AGENT_BROWSER_HEADED']).toBeUndefined();
      expect(b['agent_browser_proxy']).toBeUndefined();
      expect(b).toMatchObject({ AGENT_BROWSER_CONFIG: '/ws/ab.json', AGENT_BROWSER_NAMESPACE: 'mobpilot', AGENT_BROWSER_EXECUTABLE_PATH: '/pw/chrome.exe', HTTPS_PROXY: 'http://corp:8080' });
      const d = agentDeviceSpec(rt, { stateDir: '/ws/ad' }).env;
      expect(d['AGENT_DEVICE_STATE_DIR']).toBe('/ws/ad');
      expect(d['ELECTRON_RUN_AS_NODE']).toBe('1');
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });
});
