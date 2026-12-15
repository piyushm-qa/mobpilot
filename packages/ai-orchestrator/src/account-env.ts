import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentHarness } from '@mobpilot/shared';

// ─── Which account a program runs on ────────────────────────────────────────

/** The account an agent's program runs on: its own folder, and its key when it has one. Unset: this PC's sign-in. */
export interface AccountRun {
  /** Claude Code's `CLAUDE_CONFIG_DIR`, Codex's `CODEX_HOME`. */
  home: string;
  /** Its key or token, in the variable the program reads it from (Claude Code); Codex keeps its own. */
  env?: Record<string, string>;
}

/** Keys and folders the programs take from the PC's environment ahead of an account's own sign-in. */
const PC_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME'];

/**
 * The environment of a program that runs on `account`. An added account gets none of the PC's keys, so the account
 * chosen is the one that works and is billed; this PC's sign-in keeps the environment as it is.
 */
export function accountEnv(harness: AgentHarness, base: NodeJS.ProcessEnv, account?: AccountRun): NodeJS.ProcessEnv {
  if (!account) return base;
  // Windows names variables in any case.
  const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(base).filter(([k]) => !PC_VARS.includes(k.toUpperCase())));
  env[harness === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'] = account.home;
  return { ...env, ...account.env };
}

/** Where a program keeps this PC's own sign-in and conversations. */
export function pcHome(harness: AgentHarness, env: NodeJS.ProcessEnv = process.env): string {
  const own = harness === 'codex' ? env['CODEX_HOME'] : env['CLAUDE_CONFIG_DIR'];
  return own?.trim() || join(homedir(), harness === 'codex' ? '.codex' : '.claude');
}

/**
 * The files of this PC's sign-ins that agents must never open, wherever they keep them. With the accounts folder,
 * they go to Claude Code as deny rules.
 */
export function signInFiles(env: NodeJS.ProcessEnv = process.env): string[] {
  return [join(pcHome('claude', env), '.credentials.json'), join(homedir(), '.claude.json'), join(pcHome('codex', env), 'auth.json')];
}
