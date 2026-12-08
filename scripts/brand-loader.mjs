#!/usr/bin/env node
/*
 * Generates mp-loader.css: the MobPilot loader (the hexagon M as a 3D slab turning clockwise, seen
 * from above, on a pedestal) for the desktop app and both websites. One stylesheet, copied into
 * each app because they deploy separately:
 *
 *   node scripts/brand-loader.mjs           write the copies
 *   node scripts/brand-loader.mjs --check   exit 1 if a copy is out of date
 *
 * It also distributes the 3D logo that upgrades this loader (apps/desktop/src/renderer/brand/
 * logo3d.ts, with mark-paths.ts): a copy for the Next.js site, and a self-contained bundle for the
 * static site (assets/logo3d.js; its pages allow only same-origin scripts, no import map).
 *
 * Pure CSS, so it works under the static site's strict Content-Security-Policy (no inline styles)
 * and paints before any JavaScript runs. Everything sizes from one variable, --mp-size (the mark's
 * height); the whole loader needs about 1.34x that in width and 1.45x in height.
 *
 * The mark is the designer's paths from mark-paths.ts, unchanged, used as masks: two faces in the brand
 * gradient with the M engraved to a white floor halfway through, stacked layers for the sides, and
 * flat walls on the left and right. The lighting (a shade and a sheen on each face, a shade on each
 * wall) is worked out here from a fixed light and sampled into keyframes that share one clock with
 * the spin. Only transform and opacity animate, so it runs on the compositor and stays smooth
 * while the page is busy. With reduced motion the mark faces front and breathes instead.
 *
 * Markup (the class names and element counts must match; see brand/Loader.tsx for the React one):
 *
 *   <div class="mp-loader" role="status">            set --mp-size on it, or use a sizing class
 *     <div class="mp-loader-view" aria-hidden="true"><div class="mp-loader-stage">
 *       <div class="mp-loader-pedestal"> 9 × <i></i> </div>
 *       <div class="mp-loader-spin">
 *         <div class="mp-loader-face mp-loader-back"><i></i><i class="mp-loader-shade"></i><i class="mp-loader-sheen"></i></div>
 *         <div class="mp-loader-sides"> 13 × <i></i> </div>
 *         <i class="mp-loader-floor"></i>
 *         <div class="mp-loader-wall mp-loader-left"><i class="mp-loader-shade"></i></div>
 *         <div class="mp-loader-wall mp-loader-right"><i class="mp-loader-shade"></i></div>
 *         <div class="mp-loader-face mp-loader-front"><i></i><i class="mp-loader-shade"></i><i class="mp-loader-sheen"></i></div>
 *       </div>
 *     </div></div>
 *     <p class="mp-loader-label">Loading…</p>           or <span class="mp-loader-sr">Loading</span>
 *   </div>
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const TARGETS = [
  'apps/desktop/src/renderer/brand/mp-loader.css',
  'apps/website/assets/mp-loader.css',
  'apps/new-website/src/styles/mp-loader.css',
];

// The designer's paths, read from mark-paths.ts so there is one copy of them.
const BRAND = 'apps/desktop/src/renderer/brand';
const logo = readFileSync(join(ROOT, BRAND, 'mark-paths.ts'), 'utf8');
const path = (name) => {
  const m = logo.match(new RegExp(`export const ${name} = '([^']+)'`));
  if (!m) throw new Error(`${name} not found in mark-paths.ts`);
  return m[1];
};
const MARK_WHITE = path('MARK_WHITE'); // the hexagon with the M cut out
const MARK_M = path('MARK_M');

const W = 242; // the mark's box, in the designer's units
const H = 264;
const DEPTH = 40; // slab thickness, same units
const TILT = -10; // degrees: the viewer looks down at it slightly
const TURN_MS = 2600;
const STEPS = 60; // keyframes per turn
const WALL_TOP = 83.17; // the straight part of the hexagon's left and right sides
const WALL_BOTTOM = 180.83;
export const SIDE_LAYERS = 13; // with the floor, 14 planes about 1px apart at 96px
export const PEDESTAL_DISCS = 9;

// Layout, in the designer's units (the mark is H tall).
const PED_R = W * 0.62; // pedestal radius
const TOP = H * 0.12; // room above the mark for the tilt and the glow
const PED_Y = TOP + H * 1.1; // the pedestal's top surface
const BOX_W = 2 * PED_R + H * 0.2;
const BOX_H = PED_Y + H * 0.2; // plus the pedestal's thickness

/* ── Lighting ─────────────────────────────────────────────────────────────── */
const RAD = Math.PI / 180;
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// Viewer space, y pointing down: the light sits up and to the left, in front.
const LIGHT = unit([-0.45, -0.6, 0.75]);
const HALFWAY = unit([LIGHT[0], LIGHT[1], LIGHT[2] + 1]); // between the light and the viewer
const NORMALS = { front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0] };

