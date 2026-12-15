import { describe, expect, it } from 'vitest';
import type { HandoverSide } from '@mobpilot/shared';
import { compactedNote, handoverNote } from './handoverNote';

const GPT: HandoverSide = { harness: 'codex', model: 'gpt-6.1-sol' };
const OPUS: HandoverSide = { harness: 'claude', model: 'claude-opus-5-5' };

describe('handoverNote', () => {
  it('should say where a chosen move went, and what the new agent got', () => {
    expect(handoverNote({ from: GPT, to: OPUS, why: 'chosen', tokens: 22_000, note: true }))
      .toBe("Moved from GPT-6.1 Sol on Codex to Opus 5.5 on Claude Code. It got GPT-6.1 Sol's own note and a 22K-token summary and can look up the rest of the conversation.");
    expect(handoverNote({ from: OPUS, to: GPT, why: 'chosen' }))
      .toBe('Moved from Opus 5.5 on Claude Code to GPT-6.1 Sol on Codex. It got a summary and can look up the rest of the conversation.');
  });

  it('should say the old program could not go on when a limit moved the conversation', () => {
    expect(handoverNote({ from: GPT, to: OPUS, why: 'limit', tokens: 30_000 }))
      .toBe('GPT-6.1 Sol on Codex could not go on, so this conversation moved to Opus 5.5 on Claude Code. It got a 30K-token summary and can look up the rest of the conversation.');
  });

  it('should say a conversation too long for its model carries on in a new one', () => {
    expect(handoverNote({ from: GPT, to: GPT, why: 'too-long', tokens: 40_000 }))
      .toBe("The conversation no longer fit GPT-6.1 Sol's context window, so it carries on in a new one. It got a 40K-token summary and can look up the rest of the conversation.");
  });

  it("should say who writes the note while the move waits for it, naming a program's default model as such", () => {
    expect(handoverNote({ from: GPT, to: OPUS, why: 'chosen', pending: true })).toBe('Moving to Opus 5.5 on Claude Code. GPT-6.1 Sol writes its hand-over note first.');
    expect(handoverNote({ from: { harness: 'codex', model: '' }, to: OPUS, why: 'chosen', pending: true }))
      .toBe("Moving to Opus 5.5 on Claude Code. Codex's default model writes its hand-over note first.");
  });

  it('should put "an" before a count read out with a vowel sound', () => {
    const size = (tokens: number) => handoverNote({ from: GPT, to: OPUS, why: 'limit', tokens }).match(/It got (an? [\d.]+[KM]?)-token/)?.[1];
    expect([8_000, 8_200, 11_000, 18_000, 80_000, 800].map(size)).toEqual(['an 8K', 'an 8.2K', 'an 11K', 'an 18K', 'an 80K', 'an 800']);
    expect([12_000, 1_100, 110_000, 180_000, 1_100_000, 40_000].map(size)).toEqual(['a 12K', 'a 1.1K', 'a 110K', 'a 180K', 'a 1.1M', 'a 40K']);
  });
});

describe('compactedNote', () => {
  it('should say who shrank the conversation, and by how much when known', () => {
    expect(compactedNote({ before: 1_100_000, after: 31_000, auto: true }, 'codex'))
      .toBe("Codex shrank the conversation to fit the model's context window (about 1.1M tokens to 31K).");
    expect(compactedNote({ before: 240_000 }, 'claude')).toBe("The conversation was shrunk to fit the model's context window (about 240K tokens).");
    expect(compactedNote({}, 'claude')).toBe("The conversation was shrunk to fit the model's context window.");
  });
});
