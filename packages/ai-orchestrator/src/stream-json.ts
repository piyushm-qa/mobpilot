import type { AgentEvent, TodoItem } from '@mobpilot/shared';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

type Image = { data: string; mimeType: string };

/** Flattens a tool_result `content` field (string, or array of blocks) to text + images. */
function extractContent(content: unknown): { text: string; images: Image[] } {
  if (typeof content === 'string') return { text: content, images: [] };
  const out = { text: '', images: [] as Image[] };
  if (!Array.isArray(content)) return out;
  for (const b of content) {
    if (!isObj(b)) continue;
    if (typeof b['text'] === 'string') {
      out.text += (out.text ? '\n' : '') + b['text'];
    } else if (b['type'] === 'image' && typeof b['data'] === 'string') {
      out.images.push({ data: b['data'], mimeType: typeof b['mimeType'] === 'string' ? b['mimeType'] : 'image/png' });
    } else if (isObj(b['source']) && b['source']['type'] === 'base64' && typeof b['source']['data'] === 'string') {
      const src = b['source'];
      out.images.push({ data: src['data'] as string, mimeType: typeof src['media_type'] === 'string' ? src['media_type'] : 'image/png' });
    }
  }
  return out;
}

function todosFrom(input: unknown): TodoItem[] | null {
  if (!isObj(input) || !Array.isArray(input['todos'])) return null;
  return input['todos'].filter(isObj).map((t) => ({
    content: String(t['content'] ?? ''),
    status: t['status'] === 'completed' || t['status'] === 'in_progress' ? t['status'] : 'pending',
    activeForm: typeof t['activeForm'] === 'string' ? t['activeForm'] : undefined,
  }));
}

/**
 * Parses one NDJSON line from `claude -p --output-format stream-json
 * --include-partial-messages` into MobPilot AgentEvents.
 */
export function parseAgentEvent(line: string): AgentEvent[] {
  const trimmed = line.trim();
  if (!trimmed) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(trimmed); } catch { return []; }
  if (!isObj(parsed)) return [];

  switch (parsed['type']) {
    case 'system': {
      if (parsed['subtype'] !== 'init') return [];
      const servers = parsed['mcp_servers'];
      return [{
        kind: 'init',
        claudeSessionId: String(parsed['session_id'] ?? ''),
        model: typeof parsed['model'] === 'string' ? parsed['model'] : undefined,
        tools: Array.isArray(parsed['tools']) ? parsed['tools'].map(String) : undefined,
        ...(Array.isArray(servers) ? {
          mcpServers: servers
            .filter((s): s is Obj => isObj(s) && typeof s['name'] === 'string' && typeof s['status'] === 'string')
            .map((s) => ({ name: s['name'] as string, status: s['status'] as string })),
        } : {}),
      }];
    }

    case 'stream_event': {
      const ev = parsed['event'];
      if (!isObj(ev) || ev['type'] !== 'content_block_delta' || !isObj(ev['delta'])) return [];
      const d = ev['delta'];
      if (d['type'] === 'text_delta' && typeof d['text'] === 'string') return [{ kind: 'text_delta', text: d['text'] }];
      return [];
    }

    case 'assistant': {
      const message = parsed['message'];
      if (!isObj(message) || !Array.isArray(message['content'])) return [];
      const messageId = typeof message['id'] === 'string' ? message['id'] : undefined;
      const events: AgentEvent[] = [];
      for (const block of message['content']) {
        if (!isObj(block)) continue;
        if (block['type'] === 'text' && String(block['text'] ?? '').trim()) {
          events.push({ kind: 'text', text: String(block['text']), messageId });
        } else if (block['type'] === 'thinking' && typeof block['thinking'] === 'string' && block['thinking'].trim()) {
          events.push({ kind: 'thinking', text: block['thinking'] });
        } else if (block['type'] === 'tool_use') {
          const toolName = String(block['name'] ?? '');
          events.push({ kind: 'tool_use', toolUseId: String(block['id'] ?? ''), toolName, input: block['input'] });
          if (toolName === 'TodoWrite') {
            const todos = todosFrom(block['input']);
            if (todos) events.push({ kind: 'todos', todos });
          }
        }
      }
      return events;
    }

    case 'user': {
      const message = parsed['message'];
      if (!isObj(message) || !Array.isArray(message['content'])) return [];
      const events: AgentEvent[] = [];
      for (const block of message['content']) {
        if (isObj(block) && block['type'] === 'tool_result') {
          const { text, images } = extractContent(block['content']);
          events.push({
            kind: 'tool_result',
            toolUseId: String(block['tool_use_id'] ?? ''),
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
        costUsd: typeof parsed['total_cost_usd'] === 'number' ? parsed['total_cost_usd'] : undefined,
        durationMs: typeof parsed['duration_ms'] === 'number' ? parsed['duration_ms'] : undefined,
      }];

    default:
      return [];
  }
}
