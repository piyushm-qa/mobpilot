import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { briefBudget, conversationText, handoverBrief, sideName, type HandoverSide, type HandoverWhy, type HandoverWork, type Session } from '@mobpilot/shared';
import type { Store } from '@mobpilot/store';
import { HttpError } from '../util';
import { CONVERSATION_FILE, writeReadOnly } from './agent-view';

/**
 * Handing a conversation over to another program or model (docs/ARCHITECTURE.md, "Hand-overs"). The new conversation
 * starts from a summary sized for its model's context window, built from MobPilot's own record, and can search the
 * whole record in a file. Both are written read-only beside the session's log; the summaries stay there so the user can
 * see what each new agent was given.
 */

const BRIEF_FILE = /^brief-(\d+)\.md$/;

/** The longest the old model may take over its hand-over note before the hand-over goes on without one. */
export const NOTE_MS = 180_000;

/** What the old model is asked before a hand-over it can still answer: one short turn. */
export function notePrompt(to: HandoverSide): string {
  return [
    `MobPilot is moving this session to ${sideName(to)}. It starts a new conversation and will not see this one, so write your hand-over note for it now.`,
    'In at most 400 words: what you were doing and why, what is left to do, decisions the user made, anything you found that is not saved in MobPilot yet, and where you stopped.',
    'Plain text only. Do not call any tools and do not carry on with the task: this is your last reply in this conversation.',
  ].join('\n');
}

/** What the session saved so far, from MobPilot's store: the new agent is told not to save it again. */
export async function sessionWork(store: Store, projectId: string, sessionId: string): Promise<HandoverWork> {
  const [cases, bugs, scripts] = await Promise.all([store.testCases.list(projectId), store.bugs.list(projectId), store.scripts.list(projectId)]);
  const mine = <T extends { sessionId?: string }>(list: T[]): T[] => list.filter((x) => x.sessionId === sessionId);
  return {
    cases: mine(cases).map((c) => ({ code: c.code, title: c.title })),
    bugs: mine(bugs).map((b) => ({ title: b.title })),
    scripts: mine(scripts).map((s) => ({ name: s.name })),
  };
}

export interface HandoverPlan {
  from: HandoverSide;
  to: HandoverSide;
  why: HandoverWhy;
  /** The new model's context window in tokens, when known. */
  window?: number;
  /** The old model's own note. */
  note?: string;
  /** The message the new agent answers first. */
  latest?: string;
  /** The summary covers the events before this one: the latest message and the old model's note turn come after it. */
  before?: number;
}

async function briefNumbers(dir: string): Promise<number[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.flatMap((n) => { const m = BRIEF_FILE.exec(n); return m ? [Number(m[1])] : []; });
}

/**
 * Writes the session's conversation file (the whole record so far) and the summary for the new agent, and returns the
 * summary with its estimated tokens and its number (the n-th hand-over of this session).
 */
export async function writeHandover(store: Store, session: Session, p: HandoverPlan): Promise<{ text: string; tokens: number; n: number }> {
  const dir = store.handoverDir(session.projectId, session.id);
  await mkdir(dir, { recursive: true });
  const all = await store.readEvents(session.projectId, session.id);
  const file = join(dir, CONVERSATION_FILE);
  const conversation = conversationText(all, session.title);
  await writeReadOnly(file, Buffer.from(conversation.text, 'utf8'));
  // Without a cut-off, the latest message (when it is the last one given) goes in the summary's footer only.
  const before = p.before ?? (p.latest ? [...all].reverse().find((e) => e.kind === 'user' && e.text.trim() === p.latest!.trim())?.seq : undefined);
  const events = before === undefined ? all : all.filter((e) => e.seq < before);
  const brief = handoverBrief({
    events, from: p.from, to: p.to, why: p.why, file, lineOf: conversation.lineOf, budget: briefBudget(p.window),
    ...(p.note ? { note: p.note } : {}), ...(p.latest ? { latest: p.latest } : {}),
    work: await sessionWork(store, session.projectId, session.id),
  });
  const n = Math.max(0, ...(await briefNumbers(dir))) + 1;
  await writeReadOnly(join(dir, `brief-${n}.md`), Buffer.from(brief.text, 'utf8'));
  return { ...brief, n };
}

/** The summary the n-th hand-over of a session gave its new agent ("See what it got"). */
export async function readBrief(store: Store, projectId: string, sessionId: string, n: number): Promise<string> {
  const text = await readFile(join(store.handoverDir(projectId, sessionId), `brief-${Math.floor(n)}.md`), 'utf8').catch(() => undefined);
  if (text === undefined) throw new HttpError(404, 'This hand-over has no summary saved.');
  return text;
}
