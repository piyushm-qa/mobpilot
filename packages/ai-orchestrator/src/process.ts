import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';
import { createInterface } from 'node:readline';

/** An agent's program (Claude Code or Codex) — stdout lines yielded, stdin stays open for follow-ups. */
export interface SpawnHandle {
  lines: AsyncGenerator<string>;
  send: (line: string) => void;
  endInput: () => void;
  kill: () => void;
  /** Resolves when the process exits; `error` holds spawn failures or a stderr tail. */
  exited: Promise<{ code: number | null; error?: string }>;
}

export type ProcessRunner = (
  command: string,
  args: string[],
  initialStdin: string,
  opts: { cwd: string; env?: NodeJS.ProcessEnv },
) => SpawnHandle;

/**
 * Spawns an agent's program. Unlike a bare spawn, a missing binary (ENOENT) is reported
 * through `exited` instead of crashing the Electron main process.
 */
const spawnProgram = (name: string, notFound: (command: string) => string): ProcessRunner => (command, args, initialStdin, opts) => {
  const target = resolveWindowsShim(command, args, opts.env ?? process.env);
  const proc = spawn(target.command, target.args, {
    cwd: opts.cwd,
    env: target.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    shell: target.shell,
  });
  let stderr = '';
  proc.stderr.on('data', (d: Buffer) => { stderr = (stderr + d.toString('utf8')).slice(-4000); });
  let spawnError: string | undefined;
  const exited = new Promise<{ code: number | null; error?: string }>((resolve) => {
    proc.on('error', (e: NodeJS.ErrnoException) => {
      spawnError = e.code === 'ENOENT'
        ? notFound(command)
        : e.message;
    });
    proc.on('close', (code) => resolve({ code, error: spawnError ?? (code ? stderr.trim() || `${name} exited with code ${code}` : undefined) }));
  });
  proc.stdin.on('error', () => { /* EPIPE when the process died early */ });
  proc.stdin.write(initialStdin);

  const rl = createInterface({ input: proc.stdout });
  async function* iter(): AsyncGenerator<string> {
    try {
      for await (const line of rl) yield line;
    } finally {
      rl.close();
      if (proc.exitCode === null) proc.kill();
    }
  }

  return {
    lines: iter(),
    send: (line) => { if (proc.stdin.writable) proc.stdin.write(line); },
    endInput: () => { if (proc.stdin.writable) proc.stdin.end(); },
    kill: () => { if (proc.exitCode === null) proc.kill(); },
    exited,
  };
};

export const spawnClaude: ProcessRunner = spawnProgram('claude', (command) => `Claude CLI not found ("${command}"). Install Claude Code or set its path in Settings → Agent.`);

export const spawnCodex: ProcessRunner = spawnProgram('codex', (command) => `Codex not found ("${command}"). Install Codex or set its path in Settings → Agent.`);

/** cmd.exe quoting for one argument (`"` doubled, `%` escaped). */
export function cmdQuote(a: string): string {
  return /^[\w\-.,:/\\=@+]+$/.test(a) ? a : `"${a.replace(/"/g, '""').replace(/%/g, '"%"')}"`;
}

/**
 * npm installs `claude.cmd`, a shim that cmd.exe would have to parse — and
 * cmd.exe mangles our long system prompt and paths with spaces. When the shim's
 * cli.js is next to it, run that directly with Electron's Node instead; any
 * other .cmd/.bat goes through the shell with each argument quoted.
 */
export function resolveWindowsShim(
  command: string, args: string[], env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = existsSync,
): { command: string; args: string[]; env: NodeJS.ProcessEnv; shell: boolean } {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(command)) return { command, args, env, shell: false };
  const dir = win32.dirname(command);
  const cli = win32.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
  if (dir !== '.' && exists(cli)) {
    return { command: process.execPath, args: [cli, ...args], env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, shell: false };
  }
  return { command: cmdQuote(command), args: args.map(cmdQuote), env, shell: true };
}
