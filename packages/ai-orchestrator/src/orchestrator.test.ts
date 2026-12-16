import { resolveWindowsShim, cmdQuote } from './process';
import { mkdtemp, readFile, readdir, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UNTRUSTED_RULE } from '@mobpilot/shared';
import { parseAgentEvent } from './stream-json';
import { buildClaudeArgs } from './config';
import { meterTurn, missingMcpServer, startAgent } from './session';
import { ensureAgentWorkspace } from './workspace';
import { SKILLS } from './skills';
import { buildRunPrompt } from './prompt';
import type { ProcessRunner } from './process';

const j = (o: unknown): string => JSON.stringify(o);

describe('parseAgentEvent', () => {
  it('parses init, deltas, tool use with ids, todos and results', () => {
    expect(parseAgentEvent(j({ type: 'system', subtype: 'init', session_id: 's1', model: 'm', tools: ['Read'] })))
      .toEqual([{ kind: 'init', claudeSessionId: 's1', model: 'm', tools: ['Read'] }]);
    expect(parseAgentEvent(j({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } } })))
      .toEqual([{ kind: 'text_delta', text: 'hi' }]);
    const todo = { todos: [{ content: 'Read SOW', status: 'in_progress', activeForm: 'Reading SOW' }] };
    expect(parseAgentEvent(j({ type: 'assistant', message: { id: 'm1', content: [
      { type: 'text', text: 'ok' },
      { type: 'tool_use', id: 'tu_1', name: 'TodoWrite', input: todo },
    ] } }))).toEqual([
      { kind: 'text', text: 'ok', messageId: 'm1' },
      { kind: 'tool_use', toolUseId: 'tu_1', toolName: 'TodoWrite', input: todo },
      { kind: 'todos', todos: [{ content: 'Read SOW', status: 'in_progress', activeForm: 'Reading SOW' }] },
    ]);
    expect(parseAgentEvent(j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: [
      { type: 'text', text: 'done' }, { type: 'image', data: 'AAA', mimeType: 'image/jpeg' },
    ] }] } }))).toEqual([{ kind: 'tool_result', toolUseId: 'tu_1', isError: false, text: 'done', images: [{ data: 'AAA', mimeType: 'image/jpeg' }] }]);
    expect(parseAgentEvent(j({ type: 'result', is_error: false, result: 'fin', total_cost_usd: 0.1, duration_ms: 5 })))
      .toEqual([{ kind: 'result', isError: false, summary: 'fin', costUsd: 0.1, durationMs: 5 }]);
  });

  it('reads the turn usage and the running totals of every model the CLI called', () => {
    // Shaped as the Claude CLI prints a result: `usage` for this turn on the session's model, `modelUsage` per model for the process.
    const [ev] = parseAgentEvent(j({
      type: 'result', is_error: false, result: 'fin', total_cost_usd: 2.5, duration_ms: 8200,
      usage: { input_tokens: 12, output_tokens: 900, cache_read_input_tokens: 150_000, cache_creation_input_tokens: 4000, service_tier: 'standard' },
      modelUsage: {
        'claude-opus-5-5': { inputTokens: 40, outputTokens: 3000, cacheReadInputTokens: 400_000, cacheCreationInputTokens: 20_000, costUSD: 2.4 },
        'claude-haiku-5-5': { inputTokens: 800, outputTokens: 60, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.1 },
      },
    }));
    expect(ev).toEqual({
      kind: 'result', isError: false, summary: 'fin', costUsd: 2.5, durationMs: 8200,
      tokens: { input: 12, output: 900, cacheRead: 150_000, cacheWrite: 4000 },
      processTokens: { input: 840, output: 3060, cacheRead: 400_000, cacheWrite: 20_000 },
    });
  });

  it('keeps the MCP server statuses the CLI reports at init', () => {
    // As claude 2.1.335 printed it when the mobpilot server timed out on a resume.
    expect(parseAgentEvent(j({ type: 'system', subtype: 'init', session_id: 's1', tools: ['Read'],
      mcp_servers: [{ name: 'mobpilot', status: 'failed', source: 'dynamic' }, { bad: 1 }] })))
      .toEqual([{ kind: 'init', claudeSessionId: 's1', model: undefined, tools: ['Read'], mcpServers: [{ name: 'mobpilot', status: 'failed' }] }]);
  });

  it('ignores noise', () => {
    expect(parseAgentEvent('')).toEqual([]);
    expect(parseAgentEvent('not json')).toEqual([]);
    expect(parseAgentEvent(j({ type: 'rate_limit_event' }))).toEqual([]);
    expect(parseAgentEvent(j({ type: 'assistant', message: { content: [{ type: 'text', text: '  ' }] } }))).toEqual([]);
  });
});

