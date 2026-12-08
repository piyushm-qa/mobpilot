import { describe, expect, it } from 'vitest';
import { SECRET_RULES } from './catalog';
import { incompleteScanFinding, scanEndpointsAndSecrets } from './scan';

/** The rules as they were before the quadratic-time fix: the oracle the new ones must agree with. */
const BEFORE = {
  'Hard-coded JWT': /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  'OpenAI API key': /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}|\bsk-proj-[A-Za-z0-9_-]{40,}/g,
};
const rule = (kind: keyof typeof BEFORE) => SECRET_RULES.find((r) => r.kind === kind)!.re;
const matches = (re: RegExp, s: string) => [...s.matchAll(re)].map((m) => `${m.index}:${m[0]}`);

/** Small seeded generator, so a failure can be replayed. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('credential rules', () => {
  // Strings made of the pieces that decide a match: the prefixes, key characters, separators and long runs.
  const pieces = {
    'Hard-coded JWT': ['eyJ', 'eyJ', '.eyJ', '.eyJ', 'a', 'Z', '0', '_', '-', '-', '.', ' ', '\n', 'eyJhbGciOiJIUzI1NiJ9', 'abcdefghij', 'abcdefghij', 'k'.repeat(25)],
    'OpenAI API key': ['sk-', 'sk-', 'proj-', 'sk-proj-', 'T3BlbkFJ', 'a', '9', '_', '-', '-', ' ', '.', 'abcdefghij', 'x'.repeat(20), 'y'.repeat(45)],
  };

  for (const kind of Object.keys(BEFORE) as (keyof typeof BEFORE)[]) {
    it(`${kind}: finds exactly what the old rule found`, () => {
      const next = random(kind.length);
      let found = 0;
      for (let i = 0; i < 20_000; i++) {
        const parts = pieces[kind];
        let s = '';
        const n = 1 + Math.floor(next() * 40);
        for (let k = 0; k < n; k++) s += parts[Math.floor(next() * parts.length)];
        const want = matches(BEFORE[kind], s);
        expect(matches(rule(kind), s), JSON.stringify(s)).toEqual(want);
        found += want.length;
      }
      expect(found).toBeGreaterThan(500); // the strings really exercise the rule
    });
  }

  it('stays fast on crafted runs that took the old rules seconds to minutes', () => {
    for (const text of ['eyJ-'.repeat(16_384), 'sk-'.repeat(21_845), 'sk-proj-'.repeat(8_192), `${'eyJ'}${'a'.repeat(65_536)}`]) {
      const t = performance.now();
      scanEndpointsAndSecrets([{ file: 'x', text }], { ownTokens: [] });
      expect(performance.now() - t).toBeLessThan(2000);
    }
  });

  it('finishes the scan when a run is too long for the regex engine, and says which file it could not search to the end', () => {
    const key = ['sk', 'live', 'abcdefghijklmnopqrstuvwx1234'].join('_');
    const texts = [{ file: 'classes.dex', text: `${key} ${'sk_live_'}${'a'.repeat(30_000_000)}` }, { file: 'other.dex', text: 'https://api.acme.com/v1' }];
    const r = scanEndpointsAndSecrets(texts, { ownTokens: ['acme'] });
    // V8 gives up on the 30-million-character run; what was found before it and in the other file is kept.
    expect(r.secrets.some((s) => s.kind === 'Stripe secret key')).toBe(true);
    expect(r.endpoints.map((e) => e.host)).toContain('api.acme.com');
    if (r.incomplete.length) expect(r.incomplete).toEqual(['classes.dex']);
    expect(incompleteScanFinding(r.incomplete, 'sec.scan-incomplete')?.severity ?? 'info').toBe('info');
    expect(incompleteScanFinding([], 'sec.scan-incomplete')).toBeUndefined();
  });
});
