import { bugTitleParts, type Bug } from './index';

/**
 * Whether two bugs are the same problem in different places, worked out from their titles. It only points at
 * likely matches: the agent (or the user, for bugs already saved) decides. Same input, same score, every time.
 */

/** Two bugs this close make MobPilot ask the agent whether they are the same problem. */
export const SAME_PROBLEM = 0.55;
/** Two saved bugs this close are suggested to the user as one common bug. */
export const SUGGEST_MERGE = 0.65;

type Titled = Pick<Bug, 'title'> & Partial<Pick<Bug, 'module'>>;

/** Phrases that mean one thing, made one word before the title is split into words. Longest first. */
const PHRASES: [RegExp, string][] = [
  // "Cut off" has its own word: in a farming app a "crop" is something else.
  [/\bcut[\s-]?off\b|\bcut short\b|\bcuts? (?:the|to|down)\b|\bcuts?\b|\bchopped(?: off)?\b|\bcropp(?:ed|ing)\b|\btext crops?\b/g, ' cutoff '],
  [/\bmid[\s-]word\b|\b(?:in )?(?:the )?middle of (?:a|the) words?\b/g, ' midword '],
  [/\bwhite[\s-]?spaces?\b|\b(?:blank|empty) (?:space|area|band|gap)s?\b/g, ' whitespace '],
  [/\btext ?box(?:es)?\b|\binput (?:field|box)(?:es|s)?\b|\btext fields?\b/g, ' field '],
  [/\bdrop[\s-]downs?\b|\bselect (?:box|list|field)(?:es|s)?\b|\bcombo ?box(?:es)?\b/g, ' dropdown '],
  [/\b(?:error|validation|inline) messages?\b/g, ' validation '],
  [/\b(?:does|do|did|is|are|was|were|can|could|will|has|have)(?:n['’]?t| not)\b|\bcannot\b|\bcan['’]t\b|\bno longer\b|\bfails? to\b|\bunable to\b/g, ' not '],
  [/\bnot (?:being )?(?:shown|displayed|visible|present|appear(?:ing)?|show(?:ing)?|display(?:ing)?)\b/g, ' missing '],
  [/\bnot (?:respond(?:ing)?|react(?:ing)?|work(?:ing)?|clickable|tappable)\b|\bnothing happens\b/g, ' unresponsive '],
  [/\bnot (?:properly |correctly )?aligned\b|\bout of line\b/g, ' misaligned '],
  [/\b(?:takes? (?:too )?long|too slow|long time)\b/g, ' slow '],
  [/\b(?:upper|lower|title|sentence)[\s-]?case\b|\bcapitali[sz]ation\b/g, ' lettercase '],
];

/** Words that mean the same in a bug title. */
const SAME: Record<string, string> = {
  clipped: 'cutoff', clip: 'cutoff', truncated: 'cutoff', truncate: 'cutoff', truncation: 'cutoff', ellipsis: 'cutoff', ellipsized: 'cutoff',
  overlap: 'overlapping', overlapped: 'overlapping', overlaid: 'overlapping', covers: 'overlapping', covered: 'overlapping', collides: 'overlapping',
  gap: 'whitespace', spacing: 'whitespace', padding: 'whitespace', margin: 'whitespace',
  misalignment: 'misaligned', alignment: 'misaligned', unaligned: 'misaligned', uneven: 'misaligned',
  absent: 'missing', hidden: 'missing', disappear: 'missing', vanish: 'missing',
  incorrect: 'wrong', mismatch: 'wrong', mismatched: 'wrong', inaccurate: 'wrong',
  unclickable: 'unresponsive', untappable: 'unresponsive',
  allow: 'accepted', allowed: 'accepted', accept: 'accepted', permit: 'accepted',
  crash: 'crashing', crashed: 'crashing', freeze: 'frozen', hang: 'frozen', stuck: 'frozen',
  slowly: 'slow', lag: 'slow', laggy: 'slow',
  duplicate: 'duplicated', twice: 'duplicated', repeated: 'duplicated',
  misspelled: 'typo', misspelling: 'typo', spelling: 'typo', typos: 'typo',
  hint: 'placeholder', cta: 'button', btn: 'button', textfield: 'field', input: 'field', textbox: 'field',
  picker: 'dropdown', select: 'dropdown', combobox: 'dropdown', modal: 'popup', dialog: 'popup', dialogue: 'popup', pop: 'popup', caption: 'label',
  picture: 'image', photo: 'image', logo: 'image', thumbnail: 'image',
};

/** What is wrong: the words that say two bugs are the same problem. */
const PROBLEM = new Set([
  'cutoff', 'midword', 'overlapping', 'whitespace', 'misaligned', 'missing', 'wrong', 'unresponsive', 'accepted', 'crashing', 'frozen', 'slow', 'duplicated', 'typo',
  'lettercase', 'stretched', 'blurry', 'broken', 'contrast', 'disabled', 'enabled', 'lost', 'validation', 'inconsistent', 'untranslated', 'sorted', 'flicker',
  'reset', 'unreadable', 'unsaved', 'stale', 'wrapping', 'scroll', 'focus',
].map(stem));
/** Layout problems that usually have one cause wherever they show: cut-off text above all. Same problem, so ask. */
const ONE_CAUSE: Record<string, number> = Object.fromEntries([['cutoff', 0.66], ['whitespace', 0.66], ['misaligned', 0.58], ['stretched', 0.58], ['midword', 0.58]].map(([w, s]) => [stem(w as string), s as number]));
/** What it is about. */
const PART = new Set([
  'placeholder', 'button', 'field', 'dropdown', 'label', 'icon', 'table', 'column', 'header', 'footer', 'popup', 'image', 'card', 'list', 'tab', 'menu', 'toast',
  'checkbox', 'calendar', 'date', 'price', 'total', 'keyboard', 'filter', 'search', 'pagination', 'password', 'email', 'phone', 'title', 'link', 'badge', 'chart', 'form',
].map(stem));

const STOP = new Set((
  'a an the of in on at to for from by with without and or but as is are was were be been being it its this that these those there when while after before if then than so '
  + 'screen page view app web site user users text content shown showing show shows displayed display displays appear appears appearing properly correctly still also only '
  + 'no not very too more has have had do does did into onto up down out over under per each every all any some instead even though which what where because due'
).split(' '));

/** A word without its ending, so "overlaps", "overlapped" and "overlapping" are one. */
export function stem(word: string): string {
  let w = word;
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 4 && /(?:s|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 3 && /([bcdfgklmnprt])\1$/.test(w)) w = w.slice(0, -1);
  return w.length > 4 && w.endsWith('e') ? w.slice(0, -1) : w;
}

const same = (w: string): string => SAME[w] ?? SAME[w.replace(/s$/, '')] ?? w;

function words(text: string): string[] {
  let t = text.toLowerCase();
  for (const [re, to] of PHRASES) t = t.replace(re, to).replace(/\s+/g, ' ');
  return (t.match(/\p{L}{2,}/gu) ?? []).map(same);
}

/** The words of a bug's title that say what is wrong: without its module, and without quoted text (one place's own). */
export function problemWords(b: Titled): Set<string> {
  const parts = bugTitleParts(b.title);
  const unquoted = parts.summary.replace(/["“”„][^"“”„]{1,80}["“”]|(?<![\p{L}\d])['‘][^'‘’]{1,80}['’](?![\p{L}\d])/gu, ' ');
  const place = new Set([...words(parts.module ?? ''), ...words(b.module ?? '')].map(stem));
  const out = new Set<string>();
  for (const w of words(unquoted)) {
    if (STOP.has(w)) continue;
    const s = stem(w);
    // The module's name says where, not what, unless the word is part of the problem ("Search" the module, "search" the box).
    if (place.has(s) && !PROBLEM.has(s) && !PART.has(s)) continue;
    out.add(s);
  }
  return out;
}

const weight = (w: string): number => (PROBLEM.has(w) ? 3 : PART.has(w) ? 2 : 1);

function score(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  let all = 0;
  for (const w of new Set([...a, ...b])) {
    all += weight(w);
    if (a.has(w) && b.has(w)) shared += weight(w);
  }
  if (!all) return 0;
  // One says "cut off" and the other "unresponsive": not the same problem, however alike the rest is.
  const problems = [a, b].map((s) => [...s].filter((w) => PROBLEM.has(w)));
  const apart = problems[0]!.length > 0 && problems[1]!.length > 0 && !problems[0]!.some((w) => b.has(w));
  const s = shared / all;
  if (apart) return Math.min(s, 0.4);
  const floor = Math.max(0, ...[...a].filter((w) => b.has(w)).map((w) => ONE_CAUSE[w] ?? 0));
  return Math.max(s, floor);
}

/** 0 (nothing alike) to 1 (the same words). */
export const bugSimilarity = (a: Titled, b: Titled): number => score(problemWords(a), problemWords(b));

/** The saved bugs a new one may be the same problem as, most alike first. */
export function similarBugs<B extends Titled>(draft: Titled, bugs: B[], min = SAME_PROBLEM): { bug: B; score: number }[] {
  const mine = problemWords(draft);
  return bugs.map((bug) => ({ bug, score: score(mine, problemWords(bug)) }))
    .filter((x) => x.score >= min)
    .sort((x, y) => y.score - x.score);
}

/** Saved bugs that look like one problem, largest group first. Every bug of a group is like every other one in it. */
export function similarGroups<B extends Titled>(bugs: B[], min = SUGGEST_MERGE): B[][] {
  const groups: { bugs: B[]; sets: Set<string>[] }[] = [];
  for (const bug of bugs) {
    const mine = problemWords(bug);
    let best: { group: (typeof groups)[number]; score: number } | undefined;
    for (const g of groups) {
      const low = Math.min(...g.sets.map((s) => score(mine, s)));
      if (low >= min && (!best || low > best.score)) best = { group: g, score: low };
    }
    if (best) { best.group.bugs.push(bug); best.group.sets.push(mine); } else groups.push({ bugs: [bug], sets: [mine] });
  }
  return groups.filter((g) => g.bugs.length > 1).map((g) => g.bugs).sort((a, b) => b.length - a.length);
}
