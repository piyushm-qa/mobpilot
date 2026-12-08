import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { runtimeModule, toolEnv, type RuntimeEnv } from './runtime';

/**
 * agent-device (phones) and agent-browser (web pages) are CLIs shipped in the runtime folder. Both answer
 * `--json` with an envelope: `{ success: true, data }` or `{ success: false, error }`, where agent-device's
 * error is `{ code, message, hint, details }` and agent-browser's is a plain string. Calls never go through
 * a shell, and callers put free text after `--` (see `withJson`) so text an agent types can't become a flag.
 */
export type CliTool = 'agent-device' | 'agent-browser';

export class CliToolError extends Error {
  constructor(
    message: string,
    readonly tool: CliTool,
    /** The tool's error code (e.g. SESSION_NOT_FOUND, INVALID_ARGS), or UNAVAILABLE / BAD_OUTPUT / TIMEOUT. */
    readonly code: string,
    readonly hint?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(hint ? `${message} ${hint}` : message);
    this.name = 'CliToolError';
  }
}

export interface ProcSpec {
  command: string;
  /** Arguments that come before the caller's (the script path when Node runs a JS CLI). */
  prefixArgs: string[];
  env: NodeJS.ProcessEnv;
}

export interface ProcResult {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
  /** The process could not start (missing binary, permissions). */
  spawnError?: Error;
}

export type ProcExec = (spec: ProcSpec, args: string[], opts: { stdin?: string; timeoutMs: number }) => Promise<ProcResult>;

const MAX_OUTPUT = 64 * 1024 * 1024;

export const spawnProc: ProcExec = (spec, args, opts) =>
  new Promise<ProcResult>((resolve) => {
    const child = spawn(spec.command, [...spec.prefixArgs, ...args], {
      env: spec.env,
      shell: false,
      windowsHide: true,
      stdio: [opts.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    const take = (into: Buffer[]) => (d: Buffer): void => {
      size += d.length;
      if (size <= MAX_OUTPUT) into.push(d);
      else child.kill('SIGKILL');
    };
    child.stdout?.on('data', take(out));
    child.stderr?.on('data', take(err));
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, opts.timeoutMs);
    let spawnError: Error | undefined;
    child.on('error', (e) => { spawnError = e; });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), code, timedOut, spawnError });
    });
    if (opts.stdin !== undefined) {
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(opts.stdin);
    }
  });

/** Adds `--json` before a `--` separator (everything after `--` is text, flags included), else at the end. */
export function withJson(args: string[]): string[] {
  const i = args.indexOf('--');
  return i < 0 ? [...args, '--json'] : [...args.slice(0, i), '--json', ...args.slice(i)];
}

/** Reads the `--json` envelope; returns `data` or throws CliToolError with the tool's own code and hint. */
export function parseEnvelope(tool: CliTool, r: ProcResult): Record<string, unknown> {
  if (r.spawnError) throw new CliToolError(`${tool} could not start: ${r.spawnError.message}`, tool, 'UNAVAILABLE');
  if (r.timedOut) throw new CliToolError(`${tool} did not answer in time.`, tool, 'TIMEOUT');
  const env = jsonEnvelope(r.stdout);
  if (!env) {
    const said = (r.stderr.trim() || r.stdout.trim()).slice(0, 600);
    throw new CliToolError(`${tool} gave no JSON answer (exit ${r.code ?? 'killed'})${said ? `: ${said}` : ''}`, tool, 'BAD_OUTPUT');
  }
  if (env['success'] === true) {
    const data = env['data'];
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  }
  const e = env['error'];
  if (e && typeof e === 'object') {
    const o = e as Record<string, unknown>;
    const details = o['details'] && typeof o['details'] === 'object' ? (o['details'] as Record<string, unknown>) : undefined;
    throw new CliToolError(String(o['message'] ?? `${tool} failed`), tool, String(o['code'] ?? 'COMMAND_FAILED'), typeof o['hint'] === 'string' ? o['hint'] : undefined, details);
  }
  throw new CliToolError(typeof e === 'string' && e ? e : `${tool} failed`, tool, 'COMMAND_FAILED');
}

function jsonEnvelope(stdout: string): Record<string, unknown> | null {
  const text = stdout.trim();
  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const v = JSON.parse(s) as unknown;
      return v && typeof v === 'object' && 'success' in v ? (v as Record<string, unknown>) : null;
    } catch { return null; }
  };
  // agent-device prints indented JSON over many lines; agent-browser prints one line. Either may follow a log line.
  const whole = tryParse(text);
  if (whole) return whole;
  const start = text.indexOf('\n{');
  return start >= 0 ? tryParse(text.slice(start + 1)) : null;
}

