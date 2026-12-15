import type { LayoutScreen } from '@mobpilot/shared';

/**
 * Runs in the page: the boxes of everything it shows now, for the layout review. It reads only; nothing on the
 * page changes. Kept self-contained, because the browser gets its source text.
 */
export function collectLayout(): LayoutScreen {
  const g = globalThis as any;
  const doc = g.document;
  // Without the scrollbar, so a page that only scrolls down is never called too wide.
  const W: number = doc.documentElement.clientWidth || g.innerWidth;
  const H: number = g.innerHeight;
  const MAX = 1500;
  const boxes: any[] = [];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'BR', 'WBR', 'OPTION', 'OPTGROUP', 'DATALIST', 'SOURCE', 'TRACK']);
  const MEDIA = new Set(['IMG', 'PICTURE', 'VIDEO', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED', 'MAP']);
  const css = (el: any, pseudo?: string) => g.getComputedStyle(el, pseudo);
  const clean = (t: unknown) => String(t ?? '').replace(/\s+/g, ' ').trim();
  const num = (v: string) => Number.parseFloat(v) || 0;
  const opaque = (c: string) => !!c && c !== 'transparent' && !/,\s*0\)$/.test(c);
  const likeOf = (el: any) => [el.tagName.toLowerCase(), ...[...el.classList].slice(0, 5)].join('.');
  const rectOf = (r: any) => ({ x: r.left, y: r.top, width: r.width, height: r.height });
  type Rect = { x: number; y: number; width: number; height: number };
  const meet = (a: Rect, b: Rect): Rect | null => {
    const x = Math.max(a.x, b.x); const y = Math.max(a.y, b.y);
    const width = Math.min(a.x + a.width, b.x + b.width) - x; const height = Math.min(a.y + a.height, b.y + b.height) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : null;
  };
  /** Only its own words and inline parts: a paragraph, a label, a link, not a container. */
  const isTextLeaf = (el: any): boolean => {
    let own = false;
    for (const n of el.childNodes) {
      if (n.nodeType === 3 && n.nodeValue.trim()) own = true;
    }
    if (own) return true;
    const kids = [...el.children];
    return kids.length > 0 && !!clean(el.textContent) && kids.every((k: any) => css(k).display === 'inline' && !k.querySelector('button,input,select,textarea,img,svg'));
  };
  const textRect = (el: any): Rect => {
    const range = doc.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? rectOf(r) : rectOf(el.getBoundingClientRect());
  };
  let canvas: any;
  const measure = (text: string, style: any): number => {
    canvas ??= doc.createElement('canvas').getContext('2d');
    canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const shown = style.textTransform === 'uppercase' ? text.toUpperCase() : text;
    return canvas.measureText(shown).width + num(style.letterSpacing) * shown.length;
  };
  const fieldCut = (el: any, style: any): any => {
    const room = el.clientWidth - num(style.paddingLeft) - num(style.paddingRight);
    if (room <= 0) return undefined;
    if (el.tagName === 'SELECT') {
      const text = clean(el.selectedOptions?.[0]?.textContent);
      const need = text ? measure(text, style) + 20 : 0;
      return need > room + 1 ? { what: 'option', need, has: room } : undefined;
    }
    if (el.value || !el.placeholder) return undefined;
    const shown = css(el, '::placeholder');
    const font = shown?.fontSize ? shown : style;
    if (el.tagName === 'TEXTAREA') {
      const longest = Math.max(...String(el.placeholder).split(/\s+/).map((w: string) => measure(w, font)));
      const lines = Math.ceil(measure(el.placeholder, font) / room);
      const line = num(style.lineHeight) || num(style.fontSize) * 1.2;
      const tall = lines * line > el.clientHeight - num(style.paddingTop) - num(style.paddingBottom) + line * 0.5;
      return longest > room + 1 || tall ? { what: 'placeholder', need: Math.max(longest, measure(el.placeholder, font)), has: room } : undefined;
    }
    const need = measure(el.placeholder, font);
    return need > room + 1 ? { what: 'placeholder', need, has: room } : undefined;
  };
  /** Text wider than the box that clips it (the element's own, or one close around it). */
  const textCut = (el: any, drawn: Rect): any => {
    let box = el;
    for (let i = 0; i < 3 && box && box !== doc.body; i++, box = box.parentElement) {
      const st = css(box);
      if (st.webkitLineClamp && st.webkitLineClamp !== 'none' && box.scrollHeight - box.clientHeight > 2) return { what: 'text', need: box.scrollHeight, has: box.clientHeight };
      if (st.overflowX === 'auto' || st.overflowX === 'scroll') return undefined;
      if ((st.overflowX === 'hidden' || st.overflowX === 'clip') && st.display !== 'inline' && box.clientWidth > 0) {
        if (i === 0 && box.scrollWidth - box.clientWidth > 2) return { what: 'text', need: box.scrollWidth, has: box.clientWidth };
        const r = box.getBoundingClientRect();
        if (i > 0 && drawn.x < r.right && drawn.x + drawn.width > r.right + 2 && drawn.x >= r.left - 1) return { what: 'text', need: drawn.width, has: Math.max(0, r.right - drawn.x) };
      }
    }
    return undefined;
  };

  const walk = (el: any, parent: number | null, clip: Rect | null): void => {
    if (boxes.length >= MAX || SKIP.has(el.tagName)) return;
    const st = css(el);
    if (st.display === 'none') return;
    if (num(st.opacity || '1') === 0) {
      // Content that fades in as the page scrolls: it is not seen yet, but the room it takes is not empty.
      const r = rectOf(el.getBoundingClientRect());
      if ((st.position === 'static' || st.position === 'relative') && r.width >= 40 && r.height >= 40) boxes.push({ id: boxes.length, parent, kind: 'box', like: `unseen-${boxes.length}`, ...r, card: true });
      return;
    }
    if (el.getAttribute('aria-busy') === 'true') {
      const r = rectOf(el.getBoundingClientRect());
      if (r.width && r.height) boxes.push({ id: boxes.length, parent, kind: 'box', like: likeOf(el), ...r, busy: true });
      return;
    }
    const full = rectOf(el.getBoundingClientRect());
    const here = clip ? meet(full, clip) : full;
    const hidden = st.visibility === 'hidden' || st.visibility === 'collapse';
    const screenReaderOnly = (full.width <= 2 && full.height <= 2) || /inset\(50%|rect\((0px|1px)/.test(`${st.clipPath} ${st.clip}`);
    if (screenReaderOnly && el.children.length === 0) return;
    const tag = el.tagName;
    const role = el.getAttribute('role') || '';
    const positioned = st.position === 'fixed' || st.position === 'sticky' || (st.position === 'absolute' && num(st.zIndex) > 0);
    const floating = positioned || /^(dialog|alertdialog|tooltip|menu|listbox)$/.test(role) || el.getAttribute('aria-modal') === 'true' || tag === 'DIALOG';
    const isField = (tag === 'INPUT' && !/^(hidden|checkbox|radio|submit|button|reset|image|range|color|file)$/.test(el.type)) || tag === 'TEXTAREA' || tag === 'SELECT';
    const isButton = tag === 'BUTTON' || role === 'button' || (tag === 'INPUT' && /^(submit|button|reset)$/.test(el.type));
    const isIcon = (tag.toLowerCase() === 'svg' && full.width <= 48) || tag === 'I' || (tag === 'INPUT' && /^(checkbox|radio)$/.test(el.type));
    const isMedia = MEDIA.has(tag) || tag.toLowerCase() === 'svg';

    let kind = 'box';
    if (isField) kind = 'field';
    else if (isButton) kind = 'button';
    else if (isIcon && !clean(el.textContent)) kind = 'icon';
    else if (isMedia) kind = 'image';
    else if (isTextLeaf(el)) kind = 'text';

    let id = parent;
    if (here && !hidden && full.width > 0 && full.height > 0) {
      // The box as seen: inside every container that clips it. Content that is wholly clipped is not on the screen.
      let seen: Rect | null = here;
      const before = parent === null ? null : boxes[parent];
      const border = [st.borderTopWidth, st.borderRightWidth, st.borderBottomWidth, st.borderLeftWidth].filter((w: string) => num(w) > 0).length >= 2;
      const ownLook = border || (st.boxShadow && st.boxShadow !== 'none') || st.backgroundImage !== 'none' || (opaque(st.backgroundColor) && st.backgroundColor !== before?.bg);
      // Bare words take the room they are written in; words on their own background take all of it (a list row, a chip).
      if (kind === 'text' && !ownLook) { const t = textRect(el); seen = clip ? meet(t, clip) : t; }
      if (seen) {
        const text = kind === 'box' ? '' : clean(isField ? (el.getAttribute('aria-label') || el.placeholder || el.name) : kind === 'image' || kind === 'icon' ? (el.alt || el.getAttribute('aria-label')) : (el.innerText ?? el.value)).slice(0, 80);
        const panel = kind === 'box' && full.width >= 160 && full.height >= 80 && full.width * full.height < W * H * 0.9 && ownLook;
        const cut = kind === 'field' ? fieldCut(el, st) : kind === 'text' || kind === 'button' ? textCut(el, textRect(el)) : undefined;
        const image = tag === 'IMG' && !/\.svg(\?|$)|^data:image\/svg/i.test(el.currentSrc || el.src || '')
          ? { naturalWidth: el.naturalWidth, naturalHeight: el.naturalHeight, stretched: st.objectFit === 'fill', loaded: !!el.complete && !!(el.currentSrc || el.src) } : undefined;
        id = boxes.length;
        boxes.push({
          id, parent, kind, like: likeOf(el), ...seen, ...(text ? { text } : {}), ...(floating ? { floating: true } : {}), ...(panel ? { card: true } : {}),
          ...(cut ? { cut } : {}), ...(image ? { image } : {}), bg: opaque(st.backgroundColor) ? st.backgroundColor : before?.bg,
        });
      }
    }
    if (kind !== 'box') return;
    // What a scrolling or clipping container hides is not on the screen (a carousel's next slide, a list's rest).
    const clips = el !== doc.body && el !== doc.documentElement && st.display !== 'inline' && /hidden|clip|auto|scroll/.test(`${st.overflowX} ${st.overflowY}`);
    const inner = clips ? (clip ? meet(full, clip) : full) : clip;
    if (clips && !inner) return;
    for (const child of el.children) walk(child, id, inner);
  };

  if (doc.body) walk(doc.body, null, null);
  for (const b of boxes) delete b.bg;
  const fixed = [doc.documentElement, doc.body].some((e: any) => e && /hidden|clip/.test(css(e).overflowX));
  return { width: W, height: H, pageWidth: fixed ? W : doc.documentElement.scrollWidth, unit: 1, textMeasured: true, boxes };
}
