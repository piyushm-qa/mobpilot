import { resolveWindowsShim, cmdQuote } from './process';
import { mkdtemp, readFile, readdir, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UNTRUSTED_RULE } from '@mobpilot/shared';
import { parseAgentEvent } from './stream-json';
import { buildClaudeArgs } from './config';
import { missingMcpServer, startAgent } from './session';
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
