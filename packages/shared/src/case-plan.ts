import type { CasePlatform, Priority, TestCase, TestCaseType } from './index';
import { stem } from './bug-similarity';

// ─── How many test cases to write ───────────────────────────────────────────

/** How deep a session tests. The numbers guide the agent; they are never a hard limit. */
export type TestDepth = 'smoke' | 'standard' | 'full';
export const TEST_DEPTHS: TestDepth[] = ['smoke', 'standard', 'full'];
export const DEFAULT_DEPTH: TestDepth = 'standard';
export const TEST_DEPTH_LABEL: Record<TestDepth, string> = { smoke: 'Smoke', standard: 'Standard', full: 'Full' };
export const TEST_DEPTH_HINT: Record<TestDepth, string> = {
  smoke: 'The main flows only, about 2 to 4 test cases per module.',
  standard: 'By risk, about 5 to 10 test cases per module: more for critical features, 1 or 2 for simple ones.',
  full: 'Everything the documents and screens call for, without duplicates.',
};

// ─── The titles the agent proposes before it writes the cases ───────────────

export interface ProposedCase {
  id: string;
  title: string;
  module: string;
  moduleName?: string;
  type?: TestCaseType;
  priority?: Priority;
  platform?: CasePlatform;
  /** The requirement or flow it covers, e.g. "SOW §4.2". */
  covers?: string;
  /** A saved case (its code), or an earlier title of the list, that tests the same thing: left out unless the user wants it. */
  like?: string;
}

/** Something the agent left out on purpose, and why (it cannot be tested here, or is out of scope). */
export interface LeftOutItem { what: string; why: string }

export interface CasePlan { cases: ProposedCase[]; leftOut: LeftOutItem[]; note?: string; depth?: TestDepth }

/** The titles the user approved in a session or team run (`id`): the agent saves these, and no others. */
export interface ApprovedCases {
  id: string;
  projectId: string;
  cases: { title: string; module: string; /** The case it was saved as. */ code?: string }[];
  createdAt: string;
  updatedAt: string;
}

// ─── Cleaning up the cases a project already has ────────────────────────────

/** One case the agent suggests to remove, usually because another one covers it. */
export interface CleanupItem {
  id: string;
  code: string;
  title: string;
  module: string;
  reason: string;
  /** The case that stays and covers it. */
  into?: { code: string; title: string };
  /** Why it cannot be removed (an open bug or a script uses it). */
  kept?: string;
}

export interface CleanupPlan {
  /** Test cases in the project when it was made. */
  total: number;
  items: CleanupItem[];
  note?: string;
}

// ─── Test cases that are the same one ───────────────────────────────────────

/** Two titles this alike are one test case written twice. */
export const SAME_CASE = 0.8;

// Words every test-case title uses. "not", "without", "invalid" and numbers stay: they change what is tested.
const FILLER = new Set((
  'a an the of in on at to for from by with and or as is are was be been being it its this that these those there when while after before if then '
  + 'verify check ensure test validate confirm user users can able should must will correctly properly successfully work works working app application page screen'
).split(' '));

function titleWords(title: string): Set<string> {
  return new Set((title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !FILLER.has(w)).map(stem));
}

const overlap = (a: Set<string>, b: Set<string>): number => [...a].filter((w) => b.has(w)).length;

/** 0 (nothing alike) to 1 (the same words). */
export function titleSimilarity(a: string, b: string): number {
  const x = titleWords(a);
  const y = titleWords(b);
  const shared = overlap(x, y);
  const all = x.size + y.size - shared;
  return all ? shared / all : 0;
}

type Titled = Pick<TestCase, 'title' | 'module'> & Partial<Pick<TestCase, 'role' | 'platform' | 'portal'>>;

/** "with" and "without", "valid" and "invalid": almost the same words, the opposite test. */
const OPPOSITE = /\b(?:not|no|never|without|invalid|wrong|incorrect|fails?|rejected|denied|disabled|cannot)\b|n't\b/gi;
const opposites = (title: string): string => (title.toLowerCase().match(OPPOSITE) ?? []).map(stem).sort().join(' ');

const differs = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && a.trim().toLowerCase() !== b.trim().toLowerCase();

/** The saved case that tests the same thing: the same title in the same module, for the same role and screen. */
export function sameCase<C extends Titled>(c: Titled, saved: C[]): C | undefined {
  let best: { saved: C; score: number } | undefined;
  for (const s of saved) {
    if (s.module !== c.module || differs(s.role, c.role) || differs(s.platform, c.platform) || differs(s.portal, c.portal)) continue;
    if (opposites(s.title) !== opposites(c.title)) continue;
    const score = titleSimilarity(c.title, s.title);
    if (score >= SAME_CASE && (!best || score > best.score)) best = { saved: s, score };
  }
  return best?.saved;
}

/**
 * The approved title a case was written for. The agent may reword it a little ("Login is rejected for…" becomes
 * "Verify the login form rejects…"), so most of the approved words are enough.
 */
export function approvedMatch<A extends { title: string; module: string }>(c: { title: string; module?: string }, approved: A[]): A | undefined {
  const mine = titleWords(c.title);
  let best: { a: A; score: number } | undefined;
  for (const a of approved) {
    const theirs = titleWords(a.title);
    const shared = overlap(mine, theirs);
    const alike = titleSimilarity(c.title, a.title);
    const contains = shared >= 3 ? shared / Math.min(mine.size, theirs.size) : 0;
    if (c.title.trim().toLowerCase() !== a.title.trim().toLowerCase() && alike < 0.5 && contains < 0.75) continue;
    // The same module first, then the closest wording.
    const score = Math.max(alike, contains * 0.9) + (a.module === c.module ? 1 : 0);
    if (!best || score > best.score) best = { a, score };
  }
  return best?.a;
}
