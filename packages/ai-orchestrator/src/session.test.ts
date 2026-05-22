import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runAgent, type AgentConfig } from './session';
import type { ProcessRunner } from './process';

const config: AgentConfig = {
  claudeBin: 'claude',
  mcpServerPath: '/opt/mobpilot-mcp/index.js',
  apiBaseUrl: 'http://127.0.0.1:8686',
};

describe('runAgent', () => {
  it('parses the claude stream into AgentEvents', async () => {
    const lines = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
      }),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok' }),
    ];
    const fakeRunner: ProcessRunner = async function* () {
      for (const l of lines) yield l;
    };
    const events = [];
    for await (const event of runAgent('test the login flow', config, fakeRunner)) {
      events.push(event);
    }
    expect(events).toEqual([
      { kind: 'init', sessionId: 's1' },
      { kind: 'text', text: 'hi' },
      { kind: 'result', isError: false, summary: 'ok' },
    ]);
  });

  it('passes the goal to the runner as a stream-json user message', async () => {
    let receivedStdin = '';
    let receivedArgs: string[] = [];
    const fakeRunner: ProcessRunner = async function* (_cmd, args, stdin) {
      receivedArgs = args;
      receivedStdin = stdin;
    };
    for await (const _ of runAgent('do the thing', config, fakeRunner)) { /* drain */ }
    expect(JSON.parse(receivedStdin.trim())).toEqual({
      type: 'user',
      message: { role: 'user', content: 'do the thing' },
    });
    expect(receivedArgs).toContain('--mcp-config');
  });

  it('cleans up its temp mcp-config dir when the consumer stops early', async () => {
    const lines = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
      JSON.stringify({
        type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'a' }] },
      }),
      JSON.stringify({
        type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'b' }] },
      }),
    ];
    const fakeRunner: ProcessRunner = async function* () {
      for (const l of lines) yield l;
    };
    for await (const _event of runAgent('goal', config, fakeRunner)) {
      break; // stop after the first event — triggers the generator's finally
    }
    const leftovers = readdirSync(tmpdir()).filter((d) => d.startsWith('mobpilot-agent-'));
    expect(leftovers).toEqual([]);
  });
});
