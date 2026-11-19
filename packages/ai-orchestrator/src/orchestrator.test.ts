import { resolveWindowsShim, cmdQuote } from './process';
import { mkdtemp, readFile, readdir, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UNTRUSTED_RULE } from '@mobpilot/shared';
import { parseAgentEvent } from './stream-json';
import { buildClaudeArgs } from './config';
import { startAgent } from './session';
import { ensureAgentWorkspace } from './workspace';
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

  it('ignores noise', () => {
    expect(parseAgentEvent('')).toEqual([]);
    expect(parseAgentEvent('not json')).toEqual([]);
    expect(parseAgentEvent(j({ type: 'rate_limit_event' }))).toEqual([]);
    expect(parseAgentEvent(j({ type: 'assistant', message: { content: [{ type: 'text', text: '  ' }] } }))).toEqual([]);
  });
});

describe('buildClaudeArgs', () => {
  it('locks tools down and wires docs + resume', () => {
    const a = buildClaudeArgs({ mcpConfigPath: '/m.json', addDirs: ['/docs'], resume: 'abc', model: 'sonnet' });
    expect(a).toContain('--include-partial-messages');
    expect(a[a.indexOf('--setting-sources') + 1]).toBe('project');
    expect(a[a.indexOf('--allowedTools') + 1]).not.toContain('Bash');
    expect(a[a.indexOf('--disallowedTools') + 1]).toContain('AskUserQuestion');
    expect(a.slice(-6)).toEqual(['--model', 'sonnet', '--add-dir', '/docs', '--resume', 'abc']);
    expect(buildClaudeArgs({ mcpConfigPath: '/m', allowBash: true }).join(' ')).toContain(',Bash');
    expect(a[a.indexOf('--append-system-prompt') + 1]).toContain(UNTRUSTED_RULE);
  });
});

describe('workspace', () => {
  it('adds the shipped QA skills next to the built-in ones; built-ins win on a name clash', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-ws-'));
    const extra = await mkdtemp(join(tmpdir(), 'mp-qa-'));
    try {
      await mkdir(join(extra, 'exploratory-testing', 'references'), { recursive: true });
      await writeFile(join(extra, 'exploratory-testing', 'SKILL.md'), '---\nname: exploratory-testing\n---\nbody');
      await writeFile(join(extra, 'exploratory-testing', 'references', 'heuristics.md'), 'SFDPOT');
      await mkdir(join(extra, 'bug-reporter'), { recursive: true });
      await writeFile(join(extra, 'bug-reporter', 'SKILL.md'), 'NOT the MobPilot one');
      await mkdir(join(extra, 'not-a-skill'), { recursive: true }); // no SKILL.md: ignored
      await writeFile(join(extra, 'README.md'), 'readme');
      await ensureAgentWorkspace(dir, extra);
      const names = await readdir(join(dir, '.claude', 'skills'));
      expect(names).toContain('exploratory-testing');
      expect(names).not.toContain('not-a-skill');
      expect(await readFile(join(dir, '.claude', 'skills', 'exploratory-testing', 'references', 'heuristics.md'), 'utf8')).toBe('SFDPOT');
      expect(await readFile(join(dir, '.claude', 'skills', 'bug-reporter', 'SKILL.md'), 'utf8')).toContain('name: bug-reporter');
      expect(await readFile(join(dir, '.claude', 'skills', 'bug-reporter', 'SKILL.md'), 'utf8')).not.toContain('NOT the MobPilot one');
      // A second run (as at every session start) keeps them; dropping the source removes them.
      await ensureAgentWorkspace(dir, extra);
      expect(await readdir(join(dir, '.claude', 'skills'))).toContain('exploratory-testing');
      await ensureAgentWorkspace(dir);
      expect(await readdir(join(dir, '.claude', 'skills'))).not.toContain('exploratory-testing');
    } finally {
      await rm(dir, { recursive: true, force: true });
      await rm(extra, { recursive: true, force: true });
    }
  });

  it('writes skills and removes stale ones', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-ws-'));
    try {
      await mkdir(join(dir, '.claude', 'skills', 'old-skill'), { recursive: true });
      await writeFile(join(dir, '.claude', 'skills', 'old-skill', 'SKILL.md'), 'x');
      await ensureAgentWorkspace(dir);
      const names = await readdir(join(dir, '.claude', 'skills'));
      expect(names).not.toContain('old-skill');
      expect(names).toContain('appium-script-author');
      const md = await readFile(join(dir, '.claude', 'skills', 'appium-script-author', 'SKILL.md'), 'utf8');
      expect(md.startsWith('---\nname: appium-script-author\n')).toBe(true);
      // Every shipped skill and the workspace CLAUDE.md carry the untrusted-content rule.
      for (const name of names) {
        const skill = await readFile(join(dir, '.claude', 'skills', name, 'SKILL.md'), 'utf8');
        expect(skill, name).toContain(UNTRUSTED_RULE);
      }
      expect(await readFile(join(dir, 'CLAUDE.md'), 'utf8')).toContain(UNTRUSTED_RULE);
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
