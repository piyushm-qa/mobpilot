// Makes the PNG images the emails show (src/helpers/templates/images), at twice their size in the email.
//   node apps/new_api/scripts/email-images.mjs        (from the repository root; needs the root's Playwright)
// The logo and the waves come from the designer's files in packages/ui/src/brand and are not redrawn.
// Emails carry these images as inline attachments (cid:mp-<name>), so they show without the office
// server being reachable from the internet. Run again after changing a drawing below, and commit the PNGs.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, '../../..');
const OUT = join(here, '../src/helpers/templates/images');
const require = createRequire(join(REPO, 'package.json'));
const { chromium } = require('playwright');

// The colour lockup: the designer's paths from packages/ui/src/brand/Logo.tsx.
const logoSource = readFileSync(join(REPO, 'packages/ui/src/brand/Logo.tsx'), 'utf8');
const path = (name) => {
  const m = logoSource.match(new RegExp(`const ${name} = '([^']+)'`));
  if (!m) throw new Error(`${name} not found in Logo.tsx`);
  return m[1];
};
const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" width="152" height="35.33" viewBox="0 0 189.3333 44.0001">
  <defs><linearGradient id="lk" x1="-1" x2="1" gradientUnits="userSpaceOnUse" gradientTransform="matrix(0 22 -20.166667 0 20.1667 22)">
    <stop offset="0" stop-color="#a156ff"/><stop offset="0.485" stop-color="#5000b1"/><stop offset="1" stop-color="#22004b"/></linearGradient></defs>
  <path d="${path('LOCKUP_HEX')}" fill="url(#lk)"/><path d="${path('LOCKUP_M')}" fill="#fff"/>
  <path transform="translate(52.3333)" d="${path('LOCKUP_MOB')}" fill="#17132e"/>
  <path transform="translate(118.3333)" d="${path('LOCKUP_PILOT')}" fill="#6a00f4"/>
</svg>`;

const WAVES = readFileSync(join(REPO, 'packages/ui/src/brand/mobpilot-waves-light.svg'), 'utf8');

// Illustrations, 176 x 144: a soft violet glow, the object, and a green tick or dot where it means "done" or "new".
const DEFS = `<defs>
  <linearGradient id="glow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ede4ff"/><stop offset="1" stop-color="#ede4ff" stop-opacity="0"/></linearGradient>
  <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9c6ff"/><stop offset="1" stop-color="#b48bff"/></linearGradient>
  <linearGradient id="face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbf9ff"/><stop offset="1" stop-color="#e9ddff"/></linearGradient>
  <linearGradient id="v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9b4fff"/><stop offset="1" stop-color="#5000b1"/></linearGradient>
