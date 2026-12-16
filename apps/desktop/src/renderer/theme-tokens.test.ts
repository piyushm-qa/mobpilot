import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The design system tokens live in packages/ui/src/tokens.css (shared with the admin panel), which
// index.css imports: the light theme on :root, the dark theme on :root[data-theme="dark"]
// (see docs/DESIGN_SYSTEM.md).
const UI_SRC = join(__dirname, '..', '..', '..', '..', 'packages', 'ui', 'src');
const css = [readFileSync(join(__dirname, 'index.css'), 'utf8'), readFileSync(join(UI_SRC, 'tokens.css'), 'utf8')].join('\n');

const block = (selector: RegExp) => [...css.matchAll(selector)].map((m) => m[1]!).join('\n');
const decls = (text: string) => new Map([...text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
const light = decls(block(/:root\s*\{([^}]*)\}/g));
const dark = decls(block(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/g));
const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!));

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'node_modules' ? [] : tsxFiles(p);
    return /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });
}

describe('Design system tokens', () => {
  it('dark mode redefines every light theme colour, so no light colour shows in dark mode', () => {
    const lightColours = [...light].filter(([, v]) => /^(#|rgb)/.test(v)).map(([k]) => k);
    // Brand colours (and the logo gradient) are the same in both themes on purpose.
    const themed = lightColours.filter((k) => !k.startsWith('--mobp-'));
    expect(themed.length).toBeGreaterThan(20);
    for (const k of themed) expect(dark.has(k), `${k} must be defined for dark mode`).toBe(true);
  });

  it('dark mode defines no token that light mode lacks', () => {
    for (const k of dark.keys()) expect(light.has(k), `${k} is only defined for dark mode`).toBe(true);
  });

  it('every var(--…) used by the stylesheet and the components is defined', () => {
    const sources = [css, ...[...tsxFiles(__dirname), ...tsxFiles(UI_SRC)].map((f) => readFileSync(f, 'utf8'))].join('\n');
    // A var() with a fallback (var(--x, …)) may be undefined on purpose.
    const used = new Set([...sources.matchAll(/var\((--[\w-]+)\s*\)/g)].map((m) => m[1]!));
    const missing = [...used].filter((v) => !defined.has(v) && !v.startsWith('--tw-'));
    expect(missing).toEqual([]);
  });
});
