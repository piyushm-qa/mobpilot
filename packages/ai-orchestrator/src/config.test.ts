import { describe, it, expect } from 'vitest';
import { buildMcpConfig, buildClaudeArgs } from './config';

describe('buildMcpConfig', () => {
  it('points an mcp server entry at the mcp-server path with the API env', () => {
    const config = buildMcpConfig('/opt/mobpilot-mcp/index.js', 'http://127.0.0.1:8686');
    expect(config).toEqual({
      mcpServers: {
        mobpilot: {
          command: 'node',
          args: ['/opt/mobpilot-mcp/index.js'],
          env: { MOBPILOT_API: 'http://127.0.0.1:8686' },
        },
      },
    });
  });
});

describe('buildClaudeArgs', () => {
  it('builds headless stream-json args with the mcp config attached', () => {
    const args = buildClaudeArgs('/tmp/mcp-abc.json');
    expect(args).toContain('--print');
    expect(args).toContain('--output-format');
    expect(args).toContain('stream-json');
    expect(args).toContain('--input-format');
    expect(args).toContain('--mcp-config');
    expect(args).toContain('/tmp/mcp-abc.json');
    expect(args).toContain('--allowedTools');
    const allowed = args[args.indexOf('--allowedTools') + 1];
    expect(allowed).toContain('mcp__mobpilot__');
  });
});