/** The spin at t (0–1 of a turn): it slows as a face comes round but never stops. Negative is clockwise seen from above. */
function angleAt(t) {
  const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
  return -360 * (0.3 * t + 0.7 * eased);
}
/** A surface's outward normal, turned by the spin and then the tilt, as the viewer sees it. */
function seen(n, angle) {
  const c = Math.cos(angle * RAD), s = Math.sin(angle * RAD);
  const [x, y, z] = [c * n[0] + s * n[2], n[1], -s * n[0] + c * n[2]];
  const ct = Math.cos(TILT * RAD), st = Math.sin(TILT * RAD);
  return [x, ct * y - st * z, st * y + ct * z];
}
const shade = (s, angle) => 0.6 * (1 - Math.max(0, dot(seen(NORMALS[s], angle), LIGHT)));
const sheen = (s, angle) => 0.75 * Math.max(0, dot(seen(NORMALS[s], angle), HALFWAY)) ** 24;
const num = (x, digits = 3) => String(+x.toFixed(digits));

function keyframes(name, value) {
  let frames = '';
  for (let i = 0; i <= STEPS; i++) frames += `${num((100 * i) / STEPS)}%{${value(angleAt(i / STEPS))}}`;
  return `@keyframes mp-loader-${name}{${frames}}`;
}

/* ── Stylesheet ───────────────────────────────────────────────────────────── */
const u = (n) => `calc(var(--mp-u) * ${num(n, 2)})`;
const mask = (d, evenodd) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${W} ${H}'><path${evenodd ? " fill-rule='evenodd'" : ''} d='${d}'/></svg>`)}")`;
// Rest opacities: what each overlay shows with reduced motion (the mark facing front).
const rest = (fn, s) => num(fn(s, 0));

