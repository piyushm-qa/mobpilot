import { HELPER_TOOLS, type AccountUsage, type AgentEvent, type TodoItem, type TokenUsage } from '@mobpilot/shared';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

type Image = { data: string; mimeType: string };

/** Flattens a tool result's `content` field (string, or array of blocks; Claude's and MCP's) to text + images. */
export function extractContent(content: unknown): { text: string; images: Image[] } {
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

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** The result's `usage`: this turn's tokens on the session's own model. */
function turnTokens(usage: unknown): TokenUsage | undefined {
  if (!isObj(usage)) return undefined;
  return {
    input: count(usage['input_tokens']),
    output: count(usage['output_tokens']),
    cacheRead: count(usage['cache_read_input_tokens']),
    cacheWrite: count(usage['cache_creation_input_tokens']),
  };
}

/**
 * The result's `modelUsage`: every model the CLI called in this process (its own side calls included), as
 * running totals for the process. Summed over the models.
 */
function modelTokens(modelUsage: unknown): TokenUsage | undefined {
  if (!isObj(modelUsage)) return undefined;
  const models = Object.values(modelUsage).filter(isObj);
  if (!models.length) return undefined;
  const sum: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const m of models) {
    sum.input += count(m['inputTokens']);
    sum.output += count(m['outputTokens']);
    sum.cacheRead += count(m['cacheReadInputTokens']);
    sum.cacheWrite += count(m['cacheCreationInputTokens']);
  }
  return sum;
}

/**
 * The context window of the model the conversation runs on, from the result's `modelUsage`: the one that read the most,
 * since the CLI's own side calls (titles, summaries) read little.
 */
function mainWindow(modelUsage: unknown): number | undefined {
  if (!isObj(modelUsage)) return undefined;
  const read = (m: Record<string, unknown>): number => count(m['inputTokens']) + count(m['cacheReadInputTokens']) + count(m['cacheCreationInputTokens']);
  const main = Object.values(modelUsage).filter(isObj).sort((a, b) => read(b) - read(a))[0];
  const w = main ? count(main['contextWindow']) : 0;
  return w > 0 ? w : undefined;
}

/** A helper's state in the CLI's task lines: completed is done; failed, killed and the like are errors. */
const helperStatus = (status: unknown): 'running' | 'done' | 'error' =>
  status === 'completed' ? 'done' : status === 'running' || status === 'pending' || status === undefined ? 'running' : 'error';

/** Seconds (or milliseconds) since 1970 as an ISO time. */
export function epochIso(v: unknown): string | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return new Date(n > 1e12 ? n : n * 1000).toISOString();
}

/** Claude Code's names for its limits, in words. */
function limitWords(type: unknown): string | undefined {
  const words: Record<string, string> = { five_hour: '5-hour limit', seven_day: 'weekly limit', seven_day_opus: 'weekly Opus limit', seven_day_sonnet: 'weekly Sonnet limit' };
  return typeof type === 'string' && type ? words[type] ?? `${type.replace(/_/g, ' ')} limit` : undefined;
}

/** Claude Code's windows, in the words its own `/usage` uses (the accounts list merges the two by these names). */
const CLAUDE_WINDOWS: Record<string, string> = { five_hour: 'Current session', seven_day: 'Current week' };

/** A share of a limit (Claude Code says 0–1; past 1 when use ran over) as a percentage, 0–100. */
const percentOf = (share: unknown): number | undefined =>
  typeof share === 'number' && Number.isFinite(share) && share >= 0 ? Math.min(100, Math.round(share * 1000) / 10) : undefined;

/**
 * How much of its 5-hour and weekly limits a Claude plan has used, from a rate-limit event: each window in
 * `unifiedWindows` (Claude Code 2.1.33x reads them from the API's anthropic-ratelimit-unified-* headers), else the one
 * limit the event is about. Nothing for API keys, whose events carry none.
 */
export function claudeUsage(info: Obj): AccountUsage[] {
  const windows = isObj(info['unifiedWindows']) ? info['unifiedWindows'] : undefined;
  const out: AccountUsage[] = [];
  if (windows) {
    for (const [key, what] of Object.entries(CLAUDE_WINDOWS)) {
      const w = windows[key];
      const usedPercent = isObj(w) ? percentOf(w['utilization']) : undefined;
      if (!isObj(w) || usedPercent === undefined) continue;
      const resetsAt = epochIso(w['resetsAt']);
      out.push({ what, usedPercent, ...(resetsAt ? { resetsAt } : {}) });
    }
    if (out.length) return out;
  }
  const what = typeof info['rateLimitType'] === 'string' ? CLAUDE_WINDOWS[info['rateLimitType']] : undefined;
  const usedPercent = percentOf(info['utilization']);
  if (!what || usedPercent === undefined) return [];
  const resetsAt = epochIso(info['resetsAt']);
  return [{ what, usedPercent, ...(resetsAt ? { resetsAt } : {}) }];
}

