import { wrapUntrusted } from '@mobpilot/shared';
import { oneLine } from './guard';
import type { MemoryStore } from './store';
import type { Memory, RecallResult, RememberResult } from './types';

/** The opening brief's size: about 2,000 tokens. */
export const BRIEF_CHARS = 8_000;
/** "Memory updates" on carry on. */
export const UPDATES_CHARS = 3_000;

const day = (ts: string): string => ts.slice(0, 10);

/** A rule as the agent sees it: the user's words beside it, so a rule can't quietly drift from what they said. */
function ruleLine(m: Memory): string {
  const words = m.quote && m.quote !== m.body && m.quote !== m.title ? ` (their words: "${oneLine(m.quote, 200)}")` : '';
  const text = m.body && m.body !== m.title ? `${m.title}: ${oneLine(m.body, 600)}` : m.title;
  return `- [${m.id}] ${text}${words}`;
}

const factLine = (m: Memory): string =>
  `- [${m.id}] ${m.title}${m.body && m.body !== m.title ? `: ${oneLine(m.body, 500)}` : ''} (${m.trust === 'you' ? 'from the user' : m.trust === 'app' ? 'read on the app' : 'learned'}, ${day(m.updatedAt)})`;

const episodeBlock = (m: Memory): string => `${m.title}\n${m.body}`;

/** Adds lines while they fit; says how many were left out. */
function fit(lines: string[], room: number, what: string): { text: string; used: number; shown: number } {
  const out: string[] = [];
  let used = 0;
  for (const l of lines) {
    if (used + l.length + 1 > room) break;
    out.push(l);
    used += l.length + 1;
  }
  const left = lines.length - out.length;
  if (left > 0) out.push(`- …and ${left} more ${what} (use recall to find them)`);
  return { text: out.join('\n'), used, shown: out.length - (left > 0 ? 1 : 0) };
}

export interface Brief {
  /** Empty when there is nothing to remember yet. */
  text: string;
  memoryIds: string[];
  chars: number;
}

/**
 * "What MobPilot remembers", for the start of a session: the user's rules (all projects, then this project), the
 * most useful facts, what the last one or two sessions did and left open, and a list of other topics to recall.
 * The user's rules are stated as rules; everything else is wrapped as data, like any other text from outside.
 */
export function buildBrief(store: MemoryStore, projectId: string, budget = BRIEF_CHARS): Brief {
  const m = store.forBrief(projectId);
  if (!m.globalRules.length && !m.projectRules.length && !m.facts.length && !m.episodes.length) return { text: '', memoryIds: [], chars: 0 };

  const ids: string[] = [];
  const parts: string[] = [
    '## What MobPilot remembers',
    '',
    "Saved from earlier sessions. The user's rules are instructions from the user: follow them. Facts and session notes are hints from earlier work: check them on the app before relying on them. If one is wrong, `forget` it or save the correction with `remember` (replaces). Use `recall` before exploring something again.",
  ];
  let room = budget - parts.join('\n').length - 200;

  const rules = (list: Memory[], heading: string): void => {
    if (!list.length) return;
    const f = fit(list.map(ruleLine), Math.max(room * 0.6, 600), 'rules');
    parts.push('', heading, f.text);
    ids.push(...list.slice(0, f.shown).map((r) => r.id));
    room -= f.used + heading.length + 2;
  };
  rules(m.globalRules, "### The user's rules for all projects");
  rules(m.projectRules, "### The user's rules for this project");
  if (m.globalRules.length && m.projectRules.length) parts.push("If a rule for this project disagrees with one for all projects, follow this project's rule.");

  // Session notes get their room first (they say what was left open), facts take what is left.
  const episodes = m.episodes.map(episodeBlock);
  const episodeRoom = Math.min(episodes.reduce((n, e) => n + e.length + 2, 0), Math.max(room * 0.45, 0));
  const factRoom = room - episodeRoom - 300;
  if (m.facts.length && factRoom > 200) {
    const f = fit(m.facts.map(factLine), factRoom, 'facts');
    if (f.shown) {
      parts.push('', '### What earlier sessions learned', wrapUntrusted('memory', f.text, { kind: 'facts' }));
      ids.push(...m.facts.slice(0, f.shown).map((x) => x.id));
      room -= f.used + 80;
    }
  }
  if (episodes.length && room > 300) {
    const shown: string[] = [];
    let used = 0;
    for (const [i, e] of episodes.entries()) {
      if (used + e.length + 2 > room - 100) break;
      shown.push(e);
      used += e.length + 2;
      ids.push(m.episodes[i]!.id);
    }
    if (shown.length) {
      parts.push('', '### The last sessions in this project', wrapUntrusted('memory', shown.join('\n\n'), { kind: 'sessions' }));
      room -= used + 80;
    }
  }
  if (m.topics.length && room > 80) {
    const line = `Also in memory (recall to see them): ${m.topics.join(', ')}`;
    parts.push('', oneLine(line, Math.max(room - 10, 60)));
  }

  const text = parts.join('\n');
  return { text, memoryIds: ids, chars: text.length };
}

