import { BUG_ACTIONS, type AgentQuestion, type BugDraft, type CasePlan, type CleanupPlan, type QuestionAnswer, type QuestionOption } from '@mobpilot/shared';
import { bugReviewText } from './bugs';
import { newId } from '@mobpilot/store';

interface Pending {
  question: AgentQuestion;
  resolve: (a: QuestionAnswer | null) => void;
  promise: Promise<QuestionAnswer | null>;
}

export interface AskInput {
  sessionId: string;
  kind: AgentQuestion['kind'];
  question: string;
  bug?: BugDraft;
  /** The test-case titles to approve. */
  cases?: CasePlan;
  /** The cases a clean-up would remove. */
  cleanup?: CleanupPlan;
  header?: string;
  body?: string;
  options?: QuestionOption[];
  multiSelect?: boolean;
  allowFreeText?: boolean;
}

/**
 * Holds questions the agent asked (ask_user / request_approval) until the user
 * answers them in the UI. The MCP server long-polls `wait()` in short slices
 * so no HTTP request ever outlives client timeouts.
 */
export class QuestionBroker {
  private readonly pending = new Map<string, Pending>();
  private readonly answered = new Map<string, { question: AgentQuestion; answer: QuestionAnswer | null }>();

  constructor(private readonly onEvent: (q: AgentQuestion, answer?: QuestionAnswer) => void) {}

  ask(input: AskInput): AgentQuestion {
    const options = input.kind === 'bug'
      ? [{ label: BUG_ACTIONS.save, description: 'Add it to Bugs and keep testing' }, { label: BUG_ACTIONS.discard, description: 'Discard; the agent continues' }, { label: BUG_ACTIONS.stop, description: 'Add it to Bugs and end the session' }]
      : input.kind === 'cases'
        ? [{ label: 'Approve', description: 'Write these test cases' }, { label: 'Request changes', description: 'Tell the agent what to change' }]
      : input.kind === 'cleanup'
        ? [{ label: 'Approve', description: 'Remove the ticked test cases' }, { label: 'Request changes', description: 'Tell the agent what to change' }]
      : input.kind === 'approval' && (!input.options || input.options.length === 0)
        ? [{ label: 'Approve', description: 'Go ahead with this plan' }, { label: 'Request changes', description: 'Tell the agent what to change' }]
        : input.options ?? [];
    const question: AgentQuestion = {
      id: newId('q'),
      sessionId: input.sessionId,
      kind: input.kind,
      header: input.header,
      question: input.question,
      body: input.body,
      ...(input.bug ? { bug: input.bug } : {}),
      ...(input.cases ? { cases: input.cases } : {}),
      ...(input.cleanup ? { cleanup: input.cleanup } : {}),
      options,
      multiSelect: input.multiSelect ?? false,
      allowFreeText: input.allowFreeText ?? true,
      createdAt: new Date().toISOString(),
    };
    let resolve!: (a: QuestionAnswer | null) => void;
    const promise = new Promise<QuestionAnswer | null>((r) => { resolve = r; });
    this.pending.set(question.id, { question, resolve, promise });
    this.onEvent(question);
    return question;
  }

