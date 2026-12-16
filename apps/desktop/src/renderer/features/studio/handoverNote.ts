import { HARNESS_NAME, agentModelLabel, sideName, type AgentHarness, type HandoverSide, type HandoverWhy } from '@mobpilot/shared';
import { tokenCount } from '../../lib/format';

/** A conversation's move to a new one, as its timeline shows it. */
export interface MoveView { from: HandoverSide; to: HandoverSide; why: HandoverWhy; pending?: boolean; tokens?: number; note?: boolean }

/** "an" before a count read out with a vowel sound (8K, 11K, 18K, 80K), else "a" (22K, 110K, 1.1M). */
const article = (count: string): string => (/^(8|1[18](?!\d))/.test(count) ? 'an' : 'a');

/** "Opus 5.5", or "Codex's default model". */
const modelName = (s: HandoverSide): string => (s.model ? agentModelLabel(s.model, s.harness) : `${HARNESS_NAME[s.harness]}'s default model`);

/**
 * What a conversation says where it moved to a new one: "Moved from GPT-6.1 Sol on Codex to Opus 5.5 on Claude Code.
 * It got a 22K-token summary and can look up the rest of the conversation." While the old model writes its note, it
 * says so.
 */
export function handoverNote(m: MoveView): string {
  if (m.pending) return `Moving to ${sideName(m.to)}. ${modelName(m.from)} writes its hand-over note first.`;
  const moved = m.why === 'too-long'
    ? `The conversation no longer fit ${modelName(m.to)}'s context window, so it carries on in a new one`
    : m.why === 'gone'
      ? `${HARNESS_NAME[m.to.harness]} no longer had this conversation, so it carries on in a new one from MobPilot's record`
    : m.why === 'limit'
      ? `${sideName(m.from)} could not go on, so this conversation moved to ${sideName(m.to)}`
      : `Moved from ${sideName(m.from)} to ${sideName(m.to)}`;
  const size = m.tokens ? tokenCount(m.tokens) : undefined;
  const got = `${m.note ? `${modelName(m.from)}'s own note and ` : ''}${size ? `${article(size)} ${size}-token summary` : 'a summary'}`;
  return `${moved}. It got ${got} and can look up the rest of the conversation.`;
}

/** "The conversation was shrunk to fit the model's context window (about 1.1M tokens to 31K)." */
export function compactedNote(c: { before?: number; after?: number; auto?: boolean }, harness: AgentHarness): string {
  const who = c.auto ? `${HARNESS_NAME[harness]} shrank the conversation` : 'The conversation was shrunk';
  const size = c.before ? ` (about ${tokenCount(c.before)} tokens${c.after ? ` to ${tokenCount(c.after)}` : ''})` : '';
  return `${who} to fit the model's context window${size}.`;
}
