import { agentModelLabel, tokensCost, type AccountUsage, type AgentEvent, type TokenUsage } from '@mobpilot/shared';
import { epochIso, extractContent } from '../stream-json';
import { isObj, type CodexMessage, type Obj } from './protocol';

const NO_TOKENS: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** Codex counts cached context inside its input tokens; MobPilot counts it apart, the way Claude Code does. */
function tokensOf(u: unknown): TokenUsage | undefined {
  if (!isObj(u)) return undefined;
  const n = (key: string): number => (typeof u[key] === 'number' && u[key] > 0 ? u[key] : 0);
  const [cacheRead, cacheWrite] = [n('cachedInputTokens'), n('cacheWriteInputTokens')];
  return { input: Math.max(0, n('inputTokens') - cacheRead - cacheWrite), output: n('outputTokens'), cacheRead, cacheWrite };
}

const grown = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  input: Math.max(0, a.input - b.input), output: Math.max(0, a.output - b.output),
  cacheRead: Math.max(0, a.cacheRead - b.cacheRead), cacheWrite: Math.max(0, a.cacheWrite - b.cacheWrite),
});
const plus = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite,
});

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

type LimitEvent = Extract<AgentEvent, { kind: 'limit' }>;

/** A limit window's length in words: 300 minutes is the 5-hour limit, a week the weekly one. */
const windowWords = (mins: unknown): string | undefined =>
  typeof mins !== 'number' ? undefined : mins === 300 ? '5-hour limit' : mins === 10_080 ? 'weekly limit' : mins % 1440 === 0 ? `${mins / 1440}-day limit` : `${Math.round(mins / 60)}-hour limit`;

/**
 * When an account at its limit is used again, from Codex's last limits: the latest reset of the windows that are
 * full (all of them must reset), else of any window.
 */
export function limitReset(snapshot: unknown): { resetsAt?: string; what?: string } {
  if (!isObj(snapshot)) return {};
  const windows = [snapshot['primary'], snapshot['secondary']].filter(isObj);
  const full = windows.filter((w) => typeof w['usedPercent'] === 'number' && w['usedPercent'] >= 100);
  const last = (full.length ? full : windows).filter((w) => epochIso(w['resetsAt'])).sort((a, b) => Number(b['resetsAt']) - Number(a['resetsAt']))[0];
  if (!last) return {};
  const what = windowWords(last['windowDurationMins']);
  return { resetsAt: epochIso(last['resetsAt'])!, ...(what ? { what } : {}) };
}

/** The 5-hour and weekly windows of a ChatGPT account, from Codex's rate limits. */
export function usageOf(snapshot: unknown): AccountUsage[] {
  if (!isObj(snapshot)) return [];
  return [snapshot['primary'], snapshot['secondary']].filter(isObj).flatMap((w) => {
    if (typeof w['usedPercent'] !== 'number') return [];
    const mins = w['windowDurationMins'];
    const what = mins === 300 ? '5-hour limit' : mins === 10_080 ? 'Weekly limit' : typeof mins === 'number' ? `${Math.round(mins / 60)}-hour limit` : 'Limit';
    const resetsAt = epochIso(w['resetsAt']);
    return [{ what, usedPercent: Math.max(0, Math.min(100, w['usedPercent'])), ...(resetsAt ? { resetsAt } : {}) }];
  });
}

/** Codex's own reason a turn failed, when it means the account can't go on (checked against Codex 0.177's codes). */
export function accountEndedBy(info: unknown, snapshot: unknown): LimitEvent | undefined {
  const code = typeof info === 'string' ? info : '';
  if (code === 'usageLimitExceeded') return { kind: 'limit', ...limitReset(snapshot) };
  if (/^(?:apiKey|project|organization)SpendLimitExceeded$/.test(code)) return { kind: 'limit', what: 'spend limit' };
  if (code === 'rateLimitExceeded') return { kind: 'limit', what: 'rate limit' };
  if (code === 'unauthorized') return { kind: 'limit', signedOut: true };
  return undefined;
}

/** A tool's name as Claude Code writes it, so the rest of MobPilot knows the tool whichever program called it. */
const toolName = (item: Obj): string => `mcp__${text(item['server'])}__${text(item['tool'])}`;

/** Turns what Codex says about one conversation into MobPilot's events. */
export class CodexEvents {
  /** The turn Codex is working on now. */
  turnId: string | undefined;
  /** The conversation's running token totals that were counted already. */
  private counted: TokenUsage | undefined;
  private turnTokens = NO_TOKENS;
  /** The last thing the agent said in this turn. */
  private said = '';
  /** The account's limits as Codex last reported them. */
  private limits: unknown;
  /** The model's context window as Codex counts it, and the size of the last request to the model. */
  private window: number | undefined;
  private lastRequest: number | undefined;
  /** MobPilot asked Codex to shrink the conversation (any other shrinking is Codex's own). */
  private compactAsked = false;

  constructor(private readonly o: {
    threadId: string;
    /** Carrying an earlier conversation on: its totals start from that conversation's, which are not this turn's. */
    resumed: boolean;
    model: () => string | undefined;
  }) {
    if (!o.resumed) this.counted = NO_TOKENS;
  }

  /** The next shrinking is the one MobPilot asked for. */
  expectCompaction(): void {
    this.compactAsked = true;
  }