  /** Waits up to `ms` for an answer. `undefined` = still pending, `null` = cancelled. */
  async wait(id: string, ms: number): Promise<QuestionAnswer | null | undefined> {
    const done = this.answered.get(id);
    if (done) return done.answer;
    const p = this.pending.get(id);
    if (!p) return null;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), ms); });
    try {
      return await Promise.race([p.promise, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  answer(id: string, answer: Omit<QuestionAnswer, 'answeredAt'>): AgentQuestion {
    const p = this.pending.get(id);
    if (!p) throw Object.assign(new Error(`question ${id} is not pending`), { name: 'NotFoundError' });
    const full: QuestionAnswer = { ...answer, answeredAt: new Date().toISOString() };
    p.question.answer = full;
    this.pending.delete(id);
    this.answered.set(id, { question: p.question, answer: full });
    p.resolve(full);
    this.onEvent(p.question, full);
    return p.question;
  }

  /** Cancels every open question of a session (it was stopped). */
  cancelSession(sessionId: string): void {
    for (const [id, p] of this.pending) {
      if (p.question.sessionId !== sessionId) continue;
      this.pending.delete(id);
      this.answered.set(id, { question: p.question, answer: null });
      p.resolve(null);
    }
  }

  get(id: string): AgentQuestion | undefined {
    return this.pending.get(id)?.question ?? this.answered.get(id)?.question;
  }

  pendingFor(sessionId: string): AgentQuestion[] {
    return [...this.pending.values()].filter((p) => p.question.sessionId === sessionId).map((p) => p.question);
  }

  hasPending(sessionId: string): boolean {
    return this.pendingFor(sessionId).length > 0;
  }
}

const listed = (items: string[], max = 60): string => items.slice(0, max).map((t) => `\n- ${t}`).join('') + (items.length > max ? `\n… and ${items.length - max} more` : '');

/** What the agent does after the user decided on its list of titles. */
function casesText(q: AgentQuestion, a: QuestionAnswer): string {
  const all = q.cases?.cases ?? [];
  const off = new Set(a.removed ?? []);
  const kept = all.filter((c) => !off.has(c.id));
  const out = all.filter((c) => off.has(c.id));
  const note = a.text?.trim() ? ` Notes: ${a.text.trim()}` : '';
  if (!(a.approved ?? a.selected.includes('Approve')) || !kept.length) {
    return `CHANGES REQUESTED by the user: ${a.text?.trim() || '(no details: ask what to change)'}\nChange the list and propose the whole list again with propose_test_cases.`;
  }
  const modules = [...new Set(kept.map((c) => c.module))].map((m) => `${m} ${kept.filter((c) => c.module === m).length}`).join(', ');
  return `APPROVED by the user: write ${kept.length === all.length ? `all ${kept.length}` : `${kept.length} of the ${all.length}`} test cases (${modules}) and save them with save_test_cases, module by module, under these titles (small rewording is fine). get_context lists the ones still to write in casesToWrite.${note}`
    + (out.length ? `\nThe user took these off: do not write them.${listed(out.map((c) => `${c.module}: ${c.title}`))}` : '');
}

/** What the agent does after the user decided on its clean-up (the cases are removed by then). */
function cleanupText(q: AgentQuestion, a: QuestionAnswer): string {
  const all = q.cleanup?.items ?? [];
  const off = new Set(a.removed ?? []);
  const gone = all.filter((i) => !i.kept && !off.has(i.id));
  if (!(a.approved ?? a.selected.includes('Approve')) || !gone.length) {
    return `NOT APPROVED by the user${a.text?.trim() ? `: ${a.text.trim()}` : ''}. Nothing was removed.${a.text?.trim() ? ' Change the list and propose it again with propose_cleanup.' : ' Finish with a short summary.'}`;
  }
  const stayed = all.filter((i) => i.kept || off.has(i.id));
  const into = new Map<string, string[]>();
  for (const i of gone) if (i.into) into.set(i.into.code, [...(into.get(i.into.code) ?? []), i.code]);
  return `APPROVED by the user: MobPilot removed ${gone.length} test case(s).${a.text?.trim() ? ` Notes: ${a.text.trim()}` : ''}`
    + (into.size ? `\nNow put what was merged into these cases, with get_test_cases and then save_test_cases (give each case's code):${listed([...into].map(([code, from]) => `${code}, from ${from.join(', ')}`))}` : '')
    + (stayed.length ? `\nThese stay:${listed(stayed.map((i) => `${i.code}${i.kept ? ` (${i.kept})` : ''}`))}` : '');
}

/** Renders an answer as the text the agent receives as the tool result. */
export function answerText(q: AgentQuestion, a: QuestionAnswer | null): string {
  if (q.kind === 'bug') return bugReviewText(a);
  if (a === null) return 'The user did not answer (the session was stopped). Do not continue.';
  if (q.kind === 'cases') return casesText(q, a);
  if (q.kind === 'cleanup') return cleanupText(q, a);
  if (q.kind === 'approval') {
    const approved = a.approved ?? a.selected.includes('Approve');
    return approved
      ? `APPROVED by the user.${a.text ? ` Notes: ${a.text}` : ''}`
      : `CHANGES REQUESTED by the user: ${a.text || a.selected.join(', ') || '(no details — ask what to change)'}`;
  }
  const parts = [];
  if (a.selected.length) parts.push(`Selected: ${a.selected.join(', ')}`);
  if (a.text) parts.push(`User wrote: ${a.text}`);
  return parts.join('\n') || 'The user submitted an empty answer.';
}