/**
 * A failed turn's text that says the account can't go on: a limit (also an API key's 429 or empty credit), or a
 * sign-in or key that stopped working. Only for failed turns, so an agent writing about an app's limits never counts.
 */
export function accountEnded(said: string): Extract<AgentEvent, { kind: 'limit' }> | undefined {
  const old = /usage limit reached\|(\d+)/i.exec(said);
  if (old) return { kind: 'limit', ...(epochIso(old[1]) ? { resetsAt: epochIso(old[1])! } : {}) };
  if (/hit your [\w -]{0,30}limit|usage limit|credit balance is too low|\b429\b|rate limit/i.test(said)) {
    const what = /hit your ([\w -]{0,30}limit)/i.exec(said)?.[1] ?? (/credit balance/i.test(said) ? 'credit balance' : undefined);
    return { kind: 'limit', ...(what ? { what } : {}) };
  }
  if (/invalid api key|please run \/login|not logged in|oauth token (?:has )?expired|authentication_error|\b401\b/i.test(said)) return { kind: 'limit', signedOut: true };
  return undefined;
}

/**
 * A failed turn's text that says the conversation no longer fits the model's context window. Claude Code 2.1 ends the
 * turn with "Prompt is too long · the request is ~N tokens (limit M) …" and does not shrink the conversation by itself.
 */
export const tooLong = (said: string): boolean => /^\s*prompt is too long\b/i.test(said);

const count0 = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/**
 * Why a turn failed before it began. Claude Code 2.1.335 gives no "result" text then, only "errors" (such as "No
 * conversation found with session ID: …") and a startup_failure_reason. A resume whose conversation is gone always
 * says so in these words, which is what MobPilot looks for to carry the session on from its own record.
 */
