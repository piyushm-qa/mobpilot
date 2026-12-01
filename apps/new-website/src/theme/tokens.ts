/**
 * Design tokens: the one TypeScript source for colours, radii and fonts.
 *
 * - The Ant Design theme (theme/antd-theme.ts) uses these literal values. antd derives hover and
 *   active shades in JavaScript, so it needs real colours, not `var(...)`.
 * - Tailwind's `@theme` block in styles/globals.css carries the same values as CSS variables.
 *   tests/unit/tokens.test.ts fails if the two drift apart.
 *
 * Two palettes, as on the old site: the account pages (warm neutrals, violet accent) and the
 * landing page (`mk-`: cool neutrals, blue accent).
 */
export const colors = {
  page: "#f2f1ed",
  panel: "#fcfcfa",
  card: "#f2f1ed",
  ink: "#1a1a18",
  muted: "#62625b",
  // 4.6:1 on the panel (WCAG AA). The old site's #86867d was 3.6:1.
  faint: "#727269",
  line: "#e4e3dc",
  accent: "#5b4bf0",
  "accent-dark": "#4b3be0",
  band: "#6a5af9",
  hi: "#cfc8ff",
  "hi-soft": "#ece9ff",
  ok: "#16875a",
  "ok-soft": "#e3f3ea",
  bad: "#cf3a3a",
  "bad-soft": "#fbe7e7",
  warn: "#a8700f",
  "warn-soft": "#fbf1dc",
  "mk-ink": "#171924",
  "mk-muted": "#565b6b",
  "mk-line": "#dfe2ea",
  "mk-blue": "#4c42ec",
  "mk-blue-dark": "#3b32cc",
  "mk-soft": "#f4f5fa",
} as const;

export const radii = {
  control: 12,
  card: 20,
  panel: 28,
} as const;

/** CSS variables set by next/font in the root layout. */
export const fontStacks = {
  body: 'var(--font-inter), system-ui, -apple-system, "Segoe UI", sans-serif',
  heading: 'var(--font-jakarta), var(--font-inter), system-ui, sans-serif',
  mono: 'ui-monospace, "Cascadia Code", Consolas, monospace',
} as const;