export type JsonCliRunner = (args: string[], call?: { stdin?: string; timeoutMs?: number }) => Promise<Record<string, unknown>>;

/** A runner for one tool: adds `--json`, runs it without a shell, and parses the envelope. */
export function makeJsonCliRunner(tool: CliTool, spec: () => ProcSpec, exec: ProcExec = spawnProc): JsonCliRunner {
  return async (args, call = {}) => {
    const r = await exec(spec(), withJson(args), { stdin: call.stdin, timeoutMs: call.timeoutMs ?? 60_000 });
    return parseEnvelope(tool, r);
  };
}

// ─── Where the tools live ───────────────────────────────────────────────────

/** agent-device's CLI entry, run with the runtime's Node (Electron as Node in the packaged app). */
export function agentDeviceScript(rt: RuntimeEnv): string {
  return runtimeModule(rt, 'agent-device', 'bin', 'agent-device.mjs');
}

/** agent-browser's native binary from its per-platform package, or null when this platform has none. */
export function agentBrowserBinary(rt: RuntimeEnv, platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  const a = arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'x64' : null;
  if (!a) return null;
  if (platform === 'win32') return runtimeModule(rt, '@agent-browser', 'cli-win32-x64-msvc', 'bin', 'agent-browser.exe');
  if (platform === 'darwin') return runtimeModule(rt, '@agent-browser', `cli-darwin-${a}`, 'bin', 'agent-browser');
  if (platform === 'linux') return runtimeModule(rt, '@agent-browser', `cli-linux-${a}-gnu`, 'bin', 'agent-browser');
  return null;
}

/**
 * The tool's environment without the user's own settings for it: an AGENT_BROWSER_HEADED, _PROXY, _PROFILE or
 * _ALLOWED_DOMAINS (or an AGENT_DEVICE_* setting) exported in the user's shell must not change MobPilot's
 * sessions. MobPilot's own values are added after.
 */
function isolatedEnv(rt: RuntimeEnv, prefix: string, own: Record<string, string>): NodeJS.ProcessEnv {
  const env = toolEnv(rt);
  for (const k of Object.keys(env)) if (k.toUpperCase().startsWith(prefix)) delete env[k];
  return { ...env, ...own };
}

export function agentDeviceSpec(rt: RuntimeEnv, opts: { stateDir: string }): ProcSpec {
  // AGENT_DEVICE_STATE_DIR keeps MobPilot's daemon, sessions and logs apart from the user's own agent-device.
  return { command: rt.nodeBin, prefixArgs: [agentDeviceScript(rt)], env: isolatedEnv(rt, 'AGENT_DEVICE_', { AGENT_DEVICE_STATE_DIR: opts.stateDir }) };
}

/** MobPilot's agent-browser sessions live in their own namespace: the user's `close --all` doesn't reach them. */
export const AGENT_BROWSER_NAMESPACE = 'mobpilot';

export function agentBrowserSpec(rt: RuntimeEnv, opts: { configPath: string; executablePath?: string }): ProcSpec {
  return {
    command: agentBrowserBinary(rt) ?? 'agent-browser',
    prefixArgs: [],
    env: isolatedEnv(rt, 'AGENT_BROWSER_', {
      // A MobPilot-owned config file, so the user's ~/.agent-browser/config.json can't change MobPilot's browser.
      AGENT_BROWSER_CONFIG: opts.configPath,
      AGENT_BROWSER_NAMESPACE,
      // The Chromium Playwright already installed, so agent-browser needs no second browser download.
      ...(opts.executablePath ? { AGENT_BROWSER_EXECUTABLE_PATH: opts.executablePath } : {}),
    }),
  };
}

/** Whether each tool is installed in the runtime folder. */
export function cliToolsInstalled(rt: RuntimeEnv, exists: (p: string) => boolean = existsSync): Record<CliTool, boolean> {
  const browser = agentBrowserBinary(rt);
  return { 'agent-device': exists(agentDeviceScript(rt)), 'agent-browser': !!browser && exists(browser) };
}

/** Safe session name for both tools: letters, digits, hyphens and underscores only. */
export function sessionName(prefix: string, id: string): string {
  return `${prefix}-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 120);
}