export function css() {
  const sides = Array.from({ length: SIDE_LAYERS }, (_, i) =>
    `  .mp-loader-sides > i:nth-child(${i + 1}) { transform: translateZ(${u(-DEPTH / 2 + (DEPTH * (i + 1)) / (SIDE_LAYERS + 1))}); }`);
  const discs = Array.from({ length: PEDESTAL_DISCS }, (_, i) =>
    `  .mp-loader-pedestal > i:nth-child(${i + 1}) { transform: translateY(calc(var(--mp-plinth) * ${num((PEDESTAL_DISCS - 1 - i) / (PEDESTAL_DISCS - 1))})) rotateX(90deg); }`);
  const masked = (m) => `-webkit-mask: ${m} center / 100% 100% no-repeat; mask: ${m} center / 100% 100% no-repeat;`;

  return `/* Generated by scripts/brand-loader.mjs: edit that script and run it, not this file. */
@layer components {
  .mp-loader {
    --mp-size: 64px;
    --mp-u: calc(var(--mp-size) / ${H});
    --mp-plinth: max(4px, calc(var(--mp-size) * 0.09));
    --mp-turn: ${TURN_MS}ms;
    --mp-ped-top: #ede6ff;
    --mp-ped-side: #dcccff;
    --mp-ped-rim: #ffffff;
    --mp-ped-glow: rgb(161 86 255 / 0.28);
    --mp-mask-mark: ${mask(MARK_WHITE, true)};
    --mp-mask-m: ${mask(MARK_M, false)};
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }
  .mp-loader[hidden] { display: none; }
  :root[data-theme="dark"] .mp-loader { --mp-ped-top: #2a1a55; --mp-ped-side: #3a2380; --mp-ped-rim: #7d55e0; --mp-ped-glow: rgb(161 86 255 / 0.45); }
  .mp-loader-view {
    position: relative;
    flex: none;
    width: ${u(BOX_W)};
    height: calc(${u(BOX_H)} + var(--mp-plinth));
    perspective: calc(var(--mp-size) * 5);
    perspective-origin: 50% ${u(TOP + H / 2)};
  }
  /* On dark surfaces a violet glow keeps the mark's deep purple off the background. */
  :root[data-theme="dark"] .mp-loader-view { filter: drop-shadow(0 0 calc(var(--mp-size) * 0.12) rgb(139 61 255 / 0.35)); }
  .mp-loader-stage { position: absolute; inset: 0; transform-style: preserve-3d; transform: rotateX(${TILT}deg); }
  .mp-loader-pedestal { position: absolute; left: ${u(BOX_W / 2 - PED_R)}; top: ${u(PED_Y - PED_R)}; width: ${u(2 * PED_R)}; height: ${u(2 * PED_R)}; transform-style: preserve-3d; }
  .mp-loader-pedestal > i { position: absolute; inset: 0; border-radius: 50%; background: var(--mp-ped-side); }
  .mp-loader-pedestal > i:last-child { background: radial-gradient(closest-side, var(--mp-ped-glow), transparent 70%), var(--mp-ped-top); box-shadow: inset 0 0 0 1.5px var(--mp-ped-rim); }
${discs.join('\n')}
  .mp-loader-spin { position: absolute; left: ${u((BOX_W - W) / 2)}; top: ${u(TOP)}; width: ${u(W)}; height: ${u(H)}; transform-style: preserve-3d; }
  .mp-loader-face, .mp-loader-sides { position: absolute; inset: 0; transform-style: preserve-3d; }
  .mp-loader-front { transform: translateZ(${u(DEPTH / 2)}); }
  .mp-loader-back { transform: rotateY(180deg) translateZ(${u(DEPTH / 2)}); }
  .mp-loader-face > i, .mp-loader-sides > i, .mp-loader-floor { position: absolute; inset: 0; ${masked('var(--mp-mask-mark)')} }
  .mp-loader-face > i:first-child { background: linear-gradient(#a156ff, #5000b1 48.5%, #22004b); }
  .mp-loader-face > .mp-loader-shade { background: #14002f; }
  .mp-loader-face > .mp-loader-sheen { background: linear-gradient(to bottom right, rgb(255 255 255 / 0.9), rgb(255 255 255 / 0.15) 55%, rgb(255 255 255 / 0)); }
  .mp-loader-sides > i { background: #5a1cc8; }
${sides.join('\n')}
  /* The engraved M's floor, halfway through: it reads white from either side. */
  .mp-loader-floor { ${masked('var(--mp-mask-m)')} background: linear-gradient(#ffffff ${num((76 / H) * 100, 1)}%, #e6dbff ${num((224 / H) * 100, 1)}%); }
  .mp-loader-wall { position: absolute; top: ${u(WALL_TOP)}; width: ${u(DEPTH)}; height: ${u(WALL_BOTTOM - WALL_TOP)}; background: #7a35ec; transform: rotateY(90deg); }
  .mp-loader-left { left: ${u(-DEPTH / 2)}; }
  .mp-loader-right { left: ${u(W - DEPTH / 2)}; }
  .mp-loader-wall > i { position: absolute; inset: 0; background: #14002f; }
  .mp-loader-front > .mp-loader-shade { opacity: ${rest(shade, 'front')}; animation-name: mp-loader-front-shade; }
  .mp-loader-front > .mp-loader-sheen { opacity: ${rest(sheen, 'front')}; animation-name: mp-loader-front-sheen; }
  .mp-loader-back > .mp-loader-shade { opacity: ${rest(shade, 'back')}; animation-name: mp-loader-back-shade; }
  .mp-loader-back > .mp-loader-sheen { opacity: ${rest(sheen, 'back')}; animation-name: mp-loader-back-sheen; }
  .mp-loader-left > .mp-loader-shade { opacity: ${rest(shade, 'left')}; animation-name: mp-loader-left-shade; }
  .mp-loader-right > .mp-loader-shade { opacity: ${rest(shade, 'right')}; animation-name: mp-loader-right-shade; }
  .mp-loader-spin { animation-name: mp-loader-spin; }
  .mp-loader-spin, .mp-loader-shade, .mp-loader-sheen { animation-duration: var(--mp-turn); animation-timing-function: linear; animation-iteration-count: infinite; }
  /* The 3D logo (logo3d.ts) over the CSS mark, and its light pool on the pedestal. Once the first
     3D frame is drawn the root gets data-mp3d="ready" and the CSS mark fades out and pauses. */
  .mp-loader-3d { position: absolute; left: 50%; top: ${u(TOP + H / 2)}; width: calc(var(--mp-size) * 1.6); height: calc(var(--mp-size) * 1.6); transform: translate(-50%, -50%); pointer-events: none; opacity: 0; transition: opacity 0.3s ease;
    filter: drop-shadow(0 0 calc(var(--mp-size) * 0.035) rgb(217 70 239 / 0.55)) drop-shadow(0 0 calc(var(--mp-size) * 0.11) rgb(160 32 240 / 0.35)); }
  .mp-loader-pool { position: absolute; left: 50%; top: ${u(PED_Y)}; width: calc(var(--mp-size) * 0.95); height: calc(var(--mp-size) * 0.2); transform: translate(-50%, -50%); border-radius: 50%; pointer-events: none; opacity: 0; transition: opacity 0.3s ease;
    background: radial-gradient(closest-side, rgb(60 0 110 / 0.28), rgb(60 0 110 / 0.1) 45%, transparent 70%), radial-gradient(closest-side, rgb(217 70 239 / 0.3), transparent); }
  :root[data-theme="dark"] .mp-loader-pool { background: radial-gradient(closest-side, rgb(30 0 70 / 0.5), rgb(30 0 70 / 0.18) 45%, transparent 70%), radial-gradient(closest-side, rgb(217 70 239 / 0.45), transparent); }
  .mp-loader-spin { transition: opacity 0.3s ease, visibility 0s; }
  .mp-loader[data-mp3d="ready"] .mp-loader-3d, .mp-loader[data-mp3d="ready"] .mp-loader-pool { opacity: 1; }
  .mp-loader[data-mp3d="ready"] .mp-loader-spin { opacity: 0; visibility: hidden; transition: opacity 0.3s ease, visibility 0s linear 0.3s; }
  .mp-loader[data-mp3d="ready"] .mp-loader-spin, .mp-loader[data-mp3d="ready"] .mp-loader-spin * { animation-play-state: paused; }
  .mp-loader-label { margin: 0; }
  .mp-loader-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  /* Reduced motion: the mark faces front and breathes instead of turning. */
  @media (prefers-reduced-motion: reduce) {
    .mp-loader-spin, .mp-loader-shade, .mp-loader-sheen { animation: none !important; }
    .mp-loader-view { animation: mp-loader-breathe 1.6s ease-in-out infinite; }
  }
  @keyframes mp-loader-breathe { 50% { opacity: 0.55; } }
${[
  keyframes('spin', (a) => `transform:rotateY(${num(a, 2)}deg)`),
  ...['front', 'back', 'left', 'right'].map((s) => keyframes(`${s}-shade`, (a) => `opacity:${num(shade(s, a))}`)),
  ...['front', 'back'].map((s) => keyframes(`${s}-sheen`, (a) => `opacity:${num(sheen(s, a))}`)),
].map((k) => `  ${k}`).join('\n')}
}
`;
}

