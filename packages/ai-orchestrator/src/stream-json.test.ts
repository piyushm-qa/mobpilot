import { describe, it, expect } from 'vitest';
import { parseAgentEvent } from './stream-json';

describe('parseAgentEvent', () => {
  it('parses a system/init line', () => {
    const events = parseAgentEvent(
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'abc' }),
    );
    expect(events).toEqual([{ kind: 'init', sessionId: 'abc' }]);
  });

  it('splits an assistant message into text and tool_use events', () => {
    const events = parseAgentEvent(JSON.stringify({
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Launching app' },
          { type: 'tool_use', id: 't1', name: 'execute_dsl', input: { deviceId: 'EMU1' } },
        ],
      },
    }));
    expect(events).toEqual([
      { kind: 'text', text: 'Launching app' },
      { kind: 'tool_use', toolName: 'execute_dsl', input: { deviceId: 'EMU1' } },
    ]);
  });

  it('parses a tool_result inside a user message', () => {
    const events = parseAgentEvent(JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', is_error: false,
            content: [{ type: 'text', text: 'done' }] },
        ],
      },
    }));
    expect(events).toEqual([{ kind: 'tool_result', isError: false, text: 'done' }]);
  });

  it('parses a result line', () => {
    const events = parseAgentEvent(
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'All passed' }),
    );
    expect(events).toEqual([{ kind: 'result', isError: false, summary: 'All passed' }]);
  });

  it('returns [] for blank lines and invalid JSON', () => {
    expect(parseAgentEvent('')).toEqual([]);
    expect(parseAgentEvent('not json')).toEqual([]);
  });

  it('degrades safely on unrecognised or malformed shapes', () => {
    // a system event that is not 'init'
    expect(parseAgentEvent(JSON.stringify({ type: 'system', subtype: 'error' }))).toEqual([]);
    // a top-level JSON array, not an object
    expect(parseAgentEvent('[1,2,3]')).toEqual([]);
    // an assistant message whose content is not an array
    expect(parseAgentEvent(JSON.stringify({
      type: 'assistant', message: { role: 'assistant', content: 'oops' },
    }))).toEqual([]);
    // a result event flagged as an error
    expect(parseAgentEvent(JSON.stringify({
      type: 'result', subtype: 'error', is_error: true, result: 'failed',
    }))).toEqual([{ kind: 'result', isError: true, summary: 'failed' }]);
  });
});
