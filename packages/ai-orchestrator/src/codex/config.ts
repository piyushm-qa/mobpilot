import { UNTRUSTED_RULE } from '@mobpilot/shared';
import { MCP_SERVER_NAME, PERSIST_RULE, ROLE, TALK_RULE } from '../config';
import { workspaceGuide } from '../skills';
import type { Obj } from './protocol';

/** Codex reads no CLAUDE.md and has no file tool, so the workspace's guide goes in with its first instructions. */
export function codexInstructions(guideIndex: string): string {
  return [
    [
      ROLE,
      'Your tools are MobPilot\'s own (the mcp__mobpilot namespace) and update_plan. Call them directly, never through exec. You have no shell, files, web search or sub-agents here, and you need none.',
      TALK_RULE,
      PERSIST_RULE,
      'Keep a visible plan with update_plan. At the start of a session, read the mobpilot-qa-workflow section of the MobPilot guide (its offset and limit are in the guide index below).',
      'The guides were written for Claude Code. Where they say Read, use mcp__mobpilot__read_file. Where they say TodoWrite, use update_plan. Where they let you start a helper, do that work yourself.',
      UNTRUSTED_RULE,
      'Uploaded documents are provided as read-only copies; never try to edit documents or evidence files.',
    ].join(' '),
    workspaceGuide('mcp__mobpilot__read_file'),
    guideIndex,
  ].join('\n\n');
}

export interface CodexThread {
  /** Empty: Codex's own default model. */
  model?: string;
  cwd: string;
  instructions: string;
  mcp: { command: string; args: string[]; env: Record<string, string>; /** Names of variables it gets from Codex's own environment. */ envVars: string[] };
  /** The user's own tool servers in Codex, switched off here by name. */
  otherServers: string[];
}

/**
 * How Codex runs one of MobPilot's agents: with MobPilot's tools and nothing else, and no approval prompts (there
 * is nobody to answer them in Codex). The same settings go with a new conversation and with one carried on.
 * Checked against codex 0.174 and 0.177 with a stand-in model that recorded which tools it was given.
 */
export function threadSettings(t: CodexThread): Obj {
  return {
    ...(t.model ? { model: t.model } : {}),
    cwd: t.cwd,
    approvalPolicy: 'never',
    sandbox: 'read-only',
    developerInstructions: t.instructions,
    config: {
      mcp_servers: {
        ...Object.fromEntries(t.otherServers.map((name) => [name, { enabled: false }])),
        [MCP_SERVER_NAME]: {
          command: t.mcp.command, args: t.mcp.args, env: t.mcp.env, env_vars: t.mcp.envVars,
          enabled: true,
          // Without its tools an agent can't test or save anything: Codex then refuses to open the conversation.
          required: true,
          startup_timeout_sec: 120,
          // ask_user waits until the user answers.
          tool_timeout_sec: 86_400,
          default_tools_approval_mode: 'approve',
        },
      },
      // Codex's current models run every tool through a script of their own, which stops waiting after 30 seconds
      // and asks the model what to do: a question to the user would cost a model call each time. MobPilot's tools
      // (and Codex's plan) are called directly instead, and can wait.
      'features.code_mode': { enabled: false, direct_only_tool_namespaces: [`mcp__${MCP_SERVER_NAME}`, 'functions'], excluded_tool_namespaces: ['clock'] },
      'tools.update_plan': { enabled: true },
      // Questions go through ask_user, which MobPilot shows.
      'tools.experimental_request_user_input': { enabled: false },
      // A whole test-case list or screen reading, not the first 10,000 tokens of it.
      tool_output_token_limit: 25_000,
      // Codex's newest models think least unless told otherwise, and testing is careful work.
      model_reasoning_effort: 'high',
      // Nothing of the PC's, and none of the user's own Codex set-up.
      web_search: 'disabled',
      'features.shell_tool': false, 'features.shell_snapshot': false, 'features.view_image': false, 'features.image_generation': false,
      'features.browser_use': false, 'features.in_app_browser': false, 'features.computer_use': false,
      'features.apps': false, 'features.plugins': false, 'features.hooks': false, 'features.tool_suggest': false,
      'features.memories': false, 'features.goals': false, 'features.sleep_tool': false,
      'features.multi_agent': false, 'features.multi_agent_v2': false, 'agents.enabled': false,
      'skills.include_instructions': false,
      include_permissions_instructions: false, include_apps_instructions: false, include_collaboration_mode_instructions: false,
      notify: [],
      'analytics.enabled': false,
      // Without a connection, say so after a few tries instead of trying for ever.
      'features.unbounded_connection_retries': false,
    },
  };
}

/** No access to the PC's files at all: only a new conversation and each new turn can say it. */
export const NO_ENVIRONMENT = { environments: [] as never[] };
