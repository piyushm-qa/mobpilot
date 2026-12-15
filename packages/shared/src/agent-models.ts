import type { TokenUsage } from './index';

/** The program that runs an agent: Anthropic's Claude Code (the default) or OpenAI's Codex. */
export type AgentHarness = 'claude' | 'codex';
export const AGENT_HARNESSES: readonly AgentHarness[] = ['claude', 'codex'];
export const HARNESS_NAME: Record<AgentHarness, string> = { claude: 'Claude Code', codex: 'Codex' };

/**
 * A model MobPilot offers for its QA agents. The id goes to the agent's program (`claude --model`, or Codex's
 * thread); an empty choice leaves that program on its own default.
 *
 * Prices are the maker's API list prices in US dollars per million tokens: Anthropic's from its models overview of
 * November 2026, OpenAI's from its API pricing page of December 2026. They are what a cost estimate uses; on a
 * Claude or ChatGPT plan, the plan's usage limits apply instead.
 */
export interface AgentModel {
  /** The id the agent's program knows it by. */
  id: string;
  /** Short name for pickers ("Opus 5.5"). */
  name: string;
  /** What it is good at in a test session. */
  summary: string;
  /** API list price per million tokens. `cached` (re-read context) only where MobPilot works the cost out itself: Codex. */
  price: { input: number; output: number; cached?: number };
  /** When the price depends on the prompt's size. */
  priceNote?: string;
  recommended?: boolean;
  /**
   * The context window in tokens: Anthropic's for the Claude models (its model overview), and for Codex's the one
   * Codex 0.177 reports while it runs them (`modelContextWindow`, its own count, which keeps 5% back). Unset: not known yet.
   */
  context?: number;
}

/** The Claude models. Cheapest first, so the list reads as a ladder of cost and capability. */
export const AGENT_MODELS: readonly AgentModel[] = [
  {
    id: 'claude-haiku-5-5', name: 'Haiku 5.5',
    summary: 'The fastest and cheapest. Good for short checks and simple flows; in long sessions it can miss subtle bugs.',
    price: { input: 0.1, output: 0.5 },
    priceNote: '$0.50 / $2.50 once a prompt passes 100K tokens, which long sessions do.',
    context: 1_000_000,
  },
  {
    id: 'claude-sonnet-5-5', name: 'Sonnet 5.5',
    summary: 'Fast and capable for everyday testing and chat, at half the price of Opus.',
    price: { input: 2, output: 10 },
    context: 1_000_000,
  },
  {
    id: 'claude-opus-5-5', name: 'Opus 5.5', recommended: true,
    summary: 'Strongest at long, many-step sessions: plans the testing, keeps to the plan and reports carefully. Best for kickoff, regression and security testing.',
    price: { input: 4, output: 20 },
    context: 1_000_000,
  },
  {
    id: 'claude-fable-5-2', name: 'Fable 5.2',
    summary: 'The most capable model, for the hardest investigations. Turns take longer and cost twice as much as Opus.',
    price: { input: 8, output: 40 },
    context: 1_000_000,
  },
];

/**
 * The Codex models MobPilot knows: its name, price and what it is good at. Which of them an account can use comes
 * from Codex itself, so a newer model shows up there without a price until it is added here.
 */
