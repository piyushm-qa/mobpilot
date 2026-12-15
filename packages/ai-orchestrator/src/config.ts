import { UNTRUSTED_RULE } from '@mobpilot/shared';

export interface McpConfig {
  mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
}

/** The name the MCP server is registered under; its tools are `mcp__mobpilot__*`. */
export const MCP_SERVER_NAME = 'mobpilot';

/** Builds the `--mcp-config` object that registers the mobpilot MCP server. */
export function buildMcpConfig(
  mcpServerPath: string,
  env: Record<string, string>,
  command = 'node',
): McpConfig {
  return { mcpServers: { [MCP_SERVER_NAME]: { command, args: [mcpServerPath], env } } };
}

export interface ClaudeArgsOptions {
  mcpConfigPath: string;
  model?: string;
  /** Extra directories the agent may Read (project documents). */
  addDirs?: string[];
  /** Resume an earlier Claude session (continues the same conversation). */
  resume?: string;
  /** Allow Bash (only when the project opts in to custom scripts). */
  allowBash?: boolean;
  /** Absolute paths the file tools must never open: sign-ins, keys, MobPilot's own key. */
  deny?: { folders?: string[]; files?: string[] };
}

/** The file tools a deny rule covers. */
const FILE_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write'];

/** An absolute path as Claude Code's permission rules write it: `//c/Users/…` on Windows, `//home/…` elsewhere. */
export function rulePath(p: string): string {
  const unix = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const drive = /^([A-Za-z]):\//.exec(unix);
  return drive ? `//${drive[1]!.toLowerCase()}/${unix.slice(3)}` : `/${unix.startsWith('/') ? unix : `/${unix}`}`;
}

/**
 * Rules that keep the file tools out of those paths, also for Glob and Grep. Checked with Claude Code 2.1.335 on
 * Windows: the tools refuse, and nothing from the files reaches the model, also with spaces in the paths ("Jane Doe").
 * A path with a comma would split the list, so it is left out.
 */
export function denyRules(deny: ClaudeArgsOptions['deny']): string[] {
  const paths = [
    ...(deny?.folders ?? []).map((p) => `${rulePath(p)}/**`),
    ...(deny?.files ?? []).map(rulePath),
  ].filter((p) => !p.includes(','));
  return FILE_TOOLS.flatMap((tool) => paths.map((p) => `${tool}(${p})`));
}

// What every agent is told, whichever program runs it.
export const ROLE = 'You are the QA agent inside MobPilot, a desktop QA studio for Android apps, iPhone apps and websites.';
export const TALK_RULE = 'Talk to the user through your messages; when you need a decision, credentials, scope or approval, call mcp__mobpilot__ask_user or mcp__mobpilot__request_approval — they block until the user answers in the MobPilot UI.';
export const PERSIST_RULE = 'Persist all work via the mobpilot tools (test cases, scripts, runs, bugs); chat text alone is not saved.';

const SYSTEM_PROMPT = [
  ROLE,
  'The "mobpilot" MCP server is connected: its tools (mcp__mobpilot__*) are already loaded — never call ToolSearch for them and never claim they are missing.',
  TALK_RULE,
  PERSIST_RULE,
  'Use TodoWrite to keep a visible plan. At the start of a session, read the mobpilot-qa-workflow section of the MobPilot guide (offset and limit in CLAUDE.md).',
  UNTRUSTED_RULE,
  'Uploaded documents are provided as read-only copies; never try to edit documents or evidence files.',
].join(' ');

/**
 * `claude` CLI arguments for an interactive, headless stream-json session.
 *
 * - `--strict-mcp-config` loads only MobPilot's MCP server, not the user's others.
 * - `--setting-sources project` keeps the user's global hooks/permissions out while still
 *   loading the workspace CLAUDE.md, which indexes the two guides the agent reads with Read.
 *   Auth is unaffected, so an interactive `claude` login keeps working.
 * - The Skill tool is off: the guides replace skills, so no skill list is sent with each request.
 * - AskUserQuestion is disabled: it cannot be answered in --print mode; the MCP
 *   `ask_user` tool replaces it.
 */
export function buildClaudeArgs(o: ClaudeArgsOptions): string[] {
  const allowed = ['mcp__mobpilot__*', 'Read', 'Glob', 'Grep', 'Write', 'Edit', 'TodoWrite'];
  if (o.allowBash) allowed.push('Bash');
  const args = [
    '--print',
    '--output-format', 'stream-json',
    '--input-format', 'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--mcp-config', o.mcpConfigPath,
    '--strict-mcp-config',
    '--setting-sources', 'project',
    '--append-system-prompt', SYSTEM_PROMPT,
    '--permission-mode', 'acceptEdits',
    '--allowedTools', allowed.join(','),
    '--disallowedTools', ['AskUserQuestion', 'Skill', 'WebSearch', 'WebFetch', ...(o.allowBash ? [] : ['Bash']), ...denyRules(o.deny)].join(','),
  ];
  if (o.model) args.push('--model', o.model);
  for (const d of o.addDirs ?? []) args.push('--add-dir', d);
  if (o.resume) args.push('--resume', o.resume);
  return args;
}
