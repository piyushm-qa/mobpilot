# MobPilot Design System · v1.0

Brand and product design system for **MobPilot: Intelligent Mobile Testing**. December 2026.

## What's in this folder

| Item | Contents |
|---|---|
| `MobPilot-Design-System.pdf` | Every board in one PDF, 13 pages: cover, logo, color, typography, layout, iconography, components, web app (light), 3 mobile screens, web app (dark), component library |
| `1-Boards/` | Each board as a high-resolution PNG |
| `2-Logo/SVG` and `2-Logo/PNG` | Lockups (horizontal, with tagline, stacked) in **color**, **reversed**, **white** and **ink**, plus the mark in 5 colorways. SVG text is outlined, so no font is needed. |
| `2-Logo/App-Icon/` | App icon 1024 / 512 / 192, rounded 1024, Apple touch icon 180, favicons 16 / 32 / 64 and `favicon.svg` |
| `3-Icons/` | The 32 core icons (Lucide, 24 × 24 SVG) |
| `4-Tokens/` | `mobpilot-tokens.css` (CSS variables, light and dark) and `mobpilot-tokens.json` |
| `5-Graphics/` | Brand wave backgrounds, light and dark (PNG 1884 × 1080 and SVG) |
| `6-Source/` | Original logo PNG, brand board reference, and the vector geometry of the mark |

## Which logo file to use

| File | Use on |
|---|---|
| `*-color` | White and light backgrounds (default) |
| `*-reversed` | Midnight Ink and dark backgrounds: gradient mark with white text |
| `*-white` | Electric Violet, gradients and photography |
| `*-ink` | Single-color printing |
| `mobpilot-mark-knockout` | The original artwork, with the M cut out (transparent) |

- **Clear space:** half the height of the mark, on every side.
- **Minimum size:** mark 16 px; lockup 96 px wide on screen, 25 mm in print. Below that, use the mark alone.

## Quick reference

**Brand colors**
- Electric Violet `#6A00F4`: primary
- Lavender `#8B3DFF`: secondary
- Mist `#EDE6FF`: light
- Midnight Ink `#17132E`: text
- Logo gradient `#A156FF → #5000B1 → #22004B`: used only in the logo

**Test status:** Passed `#12B76A` · Failed `#F04438` · Flaky `#F79009` · Running uses violet · Info `#2E90FA`.

**Fonts**
- **Manrope** (weights 400–800) for everything: https://fonts.google.com/specimen/Manrope
- **JetBrains Mono** only for code, logs and device IDs: https://fonts.google.com/specimen/JetBrains+Mono

**Spacing:** 4 px base (4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96).

**Corner radius:** 4, 6, 10 (buttons, inputs), 14, 20 (cards), 28 (modals), pill.

**Accessibility:** the text tokens (`text`, `text-2`, `text-3`) meet WCAG AA on every surface in both light and dark mode. Gray 400 is for disabled states only.

## For developers

```html
<link rel="stylesheet" href="4-Tokens/mobpilot-tokens.css">
<body>…</body>                      <!-- light mode -->
<body data-theme="dark">…</body>   <!-- dark mode -->
```

```css
.button-primary { background: var(--mobp-primary); color: var(--mobp-on-primary); border-radius: var(--mobp-radius-md); font: var(--mobp-type-label); }
```

Icons come from Lucide (https://lucide.dev). Use the same icon names as the files in `3-Icons/`.

## Editable source

The editable design lives in **WMT.pen** (pen.dev):
- the frame **"MobPilot · Components"** holds the master components;
- the frames **"MobPilot DS · 00–09"** hold the boards;
- the tokens are the `mobp-*` variables, with a light/dark theme called `mobp-mode`.

Licenses: Manrope and JetBrains Mono are SIL Open Font License; Lucide icons are ISC.
