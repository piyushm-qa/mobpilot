/**
 * Design tokens: the one TypeScript source for colours, radii and fonts.
 *
 * - The Ant Design theme (theme/antd-theme.ts) uses these literal values. antd derives hover and
 *   active shades in JavaScript, so it needs real colours, not `var(...)`.
 * - Tailwind's `@theme` block in styles/globals.css carries the same values as CSS variables.
 *   tests/unit/tokens.test.ts fails if the two drift apart.
 *
 * Values: MobPilot Design System v1.0 (MobPilot-Design-System/4-Tokens/mobpilot-tokens.css). The
 * names stay those this app already uses: page = bg, panel = surface, card = surface-2, ink = text,
 * muted = text-2, faint = text-3, line = border, line-strong = border-strong, accent = primary
 * (Electric Violet), hi = violet-300 (focus), hi-soft = Mist, *-solid = the bright status colours
 * (dots and strokes only, below 4.5:1 as text). night* = the Night gradient of the account pages'
 * details panel.
 */
export const colors = {
  page: "#f7f6fb",
  panel: "#ffffff",
  card: "#f2f0f8",
  ink: "#17132e",
  muted: "#5d5972",
  faint: "#6e6a83",
  line: "#e3e1ec",
  "line-strong": "#cbc8d8",
  "neutral-soft": "#efeef5",
  disabled: "#a29eb5",
  accent: "#6a00f4",
  "accent-dark": "#5600cc",
  band: "#6a00f4",
  hi: "#c4a6ff",
  "hi-soft": "#ede6ff",
  ok: "#067647",
  "ok-soft": "#ecfdf3",
  "ok-solid": "#12b76a",
  bad: "#b42318",
  "bad-soft": "#fef3f2",
  "bad-solid": "#f04438",
  warn: "#b54708",
  "warn-soft": "#fffaeb",
  "warn-solid": "#f79009",
  night: "#11042c",
  "night-glow": "#6a00f4b3",
  "night-text": "#b3aecb",
} as const;

export const radii = {
  control: 10,
  tile: 14,
  card: 20,
  panel: 28,
} as const;

/** CSS variables set by next/font in the root layout. */
export const fontStacks = {
  body: 'var(--font-manrope), system-ui, -apple-system, "Segoe UI", sans-serif',
  heading: 'var(--font-manrope), system-ui, -apple-system, "Segoe UI", sans-serif',
  mono: 'var(--font-jetbrains), ui-monospace, "Cascadia Code", Consolas, monospace',
} as const;
