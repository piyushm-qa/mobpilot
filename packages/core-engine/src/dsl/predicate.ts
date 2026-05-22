import type { Bounds, Point, Predicate, UiNode } from '@mobpilot/shared';

/** True when every set field of the predicate matches the node. */
export function matchesPredicate(node: UiNode, p: Predicate): boolean {
  if (p.text !== undefined && node.text !== p.text) return false;
  if (p.textContains !== undefined && !node.text.includes(p.textContains)) return false;
  if (p.textRegex !== undefined && !new RegExp(p.textRegex).test(node.text)) return false;
  if (p.resourceId !== undefined && node.resourceId !== p.resourceId) return false;
  if (p.className !== undefined && node.className !== p.className) return false;
  if (p.contentDesc !== undefined && node.contentDesc !== p.contentDesc) return false;
  if (p.enabled !== undefined && node.enabled !== p.enabled) return false;
  if (p.clickable !== undefined && node.clickable !== p.clickable) return false;
  return true;
}

/** Depth-first collection of every node matching the predicate. */
export function findNodes(root: UiNode, p: Predicate): UiNode[] {
  const out: UiNode[] = [];
  const visit = (n: UiNode): void => {
    if (matchesPredicate(n, p)) out.push(n);
    for (const child of n.children) visit(child);
  };
  visit(root);
  return out;
}

/** The midpoint of a bounds rectangle. */
export function center(b: Bounds): Point {
  return { x: b.x + Math.floor(b.width / 2), y: b.y + Math.floor(b.height / 2) };
}