/** Lines as Claude Code 2.1.335 streams a helper (sub-agent) sent to the background (captured, ids shortened). */
describe('parseAgentEvent: the context window', () => {
  it('reports a shrunk conversation, by Claude Code itself or on request', () => {
    expect(parseAgentEvent(j({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 512_000, post_tokens: 31_000, duration_ms: 835 } })))
      .toEqual([{ kind: 'compacted', before: 512_000, after: 31_000 }]);
    expect(parseAgentEvent(j({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 950_000 } })))
      .toEqual([{ kind: 'compacted', before: 950_000, auto: true }]);
  });

  it("reports the context window of the model the conversation runs on, not of the CLI's side calls", () => {
    const [r] = parseAgentEvent(j({ type: 'result', is_error: false, result: 'ok', modelUsage: {
      'claude-haiku-5-5': { inputTokens: 900, outputTokens: 40, contextWindow: 200_000 },
      'claude-opus-5-5': { inputTokens: 12, cacheReadInputTokens: 480_000, cacheCreationInputTokens: 3_000, outputTokens: 700, contextWindow: 1_000_000 },
    } }));
    expect(r).toMatchObject({ kind: 'result', contextWindow: 1_000_000 });
    expect(parseAgentEvent(j({ type: 'result', is_error: false, result: 'ok' }))[0]).not.toHaveProperty('contextWindow');
  });

  it('gives the reason of a failed start, as Claude Code 2.1.335 says it, instead of "error_during_execution"', () => {
    const id = '11111111-2222-4333-8444-555555555555';
    const line = {
      type: 'result', subtype: 'error_during_execution', duration_ms: 0, duration_api_ms: 0, is_error: true, num_turns: 0, stop_reason: null,
      session_id: id, total_cost_usd: 0, permission_denials: [], errors: [`No conversation found with session ID: ${id}`],
      startup_failure_reason: 'resume_target_not_found', result_index: 0,
    };
    expect(parseAgentEvent(j(line))).toEqual([{ kind: 'result', isError: true, summary: `No conversation found with session ID: ${id}`, costUsd: 0, durationMs: 0 }]);
    // Worded another way, the reason still says the conversation is gone.
    const { errors: _e, ...noErrors } = line;
    expect(parseAgentEvent(j(noErrors))[0]).toMatchObject({ isError: true, summary: expect.stringMatching(/no conversation found/i) });
    // Any other failed start shows its own words; a reply's own text still wins.
    expect(parseAgentEvent(j({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['Model not available', 'try another'] }))[0])
      .toMatchObject({ summary: 'Model not available\ntry another' });
    expect(parseAgentEvent(j({ type: 'result', subtype: 'error_during_execution', is_error: true }))[0]).toMatchObject({ summary: 'error_during_execution' });
    expect(parseAgentEvent(j({ type: 'result', is_error: false, result: 'fin', errors: ['ignored'] }))[0]).toMatchObject({ summary: 'fin' });
  });

  it('marks a turn that failed because the conversation is too long, as Claude Code 2.1 says it', () => {
    const said = 'Prompt is too long · the request is ~1050000 tokens (limit 1000000) but this conversation is only ~2923 tokens';
    expect(parseAgentEvent(j({ type: 'result', subtype: 'success', is_error: true, result: said }))).toEqual([{ kind: 'result', isError: true, tooLong: true, summary: said, costUsd: undefined, durationMs: undefined }]);
    // A reply that talks about it is no failure, and another failure is not this one.
    expect(parseAgentEvent(j({ type: 'result', is_error: false, result: 'Prompt is too long for the form field: bug filed' }))[0]).not.toHaveProperty('tooLong');
    expect(parseAgentEvent(j({ type: 'result', is_error: true, result: 'API Error: 500' }))[0]).not.toHaveProperty('tooLong');
  });
});

