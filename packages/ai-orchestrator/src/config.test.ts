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

    const outIdx = args.indexOf('--output-format');
    expect(outIdx).not.toBe(-1);
    expect(args[outIdx + 1]).toBe('stream-json');

    const inIdx = args.indexOf('--input-format');
    expect(inIdx).not.toBe(-1);
    expect(args[inIdx + 1]).toBe('stream-json');

    const mcpIdx = args.indexOf('--mcp-config');
    expect(mcpIdx).not.toBe(-1);
    expect(args[mcpIdx + 1]).toBe('/tmp/mcp-abc.json');

    const allowIdx = args.indexOf('--allowedTools');
    expect(allowIdx).not.toBe(-1);
    expect(args[allowIdx + 1]).toContain('mcp__mobpilot__');
  });
});
