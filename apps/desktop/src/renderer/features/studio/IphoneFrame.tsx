import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { iphoneByName } from '@mobpilot/shared';

/**
 * The iPhone frame around the Studio mirror: the metal edge, the black bezel, the rounded screen, the side
 * buttons, and what sits on the glass (the Dynamic Island, the notch, or the Home button of older models).
 * The screenshot from WebDriverAgent is a plain rectangle; this is what makes it read as the phone on the desk.
 */

/** What is on the glass, which decides how the frame is drawn. */
export type IphoneKind = 'island' | 'notch' | 'home' | 'ipad';

/**
 * The kind of iPhone, from its name in the device list: the model ("iPhone 15 Pro"), or for a model MobPilot
 * has no name for yet, its product type ("iPhone (iPhone18,3)"). `aspect` (screenshot width / height) settles
 * a name that says neither: tall screens have the island, 16:9 screens the Home button.
 */
export function iphoneKind(name: string, aspect?: number): IphoneKind {
  const type = /\b(iPhone|iPad)(\d+),(\d+)\b/.exec(name);
  if (type) {
    if (type[1] === 'iPad') return 'ipad';
    const major = Number(type[2]);
    const minor = Number(type[3]);
    if (major < 10) return 'home'; // iPhone 7 and older
    if (major === 10) return minor === 3 || minor === 6 ? 'notch' : 'home'; // iPhone X; iPhone 8 and 8 Plus
    if (major === 12 && minor === 8) return 'home'; // SE (2nd generation)
    if (major === 14 && minor === 6) return 'home'; // SE (3rd generation)
    if (major <= 14) return 'notch'; // XS, XR, 11, 12, 13, 14, 14 Plus
    if (major === 17 && minor === 5) return 'notch'; // iPhone 16e
    return 'island'; // 14 Pro and every iPhone since
  }
  if (/^iPad/i.test(name)) return 'ipad';
  if (/\bSE\b/.test(name) || /^iPhone [678]( Plus)?$/i.test(name)) return 'home';
  if (/^iPhone 16e\b/i.test(name) || /^iPhone (X|XS|XR|11|12|13)\b/i.test(name) || /^iPhone 14( Plus)?$/i.test(name)) return 'notch';
  if (/^iPhone (14 Pro|15|16|17|Air)\b/i.test(name)) return 'island';
  if (aspect) {
    const p = Math.min(aspect, 1 / aspect); // short side / long side
    if (p > 0.65) return 'ipad';
    if (p > 0.52) return 'home';
  }
  return 'island';
}

export interface Rect { x: number; y: number; w: number; h: number }
export interface FramePart { kind: 'island' | 'notch' | 'home' | 'speaker' | 'camera'; rect: Rect; radius: string }
export interface FrameGeometry {
  /** The whole phone, in CSS pixels. */
  frame: { w: number; h: number };
  /** The screenshot, placed inside the frame. */
  screen: Rect;
  /** Width of the metal band around the bezel. */
  edge: number;
  outerRadius: number;
  screenRadius: number;
  parts: FramePart[];
  /** Side buttons, outside the frame's edge. */
  buttons: Rect[];
}

/** How to draw one phone; every length is a share of the screen's short side. */
export interface FrameSpec {
  kind: IphoneKind;
  edge: number;
  padX: number;
  padY: number;
  screenRadius: number;
  outerRadius?: number;
  /** The island or notch: size and distance from the top of the screen. */
  cutout?: { w: number; h: number; top: number };
  /** Side buttons as [where it starts, how long], in shares of the phone's height. */
  buttons: { left: [number, number][]; right: [number, number][] };
}

const FACE_ID_BUTTONS: FrameSpec['buttons'] = { left: [[0.17, 0.045], [0.245, 0.085], [0.35, 0.085]], right: [[0.27, 0.13]] };
const HOME_BUTTONS: FrameSpec['buttons'] = { left: [[0.16, 0.04], [0.24, 0.07], [0.33, 0.07]], right: [[0.21, 0.07]] };

