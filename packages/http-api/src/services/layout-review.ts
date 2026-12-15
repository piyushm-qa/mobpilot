import { LAYOUT_RULE_LABEL, type LayoutFinding } from '@mobpilot/shared';

/**
 * What each agent session has already been shown of its screens' layout, so a screen is pointed out once and
 * the same problem on a second screen says where it was seen first (one common bug, not two).
 */
interface Seen { /** screen + finding already pointed out */ shown: Set<string>; /** finding → the first screen it was on */ first: Map<string, string> }
const sessions = new Map<string, Seen>();
const MAX_SESSIONS = 200;

function seenBy(sessionId: string): Seen {
  let s = sessions.get(sessionId);
  if (!s) {
    s = { shown: new Set(), first: new Map() };
    sessions.set(sessionId, s);
    if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
  }
  return s;
}

/** How many findings on this screen the agent has not been told about yet; they count as told from now on. */
export function newFindings(sessionId: string | undefined, screen: string, findings: LayoutFinding[]): number {
  if (!sessionId) return 0;
  const s = seenBy(sessionId);
  let n = 0;
  for (const f of findings) {
    const k = `${screen}\n${f.key}`;
    if (!s.shown.has(k)) { s.shown.add(k); n += 1; }
  }
  return n;
}

/** The findings as the agent reads them, short. */
export function layoutText(sessionId: string | undefined, screen: string, findings: LayoutFinding[], opts: { textMeasured: boolean; seesWhole: boolean; height?: number }): string {
  const cropped = opts.textMeasured ? '' : ' Cut-off text can\'t be measured on a phone: read every word on the screenshot.';
  if (!opts.seesWhole) return `This screen's elements can't be measured (it draws itself, or holds very little). Look at the screenshot instead: white space, gaps, alignment, cut-off text, overlap.`;
  if (!findings.length) return `Nothing measurable stands out on this screen.${cropped} Still look at the screenshot for what can't be measured: colours, fonts, blurred pictures, an unbalanced page.`;
  const s = sessionId ? seenBy(sessionId) : undefined;
  const lines = findings.map((f, i) => {
    const first = s?.first.get(f.key);
    if (s && !first) s.first.set(f.key, screen);
    s?.shown.add(`${screen}\n${f.key}`);
    const below = opts.height !== undefined && f.box.y >= opts.height ? ' (below the window: scroll to it first)' : '';
    const again = first && first !== screen ? ` Also on ${first}: the same problem is one common bug.` : '';
    return `${i + 1}. ${LAYOUT_RULE_LABEL[f.rule]}: ${f.text}.${again} Box: x ${f.box.x}, y ${f.box.y}, width ${f.box.width}, height ${f.box.height}${below}`;
  });
  return `${findings.length} to check on this screen. Look at each on a screenshot: report what a user would notice as a UI bug (pass the box as the highlight), and ignore what is clearly meant.${cropped}\n${lines.join('\n')}`;
}
