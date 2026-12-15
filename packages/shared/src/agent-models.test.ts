import { describe, expect, it } from 'vitest';
import { AGENT_MODELS, AGENT_MODEL_PATTERN, agentModelById, agentModelLabel, agentModelPrice } from './agent-models';

describe('Agent models', () => {
  it('lists each model once, with an id the settings accept, and recommends exactly one', () => {
    expect(new Set(AGENT_MODELS.map((m) => m.id)).size).toBe(AGENT_MODELS.length);
    for (const m of AGENT_MODELS) expect(AGENT_MODEL_PATTERN.test(m.id), m.id).toBe(true);
    expect(AGENT_MODELS.filter((m) => m.recommended).map((m) => m.id)).toEqual(['claude-opus-5-5']);
  });

  it('names what the CLI reports, with or without its context suffix', () => {
    expect(agentModelLabel('claude-sonnet-5-5')).toBe('Sonnet 5.5');
    expect(agentModelLabel('claude-opus-5-5[1m]')).toBe('Opus 5.5');
    expect(agentModelById('Claude-Haiku-5-5')?.name).toBe('Haiku 5.5');
    // Models MobPilot doesn't list still read as names.
    expect(agentModelLabel('claude-opus-4-8')).toBe('Opus 4.8');
    expect(agentModelLabel('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5');
    expect(agentModelLabel('claude-fable-5')).toBe('Fable 5');
    expect(agentModelLabel('opus')).toBe('Opus (newest)');
    expect(agentModelLabel('my-gateway-model')).toBe('my-gateway-model');
    expect(agentModelLabel('')).toBe('Claude Code default');
    expect(agentModelLabel(undefined)).toBe('Claude Code default');
  });

  it('writes prices as input / output per million tokens', () => {
    expect(agentModelPrice(agentModelById('claude-opus-5-5')!)).toBe('$4 / $20');
    expect(agentModelPrice(agentModelById('claude-haiku-5-5')!)).toBe('$0.10 / $0.50');
  });

  it('accepts ids and aliases, never a value that starts like a flag', () => {
    for (const ok of ['', 'opus', 'claude-opus-4-8', 'claude-sonnet-5-5[1m]', 'eu.anthropic.claude_x']) expect(AGENT_MODEL_PATTERN.test(ok), ok).toBe(true);
    for (const bad of ['-p', '--model', ' opus', 'opus 5', 'a&b', 'a"b', 'x[1m', '[1m]']) expect(AGENT_MODEL_PATTERN.test(bad), bad).toBe(false);
  });
});