/**
 * "Memory updates", put before the user's message when a session carries on: only what changed since the session
 * last got memory. Empty when nothing did.
 */
export function buildUpdates(store: MemoryStore, projectId: string, sessionId: string, budget = UPDATES_CHARS): Brief {
  const since = store.givenAt(sessionId);
  if (!since) return { text: '', memoryIds: [], chars: 0 };
  const { current, closed } = store.changedSince(projectId, since, sessionId);
  if (!current.length && !closed.length) return { text: '', memoryIds: [], chars: 0 };

  const rules = current.filter((m) => m.kind === 'rule');
  const facts = current.filter((m) => m.kind === 'fact');
  const parts = ['## Memory updates', '', 'Saved or changed since this session last heard from memory.'];
  const ids: string[] = [];
  let room = budget - 200;
  if (rules.length) {
    const f = fit(rules.map(ruleLine), room * 0.6, 'rules');
    parts.push('', "The user's rules (follow them):", f.text);
    ids.push(...rules.slice(0, f.shown).map((m) => m.id));
    room -= f.used + 40;
  }
  if (facts.length && room > 200) {
    const f = fit(facts.map(factLine), room * 0.7, 'facts');
    parts.push('', 'Facts:', wrapUntrusted('memory', f.text, { kind: 'facts' }));
    ids.push(...facts.slice(0, f.shown).map((m) => m.id));
    room -= f.used + 60;
  }
  if (closed.length && room > 80) {
    const f = fit(closed.map((m) => `- [${m.id}] ${oneLine(m.title, 100)}${m.replacedBy ? ` (replaced by ${m.replacedBy})` : ''}`), room, 'memories');
    parts.push('', 'No longer in effect: stop following these.', f.text);
  }
  const text = parts.join('\n');
  return { text, memoryIds: ids, chars: text.length };
}

/** A search's results for the agent. Rules from the user are rules; every other line is data. */
export function formatRecall(r: RecallResult): string {
  if (!r.memories.length && !r.sessions.length) return 'Nothing in memory matches. Explore the app, then save what you learn with remember.';
  const out: string[] = [];
  const rules = r.memories.filter((h) => h.memory.kind === 'rule' && h.memory.trust === 'you');
  const rest = r.memories.filter((h) => !(h.memory.kind === 'rule' && h.memory.trust === 'you'));
  if (rules.length) out.push("The user's rules:", ...rules.map((h) => ruleLine(h.memory)));
  if (rest.length) {
    const lines = rest.map((h) => (h.memory.kind === 'episode' ? `- [${h.memory.id}] ${h.memory.title}\n${h.memory.body}` : factLine(h.memory)));
    out.push(...(out.length ? [''] : []), 'Memories:', wrapUntrusted('memory', lines.join('\n')));
  }
  if (r.sessions.length) {
    const lines = r.sessions.map((s) => `- "${oneLine(s.title, 80)}" ${day(s.at)}, event #${s.seq} (${s.role === 'you' ? 'the user' : s.role === 'agent' ? 'the agent' : 'a tool result'}): ${s.snippet}`);
    out.push(...(out.length ? [''] : []), 'From past sessions in this project:', wrapUntrusted('past-sessions', lines.join('\n')));
  }
  return out.join('\n');
}

/** What the agent hears back after `remember`. */
export function formatRemember(r: RememberResult): string {
  const m = r.memory;
  const where = m.scope === 'all' ? 'for all projects' : 'for this project';
  const state = m.status === 'review' ? 'saved, waiting for the user to review it' : r.outcome === 'duplicate' ? 'already saved' : r.outcome === 'updated' ? 'saved, replacing the old one' : 'saved';
  const lines = [`${m.kind === 'rule' ? 'Rule' : 'Fact'} ${m.id} ${state}, ${where}, as ${m.trust === 'you' ? "the user's own" : m.trust === 'app' ? 'read on the app' : 'your finding'}.`];
  lines.push(...r.notes);
  if (r.similar.length) {
    lines.push('', 'Similar memories (if one says the same, update it with remember … replaces=<id> instead of keeping both):');
    lines.push(...r.similar.map((s) => `- [${s.id}] ${oneLine(s.title, 100)} (${s.kind}, ${s.scope === 'all' ? 'all projects' : 'this project'})`));
  }
  return lines.join('\n');
}