const failedStart = (parsed: Obj): string | undefined => {
  if (parsed['is_error'] !== true) return undefined;
  const errors = Array.isArray(parsed['errors']) ? parsed['errors'].filter((e): e is string => typeof e === 'string' && e.trim() !== '') : [];
  const said = errors.join('\n');
  if (parsed['startup_failure_reason'] === 'resume_target_not_found' && !/no conversation found/i.test(said)) {
    return `No conversation found to carry on.${said ? ` ${said}` : ''}`;
  }
  return said || undefined;
};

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

  // A Claude Code helper's (sub-agent's) own steps name the Agent/Task tool call that started it.
  const parent = typeof parsed['parent_tool_use_id'] === 'string' && parsed['parent_tool_use_id'] ? parsed['parent_tool_use_id'] : undefined;
  const helperStep = parent ? { parentToolUseId: parent } : {};

  switch (parsed['type']) {
    case 'system': {
      const sub = parsed['subtype'];
      // Helper lifecycle: started (maybe in the background), progress lines, and its end with a summary.
      if ((sub === 'task_started' || sub === 'task_progress' || sub === 'task_notification') && typeof parsed['tool_use_id'] === 'string') {
        const id = parsed['tool_use_id'];
        const description = typeof parsed['description'] === 'string' ? parsed['description'] : undefined;
        const type = typeof parsed['subagent_type'] === 'string' ? parsed['subagent_type'] : undefined;
        if (sub === 'task_started') {
          return [{ kind: 'helper', id, status: 'running', ...(type ? { type } : {}), ...(description ? { description } : {}), ...(parsed['is_backgrounded'] === true ? { background: true } : {}) }];
        }
        if (sub === 'task_progress') {
          return [{ kind: 'helper', id, status: 'running', ...(description ? { summary: description.slice(0, 300) } : {}) }];
        }
        const summary = typeof parsed['summary'] === 'string' ? parsed['summary'].slice(0, 500) : undefined;
        return [{ kind: 'helper', id, status: helperStatus(parsed['status']), ...(summary ? { summary } : {}) }];
      }
      if (sub === 'compact_boundary') {
        // The conversation was shrunk: by Claude Code itself near the window's end, or on a "/compact" message.
        const meta = isObj(parsed['compact_metadata']) ? parsed['compact_metadata'] : {};
        const [before, after] = [count0(meta['pre_tokens']), count0(meta['post_tokens'])];
        return [{ kind: 'compacted', ...(before ? { before } : {}), ...(after ? { after } : {}), ...(meta['trigger'] === 'auto' ? { auto: true as const } : {}) }];
      }
      if (sub !== 'init') return [];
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
      if (d['type'] === 'text_delta' && typeof d['text'] === 'string') return [{ kind: 'text_delta', text: d['text'], ...helperStep }];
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
          events.push({ kind: 'text', text: String(block['text']), messageId, ...helperStep });
        } else if (block['type'] === 'thinking' && typeof block['thinking'] === 'string' && block['thinking'].trim()) {
          events.push({ kind: 'thinking', text: block['thinking'], ...helperStep });
        } else if (block['type'] === 'tool_use') {
          const toolName = String(block['name'] ?? '');
          const toolUseId = String(block['id'] ?? '');
          events.push({ kind: 'tool_use', toolUseId, toolName, input: block['input'], ...helperStep });
          if (toolName === 'TodoWrite') {
            const todos = todosFrom(block['input']);
            if (todos) events.push({ kind: 'todos', todos, ...helperStep });
          }
          if (HELPER_TOOLS.includes(toolName) && !parent) {
            const input = isObj(block['input']) ? block['input'] : {};
            events.push({
              kind: 'helper', id: toolUseId, status: 'running',
              ...(typeof input['subagent_type'] === 'string' ? { type: input['subagent_type'] } : {}),
              ...(typeof input['description'] === 'string' ? { description: input['description'] } : {}),
              ...(input['run_in_background'] === true ? { background: true } : {}),
            });
          }
        }
      }
      return events;
    }

    case 'user': {
      const message = parsed['message'];
      if (!isObj(message) || !Array.isArray(message['content'])) return [];
      const events: AgentEvent[] = [];
      // A helper sent to the background answers its Agent call at once ("launched"); it ends later, in a task line.
      const meta = parsed['tool_use_result'];
      const launched = isObj(meta) && (meta['status'] === 'async_launched' || meta['isAsync'] === true);
      for (const block of message['content']) {
        if (isObj(block) && block['type'] === 'tool_result') {
          const { text, images } = extractContent(block['content']);
          const toolUseId = String(block['tool_use_id'] ?? '');
          // First, so the "launched" answer below is never read as the helper's end.
          if (launched && !parent) events.push({ kind: 'helper', id: toolUseId, status: 'running', background: true });
          events.push({
            kind: 'tool_result',
            toolUseId,
            isError: Boolean(block['is_error']),
            text,
            ...(images.length > 0 ? { images } : {}),
            ...helperStep,
          });
        }
      }
      return events;
    }

    case 'rate_limit_event': {
      // Claude plans and setup tokens: "rejected" is the limit reached ("allowed" and warnings come before it).
      const info = isObj(parsed['rate_limit_info']) ? parsed['rate_limit_info'] : {};
      const usage = claudeUsage(info);
      const out: AgentEvent[] = usage.length ? [{ kind: 'usage', usage }] : [];
      if (info['status'] !== 'rejected') return out;
      const resetsAt = epochIso(info['resetsAt']);
      const what = limitWords(info['rateLimitType']);
      return [...out, { kind: 'limit', ...(resetsAt ? { resetsAt } : {}), ...(what ? { what } : {}) }];
    }

    case 'result': {
      const tokens = turnTokens(parsed['usage']);
      const said = String(parsed['result'] ?? failedStart(parsed) ?? '');
      // The turn failed on the account itself (a key's limits have no rate_limit_event; neither do older CLIs).
      const ended = parsed['is_error'] === true ? accountEnded(said) : undefined;
      const processTokens = modelTokens(parsed['modelUsage']);
      const contextWindow = mainWindow(parsed['modelUsage']);
      return [...(ended ? [ended] : []), {
        kind: 'result',
        isError: Boolean(parsed['is_error']),
        ...(parsed['is_error'] === true && tooLong(said) ? { tooLong: true as const } : {}),
        summary: String(parsed['result'] ?? failedStart(parsed) ?? parsed['subtype'] ?? ''),
        costUsd: typeof parsed['total_cost_usd'] === 'number' ? parsed['total_cost_usd'] : undefined,
        durationMs: typeof parsed['duration_ms'] === 'number' ? parsed['duration_ms'] : undefined,
        ...(tokens ? { tokens } : {}),
        ...(processTokens ? { processTokens } : {}),
        ...(contextWindow ? { contextWindow } : {}),
      }];
    }

    default:
      return [];
  }
}
