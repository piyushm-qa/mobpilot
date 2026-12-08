import type { InspectedNode, LocatorStrategy, RankedLocator, UiNode } from '@mobpilot/shared';

/** Visits every node (excluding the synthetic root) with its index path. */
export function walk(root: UiNode, fn: (node: UiNode, path: string) => void): void {
  const visit = (n: UiNode, path: string): void => {
    fn(n, path);
    n.children.forEach((c, i) => visit(c, path ? `${path}.${i}` : String(i)));
  };
  root.children.forEach((c, i) => visit(c, String(i)));
}

export function nodeAtPath(root: UiNode, path: string): UiNode | undefined {
  let cur: UiNode | undefined = root;
  for (const part of path.split('.')) {
    cur = cur?.children[Number(part)];
    if (!cur) return undefined;
  }
  return cur;
}

/** Deepest node whose bounds contain the point — what a tap at (x, y) hits. */
export function nodeAtPoint(root: UiNode, x: number, y: number): { node: UiNode; path: string } | undefined {
  let best: { node: UiNode; path: string; area: number } | undefined;
  walk(root, (n, path) => {
    const b = n.bounds;
    if (x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height) {
      const area = b.width * b.height;
      if (!best || area <= best.area) best = { node: n, path, area };
    }
  });
  return best && { node: best.node, path: best.path };
}

const q = (s: string): string => JSON.stringify(s);

