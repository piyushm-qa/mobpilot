/**
 * Layout review of one screen, from the boxes of what it shows: cut-off text, overlap, uneven gaps, crooked
 * edges, unequal sizes and too much white space. It only points at places to look: the agent confirms each on
 * the screenshot, so a rule here prefers missing something over raising a false alarm.
 */

export interface LayoutRect { x: number; y: number; width: number; height: number }

export type LayoutKind = 'text' | 'field' | 'button' | 'image' | 'icon' | 'box';

/** One visible element. `box` is a container; every other kind is content. */
export interface LayoutBox extends LayoutRect {
  id: number;
  /** The container it sits in (null for the outermost). */
  parent: number | null;
  kind: LayoutKind;
  /** Which component it is (tag and classes, or Android class and id): elements alike share it. */
  like: string;
  text?: string;
  /** Drawn over the page on purpose (a dialog, a sticky bar, a tooltip). */
  floating?: boolean;
  /** A container the user sees as a panel (border, shadow or its own background). */
  card?: boolean;
  /** Still loading: what is missing from it says nothing. */
  busy?: boolean;
  /** Its text does not fit (web only: measured against the room it has). */
  cut?: { what: 'text' | 'placeholder' | 'option'; need: number; has: number };
  image?: { naturalWidth: number; naturalHeight: number; stretched: boolean; loaded: boolean };
}

export interface LayoutScreen {
  width: number;
  height: number;
  /** Web: how wide the page really is; wider than `width` means sideways scrolling. */
  pageWidth?: number;
  /** One layout unit in pixels: 1 on the web, the screen's width / 390 on a phone. */
  unit: number;
  /** Cut-off text was measured (web). On a phone it has to be read from the screenshot. */
  textMeasured: boolean;
  boxes: LayoutBox[];
}

export type LayoutRule = 'cut' | 'overflow' | 'overlap' | 'space' | 'image' | 'gap' | 'align' | 'size';

export const LAYOUT_RULE_LABEL: Record<LayoutRule, string> = {
  cut: 'Cut off', overflow: 'Too wide', overlap: 'Overlap', space: 'White space', image: 'Image', gap: 'Uneven gap', align: 'Misaligned', size: 'Unequal size',
};

export interface LayoutFinding {
  rule: LayoutRule;
  /** The same for the same problem on another screen. */
  key: string;
  text: string;
  box: LayoutRect;
}

const MAX_FINDINGS = 8;
const MAX_PER_RULE = 2;
/** Most certain and most visible first. */
const ORDER: LayoutRule[] = ['cut', 'overflow', 'overlap', 'space', 'image', 'gap', 'align', 'size'];

const right = (r: LayoutRect): number => r.x + r.width;
const bottom = (r: LayoutRect): number => r.y + r.height;
const px = (n: number): string => `${Math.round(n)} px`;

function median(list: number[]): number {
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length === 0 ? 0 : s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function union(list: LayoutRect[]): LayoutRect | undefined {
  if (!list.length) return undefined;
  const x = Math.min(...list.map((r) => r.x));
  const y = Math.min(...list.map((r) => r.y));
  return { x, y, width: Math.max(...list.map(right)) - x, height: Math.max(...list.map(bottom)) - y };
}

const intersection = (a: LayoutRect, b: LayoutRect): LayoutRect => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, width: Math.min(right(a), right(b)) - x, height: Math.min(bottom(a), bottom(b)) - y };
};

/** Elements one under the other (`column`) or side by side (`row`); undefined for a grid or anything looser. */
function lineOf(list: LayoutBox[]): { dir: 'column' | 'row'; items: LayoutBox[] } | undefined {
  const down = [...list].sort((a, b) => a.y - b.y);
  if (down.every((b, i) => i === 0 || b.y >= bottom(down[i - 1]!) - 1)) return { dir: 'column', items: down };
  const across = [...list].sort((a, b) => a.x - b.x);
  if (across.every((b, i) => i === 0 || b.x >= right(across[i - 1]!) - 1)) return { dir: 'row', items: across };
  return undefined;
}

