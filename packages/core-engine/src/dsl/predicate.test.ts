import { describe, it, expect } from 'vitest';
import { matchesPredicate, findNodes, center } from './predicate';
import { uiNode } from '../adb/test-utils';

describe('matchesPredicate', () => {
  const btn = uiNode({
    text: 'Sign in', resourceId: 'com.app:id/btn',
    className: 'android.widget.Button', clickable: true,
  });

  it('matches on exact text, substring, regex, resourceId', () => {
    expect(matchesPredicate(btn, { text: 'Sign in' })).toBe(true);
    expect(matchesPredicate(btn, { text: 'Sign' })).toBe(false);
    expect(matchesPredicate(btn, { textContains: 'ign' })).toBe(true);
    expect(matchesPredicate(btn, { textRegex: '^Sign' })).toBe(true);
    expect(matchesPredicate(btn, { resourceId: 'com.app:id/btn' })).toBe(true);
  });

  it('ANDs multiple fields and matches booleans', () => {
    expect(matchesPredicate(btn, { text: 'Sign in', clickable: true })).toBe(true);
    expect(matchesPredicate(btn, { text: 'Sign in', clickable: false })).toBe(false);
  });

  it('an empty predicate matches anything', () => {
    expect(matchesPredicate(btn, {})).toBe(true);
  });

  it('matches contentDesc and enabled', () => {
    const n = uiNode({ contentDesc: 'submit', enabled: false });
    expect(matchesPredicate(n, { contentDesc: 'submit' })).toBe(true);
    expect(matchesPredicate(n, { enabled: false })).toBe(true);
    expect(matchesPredicate(n, { enabled: true })).toBe(false);
  });
});

describe('findNodes', () => {
  it('collects all matching nodes depth-first', () => {
    const tree = uiNode({
      children: [
        uiNode({ text: 'A', className: 'Item' }),
        uiNode({ children: [uiNode({ text: 'B', className: 'Item' })] }),
        uiNode({ text: 'C', className: 'Other' }),
      ],
    });
    const items = findNodes(tree, { className: 'Item' });
    expect(items.map((n) => n.text)).toEqual(['A', 'B']);
  });

  it('includes the root node itself when it matches', () => {
    const tree = uiNode({ className: 'Root' });
    expect(findNodes(tree, { className: 'Root' })).toHaveLength(1);
  });
});

describe('center', () => {
  it('returns the midpoint of a bounds rect', () => {
    expect(center({ x: 10, y: 20, width: 100, height: 40 })).toEqual({ x: 60, y: 40 });
  });
});