</defs>`;
const GLOW = '<path d="M12 144 A76 76 0 0 1 164 144 Z" fill="url(#glow)"/>';
const SPARK = '<path d="M38 24 l7 8 M28 40 l10 3" stroke="#a678ff" stroke-width="4" stroke-linecap="round"/>';
const TICK = (x, y) => `<circle cx="${x}" cy="${y}" r="16" fill="#12b76a" stroke="#fff" stroke-width="4"/>
  <path d="M${x - 7.5} ${y + 0.5} l5 5 l10 -10.5" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`;
const STAR = (x, y, s = 1) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 -10 L2.6 -2.6 L10 0 L2.6 2.6 L0 10 L-2.6 2.6 L-10 0 L-2.6 -2.6 Z" fill="#a678ff"/>`;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="176" height="144" viewBox="0 0 176 144">${DEFS}${GLOW}${body}</svg>`;

const ILLUSTRATIONS = {
  // Password changed: a shield with a padlock and a tick.
  shield: svg(`${SPARK}
    <path d="M88 12 L128 27 Q134 29 134 35 V66 Q134 100 88 124 Q42 100 42 66 V35 Q42 29 48 27 Z" fill="url(#rim)"/>
    <path d="M88 22 L122 34.5 Q125 35.6 125 39 V66 Q125 93 88 113 Q51 93 51 66 V39 Q51 35.6 54 34.5 Z" fill="url(#face)"/>
    <path d="M78 66 V58 A10 10 0 0 1 98 58 V66" fill="none" stroke="#6a00f4" stroke-width="6" stroke-linecap="round"/>
    <rect x="70" y="64" width="36" height="30" rx="7" fill="url(#v)"/>
    <circle cx="88" cy="76" r="4" fill="#fff"/><rect x="86.2" y="77" width="3.6" height="8" rx="1.8" fill="#fff"/>
    ${TICK(122, 106)}`),
  // A temporary or new password, or a reset link: a key.
  key: svg(`${SPARK}${STAR(136, 30)}${STAR(146, 52, 0.55)}
    <g transform="rotate(-35 88 82)">
      <path fill-rule="evenodd" fill="url(#v)" d="M64 82 m-25 0 a25 25 0 1 0 50 0 a25 25 0 1 0 -50 0 Z M64 82 m-9 0 a9 9 0 1 0 18 0 a9 9 0 1 0 -18 0 Z"/>
      <path d="M50 70 A18 18 0 0 1 66 62" fill="none" stroke="#c9a8ff" stroke-width="4" stroke-linecap="round"/>
      <rect x="84" y="76" width="56" height="12" rx="6" fill="url(#v)"/>
      <rect x="117" y="82" width="9" height="19" rx="3" fill="url(#v)"/>
      <rect x="129" y="82" width="9" height="14" rx="3" fill="url(#v)"/>
    </g>`),
  // Email links and a changed sign-in email: an envelope.
  mail: svg(`${SPARK}${STAR(140, 28)}
    <rect x="36" y="40" width="104" height="76" rx="14" fill="url(#rim)"/>
    <rect x="41" y="45" width="94" height="66" rx="10" fill="url(#face)"/>
    <path d="M47 105 L75 81 M129 105 L101 81" stroke="#cdb3ff" stroke-width="4" stroke-linecap="round"/>
    <path d="M47 53 L88 84 L129 53" fill="none" stroke="#6a00f4" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="130" cy="108" r="16" fill="url(#v)" stroke="#fff" stroke-width="4"/>
    <path d="M124 108 h12 M131 102 l6 6 l-6 6" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`),
  // A new account: a badge with a person and a tick.
  welcome: svg(`${SPARK}${STAR(140, 30)}
    <rect x="48" y="26" width="80" height="100" rx="14" fill="url(#rim)"/>
    <rect x="53" y="31" width="70" height="90" rx="10" fill="url(#face)"/>
    <rect x="78" y="37" width="20" height="5" rx="2.5" fill="#d2bbff"/>
    <circle cx="88" cy="64" r="14" fill="url(#v)"/>
    <path d="M65 99 Q65 81 88 81 Q111 81 111 99 Z" fill="url(#v)"/>
    <rect x="70" y="106" width="36" height="5" rx="2.5" fill="#d2bbff"/>
    ${TICK(124, 110)}`),
  // Project and bug notices: a bell with a dot.
  bell: svg(`${SPARK}${STAR(146, 66, 0.55)}
    <rect x="83" y="18" width="10" height="12" rx="5" fill="#6a00f4"/>
    <path d="M88 26 C69 26 59 41 59 60 V78 L51 92 Q49 97 55 97 H121 Q127 97 125 92 L117 78 V60 C117 41 107 26 88 26 Z" fill="url(#v)"/>
    <path d="M70 62 C70 49 76 41 85 38" fill="none" stroke="#c9a8ff" stroke-width="4" stroke-linecap="round"/>
    <path d="M77 102 a11 11 0 0 0 22 0 Z" fill="#6a00f4"/>
    <circle cx="117" cy="36" r="12" fill="#12b76a" stroke="#fff" stroke-width="4"/>`),
};

// The waves along the card's bottom edge: 598 x 72, the card's inner width, with its rounded bottom corners.
// Only the crests show, faint, fading in from the top, as in the sample.
const WAVES_STRIP = `<div style="width:598px;height:72px;overflow:hidden;border-radius:0 0 23px 23px;position:relative;-webkit-mask-image:linear-gradient(to bottom,transparent,#000 55%);mask-image:linear-gradient(to bottom,transparent,#000 55%);">
  <div style="position:absolute;right:-24px;bottom:-150px;width:640px;height:367px;opacity:.45;">${WAVES.replace('<svg ', '<svg style="width:100%;height:100%" preserveAspectRatio="xMaxYMax slice" ')}</div>
</div>`;

const items = { logo: LOGO, waves: WAVES_STRIP, ...ILLUSTRATIONS };
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${Object.entries(items)
    .map(([name, html]) => `<div id="${name}" style="display:inline-block;line-height:0;margin:8px">${html}</div>`)
    .join('')}</body></html>`);
  for (const name of Object.keys(items)) {
    await page.locator(`#${name}`).screenshot({ path: join(OUT, `${name}.png`), omitBackground: true });
    console.log(`${name}.png`);
  }
} finally {
  await browser.close();
}