/** What on this screen is worth a look, most certain first. At most eight, two of a kind. */
export function analyseLayout(s: LayoutScreen): LayoutFinding[] {
  const u = s.unit > 0 ? s.unit : 1;
  const byId = new Map(s.boxes.map((b) => [b.id, b] as const));
  const children = new Map<number | null, LayoutBox[]>();
  for (const b of s.boxes) {
    const list = children.get(b.parent) ?? [];
    list.push(b);
    children.set(b.parent, list);
  }
  const kids = (id: number | null): LayoutBox[] => (children.get(id) ?? []).filter((b) => !b.floating);
  const out: LayoutFinding[] = [];
  const add = (rule: LayoutRule, key: string, text: string, box: LayoutRect): void => {
    if (out.some((f) => f.key === `${rule}:${key}`)) return;
    out.push({ rule, key: `${rule}:${key}`, text, box: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) } });
  };

  /** Where a block's content is: a panel counts as a whole, a plain container only as far as what it holds. */
  const extents = new Map<number, LayoutRect | undefined>();
  const inner = (b: LayoutBox): LayoutRect | undefined => union(kids(b.id).map(outer).filter((r): r is LayoutRect => !!r));
  function outer(b: LayoutBox): LayoutRect | undefined {
    if (b.kind !== 'box' || b.card) return b;
    if (!extents.has(b.id)) { extents.set(b.id, undefined); extents.set(b.id, inner(b)); }
    return extents.get(b.id);
  }
  const firstText = (b: LayoutBox): string | undefined => {
    if (b.text) return b.text;
    for (const k of kids(b.id)) { const t = firstText(k); if (t) return t; }
    return undefined;
  };
  const name = (b: LayoutBox): string => {
    const t = firstText(b)?.replace(/\s+/g, ' ').trim();
    if (t) return `“${t.length > 40 ? `${t.slice(0, 39)}…` : t}”`;
    return b.kind === 'field' ? 'a field' : b.kind === 'button' ? 'a button' : b.kind === 'image' ? 'an image' : b.kind === 'icon' ? 'an icon' : 'a block';
  };
  const busy = (b: LayoutBox): boolean => !!b.busy || kids(b.id).some(busy);

  // ─── Text that does not fit ───────────────────────────────────────────────
  const cutByLike = new Map<string, LayoutBox[]>();
  for (const b of s.boxes) if (b.cut) { const l = cutByLike.get(b.like) ?? []; l.push(b); cutByLike.set(b.like, l); }
  for (const [like, list] of cutByLike) {
    const b = list[0]!;
    const what = b.cut!.what === 'placeholder' ? 'placeholder ' : b.cut!.what === 'option' ? 'chosen option ' : '';
    const more = list.length > 1 ? ` (and ${list.length - 1} more like it here)` : '';
    add('cut', like, `${what}${name(b)} needs ${px(b.cut!.need)} and has ${px(b.cut!.has)}${more}`, b);
  }

  // ─── A page wider than the window ─────────────────────────────────────────
  if (s.pageWidth !== undefined && s.pageWidth > s.width + 1) {
    const widest = s.boxes.filter((b) => !b.floating && right(b) > s.width + 1).sort((a, b) => a.width - b.width)[0];
    add('overflow', 'page', `the page is ${px(s.pageWidth - s.width)} wider than the window, so it scrolls sideways${widest ? `; ${name(widest)} sticks out` : ''}`,
      widest ?? { x: s.width - 20, y: 0, width: 20, height: s.height });
  }

  // ─── Images ───────────────────────────────────────────────────────────────
  for (const b of s.boxes) {
    if (!b.image) continue;
    if (b.image.loaded && b.image.naturalWidth === 0) add('image', `broken:${b.like}`, `${name(b)} did not load`, b);
    else if (b.image.stretched && b.image.naturalWidth > 0 && b.image.naturalHeight > 0 && b.width > 0 && b.height > 0) {
      const shape = (b.width / b.height) / (b.image.naturalWidth / b.image.naturalHeight);
      if (shape > 1.1 || shape < 1 / 1.1) add('image', `stretched:${b.like}`, `${name(b)} is stretched: shown ${Math.round(b.width)}×${Math.round(b.height)}, the picture is ${b.image.naturalWidth}×${b.image.naturalHeight}`, b);
    }
  }

  // ─── Elements on top of each other ────────────────────────────────────────
  // Pictures and icons are drawn over things on purpose; text, fields and buttons are not.
  const solid = s.boxes.filter((b) => (b.kind === 'text' || b.kind === 'field' || b.kind === 'button') && !b.floating && !isUnderFloating(b) && b.width > 0 && b.height > 0).slice(0, 500);
  function isUnderFloating(b: LayoutBox): boolean {
    let p = b.parent === null ? undefined : byId.get(b.parent);
    while (p) { if (p.floating) return true; p = p.parent === null ? undefined : byId.get(p.parent); }
    return false;
  }
  const isAncestor = (a: LayoutBox, b: LayoutBox): boolean => {
    let p = b.parent;
    while (p !== null) { if (p === a.id) return true; p = byId.get(p)?.parent ?? null; }
    return false;
  };
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i]!; const b = solid[j]!;
      const o = intersection(a, b);
      if (o.width < 4 * u || o.height < 4 * u) continue;
      const [small, big] = a.width * a.height <= b.width * b.height ? [a, b] : [b, a];
      const share = (o.width * o.height) / (small.width * small.height);
      if (share < 0.15) continue;
      // A floating label or a clear button inside a field, a count on a button.
      if (share >= 0.9 && big.kind !== 'text') continue;
      if (Math.max(small.width, small.height) <= 28 * u) continue;
      if (isAncestor(a, b) || isAncestor(b, a)) continue;
      add('overlap', [a.like, b.like].sort().join('|'), `${name(a)} and ${name(b)} overlap by ${px(o.width)} × ${px(o.height)}`, o);
    }
  }

  // ─── Like elements in a line: gaps, edges and sizes ───────────────────────
  for (const list of children.values()) {
    const groups = new Map<string, LayoutBox[]>();
    for (const b of list) {
      if (b.floating || b.width <= 0 || b.height <= 0) continue;
      const g = groups.get(b.like) ?? [];
      g.push(b);
      groups.set(b.like, g);
    }
    for (const [like, group] of groups) {
      if (group.length < 3) continue;
      const line = lineOf(group);
      if (!line) continue;
      const { dir, items } = line;
      const start = (r: LayoutRect) => (dir === 'column' ? r.y : r.x);
      const end = (r: LayoutRect) => (dir === 'column' ? bottom(r) : right(r));

      if (items.length >= 4) {
        const gaps = items.slice(1).map((b, i) => ({ before: items[i]!, after: b, size: start(b) - end(items[i]!) }));
        const usual = median(gaps.map((g) => g.size));
        if (gaps.filter((g) => Math.abs(g.size - usual) <= 2 * u).length >= (gaps.length * 2) / 3) {
          for (const g of gaps) {
            if (Math.abs(g.size - usual) <= Math.max(8 * u, usual * 0.5)) continue;
            const space = dir === 'column'
              ? { x: g.before.x, y: end(g.before), width: g.before.width, height: g.size }
              : { x: end(g.before), y: g.before.y, width: g.size, height: g.before.height };
            // A heading or a divider sits in it: the larger gap is meant.
            if (list.some((o) => !items.includes(o) && o.width > 0 && o.height > 0 && intersection(o, space).width > 0 && intersection(o, space).height > 0)) continue;
            add('gap', like, `${px(g.size)} between ${name(g.before)} and ${name(g.after)}; the others here are ${px(usual)}`, g.size > 0 ? space : g.after);
          }
        }
      }

      if (items.length >= 4 && dir === 'column') {
        const lefts = items.map((b) => b.x);
        const edge = lefts.map((x) => ({ x, n: lefts.filter((y) => Math.abs(y - x) <= u).length })).sort((a, b) => b.n - a.n)[0]!;
        const centred = (pick: (b: LayoutBox) => number) => { const c = median(items.map(pick)); return items.every((b) => Math.abs(pick(b) - c) <= 2 * u); };
        if (edge.n >= items.length * 0.7 && edge.n < items.length && !centred((b) => b.x + b.width / 2) && !centred(right)) {
          for (const b of items) {
            const off = b.x - edge.x;
            if (Math.abs(off) < 3 * u || Math.abs(off) > 16 * u) continue;
            add('align', like, `${name(b)} starts ${px(Math.abs(off))} further ${off > 0 ? 'right' : 'left'} than the ${edge.n} items like it`, b);
          }
        }
      }

      if (dir === 'row' && (group[0]!.kind === 'button' || group[0]!.kind === 'field' || group[0]!.card)) {
        const usual = median(items.map((b) => b.height));
        for (const b of items) {
          const off = Math.abs(b.height - usual);
          if (off > 4 * u && off < usual * 0.5) add('size', like, `${name(b)} is ${px(b.height)} high; the others beside it are ${px(usual)}`, b);
        }
      }
    }
  }

  // ─── Too much white space ─────────────────────────────────────────────────
  const pinned = new Set(s.boxes.filter((b) => b.floating && b.parent !== null).map((b) => b.parent!));
  for (const c of s.boxes) {
    if (c.kind !== 'box' || c.floating || isUnderFloating(c)) continue;
    const blocks = kids(c.id).map((b) => ({ b, r: outer(b) })).filter((x): x is { b: LayoutBox; r: LayoutRect } => !!x.r && x.r.height > 0).sort((a, b) => a.r.y - b.r.y);

    // An empty band between two blocks.
    if (c.width >= s.width * 0.4 && blocks.length >= 2 && !busy(c)) {
      const gaps: { before: { b: LayoutBox; r: LayoutRect }; after: { b: LayoutBox; r: LayoutRect }; y: number; size: number }[] = [];
      let low = blocks[0]!;
      for (const x of blocks.slice(1)) {
        gaps.push({ before: low, after: x, y: bottom(low.r), size: x.r.y - bottom(low.r) });
        if (bottom(x.r) > bottom(low.r)) low = x;
      }
      for (const g of gaps) {
        const others = gaps.filter((o) => o !== g && o.size > 0).map((o) => o.size);
        const limit = others.length ? Math.max(s.height * 0.25, 3 * median(others)) : s.height * 0.35;
        // Far taller than the window: room kept for an animation that plays while the page scrolls.
        if (g.size < limit || g.size > s.height * 1.5) continue;
        const last = g.after === blocks.at(-1);
        // A footer or a button held at the bottom of a full-height page (a bar, not the page's content).
        if (last && g.after.r.height <= s.height * 0.2 && c.height >= s.height * 0.85 && bottom(c) - bottom(g.after.r) <= s.height * 0.08) continue;
        // A sign-in form or a message centred under a header.
        const middle = g.after.r.y + g.after.r.height / 2;
        if (last && Math.abs(middle - s.height / 2) <= s.height * 0.1) continue;
        const band = { x: c.x, y: g.y, width: c.width, height: g.size };
        // A tall block whose only content stays in view while it scrolls past (a story section) is not empty.
        if (s.boxes.some((o) => (o.kind !== 'box' || o.card || pinned.has(o.id)) && o.id !== c.id && !isAncestor(o, c) && intersection(o, band).width > 1 && intersection(o, band).height > 1)) continue;
        add('space', `band:${name(g.before.b)}|${name(g.after.b)}`, `${px(g.size)} of empty space between ${name(g.before.b)} and ${name(g.after.b)} (${Math.round((g.size / s.height) * 100)}% of the screen's height)`, band);
      }
    }

    // A panel that is mostly empty below its content.
    if (c.card && c.height >= 160 * u && c.height < s.height * 0.9 && !busy(c)) {
      const r = inner(c);
      const blank = r ? bottom(c) - bottom(r) : 0;
      const stretchedToNeighbour = (children.get(c.parent) ?? []).some((o) => o !== c && o.card && Math.abs(o.y - c.y) <= 2 * u && Math.abs(o.height - c.height) <= 2 * u);
      if (r && blank >= Math.max(96 * u, c.height * 0.4) && !stretchedToNeighbour) {
        add('space', `panel:${c.like}`, `the bottom ${px(blank)} of the panel with ${name(c)} is empty (${Math.round((blank / c.height) * 100)}% of it)`, { x: c.x, y: bottom(r), width: c.width, height: blank });
      }
    }
  }
  // A screen split in two (a sign-in page with a picture): one side is full, the other stops near the top.
  for (const c of [null, ...s.boxes]) {
    if (c && (c.kind !== 'box' || c.floating || isUnderFloating(c))) continue;
    const sides = kids(c ? c.id : null).filter((b) => b.width >= s.width * 0.25 && b.height > 0);
    const line = sides.length === 2 ? lineOf(sides) : undefined;
    if (line?.dir !== 'row' || line.items[0]!.width + line.items[1]!.width < s.width * 0.8) continue;
    const tall = line.items[0]!.height >= line.items[1]!.height ? line.items[0]! : line.items[1]!;
    if (tall.height < s.height * 0.75 || tall.height > s.height * 1.05) continue;
    for (const side of line.items) {
      if (side.kind !== 'box' || busy(side)) continue;
      const r = inner(side);
      if (!r) continue;
      const above = r.y - tall.y;
      const blank = bottom(tall) - bottom(r);
      if (blank < s.height * 0.25 || blank < 2.5 * Math.max(above, 24 * u)) continue;
      const lowest = [...s.boxes].filter((b) => b.kind !== 'box' && isAncestor(side, b)).sort((a, b) => bottom(b) - bottom(a))[0];
      add('space', 'split', `${px(blank)} of empty space below ${lowest ? name(lowest) : name(side)}: this side of the screen stops near the top and the other is full height`, { x: side.x, y: bottom(r), width: side.width, height: blank });
    }
  }
  // Everything on one side of a wide window.
  if (s.width >= 900 && s.unit <= 1.5) {
    const shown = s.boxes.filter((b) => !b.floating && !isUnderFloating(b) && (b.kind !== 'box' || b.card) && b.y < s.height && b.width < s.width * 0.95);
    const all = union(shown);
    if (all && shown.length >= 5) {
      const left = all.x; const free = s.width - right(all);
      if (all.width < s.width * 0.6 && Math.abs(free - left) > s.width * 0.25) {
        const onRight = free > left;
        add('space', 'side', `everything is on the ${onRight ? 'left' : 'right'}: ${px(Math.max(free, left))} of the ${px(s.width)} window is empty on the ${onRight ? 'right' : 'left'}`,
          onRight ? { x: right(all), y: 0, width: free, height: s.height } : { x: 0, y: 0, width: left, height: s.height });
      }
    }
  }

  const perRule = new Map<LayoutRule, number>();
  return out
    .sort((a, b) => ORDER.indexOf(a.rule) - ORDER.indexOf(b.rule))
    .filter((f) => { const n = (perRule.get(f.rule) ?? 0) + 1; perRule.set(f.rule, n); return n <= MAX_PER_RULE; })
    .slice(0, MAX_FINDINGS);
}