describe('parseAgentEvent: helpers', () => {
  const AGENT = 'toolu_agent1';
  it('should tag a helper start with its type and description', () => {
    expect(parseAgentEvent(j({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm1', content: [{ type: 'tool_use', id: AGENT, name: 'Agent', input: { description: 'Read notes.txt first line', subagent_type: 'general-purpose', prompt: 'Read the file' } }] } })))
      .toEqual([
        { kind: 'tool_use', toolUseId: AGENT, toolName: 'Agent', input: { description: 'Read notes.txt first line', subagent_type: 'general-purpose', prompt: 'Read the file' } },
        { kind: 'helper', id: AGENT, status: 'running', type: 'general-purpose', description: 'Read notes.txt first line' },
      ]);
    // Older CLIs call the tool Task.
    expect(parseAgentEvent(j({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't9', name: 'Task', input: { description: 'Docs', run_in_background: true } }] } }))[1])
      .toEqual({ kind: 'helper', id: 't9', status: 'running', description: 'Docs', background: true });
  });

  it('should keep a background helper running when its Agent call answers "launched"', () => {
    expect(parseAgentEvent(j({ type: 'user', parent_tool_use_id: null, tool_use_result: { isAsync: true, status: 'async_launched' }, message: { content: [{ type: 'tool_result', tool_use_id: AGENT, content: [{ type: 'text', text: 'Async agent launched successfully.' }] }] } })))
      .toEqual([
        { kind: 'helper', id: AGENT, status: 'running', background: true },
        { kind: 'tool_result', toolUseId: AGENT, isError: false, text: 'Async agent launched successfully.' },
      ]);
  });

  it("should mark a helper's own steps with the call that started it", () => {
    expect(parseAgentEvent(j({ type: 'assistant', parent_tool_use_id: AGENT, agent_id: 'a1', message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'notes.txt' } }, { type: 'text', text: 'Hello capture file' }] } })))
      .toEqual([
        { kind: 'tool_use', toolUseId: 'r1', toolName: 'Read', input: { file_path: 'notes.txt' }, parentToolUseId: AGENT },
        { kind: 'text', text: 'Hello capture file', parentToolUseId: AGENT },
      ]);
    expect(parseAgentEvent(j({ type: 'user', parent_tool_use_id: AGENT, message: { content: [{ type: 'tool_result', tool_use_id: 'r1', content: 'Hello' }] } })))
      .toEqual([{ kind: 'tool_result', toolUseId: 'r1', isError: false, text: 'Hello', parentToolUseId: AGENT }]);
  });

  it('should follow the task lines: started, progress, completed or failed', () => {
    const task = { type: 'system', task_id: 'a02', run_id: 'r', tool_use_id: AGENT, written_at: '2026-12-11T07:35:32.542Z' };
    expect(parseAgentEvent(j({ ...task, subtype: 'task_started', description: 'Read notes.txt first line', subagent_type: 'general-purpose', is_backgrounded: true, prompt: 'x' })))
      .toEqual([{ kind: 'helper', id: AGENT, status: 'running', type: 'general-purpose', description: 'Read notes.txt first line', background: true }]);
    expect(parseAgentEvent(j({ ...task, subtype: 'task_progress', description: 'Reading notes.txt', usage: { tool_uses: 1 }, last_tool_name: 'Read' })))
      .toEqual([{ kind: 'helper', id: AGENT, status: 'running', summary: 'Reading notes.txt' }]);
    expect(parseAgentEvent(j({ ...task, subtype: 'task_notification', status: 'completed', summary: 'Hello capture file', output_file: 'C:\\x.output' })))
      .toEqual([{ kind: 'helper', id: AGENT, status: 'done', summary: 'Hello capture file' }]);
    expect(parseAgentEvent(j({ ...task, subtype: 'task_notification', status: 'failed', summary: 'Crashed' }))[0]).toMatchObject({ status: 'error' });
    expect(parseAgentEvent(j({ ...task, subtype: 'task_updated', patch: { status: 'completed' } }))).toEqual([]);
  });
});