// For a model MobPilot doesn't know yet: typical proportions of each kind.
const GENERIC: Record<IphoneKind, FrameSpec> = {
  island: { kind: 'island', edge: 0.01, padX: 0.04, padY: 0.04, screenRadius: 0.14, cutout: { w: 0.31, h: 0.093, top: 0.028 }, buttons: FACE_ID_BUTTONS },
  notch: { kind: 'notch', edge: 0.01, padX: 0.05, padY: 0.05, screenRadius: 0.12, cutout: { w: 0.42, h: 0.085, top: 0 }, buttons: FACE_ID_BUTTONS },
  home: { kind: 'home', edge: 0.01, padX: 0.076, padY: 0.29, screenRadius: 0, outerRadius: 0.17, buttons: HOME_BUTTONS },
  ipad: { kind: 'ipad', edge: 0.008, padX: 0.06, padY: 0.06, screenRadius: 0.03, buttons: { left: [], right: [] } },
};

/**
 * How to draw the connected phone: its own proportions when MobPilot knows the model (screen corners,
 * bezel, island or notch size, Camera Control), otherwise the typical ones for its kind.
 */
export function frameSpec(name: string, aspect?: number): FrameSpec {
  const model = iphoneByName(name);
  if (!model) return GENERIC[iphoneKind(name, aspect)];
  const f = model.front;
  const w = f.widthPt;
  const buttons = f.cutout === 'home' ? HOME_BUTTONS : FACE_ID_BUTTONS;
  return {
    kind: f.cutout,
    edge: 0.01,
    padX: f.bezel,
    padY: f.chin ?? f.bezel,
    screenRadius: f.cornerPt / w,
    ...(f.cutout === 'home' ? { outerRadius: 0.17 } : {}),
    ...(f.cutoutPt ? { cutout: { w: f.cutoutPt.w / w, h: f.cutoutPt.h / w, top: f.cutoutPt.top / w } } : {}),
    buttons: f.cameraControl ? { ...buttons, right: [...buttons.right, [0.6, 0.06]] } : buttons,
  };
}

/**
 * The frame that fits `box` for a screenshot of `natural` size. Drawn upright, then turned a quarter left
 * for a landscape screenshot, so the island sits on the left like on a phone turned on its side.
 */
export function frameGeometry(s: FrameSpec, natural: { w: number; h: number }, box: { w: number; h: number }): FrameGeometry {
  const landscape = natural.w > natural.h;
  const p = Math.min(natural.w, natural.h) / Math.max(natural.w, natural.h);
  // Upright size in units of the screen's short side, then the largest scale that fits the box either way up.
  const unitW = 1 + 2 * s.padX;
  const unitH = 1 / p + 2 * s.padY;
  const fitW = landscape ? box.w / unitH : box.w / unitW;
  const fitH = landscape ? box.h / unitW : box.h / unitH;
  const w = Math.max(0, Math.min(fitW, fitH));
  const FW = w * unitW;
  const FH = w * unitH;
  const padX = w * s.padX;
  const padY = w * s.padY;
  const screen: Rect = { x: padX, y: padY, w, h: w / p };
  const parts: FramePart[] = [];
  if ((s.kind === 'island' || s.kind === 'notch') && s.cutout) {
    const cw = w * s.cutout.w, ch = w * s.cutout.h;
    parts.push({ kind: s.kind, rect: { x: padX + (w - cw) / 2, y: padY + w * s.cutout.top, w: cw, h: ch }, radius: s.kind === 'notch' ? 'bottom' : 'all' });
  } else if (s.kind === 'home') {
    const d = w * 0.19;
    parts.push({ kind: 'home', rect: { x: (FW - d) / 2, y: FH - padY + (padY - d) / 2, w: d, h: d }, radius: 'all' });
    const sw = w * 0.17, sh = w * 0.022;
    const sy = (padY - sh) / 2 + w * 0.02;
    parts.push({ kind: 'speaker', rect: { x: (FW - sw) / 2, y: sy, w: sw, h: sh }, radius: 'all' });
    const c = w * 0.032;
    parts.push({ kind: 'camera', rect: { x: (FW - c) / 2, y: sy - w * 0.07, w: c, h: c }, radius: 'all' });
  }
  const t = Math.max(2, w * 0.012);
  const buttons: Rect[] = [
    ...s.buttons.left.map(([at, len]) => ({ x: -t, y: at * FH, w: t, h: len * FH })),
    ...s.buttons.right.map(([at, len]) => ({ x: FW, y: at * FH, w: t, h: len * FH })),
  ];
  const g: FrameGeometry = {
    frame: { w: FW, h: FH }, screen, edge: w * s.edge,
    outerRadius: s.outerRadius !== undefined ? w * s.outerRadius : w * (s.screenRadius + s.padX), screenRadius: w * s.screenRadius,
    parts, buttons,
  };
  if (!landscape) return g;
  // A quarter turn left: upright (x, y) lands on (y, FW - x - w); the top edge becomes the left edge.
  const turn = (r: Rect): Rect => ({ x: r.y, y: FW - r.x - r.w, w: r.h, h: r.w });
  return {
    ...g,
    frame: { w: FH, h: FW },
    screen: turn(screen),
    parts: parts.map((q) => ({ ...q, rect: turn(q.rect), radius: q.radius === 'bottom' ? 'right' : q.radius })),
    buttons: buttons.map(turn),
  };
}