/** Short id without the package prefix: "com.app:id/login" → "login". */
const shortId = (rid: string): string => rid.replace(/^.*:id\//, '');

/** iPhone screens come from WebDriverAgent: every element type starts with XCUIElementType. */
const isIosNode = (n: UiNode): boolean => n.className.startsWith('XCUIElementType');

/** What WebDriverAgent calls `name`: the accessibility identifier, else the label. */
const iosName = (n: UiNode): string => n.resourceId || n.contentDesc;

interface Matcher {
  test: (n: UiNode) => boolean;
}

/** Parses the subset of UiSelector chains MobPilot generates and agents commonly write. */
function parseUiSelector(value: string): Matcher | null {
  const calls = [...value.matchAll(/\.(\w+)\(\s*("(?:[^"\\]|\\.)*"|true|false|\d+)\s*\)/g)];
  if (calls.length === 0) return null;
  const preds: ((n: UiNode) => boolean)[] = [];
  for (const [, fn, rawArg] of calls) {
    const arg = rawArg!.startsWith('"') ? (JSON.parse(rawArg!) as string) : rawArg!;
    switch (fn) {
      case 'text': preds.push((n) => n.text === arg); break;
      case 'textContains': preds.push((n) => n.text.includes(arg)); break;
      case 'textStartsWith': preds.push((n) => n.text.startsWith(arg)); break;
      case 'textMatches': preds.push((n) => new RegExp(arg).test(n.text)); break;
      case 'description': preds.push((n) => n.contentDesc === arg); break;
      case 'descriptionContains': preds.push((n) => n.contentDesc.includes(arg)); break;
      case 'resourceId': preds.push((n) => n.resourceId === arg); break;
      case 'resourceIdMatches': preds.push((n) => new RegExp(arg).test(n.resourceId)); break;
      case 'className': preds.push((n) => n.className === arg); break;
      case 'clickable': preds.push((n) => String(n.clickable) === arg); break;
      case 'enabled': preds.push((n) => String(n.enabled) === arg); break;
      case 'scrollable': preds.push((n) => String(n.scrollable ?? false) === arg); break;
      case 'instance': break; // handled by caller via index; treat as non-filtering
      default: return null;
    }
  }
  return { test: (n) => preds.every((p) => p(n)) };
}

const ATTR: Record<string, (n: UiNode) => string> = {
  text: (n) => n.text,
  'content-desc': (n) => n.contentDesc,
  'resource-id': (n) => n.resourceId,
  class: (n) => n.className,
  clickable: (n) => String(n.clickable),
  enabled: (n) => String(n.enabled),
  package: (n) => n.packageName ?? '',
  // iOS (XCUITest) attribute names.
  name: iosName,
  label: (n) => n.contentDesc,
  value: (n) => n.text,
  type: (n) => n.className,
};

/** iOS predicate attributes, as NSPredicate names them. */
const PRED_ATTR: Record<string, (n: UiNode) => string> = {
  name: iosName, label: (n) => n.contentDesc, value: (n) => n.text, type: (n) => n.className,
  identifier: (n) => n.resourceId, elementType: (n) => n.className,
  enabled: (n) => String(n.enabled), visible: () => 'true', accessible: (n) => String(n.clickable || !!n.contentDesc),
};

/**
 * The subset of NSPredicate syntax MobPilot emits and agents commonly write:
 * `label == "Log in" AND type == 'XCUIElementTypeButton'`, with ==, !=, CONTAINS, BEGINSWITH,
 * ENDSWITH, LIKE and MATCHES (case-insensitive with [c]).
 */
function parsePredicate(value: string): Matcher | null {
  const clauses = value.split(/\s+AND\s+/i);
  const preds: ((n: UiNode) => boolean)[] = [];
  for (const raw of clauses) {
    const m = /^\s*(\w+)\s*(==|!=|=|CONTAINS|BEGINSWITH|ENDSWITH|LIKE|MATCHES)(\[c?d?\])?\s*(["'])(.*)\4\s*$/i.exec(raw)
      ?? /^\s*(\w+)\s*(==|!=|=)()\s*()(true|false|1|0|YES|NO)\s*$/i.exec(raw);
    if (!m || !PRED_ATTR[m[1]!]) return null;
    const get = PRED_ATTR[m[1]!]!;
    const op = m[2]!.toUpperCase();
    const ci = /c/i.test(m[3] ?? '');
    const norm = (x: string): string => (ci ? x.toLowerCase() : x);
    let want = norm(m[5]!);
    if (/^(true|yes|1)$/i.test(want) && !m[4]) want = 'true';
    if (/^(false|no|0)$/i.test(want) && !m[4]) want = 'false';
    const glob = (w: string): RegExp => new RegExp(`^${w.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, ci ? 'i' : '');
    switch (op) {
      case '==': case '=': preds.push((n) => norm(get(n)) === want); break;
      case '!=': preds.push((n) => norm(get(n)) !== want); break;
      case 'CONTAINS': preds.push((n) => norm(get(n)).includes(want)); break;
      case 'BEGINSWITH': preds.push((n) => norm(get(n)).startsWith(want)); break;
      case 'ENDSWITH': preds.push((n) => norm(get(n)).endsWith(want)); break;
      case 'LIKE': { const re = glob(m[5]!); preds.push((n) => re.test(get(n))); break; }
      case 'MATCHES': { let re: RegExp; try { re = new RegExp(`^(?:${m[5]!})$`, ci ? 'i' : ''); } catch { return null; } preds.push((n) => re.test(get(n))); break; }
      default: return null;
    }
  }
  return { test: (n) => preds.every((p) => p(n)) };
}

// The class-chain subset MobPilot emits: two asterisks, a slash, the element type, then an optional
// predicate in backticks inside brackets, e.g. **\/XCUIElementTypeButton[`label == "Log in"`].
function parseClassChain(value: string): Matcher | null {
  const m = /^\*\*\/(XCUIElementType\w+|\*)(?:\[`(.+)`\])?$/.exec(value.trim());
  if (!m) return null;
  const pred = m[2] ? parsePredicate(m[2]) : { test: () => true };
  if (!pred) return null;
  const type = m[1]!;
  return { test: (n) => (type === '*' || n.className === type) && pred.test(n) };
}

/** Parses `//Class[@a="v" and contains(@b,"w")]` — the XPath subset MobPilot emits. */
function parseXPath(value: string): Matcher | null {
  const m = /^\/\/([\w.*]+)(?:\[(.*)])?$/.exec(value.trim());
  if (!m) return null;
  const cls = m[1]!;
  const preds: ((n: UiNode) => boolean)[] = [];
  if (cls !== '*') preds.push((n) => n.className === cls);
  if (m[2]) {
    for (const clause of m[2].split(/\s+and\s+/)) {
      const eq = /^@([\w-]+)\s*=\s*(["'])(.*)\2$/.exec(clause.trim());
      const contains = /^contains\(\s*@([\w-]+)\s*,\s*(["'])(.*)\2\s*\)$/.exec(clause.trim());
      if (eq && ATTR[eq[1]!]) {
        const get = ATTR[eq[1]!]!; const v = eq[3]!;
        preds.push((n) => get(n) === v);
      } else if (contains && ATTR[contains[1]!]) {
        const get = ATTR[contains[1]!]!; const v = contains[3]!;
        preds.push((n) => get(n).includes(v));
      } else {
        return null;
      }
    }
  }
  return { test: (n) => preds.every((p) => p(n)) };
}

function matcherFor(strategy: LocatorStrategy, value: string): Matcher | null {
  switch (strategy) {
    // On iOS both match WebDriverAgent's `name` (the accessibility identifier, else the label).
    case 'accessibility id': return { test: (n) => (isIosNode(n) ? iosName(n) === value : n.contentDesc === value) };
    case 'id': return { test: (n) => (isIosNode(n) ? iosName(n) === value : n.resourceId === value || shortId(n.resourceId) === value && value.length > 0) };
    case '-android uiautomator': return parseUiSelector(value);
    case '-ios predicate string': return parsePredicate(value);
    case '-ios class chain': return parseClassChain(value);
    case 'xpath': return parseXPath(value);
    default: return null;
  }
}

/** Nodes matching a locator, in document order. Null when the syntax is unsupported. */
export function findMatches(root: UiNode, strategy: LocatorStrategy, value: string): { node: UiNode; path: string }[] | null {
  const m = matcherFor(strategy, value);
  if (!m) return null;
  const out: { node: UiNode; path: string }[] = [];
  walk(root, (node, path) => { if (m.test(node)) out.push({ node, path }); });
  return out;
}

/** Counts nodes on screen matching a locator. Returns null when the locator syntax is unsupported. */
export function countMatches(root: UiNode, strategy: LocatorStrategy, value: string): number | null {
  return findMatches(root, strategy, value)?.length ?? null;
}

/** Converts a strategy/value pair into the WebdriverIO selector string. */
export function toWdioSelector(strategy: LocatorStrategy, value: string): string {
  switch (strategy) {
    case 'accessibility id': return `~${value}`;
    case 'id': return `id=${value}`;
    case '-android uiautomator': return `android=${value}`;
    case '-ios predicate string': return `-ios predicate string:${value}`;
    case '-ios class chain': return `-ios class chain:${value}`;
    case 'xpath': return value;
  }
}

/** Parses a WebdriverIO selector (`~x`, `id=x`, `android=...`, `-ios predicate string:...`, `//x`) back into a strategy. */
export function fromWdioSelector(selector: string): { strategy: LocatorStrategy; value: string } | null {
  if (selector.startsWith('~')) return { strategy: 'accessibility id', value: selector.slice(1) };
  if (selector.startsWith('id=')) return { strategy: 'id', value: selector.slice(3) };
  if (selector.startsWith('android=')) return { strategy: '-android uiautomator', value: selector.slice(8) };
  if (selector.startsWith('-ios predicate string:')) return { strategy: '-ios predicate string', value: selector.slice(22) };
  if (selector.startsWith('-ios class chain:')) return { strategy: '-ios class chain', value: selector.slice(17) };
  if (selector.startsWith('//') || selector.startsWith('(')) return { strategy: 'xpath', value: selector };
  return null;
}

/**
 * Candidate locators for a node, best first, each with its on-screen match count.
 * Priority follows Appium guidance: accessibility id → resource-id → UiSelector → XPath.
 * Unique candidates are always ranked ahead of ambiguous ones.
 */
export function rankLocators(root: UiNode, node: UiNode): RankedLocator[] {
  if (isIosNode(node)) return rank(root, iosCandidates(node));
  const out: { strategy: LocatorStrategy; value: string }[] = [];
  if (node.contentDesc) out.push({ strategy: 'accessibility id', value: node.contentDesc });
  if (node.resourceId) out.push({ strategy: 'id', value: node.resourceId });
  if (node.text) {
    out.push({ strategy: '-android uiautomator', value: `new UiSelector().text(${q(node.text)})` });
  }
  if (node.resourceId && node.text) {
    out.push({
      strategy: '-android uiautomator',
      value: `new UiSelector().resourceId(${q(node.resourceId)}).text(${q(node.text)})`,
    });
  }
  const xpathClauses: string[] = [];
  if (node.resourceId) xpathClauses.push(`@resource-id=${q(node.resourceId)}`);
  if (node.text) xpathClauses.push(`@text=${q(node.text)}`);
  else if (node.contentDesc) xpathClauses.push(`@content-desc=${q(node.contentDesc)}`);
  if (xpathClauses.length > 0) {
    out.push({ strategy: 'xpath', value: `//${node.className || '*'}[${xpathClauses.join(' and ')}]` });
  }

  return rank(root, out);
}

/**
 * iOS candidates in Appium's order for XCUITest: accessibility id → predicate string → class chain → XPath.
 * The accessibility id is WebDriverAgent's `name`: the identifier the developer set, else the label.
 */
function iosCandidates(node: UiNode): { strategy: LocatorStrategy; value: string }[] {
  const out: { strategy: LocatorStrategy; value: string }[] = [];
  const name = iosName(node);
  if (name) out.push({ strategy: 'accessibility id', value: name });
  const clauses: string[] = [];
  if (node.contentDesc) clauses.push(`label == ${q(node.contentDesc)}`);
  else if (node.text) clauses.push(`value == ${q(node.text)}`);
  if (clauses.length) {
    out.push({ strategy: '-ios predicate string', value: clauses[0]! });
    out.push({ strategy: '-ios predicate string', value: `type == ${q(node.className)} AND ${clauses[0]!}` });
    out.push({ strategy: '-ios class chain', value: `**/${node.className}[\`${clauses[0]!}\`]` });
  }
  const attr = node.resourceId ? `@name=${q(node.resourceId)}` : node.contentDesc ? `@label=${q(node.contentDesc)}` : node.text ? `@value=${q(node.text)}` : '';
  if (attr) out.push({ strategy: 'xpath', value: `//${node.className}[${attr}]` });
  return out;
}

const ORDER: Record<LocatorStrategy, number> = {
  'accessibility id': 0, id: 1, '-android uiautomator': 2, '-ios predicate string': 2, '-ios class chain': 3, xpath: 4,
};

function rank(root: UiNode, out: { strategy: LocatorStrategy; value: string }[]): RankedLocator[] {
  const order = ORDER;
  const seen = new Set<string>();
  return out
    .filter((l) => { const k = `${l.strategy}|${l.value}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((l) => ({
      ...l,
      matches: countMatches(root, l.strategy, l.value) ?? 0,
      wdio: toWdioSelector(l.strategy, l.value),
    }))
    .sort((a, b) => {
      const ua = a.matches === 1 ? 0 : 1;
      const ub = b.matches === 1 ? 0 : 1;
      return ua - ub || order[a.strategy] - order[b.strategy];
    });
}

/** Accessibility findings for a single node. */
export function a11yFindings(node: UiNode): string[] {
  const out: string[] = [];
  const interactive = node.clickable || node.checkable;
  if (isIosNode(node)) {
    if (interactive && !node.contentDesc && !node.text) out.push('Interactive element has no accessibility label (VoiceOver reads nothing).');
    if (interactive && !node.resourceId) out.push('No accessibility identifier: automation must fall back to the label, which changes with the language.');
    return out;
  }
  if (interactive && !node.contentDesc && !node.text) {
    out.push('Interactive element has no text or content-desc (invisible to screen readers).');
  }
  if (interactive && (node.bounds.width < 48 || node.bounds.height < 48) && node.bounds.width > 0) {
    out.push(`Touch target ${node.bounds.width}×${node.bounds.height}px is below the 48px minimum.`);
  }
  if (interactive && !node.resourceId && !node.contentDesc) {
    out.push('No resource-id or content-desc: automation must fall back to text/XPath.');
  }
  return out;
}

export function inspectNode(root: UiNode, node: UiNode, path: string): InspectedNode {
  const { children: _children, ...rest } = node;
  return { path, node: rest, locators: rankLocators(root, node), a11y: a11yFindings(node) };
}

/**
 * A compact, token-cheap text outline of the screen for the agent: only nodes
 * that carry text/desc/id or are interactive, with their best locator.
 */
export function compactTree(root: UiNode, maxNodes = 250): string {
  const lines: string[] = [];
  walk(root, (n, path) => {
    if (lines.length >= maxNodes) return;
    const interesting = n.text || n.contentDesc || n.resourceId || n.clickable || n.scrollable;
    if (!interesting) return;
    const depth = path.split('.').length - 1;
    const best = rankLocators(root, n)[0];
    const label = [
      n.className.replace(/^android\.(widget|view)\./, '').replace(/^XCUIElementType/, ''),
      n.text && `text=${q(n.text)}`,
      n.contentDesc && `desc=${q(n.contentDesc)}`,
      n.resourceId && `id=${shortId(n.resourceId)}`,
      n.clickable && 'clickable',
      n.scrollable && 'scrollable',
      n.password && 'password',
      `@${n.bounds.x + Math.round(n.bounds.width / 2)},${n.bounds.y + Math.round(n.bounds.height / 2)}`,
      best && `→ ${best.wdio}${best.matches === 1 ? '' : ` (${best.matches} matches)`}`,
    ].filter(Boolean).join(' ');
    lines.push(`${'  '.repeat(Math.min(depth, 12))}[${path}]${n.ref ? ` ref=${n.ref}` : ''} ${label}`);
  });
  if (lines.length >= maxNodes) lines.push(`… truncated at ${maxNodes} nodes`);
  return lines.join('\n');
}
