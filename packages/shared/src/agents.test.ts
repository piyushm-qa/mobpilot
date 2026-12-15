import { describe, expect, it } from 'vitest';
import { AGENT_MODEL_PATTERN, CODEX_MODELS, agentModelLabel, modelHarness, tokensCost } from './agent-models';
import { AGENTS, AGENT_GROUPS, AGENT_IDS, agentChoice, choiceProblem, isChosen, oneModelForAll, sessionChoice } from './agents';

const codex = (model: string) => ({ harness: 'codex' as const, model });
const claude = (model: string) => ({ harness: 'claude' as const, model });

describe('Which model each agent runs on', () => {
  it('gives every agent a Claude model by default: Opus, and Sonnet for writing scripts', () => {
    for (const a of AGENTS) {
      expect(agentChoice(undefined, a.id), a.id).toEqual(claude(a.id === 'generate' ? 'claude-sonnet-5-5' : 'claude-opus-5-5'));
      expect(AGENT_GROUPS, a.id).toContain(a.group);
    }
    expect(new Set(AGENT_IDS).size).toBe(AGENTS.length);
  });

  it('keeps the one model earlier versions had for every agent', () => {
    expect(agentChoice({ agentModel: 'claude-sonnet-5-5' }, 'kickoff')).toEqual(claude('claude-sonnet-5-5'));
    expect(agentChoice({ agentModel: '  ' }, 'generate')).toEqual(claude('claude-sonnet-5-5'));
  });

  it("uses an agent's own choice for that agent only", () => {
    const settings = { agentModel: 'claude-haiku-5-5', agents: { explore: codex('gpt-6.2-sol') } };
    expect(agentChoice(settings, 'explore')).toEqual(codex('gpt-6.2-sol'));
    expect(agentChoice(settings, 'kickoff')).toEqual(claude('claude-haiku-5-5'));
  });

  it('says why an agent cannot run on a choice, and never uses such a choice', () => {
    expect(choiceProblem('helper', codex('gpt-6.2-sol'))).toBe('Helpers can only run on a Claude model.');
    expect(choiceProblem('chat', claude('gpt-6.2-sol'))).toBe('gpt-6.2-sol runs on Codex, not on Claude Code.');
    expect(choiceProblem('chat', codex('claude-opus-5-5'))).toBe('claude-opus-5-5 runs on Claude Code, not on Codex.');
    // The program's own default, and a gateway's own name, are the user's to choose.
    expect(choiceProblem('chat', codex(''))).toBeUndefined();
    expect(choiceProblem('chat', codex('my-gateway-model'))).toBeUndefined();
    expect(agentChoice({ agents: { helper: codex('gpt-6.2-sol') } }, 'helper')).toEqual(claude('claude-opus-5-5'));
    expect(agentChoice({ agents: { chat: claude('gpt-6.2-sol') } }, 'chat')).toEqual(claude('claude-opus-5-5'));
  });

  it('keeps a conversation on the program it started with', () => {
    const settings = { agents: { chat: codex('gpt-6.2-sol') } };
    // Started on Claude, before the agent was moved to Codex.
    expect(sessionChoice(settings, { mode: 'chat', harness: 'claude', model: 'claude-opus-5-5' })).toEqual(claude('claude-opus-5-5'));
    expect(sessionChoice(settings, { mode: 'chat', harness: 'codex' })).toEqual(codex(''));
    // From before the choice was saved on sessions: Claude's, on the Claude model the agent would have.
    expect(sessionChoice(settings, { mode: 'chat' })).toEqual(claude('claude-opus-5-5'));
    expect(sessionChoice({ ...settings, agentModel: 'claude-sonnet-5-5' }, { mode: 'chat' })).toEqual(claude('claude-sonnet-5-5'));
    expect(sessionChoice({ agents: { chat: claude('claude-haiku-5-5') } }, { mode: 'chat' })).toEqual(claude('claude-haiku-5-5'));
  });

  it("gives a team run's agents their role's model, not their kind of session's", () => {
    const settings = { agents: { member: claude('claude-haiku-5-5'), lead: claude('claude-fable-5-2') } };
    expect(sessionChoice(settings, { mode: 'explore', role: 'member' })).toEqual(claude('claude-haiku-5-5'));
    expect(sessionChoice(settings, { mode: 'chat', role: 'lead' })).toEqual(claude('claude-fable-5-2'));
    expect(sessionChoice(settings, { mode: 'explore' })).toEqual(claude('claude-opus-5-5'));
  });

  it('"Use one model for all" leaves out the agents that cannot run on it', () => {
    const all = oneModelForAll(codex('gpt-6.2-sol'));
    expect(Object.keys(all)).toHaveLength(AGENTS.length - 1);
    expect(all.helper).toBeUndefined();
    expect(all.chat).toEqual(codex('gpt-6.2-sol'));
    expect(Object.keys(oneModelForAll(claude('claude-haiku-5-5')))).toHaveLength(AGENTS.length);
  });

  it('tells which agents run on something other than their default', () => {
    expect(isChosen(undefined, 'generate')).toBe(false);
    expect(isChosen({ agents: { generate: claude('claude-sonnet-5-5') } }, 'generate')).toBe(false);
    expect(isChosen({ agentModel: 'claude-opus-5-5' }, 'generate')).toBe(true);
    expect(isChosen({ agents: { chat: codex('gpt-6.2-sol') } }, 'chat')).toBe(true);
  });
});

describe('Codex models', () => {
  it('lists each once, with an id the settings accept, a cached-input price, and recommends exactly one', () => {
    expect(new Set(CODEX_MODELS.map((m) => m.id)).size).toBe(CODEX_MODELS.length);
    for (const m of CODEX_MODELS) {
      expect(AGENT_MODEL_PATTERN.test(m.id), m.id).toBe(true);
      expect(modelHarness(m.id), m.id).toBe('codex');
      expect(m.price.cached, m.id).toBeGreaterThan(0);
    }
    expect(CODEX_MODELS.filter((m) => m.recommended).map((m) => m.id)).toEqual(['gpt-6.2-sol']);
  });

  it('tells which program runs a model, and leaves names it cannot tell alone', () => {
    expect(modelHarness('o3')).toBe('codex');
    expect(modelHarness('codex-mini')).toBe('codex');
    expect(modelHarness('claude-opus-5-5[1m]')).toBe('claude');
    expect(modelHarness('opus')).toBe('claude');
    expect(modelHarness('my-gateway-model')).toBeUndefined();
    expect(modelHarness('')).toBeUndefined();
  });

  it('names Codex models, also ones MobPilot does not list yet', () => {
    expect(agentModelLabel('gpt-6.2-sol', 'codex')).toBe('GPT-6.2 Sol');
    expect(agentModelLabel('gpt-7-nova', 'codex')).toBe('GPT-7 Nova');
    expect(agentModelLabel('', 'codex')).toBe('Codex default');
  });

  it('works out what tokens cost, re-read context at its own price, and nothing for a model without a price', () => {
    // 1,000 new input at $2, 4,000 re-read at $0.10 and 100 output at $10 per million.
    expect(tokensCost('gpt-6.2-sol', { input: 1000, cacheRead: 4000, cacheWrite: 0, output: 100 })).toBe(0.0034);
    expect(tokensCost('gpt-7-nova', { input: 1000, cacheRead: 0, cacheWrite: 0, output: 100 })).toBeUndefined();
    expect(tokensCost('', { input: 1000, cacheRead: 0, cacheWrite: 0, output: 100 })).toBeUndefined();
  });
});
