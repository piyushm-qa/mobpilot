import type { HandoverWork, StoredEvent, TodoItem } from '@mobpilot/shared';
import { clean, cut, oneLine } from './guard';

/** About this long, so the last one or two fit in the opening brief beside the rules and facts. */
export const EPISODE_CHARS = 1_500;

export interface EpisodeInput {
  title: string;
  status?: string;
  createdAt: string;
  updatedAt: string;
  /** "Opus 5.5 on Claude Code". */
  ranOn?: string;
  events: readonly StoredEvent[];
  /** What the session saved, from MobPilot's store. */
  work?: HandoverWork;
  /** Values to mask wherever they appear (the project's test-account passwords). */
  secrets?: Iterable<string>;
}

export interface Episode {
  title: string;
  body: string;
  /** To-dos and questions left open, also inside `body`. */
  open: string[];
  /** Names the episode is about (cases, bugs), for the graph. */
  about: string[];
}

const top = (e: StoredEvent): boolean => !('parentToolUseId' in e && e.parentToolUseId);
const day = (ts: string): string => ts.slice(0, 10);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const STATUS_WORD: Record<string, string> = {
  done: 'finished', stopped: 'stopped by the user', error: 'ended with an error', interrupted: 'cut off when MobPilot closed',
  waiting: 'waiting for an answer', running: 'still running', queued: 'waiting for a free agent',
};

/**
 * What a session did and left open, from MobPilot's own record, with no model call: the goal (the first message),
 * how it ended, what it saved, and the to-dos and questions still open. Agent words are masked for secrets.
 */
export function buildEpisode(i: EpisodeInput): Episode {
  const secrets = [...(i.secrets ?? [])];
  const mask = (s: string): string => clean(s, secrets);
  const events = i.events;

  const firstMessage = events.find((e): e is Extract<StoredEvent, { kind: 'user' }> => e.kind === 'user');
  const lastMessage = [...events].reverse().find((e): e is Extract<StoredEvent, { kind: 'user' }> => e.kind === 'user');
  const lastReply = [...events].reverse().find((e): e is Extract<StoredEvent, { kind: 'text' }> => e.kind === 'text' && top(e) && e.text.trim().length > 0);
  const lastResult = [...events].reverse().find((e): e is Extract<StoredEvent, { kind: 'result' }> => e.kind === 'result');
  const lastTodos = [...events].reverse().find((e): e is Extract<StoredEvent, { kind: 'todos' }> => e.kind === 'todos' && top(e));

  const answered = new Set(events.flatMap((e) => (e.kind === 'answer' ? [e.questionId] : [])));
  const openQuestions = events.flatMap((e) => (e.kind === 'question' && !answered.has(e.question.id) ? [e.question.question] : []));
  const openTodos = (lastTodos?.todos ?? []).filter((t: TodoItem) => t.status !== 'completed').map((t) => t.content);
  const runs = events.filter((e) => e.kind === 'entity' && e.entity === 'run').length;
  const tools = events.filter((e) => e.kind === 'tool_use' && top(e)).length;

  const open = [...openTodos.map((t) => `To-do: ${oneLine(mask(t), 160)}`), ...openQuestions.map((q) => `Unanswered question: ${oneLine(mask(q), 160)}`)].slice(0, 8);

  const lines: string[] = [];
  lines.push(`${day(i.createdAt)}${day(i.updatedAt) !== day(i.createdAt) ? ` to ${day(i.updatedAt)}` : ''}, ${STATUS_WORD[i.status ?? ''] ?? i.status ?? 'ended'}${i.ranOn ? `, on ${i.ranOn}` : ''}.`);
  if (firstMessage) lines.push(`Asked: ${oneLine(mask(firstMessage.text), 300)}`);
  if (lastMessage && lastMessage !== firstMessage) lines.push(`Last message: ${oneLine(mask(lastMessage.text), 200)}`);
  const outcome = lastResult?.isError ? `Error: ${lastResult.summary}` : lastReply?.text ?? lastResult?.summary;
  if (outcome) lines.push(`Ended with: ${oneLine(mask(outcome), 400)}`);

  const work = i.work;
  if (work?.bugs.length) lines.push(`Bugs reported: ${plural(work.bugs.length, 'bug')}: ${work.bugs.slice(0, 5).map((b) => `"${oneLine(mask(b.title), 70)}"`).join(', ')}${work.bugs.length > 5 ? ', …' : ''}`);
  if (work?.cases.length) lines.push(`Test cases saved: ${work.cases.length} (${work.cases.slice(0, 6).map((c) => c.code).join(', ')}${work.cases.length > 6 ? ', …' : ''})`);
  if (work?.scripts.length) lines.push(`Scripts saved: ${work.scripts.slice(0, 4).map((s) => oneLine(s.name, 50)).join(', ')}${work.scripts.length > 4 ? ', …' : ''}`);
  if (runs) lines.push(`Runs: ${runs}`);
  if (tools) lines.push(`Tool calls: ${tools}`);
  if (open.length) lines.push('Left open:', ...open.map((o) => `- ${o}`));

  const about = [
    ...(work?.cases ?? []).slice(0, 4).map((c) => `case: ${c.code}`),
    ...(work?.bugs ?? []).slice(0, 4).map((b) => `bug: ${oneLine(b.title, 50)}`),
  ];

  return {
    title: cut(`Session: ${oneLine(i.title, 90)}`, 120),
    body: cut(lines.join('\n'), EPISODE_CHARS),
    open,
    about,
  };
}