/* ── 3D logo ──────────────────────────────────────────────────────────────── */
export const LOGO3D_SOURCES = ['mark-paths.ts', 'logo3d.ts'];
export const NEXT_DIR = 'apps/new-website/src/components/ui/logo3d';
export const STATIC_BUNDLE = 'apps/website/assets/logo3d.js';
const req = createRequire(join(ROOT, 'package.json'));

/** A copy for the Next.js site, marked as generated. */
export function nextCopy(name) {
  return `// Copied from ${BRAND}/${name} by scripts/brand-loader.mjs: edit that file, then run the script.\n${readFileSync(join(ROOT, BRAND, name), 'utf8')}`;
}

/** Identifies the static bundle's inputs (the sources and the three.js version), for the drift test. */
export function logo3dHash() {
  const h = createHash('sha256');
  for (const name of LOGO3D_SOURCES) h.update(readFileSync(join(ROOT, BRAND, name)));
  h.update(JSON.parse(readFileSync(req.resolve('three').replace(/build[\\/].*$/, 'package.json'), 'utf8')).version);
  return h.digest('hex').slice(0, 16);
}

/** The static site's bundle: logo3d.ts and three.js in one module that upgrades every loader on the page. */
export async function staticBundle() {
  const esbuild = req('esbuild');
  const threeVersion = JSON.parse(readFileSync(req.resolve('three').replace(/build[\\/].*$/, 'package.json'), 'utf8')).version;
  const result = await esbuild.build({
    stdin: {
      contents: `import { enhanceLoader } from './${BRAND}/logo3d.ts';\nfor (const el of document.querySelectorAll('.mp-loader:not([data-flat])')) enhanceLoader(el);\n`,
      resolveDir: ROOT, sourcefile: 'logo3d-static.js', loader: 'js',
    },
    bundle: true, format: 'esm', minify: true, target: 'es2020', write: false, legalComments: 'eof', logLevel: 'silent',
    banner: { js: `/* MobPilot 3D loader. Generated by scripts/brand-loader.mjs; source ${logo3dHash()}; three.js ${threeVersion} (MIT). */` },
  });
  return result.outputFiles[0].text;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = css();
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const target of TARGETS) {
    const file = join(ROOT, target);
    let current = '';
    try { current = readFileSync(file, 'utf8'); } catch { /* missing */ }
    if (current === out) continue;
    if (check) { console.error(`out of date: ${relative(ROOT, file)}`); stale++; }
    else { writeFileSync(file, out); console.log(`wrote ${target}`); }
  }
  const outputs = [
    ...LOGO3D_SOURCES.map((name) => [`${NEXT_DIR}/${name}`, nextCopy(name)]),
    [STATIC_BUNDLE, await staticBundle()],
  ];
  for (const [target, text] of outputs) {
    const file = join(ROOT, target);
    let current = '';
    try { current = readFileSync(file, 'utf8'); } catch { /* missing */ }
    if (current === text) continue;
    if (check) { console.error(`out of date: ${target}`); stale++; }
    else { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); console.log(`wrote ${target}`); }
  }
  if (check && stale) { console.error('Run: node scripts/brand-loader.mjs'); process.exit(1); }
  if (check && !stale) console.log('The loader stylesheet and the 3D logo are up to date in every app');
}