const px = (n: number): string => `${n}px`;
const box = (r: Rect): CSSProperties => ({ left: px(r.x), top: px(r.y), width: px(r.w), height: px(r.h) });
const radius = (part: FramePart): string => {
  const r = Math.min(part.rect.w, part.rect.h) / 2;
  if (part.radius === 'bottom') return `0 0 ${px(r)} ${px(r)}`;
  if (part.radius === 'right') return `0 ${px(r)} ${px(r)} 0`;
  return '9999px';
};
const METAL = 'linear-gradient(150deg, #5d6068 0%, #2c2e34 28%, #4b4e56 52%, #25272c 78%, #565960 100%)';

/** Draws the iPhone around `children` (the screenshot and its overlays), as large as the space allows. */
export function IphoneFrame({ name, natural, children }: { name: string; natural: { w: number; h: number } | null; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState({ w: 320, h: 640 });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = (): void => { if (el.clientWidth && el.clientHeight) setSpace({ w: el.clientWidth, h: el.clientHeight }); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Until the first frame arrives, assume the tall screen of a recent iPhone.
  const size = natural ?? { w: 1179, h: 2556 };
  const spec = frameSpec(name, size.w / size.h);
  // Room for the side buttons, which stick out past the frame.
  const g = frameGeometry(spec, size, { w: Math.max(0, space.w - 8), h: space.h });
  return (
    <div ref={host} className="flex h-full w-full items-center justify-center" data-iphone-frame={spec.kind}>
      <div className="relative shrink-0" style={{ width: px(g.frame.w), height: px(g.frame.h) }}>
        {g.buttons.map((b, i) => <div key={i} aria-hidden="true" className="absolute rounded-[2px]" style={{ ...box(b), background: '#3b3e45' }} />)}
        <div aria-hidden="true" className="absolute inset-0 shadow-[0_20px_60px_rgb(0_0_0/0.5)]" style={{ borderRadius: px(g.outerRadius), background: METAL }} />
        <div aria-hidden="true" className="absolute bg-[#050506]" style={{ inset: px(g.edge), borderRadius: px(Math.max(0, g.outerRadius - g.edge)) }} />
        <div className="absolute overflow-hidden bg-black" style={{ ...box(g.screen), borderRadius: px(g.screenRadius) }}>
          {children}
        </div>
        {g.parts.map((part) => (
          <div key={part.kind} aria-hidden="true" className="pointer-events-none absolute" style={{
            ...box(part.rect), borderRadius: radius(part),
            ...(part.kind === 'home'
              ? { border: `${px(Math.max(1, part.rect.w * 0.07))} solid #34373e`, background: '#0b0b0d' }
              : { background: part.kind === 'speaker' ? '#1c1e23' : part.kind === 'camera' ? '#14161b' : '#000' }),
          }} />
        ))}
      </div>
    </div>
  );
}
