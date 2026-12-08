import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs build script without type declarations
import { LOGO3D_SOURCES, NEXT_DIR, PEDESTAL_DISCS, SIDE_LAYERS, STATIC_BUNDLE, TARGETS, css, logo3dHash, nextCopy } from '../../../../../scripts/brand-loader.mjs';
import { BrandLoader } from './Loader';

// The loader's stylesheet is generated once (scripts/brand-loader.mjs) and copied into the desktop
// app and both websites; its rules address the planes by position, so every markup copy must
// have the same number of them.
const ROOT = join(__dirname, '../../../../..');
const count = (html: string, cls: string) => {
  const m = html.match(new RegExp(`class="${cls}">((?:<i></i>)*)</div>`));
  return m ? m[1]!.length / '<i></i>'.length : -1;
};

describe('Brand loader', () => {
  it('every app has the current generated stylesheet (run node scripts/brand-loader.mjs)', () => {
    for (const target of TARGETS as string[]) expect(readFileSync(join(ROOT, target), 'utf8'), target).toBe(css());
  });

  it('the desktop markup has the planes the stylesheet expects', () => {
    const html = renderToStaticMarkup(<BrandLoader size={48} />);
    expect(count(html, 'mp-loader-sides')).toBe(SIDE_LAYERS);
    expect(count(html, 'mp-loader-pedestal')).toBe(PEDESTAL_DISCS);
  });

  it('the static site markup has the planes the stylesheet expects', () => {
    const dir = join(ROOT, 'apps/website');
    const pages = readdirSync(dir).filter((f) => f.endsWith('.html'));
    let loaders = 0;
    for (const page of pages) {
      const html = readFileSync(join(dir, page), 'utf8');
      for (const m of html.matchAll(/class="mp-loader-sides">((?:<i><\/i>)*)<\/div>/g)) {
        expect(m[1]!.length / '<i></i>'.length, `${page}: side layers`).toBe(SIDE_LAYERS);
        loaders++;
      }
      for (const m of html.matchAll(/class="mp-loader-pedestal">((?:<i><\/i>)*)<\/div>/g)) {
        expect(m[1]!.length / '<i></i>'.length, `${page}: pedestal discs`).toBe(PEDESTAL_DISCS);
      }
    }
    expect(loaders).toBeGreaterThan(0);
  });

  it('the Next.js site has the current 3D logo (run node scripts/brand-loader.mjs)', () => {
    for (const name of LOGO3D_SOURCES as string[]) expect(readFileSync(join(ROOT, NEXT_DIR, name), 'utf8'), name).toBe(nextCopy(name));
  });

  it('the static site bundle was built from the current 3D logo (run node scripts/brand-loader.mjs)', () => {
    expect(readFileSync(join(ROOT, STATIC_BUNDLE), 'utf8').slice(0, 300)).toContain(`source ${logo3dHash()};`);
  });

  it('the Next.js site markup has the planes the stylesheet expects', () => {
    const src = readFileSync(join(ROOT, 'apps/new-website/src/components/ui/brand-loader.tsx'), 'utf8');
    expect(src).toContain(`<div className="mp-loader-sides">{items(${SIDE_LAYERS})}</div>`);
    expect(src).toContain(`<div className="mp-loader-pedestal">{items(${PEDESTAL_DISCS})}</div>`);
  });
});