export const CODEX_MODELS: readonly AgentModel[] = [
  {
    id: 'gpt-6-luna', name: 'GPT-6 Luna',
    summary: 'The cheapest. For short checks and simple, repeated jobs; in long sessions it can miss things.',
    price: { input: 0.1, output: 0.5, cached: 0.01 },
    context: 258_400,
  },
  {
    id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna',
    summary: 'An older small model. GPT-6 Luna is newer and costs half as much.',
    price: { input: 0.2, output: 1.2, cached: 0.02 },
  },
  {
    id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra',
    summary: 'Fast, and good at reading screens and using apps.',
    price: { input: 1, output: 5, cached: 0.05 },
    context: 475_000,
  },
  {
    id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', recommended: true,
    summary: 'For everyday testing and writing: capable, at half the price of Opus.',
    price: { input: 2, output: 10, cached: 0.1 },
    context: 475_000,
  },
  {
    id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol',
    summary: 'The version before GPT-6.2 Sol, at the same price.',
    price: { input: 2, output: 10, cached: 0.1 },
    context: 475_000,
  },
  {
    id: 'gpt-6-sol', name: 'GPT-6 Sol',
    summary: 'An older version of Sol. GPT-6.2 Sol costs the same or less.',
    price: { input: 2, output: 10, cached: 0.2 },
  },
  {
    id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra',
    summary: 'For the hardest work. Costs twice as much as Opus.',
    price: { input: 8, output: 40, cached: 0.4 },
    context: 258_400,
  },
  {
    id: 'gpt-6-astra', name: 'GPT-6 Astra',
    summary: 'An older version of Astra. GPT-6.2 Astra costs less.',
    price: { input: 10, output: 50, cached: 1 },
  },
];

/**
 * A model id or alias the CLI accepts: letters, digits, dots, hyphens and underscores, with an optional
 * bracketed suffix like `[1m]`. It starts with a letter or digit, so it can never be read as another
 * flag. Empty means the CLI's default.
 */
export const AGENT_MODEL_PATTERN = /^([A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9]+\])?)?$/;

/** The id without Claude Code's context suffix: `claude-opus-5-5[1m]` is `claude-opus-5-5`. */
const bareId = (id: string): string => id.trim().replace(/\[[^\]]*\]$/, '').toLowerCase();

export function agentModelById(id: string | undefined): AgentModel | undefined {
  if (!id?.trim()) return undefined;
  const bare = bareId(id);
  return AGENT_MODELS.find((m) => m.id === bare) ?? CODEX_MODELS.find((m) => m.id === bare);
}

/** Claude Code's aliases, which follow the newest model of a family. */
const ALIASES: Record<string, string> = { opus: 'Opus (newest)', sonnet: 'Sonnet (newest)', haiku: 'Haiku (newest)' };

/** Which program runs a model; undefined for an id that could be either's (a gateway's own name) and for none. */
export function modelHarness(id: string | undefined): AgentHarness | undefined {
  const bare = bareId(id ?? '');
  if (/^(gpt|codex|o\d)(-|$)/.test(bare)) return 'codex';
  return ALIASES[bare] || bare.includes('claude') ? 'claude' : undefined;
}

/**
 * A short name for any model id the CLI reports or the user typed: "Opus 5.5" for `claude-opus-5-5`,
 * "Opus 4.8" for an older id like `claude-opus-4-8`, "GPT-7 Nova" for `gpt-7-nova`, the id itself for anything else.
 */
export function agentModelLabel(id: string | undefined, harness: AgentHarness = 'claude'): string {
  if (!id?.trim()) return `${HARNESS_NAME[harness]} default`;
  const known = agentModelById(id);
  if (known) return known.name;
  const bare = bareId(id);
  if (ALIASES[bare]) return ALIASES[bare];
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(bare);
  if (m) return `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
  const g = /^gpt-(\d+(?:\.\d+)?)(?:-([a-z]+))?$/.exec(bare);
  if (g) return `GPT-${g[1]}${g[2] ? ` ${g[2][0]!.toUpperCase()}${g[2].slice(1)}` : ''}`;
  return id.trim();
}

/**
 * What these tokens cost at the model's API price, in dollars; undefined when the price isn't known. For Codex,
 * which reports tokens only (Claude Code reports its own cost).
 */
export function tokensCost(id: string | undefined, t: TokenUsage): number | undefined {
  const price = agentModelById(id)?.price;
  if (!price) return undefined;
  const usd = (t.input + t.cacheWrite) * price.input + t.cacheRead * (price.cached ?? price.input) + t.output * price.output;
  return Math.round(usd) / 1e6;
}

/** "$4 / $20": input / output per million tokens. */
export function agentModelPrice(m: Pick<AgentModel, 'price'>): string {
  const usd = (n: number): string => `$${n < 1 ? n.toFixed(2) : String(n)}`;
  return `${usd(m.price.input)} / ${usd(m.price.output)}`;
}
