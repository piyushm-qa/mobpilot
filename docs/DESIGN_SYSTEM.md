# MobPilot design system in code

The designer's **MobPilot Design System v1.0** is the source of truth for how MobPilot looks:
boards, PDF, logo files, icons, tokens and graphics, in `MobPilot-Design-System/` (start with its
`README.md`). The editable source is `WMT.pen` (frames "MobPilot · Components" and
"MobPilot DS · 00–09").

This page covers how that system is wired into the desktop app (`apps/desktop`) and which files
the websites use. When the code and the boards disagree, the boards win; fix the code.

## Where things live

| What | File |
|---|---|
| Colour, type, radius and shadow tokens (light and dark) | `apps/desktop/src/renderer/index.css` |
| Shared components | `apps/desktop/src/renderer/ui/index.tsx` |
| Logo mark, horizontal lockup, brand waves | `apps/desktop/src/renderer/brand/Logo.tsx` (paths generated from the designer's SVGs) |
| App shell (sidebar, top bar) | `apps/desktop/src/renderer/App.tsx` |
| Default theme, theme picker, title-bar sync | `lib/theme.ts`, `features/settings/SettingsView.tsx`, `src/main/index.ts` (`nativeTheme`) |
| Manrope font (SIL OFL, vendored: the app is offline) | `apps/desktop/src/renderer/fonts/manrope/` |
| App icon and favicon | `apps/desktop/build/icon.png` (the designer's `mobpilot-mark-color`, full size on a transparent background: the white launcher tile vanished on the light title bar), `build/icon.svg`, `src/renderer/favicon.png` |
| Token checks | `apps/desktop/src/renderer/theme-tokens.test.ts` |

Light is the default theme. Dark is set with `data-theme="dark"` on `<html>`, from Settings →
Appearance (light, dark or system); the window title bar follows it.

## Tokens: design system → app

Components use the app names (Tailwind classes in brackets), never raw hex values.

| App token | Design system token | Light | Dark |
|---|---|---|---|
| `--bg` (`bg`) | `bg` | `#F7F6FB` | `#0E0B1E` |
| `--surface-1` (`surface-1`) | `surface` | `#FFFFFF` | `#17132B` |
| `--surface-2` (`surface-2`) | `surface-2` | `#F2F0F8` | `#201B38` |
| `--surface-3` (`surface-3`) | `gray-100` / `neutral-soft` | `#EFEEF5` | `#26203F` |
| `--surface-4` (`surface-4`) | `gray-200` / `border` | `#E3E1EC` | `#2E2850` |
| `--surface-inverse` | `surface-inverse` | `#17132E` | `#F4F2FA` |
| `--border` (`line`) / `--border-strong` (`line-strong`) | `border` / `border-strong` | `#E3E1EC` / `#CBC8D8` | `#2E2850` / `#453D6E` |
| `--fg` / `--fg-2` / `--fg-3` | `text` / `text-2` / `text-3` | `#17132E` / `#5D5972` / `#6E6A83` | `#F4F2FA` / `#B3AECB` / `#8F89AB` |
| `--fg-disabled` | `gray-400` | `#A29EB5` | `#5D5972` |
| `--accent` / `--accent-hover` | `primary` / `primary-hover` | `#6A00F4` / `#5600CC` | `#8B3DFF` / `#6A00F4` * |
| `--accent-soft` / `--accent-text` | `primary-soft` / `primary-text` | `#EDE6FF` / `#6A00F4` | `#2A1A55` / `#C4A6FF` |
| `--success`, `--warning`, `--danger`, `--info` | `*-text` | `#067647`, `#B54708`, `#B42318`, `#175CD3` | `#6CE9A6`, `#FEC84B`, `#FDA29B`, `#84CAFF` |
| `--success-solid` etc. | `success`, `warning`, `danger`, `info` | `#12B76A`, `#F79009`, `#F04438`, `#2E90FA` | `#32D583`, `#FDB022`, `#F97066`, `#53B1FD` |
| `--success-soft` etc. | `*-soft` | `#ECFDF3`, `#FFFAEB`, `#FEF3F2`, `#EFF8FF` | `#0B2A1D`, `#2E2008`, `#33110F`, `#0C2340` |
| `--ring` | `focus` | `#C4A6FF` | `#6A00F4` |
| `--scrim` | Midnight scrim | Ink at 40% | near black at 60% |

- **Status colours come in two kinds.** `text-success` and friends use the `*-text` colours, which
  are readable as text. The bright colours (`bg-success-solid` etc.) are for dots, bars and status
  icons only: as text they fall below 4.5:1.
- \* **One deliberate change:** the design system's dark `primary-hover` (`#A876FF`) gives white
  button text only 3.1:1, so dark hover goes deeper (`#6A00F4`, 7:1) instead of lighter.
- All other text tokens meet WCAG AA on every surface in both themes. The one pairing to avoid is
  `fg-3` on `accent-soft` (4.3:1 in light): use `fg-2` on selected rows.

## Type, radius, elevation

| Token (Tailwind) | Value | Use |
|---|---|---|
| `text-caption` | 12 / 16 | Badges, hints, meta |
| `text-label` | 13 / 16 (semibold) | Buttons, field labels |
| `text-body-s` | 14 / 20 (medium) | Body text in the app |
| `text-title` | 16 / 24 (bold) | Card titles |
| `text-h4` / `text-h3` / `text-h2` | 20 / 24 / 32 | Dialog titles / section titles / page titles |
| `text-code` | 13 / 20 | JetBrains Mono: code, logs, IDs |
| `.mp-overline` | 12 / 16, bold, sentence case | Sidebar sections, table headers, palette groups |
| `rounded-kbd` / `rounded-tag` | 4 / 6 | Keys / tags and chips |
| `rounded-control` | 10 | Buttons, inputs, nav items |
| `rounded-tile` | 14 | Icon tiles, menus, tooltips, alerts |
| `rounded-card` / `rounded-modal` | 20 / 28 | Cards and panels / dialogs |
| `shadow-card` / `shadow-raise` / `shadow-pop` / `shadow-modal` | levels 1–4 | Flat cards / hover cards / menus and toasts / dialogs |

Fonts: Manrope for everything, JetBrains Mono for code, logs and device IDs. Spacing follows the
4 px scale. Never set text below 11 px.

**Labels are sentence case everywhere, never all capitals.** The boards use an uppercase, tracked
overline for section labels and table headers; the product owner decided against it (December 2026)
because capitals do not look professional in the app. Only acronyms (PDF, UAT) and two-letter
initials stay in capitals.

## Components (`ui/index.tsx`)

- **Button:** `primary` (one per view), `secondary` (soft violet), `outline`, `ghost`, `danger`
  (solid red). Sizes `sm` 32, `md` 40 (default), `lg` 48. Disabled turns grey.
- **Fields:** 44 px (`compact` gives 40 px for toolbars), violet stroke and focus ring on focus, red
  stroke and helper line on error, visible label from `Field`.
- **Badge:** with `dot`, a status badge (pill, dot and word): `success` Passed, `danger` Failed,
  `running` Running, `warning` Flaky / Blocked, `queued` Queued, `skipped` Skipped. Without `dot`,
  a tag for counts and labels. `Tag` is the neutral chip for platforms and devices.
- **ProgressBar:** violet signal gradient; `tone="success"` for health (pass rates).
- **Card, EmptyState, Alert, ErrorNote, Dialog** (with the confirm layout), **Toast** (Midnight Ink),
  **Tabs** (underline; `variant="segmented"` for modes and ranges), **Kbd**, **PageHeader**
  (h2 title, subtitle, actions), **SectionTitle** (overline).

## Logo rules (from board 01)

- Use the designer's files as they are: never redraw, recolour, rotate, stretch or add effects.
- Product UI uses the horizontal lockup (`LogoLockup`), at least 96 px wide; below that, the mark
  alone (at least 16 px).
- The "Pilot" of the lockup is Electric Violet on light and white on dark (the reversed lockup).
- The logo gradient (`#A156FF → #5000B1 → #22004B`) is for the logo only.

## Websites

**Static site (`apps/website`, light only):** the landing page and the six account pages use the
design system:

- **Colours and type:** Manrope, the page `#F7F6FB`, white panels, Midnight Ink text, Electric Violet,
  Mist, status text colours (with brighter status colours for dots and bars), radii on the 4–28 scale,
  and the 3 px violet-300 focus ring.
- **Account pages:** 44 px fields with a visible stroke.
- **Variables:** the colours live in the `:root` block of `index.html` and of `assets/auth.css`.
- **Kept on purpose:** the layout, the edge-to-edge panels and the purple columns behind the hero.
- **Waves:** the brand wave graphics are full-bleed covers (solid background), so they are not
  layered on the violet band.

**Next.js site (`apps/new-website`):** it uses the designer's mark, wordmark and favicon; its page
palette and fonts are not on the design system yet.
