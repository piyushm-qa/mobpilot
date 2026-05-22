export type AgentEvent =
  | { kind: 'init'; sessionId: string }
  | { kind: 'text'; text: string }
  | { kind: 'tool_use'; toolName: string; input: unknown }
  | { kind: 'tool_result'; isError: boolean; text: string }
  | { kind: 'result'; isError: boolean; summary: string }
  | { kind: 'unknown'; raw: unknown };

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object';

/** Flattens a tool_result `content` field (string, or array of text blocks) to text. */
function extractText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => (isObj(b) && typeof b['text'] === 'string' ? b['text'] : ''))
      .join('');
  }
  return '';
}

/** Parses one NDJSON line from `claude --output-format stream-json` into AgentEvents. */
export function parseAgentEvent(line: string): AgentEvent[] {
  const trimmed = line.trim();
  if (trimmed.length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  if (!isObj(parsed) || Array.isArray(parsed)) return [];

  switch (parsed['type']) {
    case 'system':
      return parsed['subtype'] === 'init'
        ? [{ kind: 'init', sessionId: String(parsed['session_id'] ?? '') }]
        : [];
    case 'assistant': {
      const message = parsed['message'];
      const content = isObj(message) ? message['content'] : undefined;
      if (!Array.isArray(content)) return [];
      const events: AgentEvent[] = [];
      for (const block of content) {
        if (!isObj(block)) continue;
        if (block['type'] === 'text') {
          events.push({ kind: 'text', text: String(block['text'] ?? '') });
        } else if (block['type'] === 'tool_use') {
          events.push({
            kind: 'tool_use',
            toolName: String(block['name'] ?? ''),
            input: block['input'],
          });
        }
      }
      return events;
    }
    case 'user': {
      const message = parsed['message'];
      const content = isObj(message) ? message['content'] : undefined;
      if (!Array.isArray(content)) return [];
      const events: AgentEvent[] = [];
      for (const block of content) {
        if (isObj(block) && block['type'] === 'tool_result') {
          events.push({
            kind: 'tool_result',
            isError: Boolean(block['is_error']),
            text: extractText(block['content']),
          });
        }
      }
      return events;
    }
    case 'result':
      return [{
        kind: 'result',
        isError: Boolean(parsed['is_error']),
        summary: String(parsed['result'] ?? parsed['subtype'] ?? ''),
      }];
    default:
      return [{ kind: 'unknown', raw: parsed }];
  }
}
