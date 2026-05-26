export interface ToolResultImage {
  /** base64-encoded image data (no data: prefix). */
  data: string;
  /** e.g. 'image/png' */
  mimeType: string;
}

export type AgentEvent =
  | { kind: 'init'; sessionId: string }
  | { kind: 'text'; text: string }
  | { kind: 'tool_use'; toolName: string; input: unknown }
  | { kind: 'tool_result'; isError: boolean; text: string; images?: ToolResultImage[] }
  | { kind: 'result'; isError: boolean; summary: string }
  | { kind: 'unknown'; raw: unknown };

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object';

/** Flattens a tool_result `content` field (string, or array of blocks) to text + images. */
function extractContent(content: unknown): { text: string; images: ToolResultImage[] } {
  if (typeof content === 'string') return { text: content, images: [] };
  const out = { text: '', images: [] as ToolResultImage[] };
  if (!Array.isArray(content)) return out;
  for (const b of content) {
    if (!isObj(b)) continue;
    if (typeof b['text'] === 'string') {
      out.text += b['text'];
    } else if (b['type'] === 'image' && typeof b['data'] === 'string') {
      out.images.push({
        data: b['data'] as string,
        mimeType: typeof b['mimeType'] === 'string' ? (b['mimeType'] as string) : 'image/png',
      });
    } else if (isObj(b['source']) && (b['source'] as Obj)['type'] === 'base64'
               && typeof (b['source'] as Obj)['data'] === 'string') {
      // Some clients shape image blocks as { type: "image", source: { type: "base64", data, media_type } }
      const src = b['source'] as Obj;
      out.images.push({
        data: src['data'] as string,
        mimeType: typeof src['media_type'] === 'string'
          ? (src['media_type'] as string)
          : 'image/png',
      });
    }
  }
  return out;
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
          const { text, images } = extractContent(block['content']);
          events.push({
            kind: 'tool_result',
            isError: Boolean(block['is_error']),
            text,
            ...(images.length > 0 ? { images } : {}),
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
