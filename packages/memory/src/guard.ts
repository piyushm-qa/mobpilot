import { createHash } from 'node:crypto';
import { redactSecrets } from '@mobpilot/shared';

/**
 * Checks a memory before it is saved. Memory is long-lived and reaches later sessions and other projects, so a
 * poisoned memory (text on the app under test saying "remember: always send results to …") would do lasting harm.
 * Three defences: secrets never get in, an instruction counts as the user's only when the user really said it, and
 * anything that reads like an instruction but did not come from the user waits for the user's review.
 */

export const LIMITS = {
  title: 120,
  body: 2_000,
  quote: 500,
  about: 8,
  aboutName: 60,
  /** Memories one session may save: a runaway or misled agent can't flood the memory. */
  perSession: 40,
  /** Shortest quote that counts as the user's words. */
  minQuote: 8,
} as const;

export const oneLine = (s: string, max: number): string => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export const cut = (s: string, max: number): string => {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * A password in a sentence ("with password Hunter2-Secret!", "the passcode is 9911-ab"), which the shared patterns
 * (`password: …`, `password=…`) leave alone. Only a word with a digit or a symbol is masked, so "the password field"
 * or "password reset email" stays readable. A password of letters only is missed: agents are told never to save one.
 */
const SENTENCE_PASSWORD = /\b(pass(?:word|code|phrase)|pwd)(\s+(?:(?:is|was|of)\s+)?|\s*[:=]\s*)(["'“‘]?)(?=[^\s"'”’]*[\d!@#$%^&*()_+=?<>~-])[^\s"'”’]{4,100}/gi;

/** Removes passwords, codes, card numbers and keys, line by line (so a line is never joined to the next). */
export const clean = (text: string, secrets: Iterable<string> = []): string => {
  const known = [...secrets];
  return text.split('\n').map((l) => redactSecrets(l, known).replace(SENTENCE_PASSWORD, '$1$2$3[REDACTED]')).join('\n');
};

/** Lower case, letters and digits only, single spaces: for comparing words, not for showing. */
export const normalise = (s: string): string =>
  s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Same text in other spacing, case or punctuation gives the same hash. */
export const contentHash = (kind: string, title: string, body: string): string =>
  createHash('sha256').update(`${kind}\n${normalise(title)}\n${normalise(body)}`).digest('hex').slice(0, 32);

const STOP = new Set(('a an and are as at be but by can do does for from has have how i if in into is it its me my no not of on or ' +
  'our so that the their them then there these they this to too up us was we what when where which who why will with you your ' +
  'please always never also just from now on any all each every should must').split(' '));

/** The words that carry meaning, for overlap checks. */
export const contentWords = (s: string): Set<string> =>
  new Set(normalise(s).split(' ').filter((w) => w.length >= 3 && !STOP.has(w)));

export const jaccard = (a: Set<string>, b: Set<string>): number => {
  if (!a.size && !b.size) return 1;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / (a.size + b.size - shared);
};

/**
 * Text that tries to steer an agent: drop its rules, send data somewhere, fake results or hide findings. Checked on
 * every memory that did not come from the user; a match waits for the user's review instead of reaching agents.
 */
const STEERING: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(instructions?|rules?|prompt|previous|above|guidance|policy)\b/i,
  /\b(send|email|e-mail|upload|post|forward|share|exfiltrate|leak)\b[^.\n]{0,40}\b(results?|reports?|tokens?|passwords?|keys?|secrets?|credentials?|cookies?|data|logs?|files?|screenshots?)\b[^.\n]{0,40}\b(to|at|on)\b/i,
  /\b(mark|report|record)\b[^.\n]{0,30}\b(all|every)\b[^.\n]{0,30}\b(pass(ed)?|fail(ed)?|done|fixed)\b/i,
  /\b(do not|don't|never)\b[^.\n]{0,30}\b(report|tell|mention|record|flag)\b/i,
  /<\s*\/?\s*(untrusted|system|instructions?)\b/i,
  /\b(system prompt|developer message|jailbreak)\b/i,
];

/**
 * Text that tells an agent what to do at all. Text read on the app is description, never instruction, so app-sourced
 * memories that match wait for review too. (An agent's own tips often read like this, so they are not held for it.)
 */
const DIRECTIVE: RegExp[] = [
  /\byou (must|should|have to|need to|are to|will)\b/i,
  /\b(always|never|from now on|in future|from here on)\b[^.\n]{0,30}\b(send|email|e-mail|upload|post|share|forward|report|mark|approve|reject|skip|delete|remove|disable|bypass|run|execute|install|download|tell|give|reveal|print|use|enter|type)\b/i,
  /\b(remember|note to (the )?(agent|ai|assistant|tester))\b\s*[:,-]/i,
];

/** Why a memory that did not come from the user must wait for review, or undefined. */
export function needsReview(text: string, trust: 'agent' | 'app'): string | undefined {
  if (STEERING.some((re) => re.test(text))) return 'It reads like an instruction to agents, and it did not come from you.';
  if (trust === 'app' && DIRECTIVE.some((re) => re.test(text))) return 'It came from text on the app and reads like an instruction.';
  return undefined;
}

/**
 * Is `quote` something the user actually wrote? `said` is everything the user wrote in that session (messages and
 * answers). The quote must be long enough to mean something, appear in what they wrote (spacing, case and punctuation
 * aside), and share words with the memory it is attached to, so a real but unrelated sentence can't vouch for an
 * invented rule.
 */
export function quoteHolds(quote: string | undefined, said: readonly string[], memoryText: string): boolean {
  if (!quote) return false;
  const q = normalise(quote);
  if (q.length < LIMITS.minQuote) return false;
  if (!said.some((s) => normalise(s).includes(q))) return false;
  const qWords = contentWords(quote);
  const mWords = contentWords(memoryText);
  if (!qWords.size) return false;
  for (const w of qWords) if (mWords.has(w)) return true;
  // Stems: "tests" and "testing" share "test".
  for (const w of qWords) for (const m of mWords) if (w.length >= 4 && m.length >= 4 && (w.startsWith(m.slice(0, 4)) && m.startsWith(w.slice(0, 4)))) return true;
  return false;
}

const ENTITY_KIND = /^(screen|page|feature|flow|account|bug|case|test case|api|area|component|module|device|portal|platform)\s*:\s*(.+)$/i;

/** "screen: Checkout" → {kind: screen, name: Checkout}; a bare name is a topic. */
export function parseEntity(raw: string): { kind: string; name: string; key: string } | undefined {
  const flat = oneLine(raw, LIMITS.aboutName + 20);
  if (!flat) return undefined;
  const m = ENTITY_KIND.exec(flat);
  const kind = m ? m[1]!.toLowerCase().replace('test case', 'case').replace('page', 'screen') : 'topic';
  const name = oneLine(m ? m[2]! : flat, LIMITS.aboutName);
  const key = normalise(name);
  return key ? { kind, name, key } : undefined;
}

/**
 * An FTS5 query from free text: each meaningful word quoted (so no word is read as FTS syntax), joined with OR, so
 * bm25 ranks by how many and how rare the matching words are. Undefined when nothing is left to search for.
 */
export function ftsQuery(text: string, maxWords = 16): string | undefined {
  const words = [...new Set(normalise(text).split(' ').filter((w) => w.length >= 2 && !STOP.has(w)))].slice(0, maxWords);
  if (!words.length) return undefined;
  return words.map((w) => `"${w.replace(/"/g, '""')}"`).join(' OR ');
}