  take({ method, params }: CodexMessage): AgentEvent[] {
    if (params['threadId'] !== undefined && params['threadId'] !== this.o.threadId) return [];
    const item = isObj(params['item']) ? params['item'] : {};
    switch (method) {
      case 'turn/started':
        this.turnId = isObj(params['turn']) ? text(params['turn']['id']) || undefined : undefined;
        return [];
      case 'item/agentMessage/delta':
        return text(params['delta']) ? [{ kind: 'text_delta', text: text(params['delta']), messageId: text(params['itemId']) }] : [];
      case 'item/started':
        return item['type'] === 'mcpToolCall' ? [{ kind: 'tool_use', toolUseId: text(item['id']), toolName: toolName(item), input: item['arguments'] }] : [];
      case 'item/completed':
        return this.completed(item);
      case 'turn/plan/updated': {
        const steps = Array.isArray(params['plan']) ? params['plan'].filter(isObj) : [];
        return [{
          kind: 'todos',
          todos: steps.map((s) => ({ content: text(s['step']), status: s['status'] === 'completed' ? 'completed' as const : s['status'] === 'inProgress' ? 'in_progress' as const : 'pending' as const })),
        }];
      }
      case 'thread/tokenUsage/updated':
        this.count(params);
        return [];
      case 'model/rerouted':
        // Codex does this for requests it finds risky, which a security test can look like. Never silently.
        return [{ kind: 'text', text: `Codex answered this with ${agentModelLabel(text(params['toModel']), 'codex')} instead of ${agentModelLabel(text(params['fromModel']), 'codex')}, because it judged the request a security risk.` }];
      case 'account/rateLimits/updated': {
        this.limits = params['rateLimits'];
        // How much of its limits the account has used, live while it works (ChatGPT plans; API keys have none).
        const usage = usageOf(this.limits);
        return usage.length ? [{ kind: 'usage', usage }] : [];
      }
      case 'turn/completed':
        return isObj(params['turn']) ? this.ended(params['turn']) : [];
      default:
        return [];
    }
  }

  private completed(item: Obj): AgentEvent[] {
    if (item['type'] === 'contextCompaction') {
      // Codex shrank the conversation: on request, or by itself (a model with a smaller window, or near the end of it).
      const auto = !this.compactAsked;
      this.compactAsked = false;
      return [{ kind: 'compacted', ...(this.lastRequest ? { before: this.lastRequest } : {}), ...(auto ? { auto: true as const } : {}) }];
    }
    if (item['type'] === 'agentMessage') {
      if (!text(item['text']).trim()) return [];
      this.said = text(item['text']);
      return [{ kind: 'text', text: this.said, messageId: text(item['id']) }];
    }
    if (item['type'] === 'reasoning') {
      const summary = Array.isArray(item['summary']) ? item['summary'].map(text).join('\n').trim() : '';
      return summary ? [{ kind: 'thinking', text: summary }] : [];
    }
    if (item['type'] === 'mcpToolCall') {
      const result = extractContent(isObj(item['result']) ? item['result']['content'] : undefined);
      const error = isObj(item['error']) ? text(item['error']['message']) : '';
      return [{
        kind: 'tool_result', toolUseId: text(item['id']), isError: item['status'] === 'failed', text: result.text || error,
        ...(result.images.length ? { images: result.images } : {}),
      }];
    }
    return [];
  }

  /** Codex reports the conversation's totals after each model call: what they grew by is this turn's. */
  private count(params: Obj): void {
    const usage = isObj(params['tokenUsage']) ? params['tokenUsage'] : {};
    if (typeof usage['modelContextWindow'] === 'number' && usage['modelContextWindow'] > 0) this.window = usage['modelContextWindow'];
    const last = isObj(usage['last']) && typeof usage['last']['inputTokens'] === 'number' ? usage['last']['inputTokens'] : undefined;
    if (last && last > 0) this.lastRequest = last;
    const total = tokensOf(usage['total']);
    if (!total) return;
    // A conversation carried on first reports where it had got to, under the turn it had got to.
    if (!this.counted && params['turnId'] !== this.turnId) { this.counted = total; return; }
    const before = this.counted ?? grown(total, tokensOf(usage['last']) ?? NO_TOKENS);
    this.turnTokens = plus(this.turnTokens, grown(total, before));
    this.counted = total;
  }

  private ended(turn: Obj): AgentEvent[] {
    const tokens = this.turnTokens;
    const used = Object.values(tokens).some((n) => n > 0);
    const cost = used ? tokensCost(this.o.model(), tokens) : undefined;
    const isError = turn['status'] !== 'completed';
    const error = isObj(turn['error']) ? text(turn['error']['message']) : '';
    const summary = isError ? error || 'Codex stopped before it finished.' : this.said;
    const ended = isError && isObj(turn['error']) ? accountEndedBy(turn['error']['codexErrorInfo'], this.limits) : undefined;
    // Codex 0.177 fails the turn this way when the model refuses the conversation as too long; it does not retry.
    const tooLong = isError && isObj(turn['error']) && turn['error']['codexErrorInfo'] === 'contextWindowExceeded';
    if (turn['id'] === this.turnId) this.turnId = undefined;
    this.turnTokens = NO_TOKENS;
    this.said = '';
    return [...(ended ? [ended] : []), {
      kind: 'result', isError, summary,
      ...(tooLong ? { tooLong: true as const } : {}),
      ...(this.window ? { contextWindow: this.window } : {}),
      ...(typeof turn['durationMs'] === 'number' ? { durationMs: turn['durationMs'] } : {}),
      ...(cost !== undefined ? { turnCostUsd: cost } : {}),
      ...(used ? { tokens } : {}),
    }];
  }
}
