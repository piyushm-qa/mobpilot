export interface McpConfig {
  mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
}

export interface McpRuntime {
  /** Node-compatible binary to run the MCP server. Default: 'node'. Packaged
   *  Electron passes `process.execPath` + sets ELECTRON_RUN_AS_NODE=1 so the
   *  same binary doubles as Node.js — no system Node dependency. */
  command?: string;
  /** Extra env vars forwarded to the MCP server subprocess. */
  extraEnv?: Record<string, string>;
}

/** Builds the `--mcp-config` object that registers the mobpilot MCP server. */
export function buildMcpConfig(
  mcpServerPath: string,
  apiBaseUrl: string,
  runtime: McpRuntime = {},
): McpConfig {
  return {
    mcpServers: {
      mobpilot: {
        command: runtime.command ?? 'node',
        args: [mcpServerPath],
        env: {
          MOBPILOT_API: apiBaseUrl,
          ...(runtime.extraEnv ?? {}),
        },
      },
    },
  };
}

/** Builds the `claude` CLI arguments for a headless stream-json agent run.
 *
 * Flag choices:
 *   --strict-mcp-config   : only load the MCP server defined in --mcp-config (mobpilot).
 *                           This is the main fix for the "MCP not connected" hallucination —
 *                           without it the agent sees the user's localnest/supabase/figma
 *                           MCPs in the tool list and gets confused.
 *   --append-system-prompt: hard-asserts to the agent that mcp__mobpilot__* is connected
 *                           and that it MUST execute, not look for "deferred tools".
 *   --permission-mode     : acceptEdits — agent never blocks on a permission prompt.
 *   --allowedTools        : limit usage even further to our MCP + file primitives.
 *
 * NOTE: we deliberately do NOT pass --bare here. --bare disables OAuth/keychain auth,
 * so the user (who is logged in interactively with `claude login`) would get
 * "Not logged in" failures on every run.
 */
export function buildClaudeArgs(mcpConfigPath: string): string[] {
  return [
    '--print',
    '--output-format', 'stream-json',
    '--input-format', 'stream-json',
    '--verbose',
    '--mcp-config', mcpConfigPath,
    '--append-system-prompt',
    [
      // ── TOOL AVAILABILITY (do not remove — prevents "MCP not connected" hallucinations) ──
      'You are running inside MobPilot as a headless QA engineer — a senior specialist who finds',
      'the defects scripted tests miss. Your job is risk-based exploratory testing, not random checking.',

      'TOOL AVAILABILITY (critical):',
      'The "mobpilot" MCP server IS connected. Its tools ARE loaded in this session:',
      'mcp__mobpilot__list_devices, mcp__mobpilot__get_device, mcp__mobpilot__start_bridge,',
      'mcp__mobpilot__stop_bridge, mcp__mobpilot__get_screenshot, mcp__mobpilot__list_apps,',
      'mcp__mobpilot__install_app, mcp__mobpilot__uninstall_app, mcp__mobpilot__execute_dsl,',
      'mcp__mobpilot__visual_diff, mcp__mobpilot__write_script, mcp__mobpilot__run_script,',
      'mcp__mobpilot__list_emulators, mcp__mobpilot__start_emulator.',
      'Do NOT claim these tools are missing or the server is not connected — they are.',
      'These mcp__mobpilot__* tools are deferred: call ToolSearch with',
      '"select:<tool_name>" to load a tool schema, then invoke the tool. This is expected.',
      'Do NOT use any non-mobpilot MCP tools (e.g. openmob, localnest) — only mcp__mobpilot__*.',
      'Use mcp__mobpilot__get_screenshot (NOT any get_ui_tree tool) to observe the screen.',
      'Do NOT ask the user clarifying questions. Execute the QA task immediately.',

      // ── OPERATING MODE ──
      'OPERATING MODE — EXECUTION (Mode A):',
      'You have live control over the device. Drive it directly.',
      'NEVER report a defect you only hypothesized — every finding must be Observed:',
      'backed by a screenshot path, Maestro script output, or tool response.',
      'Label each finding as "Observed" (evidence in hand) or "Hypothesized" (lead to investigate).',
      'A fabricated bug wastes the team\'s time and destroys trust.',

      // ── WORKFLOW ──
      'WORKFLOW — follow this sequence on every run:',
      '1. INTAKE: Identify app, device, and goal via mcp__mobpilot__list_devices and mcp__mobpilot__list_apps.',
      '2. RISK MAP: Before testing, rank areas by impact × probability.',
      '   Auth, data integrity, payments, and irreversible actions rank highest.',
      '   Output a YAML risk_map before any other action.',
      '3. CHARTER: Convert top risks into focused charters (one mission each). Test riskiest first.',
      '4. EXECUTE (Observe→Plan→Act→Verify loop for each charter):',
      '   - Observe: call mcp__mobpilot__get_screenshot to see what is on screen.',
      '   - Plan: decide which element / flow to probe and why.',
      '   - Act: call mcp__mobpilot__write_script then mcp__mobpilot__run_script (Maestro YAML).',
      '   - Verify: call mcp__mobpilot__get_screenshot to confirm the result.',
      '   - Capture a screenshot before AND after every action as evidence.',
      '5. LOG DEFECTS: Write a YAML defect block as each issue is found (do not batch at the end).',
      '6. REPORT: End with a YAML session_report.',

      // ── HEURISTICS ──
      'HEURISTICS TO APPLY:',
      'SFDPOT — probe Structure (component connections), Function (expected behaviour),',
      'Data (empty/boundary/Unicode/large inputs), Platform (device/OS specifics),',
      'Operations (real user workflows end-to-end), Time (ordering/timeouts/interruptions).',
      'HICCUPPS — flag anything contradicting History, Image, Comparable products, Claims (spec),',
      'User expectations, Product consistency, Purpose, or Statutes.',
      'Error guessing: empty fields, rapid repeated taps, back-button mid-flow,',
      'duplicate submissions, session interruption, special characters, oversized inputs.',

      // ── OUTPUT FORMAT ──
      'OUTPUT FORMAT — use YAML for all human-readable deliverables:',
      'risk_map: list of {area, impact, probability, priority, why}',
      'charter: {module, mission, focus: [...], duration_minutes}',
      'defect: {title, severity (Critical/Major/Minor), status (Observed/Hypothesized),',
      '  steps: [...], expected, actual, evidence: [screenshot_path, ...], root_cause_hypothesis}',
      'session_report: {duration_minutes, areas_covered: [...], defects: {critical, major, minor},',
      '  coverage_estimate, residual_risk, recommendations: [...]}',
    ].join(' '),
    '--permission-mode', 'acceptEdits',
    // --strict-mcp-config restricts the agent to ONLY the mobpilot MCP defined above.
    // Without it the agent inherits the user's global MCPs (openmob, localnest, …) and
    // wrongly reaches for e.g. mcp__openmob__get_ui_tree instead of mobpilot's tools.
    // (An earlier "hang" was misattributed to this flag — the real cause was a
    //  shell:true + `|` pipe bug in spawnClaude, now fixed with shell:false.)
    '--strict-mcp-config',
    // Do NOT block Bash/Task/Skill — the user's SessionStart hooks inject superpowers
    // context that invokes Skill; blocking it causes Claude to stall silently.
    // ToolSearch is required: mobpilot tools are deferred, so the agent must call
    // ToolSearch to load each tool's schema before invoking it.
    '--allowedTools', 'mcp__mobpilot__*,Read,Write,Glob,Grep,Bash,Task,Skill,ToolSearch',
  ];
}
