import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'index.css'), 'utf8');

describe('Product insights neon colours', () => {
  it('are defined app-wide, so buttons in dialogs (opened outside the page) still get their colours', () => {
    // Every --ins-* colour the buttons use must be on a :root block, not only inside .ins.
    const used = new Set([...css.matchAll(/\.ins-(?:btn|ghost)[^{]*\{([^}]*)\}/g)].flatMap((m) => [...m[1]!.matchAll(/var\((--ins-[\w-]+)\)/g)].map((v) => v[1]!)));
    expect(used.size).toBeGreaterThan(0);
    const root = [...css.matchAll(/:root\s*\{([^}]*)\}/g)].map((m) => m[1]!).join('\n');
    for (const v of used) expect(root, `${v} must be defined on :root`).toContain(`${v}:`);
  });
});