describe('buildClaudeArgs', () => {
  it('locks tools down and wires docs + resume', () => {
    const a = buildClaudeArgs({ mcpConfigPath: '/m.json', addDirs: ['/docs'], resume: 'abc', model: 'sonnet' });
    expect(a).toContain('--include-partial-messages');
    expect(a[a.indexOf('--setting-sources') + 1]).toBe('project');
    expect(a[a.indexOf('--allowedTools') + 1]).not.toContain('Bash');
    expect(a[a.indexOf('--disallowedTools') + 1]).toContain('AskUserQuestion');
    expect(a[a.indexOf('--disallowedTools') + 1]).toContain('Skill'); // the guides replace skills
    expect(a[a.indexOf('--allowedTools') + 1]).toContain('Read');
    expect(a.slice(-6)).toEqual(['--model', 'sonnet', '--add-dir', '/docs', '--resume', 'abc']);
    expect(buildClaudeArgs({ mcpConfigPath: '/m', allowBash: true }).join(' ')).toContain(',Bash');
    expect(a[a.indexOf('--append-system-prompt') + 1]).toContain(UNTRUSTED_RULE);
  });
});

describe('workspace', () => {
  /** The line range the CLAUDE.md index gives for a section, read back from the guide file. */
  const section = async (dir: string, file: string, name: string): Promise<string[]> => {
    const claude = await readFile(join(dir, 'CLAUDE.md'), 'utf8');
    const m = new RegExp(`^- ${name}(?: \\(.*\\))?: offset (\\d+), limit (\\d+)$`, 'm').exec(claude);
    expect(m, name).not.toBeNull();
    const lines = (await readFile(join(dir, 'guides', file), 'utf8')).split('\n');
    return lines.slice(Number(m![1]) - 1, Number(m![1]) - 1 + Number(m![2]));
  };

  it('writes the MobPilot guide with every built-in section, and an index that points at each one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-ws-'));
    try {
      await ensureAgentWorkspace(dir);
      for (const s of SKILLS) {
        const got = await section(dir, 'mobpilot-guide.md', s.name);
        // Word for word: consolidating the files must not lose or change any guidance.
        expect(got.join('\n'), s.name).toBe(`<!-- section: ${s.name} -->\n${s.body}`);
      }
      expect(await readFile(join(dir, 'guides', 'mobpilot-guide.md'), 'utf8')).toContain(UNTRUSTED_RULE);
      expect(await readFile(join(dir, 'CLAUDE.md'), 'utf8')).toContain(UNTRUSTED_RULE);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('adds the shipped QA playbook without its frontmatter, and removes it when no longer shipped', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-ws-'));
    const extra = await mkdtemp(join(tmpdir(), 'mp-qa-'));
    try {
      await mkdir(join(extra, 'qa-playbook'), { recursive: true });
      await writeFile(join(extra, 'qa-playbook', 'SKILL.md'), '---\r\nname: qa-playbook\r\ndescription: x\r\n---\r\n\r\n# Playbook\r\n\r\n## Mobile\r\nrotate\r\n\r\n## Web\r\nzoom\r\n');
      await ensureAgentWorkspace(dir, extra);
      expect(await readFile(join(dir, 'guides', 'qa-playbook.md'), 'utf8')).not.toContain('name: qa-playbook');
      expect(await section(dir, 'qa-playbook.md', 'Mobile')).toEqual(['## Mobile', 'rotate']);
      expect(await section(dir, 'qa-playbook.md', 'Web')).toEqual(['## Web', 'zoom']);
      await ensureAgentWorkspace(dir);
      expect(await readdir(join(dir, 'guides'))).toEqual(['mobpilot-guide.md']);
      expect(await readFile(join(dir, 'CLAUDE.md'), 'utf8')).not.toContain('qa-playbook.md\n- ');
    } finally {
      await rm(dir, { recursive: true, force: true });
      await rm(extra, { recursive: true, force: true });
    }
  });

  it('removes skill folders from older versions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-ws-'));
    try {
      await mkdir(join(dir, '.claude', 'skills', 'old-skill'), { recursive: true });
      await writeFile(join(dir, '.claude', 'skills', 'old-skill', 'SKILL.md'), 'x');
      await ensureAgentWorkspace(dir);
      await expect(readdir(join(dir, '.claude', 'skills'))).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('ships a playbook whose sections are all indexed', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-ws-'));
    try {
      await ensureAgentWorkspace(dir, join(__dirname, '../../../.claude/skills'));
      for (const name of ['Exploratory testing', 'Android and mobile', 'Accessibility', 'Security', 'Payments', 'Bugs: reproduce, triage, report']) {
        expect((await section(dir, 'qa-playbook.md', name))[0]).toBe(`## ${name}`);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('startAgent', () => {
  it('streams events and surfaces a missing CLI as an error event', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-ag-'));
    let seen: { args: string[]; stdin: string; cwd: string; env?: NodeJS.ProcessEnv } | undefined;
    const runner: ProcessRunner = (_cmd, args, stdin, opts) => {
      seen = { args, stdin, cwd: opts.cwd, env: opts.env };
      async function* lines(): AsyncGenerator<string> { yield j({ type: 'assistant', message: { content: [{ type: 'text', text: 'hello' }] } }); }
      return { lines: lines(), send: () => {}, endInput: () => {}, kill: () => {}, exited: Promise.resolve({ code: -2, error: 'Claude CLI not found' }) };
    };
    try {
      const s = await startAgent({ claudeBin: 'claude', mcpServerPath: '/b.mjs', mcpEnv: { MOBPILOT_API: 'x' }, workspaceDir: dir },
        { prompt: 'go', sessionEnv: { MOBPILOT_SESSION_ID: 's' } }, runner);
      const evs = [];
      for await (const e of s.events) evs.push(e);
      expect(evs).toEqual([{ kind: 'text', text: 'hello', messageId: undefined }, { kind: 'error', message: 'Claude CLI not found' }]);
      expect(seen!.cwd).toBe(dir);
      expect(JSON.parse(seen!.stdin).message.content).toBe('go');
      // MCP tool schemas must be loaded up front: the agent may not use ToolSearch.
      expect(seen!.env?.ENABLE_TOOL_SEARCH).toBe('false');
      expect(seen!.args[seen!.args.indexOf('--allowedTools') + 1]).not.toContain('ToolSearch');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('asks Claude Code to shrink the conversation with a /compact message to the same process', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-ag-'));
    const sent: string[] = [];
    const runner: ProcessRunner = () => {
      async function* lines(): AsyncGenerator<string> { yield j({ type: 'result', is_error: false, result: 'ok' }); }
      return { lines: lines(), send: (m) => { sent.push(m); }, endInput: () => {}, kill: () => {}, exited: Promise.resolve({ code: 0 }) };
    };
    try {
      const s = await startAgent({ claudeBin: 'claude', mcpServerPath: '/b.mjs', mcpEnv: {}, workspaceDir: dir }, { prompt: 'go', sessionEnv: {} }, runner);
      s.compact!();
      expect(sent.map((m) => JSON.parse(m).message.content)).toEqual(['/compact']);
      for await (const _ of s.events) { /* drain */ }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  /** A runner whose CLI prints `init` with this mobpilot status, then the turn the model would take. */
  const initRunner = (status: string, killed: { n: number }, seen: { env?: NodeJS.ProcessEnv } = {}): ProcessRunner => (_c, _a, _s, opts) => {
    seen.env = opts.env;
    async function* lines(): AsyncGenerator<string> {
      yield j({ type: 'system', subtype: 'init', session_id: 'c1', tools: ['Read'], mcp_servers: [{ name: 'mobpilot', status }] });
      yield j({ type: 'assistant', message: { content: [{ type: 'text', text: 'The MobPilot tools are disconnected.' }] } });
      yield j({ type: 'result', is_error: false, result: 'done' });
    }
    return { lines: lines(), send: () => {}, endInput: () => {}, kill: () => { killed.n++; }, exited: Promise.resolve({ code: 1, error: 'killed' }) };
  };

  const collect = async (runner: ProcessRunner): Promise<unknown[]> => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-ag-'));
    try {
      const s = await startAgent({ claudeBin: 'claude', mcpServerPath: '/b.mjs', mcpEnv: {}, workspaceDir: dir },
        { prompt: 'continue', sessionEnv: {}, resume: 'c1' }, runner);
      const evs: unknown[] = [];
      for await (const e of s.events) evs.push(e);
      return evs;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  it('stops a session whose mobpilot tools did not connect, before the model works without them', async () => {
    const killed = { n: 0 };
    const evs = await collect(initRunner('failed', killed));
    expect(evs).toHaveLength(2);
    expect(evs[0]).toMatchObject({ kind: 'init', claudeSessionId: 'c1' });
    expect(evs[1]).toMatchObject({ kind: 'error' });
    expect((evs[1] as { message: string }).message).toMatch(/tools did not connect/);
    expect(killed.n).toBeGreaterThan(0);
  });

  it("reports each turn's own cost and tokens, though the CLI reports running totals for its process", async () => {
    const usage = (input: number, output: number, cacheRead: number, cacheWrite: number) => ({ m: { inputTokens: input, outputTokens: output, cacheReadInputTokens: cacheRead, cacheCreationInputTokens: cacheWrite } });
    const runner: ProcessRunner = () => {
      async function* lines(): AsyncGenerator<string> {
        // Three turns in one process; the totals only grow. (Cost figures from a real session log: 28.4036405 → 42.3590065.)
        yield j({ type: 'result', is_error: false, result: 'one', total_cost_usd: 28.4036405, modelUsage: usage(100, 2000, 300_000, 50_000) });
        yield j({ type: 'result', is_error: false, result: 'two', total_cost_usd: 42.3590065, modelUsage: usage(130, 2600, 520_000, 61_000) });
        yield j({ type: 'result', is_error: false, result: 'three', total_cost_usd: 42.3590065, modelUsage: usage(130, 2600, 520_000, 61_000) });
      }
      return { lines: lines(), send: () => {}, endInput: () => {}, kill: () => {}, exited: Promise.resolve({ code: 0 }) };
    };
    const evs = (await collect(runner)) as Record<string, unknown>[];
    expect(evs.map((e) => e['turnCostUsd'])).toEqual([28.403641, 13.955366, 0]);
    expect(evs.map((e) => e['tokens'])).toEqual([
      { input: 100, output: 2000, cacheRead: 300_000, cacheWrite: 50_000 },
      { input: 30, output: 600, cacheRead: 220_000, cacheWrite: 11_000 },
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ]);
    // The running totals stay in the stream; the session log keeps only what each turn used.
    expect(evs.every((e) => !('processTokens' in e))).toBe(true);
    expect(evs[1]).toMatchObject({ costUsd: 42.3590065 });
  });

  it('counts a new process from zero, and takes a lower total as a fresh count', () => {
    const t = (n: number) => ({ input: n, output: n, cacheRead: n, cacheWrite: n });
    const result = { kind: 'result' as const, isError: false, summary: '' };
    // A resumed session starts a new process: its first turn is its whole total.
    expect(meterTurn({}, { ...result, costUsd: 1.1982698, processTokens: t(10) }).event).toMatchObject({ turnCostUsd: 1.19827, tokens: t(10) });
    // A total below the previous one means the count started again.
    const { event, next } = meterTurn({ costUsd: 5, tokens: t(50) }, { ...result, costUsd: 0.5, processTokens: t(8) });
    expect(event).toMatchObject({ turnCostUsd: 0.5, tokens: t(8) });
    expect(next).toEqual({ costUsd: 0.5, tokens: t(8) });
    // Without `modelUsage` the turn's own `usage` stands; without a cost there is no turn cost.
    const plain = meterTurn({}, { ...result, tokens: t(3) }).event;
    expect(plain).toEqual({ ...result, tokens: t(3) });
  });

  it('reads the mobpilot status: only a settled failure, or no mobpilot entry at all, counts as missing', () => {
    expect(missingMcpServer([{ name: 'mobpilot', status: 'failed' }])).toBe('failed');
    expect(missingMcpServer([{ name: 'other', status: 'connected' }])).toBe('not registered');
    expect(missingMcpServer([{ name: 'mobpilot', status: 'connected' }])).toBeUndefined();
    expect(missingMcpServer([{ name: 'mobpilot', status: 'pending' }])).toBeUndefined();
    expect(missingMcpServer(undefined)).toBeUndefined(); // an older CLI that reports no statuses
  });

  it('runs normally when the mobpilot tools connected', async () => {
    const evs = await collect(initRunner('connected', { n: 0 }));
    expect(evs.map((e) => (e as { kind: string }).kind)).toEqual(['init', 'text', 'result']);
  });

  it('gives the MCP server time to connect while a long conversation is loaded for --resume', async () => {
    // A 2.1 GB transcript kept the CLI busy ~48 s, past the old 30 s limit, and the session lost its tools.
    const seen: { env?: NodeJS.ProcessEnv } = {};
    await collect(initRunner('connected', { n: 0 }, seen));
    expect(Number(seen.env?.MCP_TIMEOUT)).toBeGreaterThanOrEqual(120_000);
  });
});

describe('buildRunPrompt', () => {
  it('includes target, docs and mode', () => {
    const p = buildRunPrompt({
      project: { id: 'p', name: 'Shop', platform: 'android', appPackage: 'com.shop', env: 'UAT', module: 'CART', description: '', agentInstructions: 'Use test user A', createdAt: '', updatedAt: '' },
      docs: [{ id: 'd', projectId: 'p', name: 'SOW.pdf', kind: 'sow', mime: 'application/pdf', size: 1, path: '/x/SOW.pdf', addedAt: '' }],
      mode: 'kickoff', goal: '', deviceId: 'emulator-5554',
    });
    expect(p).toContain('Android app com.shop on device emulator-5554');
    expect(p).toContain('SOW.pdf (sow) → /x/SOW.pdf');
    expect(p).toContain('KICKOFF');
    expect(p).toContain('Use test user A');
  });

  it('names the app for the device: the iOS bundle ID on an iPhone, both IDs before a device is picked', () => {
    const project = { id: 'p', name: 'Shop', platform: 'android' as const, appPackage: 'com.shop', iosBundleId: 'com.shop.ios', env: 'UAT' as const, module: 'CART', description: '', agentInstructions: '', createdAt: '', updatedAt: '' };
    const udid = '00008110-001A2C3E0E12801E';
    const onIphone = buildRunPrompt({ project, docs: [], mode: 'explore', goal: '', deviceId: udid, devicePlatform: 'ios' });
    expect(onIphone).toContain(`iPhone app com.shop.ios on iPhone ${udid}`);
    expect(onIphone).toContain('iphone-testing section');
    expect(onIphone).not.toContain('Android app');
    expect(buildRunPrompt({ project, docs: [], mode: 'explore', goal: '', deviceId: 'emulator-5554', devicePlatform: 'android' })).toContain('Android app com.shop on device emulator-5554');
    expect(buildRunPrompt({ project, docs: [], mode: 'explore', goal: '' })).toContain('Mobile app (Android com.shop, iOS com.shop.ios) (no device selected');
    const iosOnly = { ...project, appPackage: undefined };
    expect(buildRunPrompt({ project: iosOnly, docs: [], mode: 'explore', goal: '', deviceId: 'emulator-5554', devicePlatform: 'android' })).toContain('Android app (Android package not set — ask me)');
  });
});

describe('Windows claude launch', () => {
  const env = { PATH: 'x' };
  it('leaves non-Windows and .exe commands alone', () => {
    expect(resolveWindowsShim('claude', ['-p'], env, 'linux')).toMatchObject({ command: 'claude', shell: false });
    expect(resolveWindowsShim('C:\\u\\claude.exe', ['-p'], env, 'win32')).toMatchObject({ shell: false });
  });
  it('runs the npm shim\'s cli.js directly so args with spaces survive', () => {
    const r = resolveWindowsShim('C:\\Users\\John Doe\\AppData\\Roaming\\npm\\claude.cmd', ['--append-system-prompt', 'You are a QA agent'], env, 'win32', () => true);
    expect(r.shell).toBe(false);
    expect(r.args[0]).toMatch(/claude-code[\\/]cli\.js$/);
    expect(r.args.slice(1)).toEqual(['--append-system-prompt', 'You are a QA agent']);
    expect(r.env['ELECTRON_RUN_AS_NODE']).toBe('1');
  });
  it('quotes every argument when it must go through cmd.exe', () => {
    const r = resolveWindowsShim('claude.cmd', ['--mcp-config', 'C:\\Users\\A B\\mcp.json', 'say "hi" 100%'], env, 'win32', () => false);
    expect(r.shell).toBe(true);
    expect(r.args).toEqual(['--mcp-config', '"C:\\Users\\A B\\mcp.json"', '"say ""hi"" 100"%""']);
    expect(cmdQuote('--verbose')).toBe('--verbose');
  });
});
