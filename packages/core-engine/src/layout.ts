import type { LayoutBox, LayoutKind, LayoutScreen, UiNode } from '@mobpilot/shared';

/** A phone's width in layout units, so one unit is about one point on any screen. */
const PHONE_UNITS = 390;
/** Fewer elements than this say nothing about the layout (a Flutter canvas, a game, a web view). */
const MIN_CONTENT = 5;

const simpleClass = (n: UiNode): string => n.className.split('.').pop()?.replace(/^XCUIElementType/, '') ?? '';

function kindOf(n: UiNode): LayoutKind {
  const c = simpleClass(n);
  if (/EditText|TextField|SearchField/.test(c)) return 'field';
  if (/ImageButton/.test(c)) return 'icon';
  if (/Button|Chip|Link/.test(c)) return 'button';
  if (/^(Image|ImageView|Icon)$/.test(c)) return 'image';
  if (n.children.length === 0 && (n.text || n.contentDesc)) return n.clickable ? 'button' : 'text';
  if (n.children.length === 0 && /CheckBox|Switch|RadioButton|ProgressBar|SeekBar|Slider/.test(c)) return 'icon';
  return 'box';
}

/**
 * The boxes of a phone screen for the layout review, or undefined when its tree holds too little to judge.
 * A tree has no colours and, for text, the full string even when the screen cuts it off: cut-off text is
 * read from the screenshot instead.
 */
export function layoutFromTree(root: UiNode): LayoutScreen | undefined {
  // The app's own window: the status and navigation bars are the system's.
  const { width, height } = root.bounds.width > 0 ? root.bounds : largest(root);
  if (width <= 0 || height <= 0) return undefined;
  const unit = width / PHONE_UNITS;
  const boxes: LayoutBox[] = [];
  const visit = (n: UiNode, parent: number | null): void => {
    const b = n.bounds;
    if (n.packageName === 'com.android.systemui') return;
    // Off the screen (a list's rest, the next page of a pager).
    const seen = b.width > 0 && b.height > 0 && b.x < width && b.y < height && b.x + b.width > 0 && b.y + b.height > 0;
    let id = parent;
    if (seen) {
      const kind = kindOf(n);
      id = boxes.length;
      const text = n.text || n.contentDesc;
      boxes.push({
        id, parent, kind, like: `${simpleClass(n)}${n.resourceId ? `#${n.resourceId.split('/').pop()}` : ''}`,
        x: b.x, y: b.y, width: b.width, height: b.height,
        ...(text ? { text: text.slice(0, 80) } : {}),
        ...(/ProgressBar|ActivityIndicator|Shimmer|Skeleton/i.test(n.className) ? { busy: true } : {}),
        // A tappable block is a card; the tree doesn't say whether anything else has a border.
        ...(kind === 'box' && n.clickable && b.width >= 120 * unit && b.height >= 60 * unit ? { card: true } : {}),
      });
      if (kind !== 'box') return;
    }
    for (const c of n.children) visit(c, id);
  };
  visit(root, null);
  if (boxes.filter((b) => b.kind !== 'box').length < MIN_CONTENT) return undefined;
  return { width, height, unit, textMeasured: false, boxes };
}

function largest(n: UiNode): { width: number; height: number } {
  return n.children.reduce((best, c) => { const l = largest(c); return l.width * l.height > best.width * best.height ? l : best; }, { width: n.bounds.width, height: n.bounds.height });
}
