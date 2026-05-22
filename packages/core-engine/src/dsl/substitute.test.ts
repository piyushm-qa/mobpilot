import { describe, it, expect } from 'vitest';
import type { MobScript } from '@mobpilot/shared';
import { substituteParams } from './substitute';

describe('substituteParams', () => {
  it('replaces ${param} occurrences in string fields', () => {
    const script: MobScript = {
      version: 1,
      name: 'login',
      params: { user: 'demo', pkg: 'com.example' },
      steps: [
        { action: 'open_app', package: '${pkg}' },
        { action: 'type', predicate: { resourceId: 'u' }, text: '${user}' },
      ],
    };
    const out = substituteParams(script);
    expect(out.steps[0]).toEqual({ action: 'open_app', package: 'com.example' });
    expect((out.steps[1] as { text: string }).text).toBe('demo');
  });

  it('leaves unknown placeholders untouched and ignores non-string fields', () => {
    const script: MobScript = {
      version: 1,
      name: 'x',
      params: { a: '1' },
      steps: [{ action: 'delay', ms: 500 }, { action: 'open_app', package: '${missing}' }],
    };
    const out = substituteParams(script);
    expect((out.steps[0] as { ms: number }).ms).toBe(500);
    expect((out.steps[1] as { package: string }).package).toBe('${missing}');
  });

  it('does not mutate the input script', () => {
    const script: MobScript = {
      version: 1, name: 'x', params: { p: 'v' },
      steps: [{ action: 'open_app', package: '${p}' }],
    };
    const snapshot = JSON.stringify(script);
    substituteParams(script);
    expect(JSON.stringify(script)).toBe(snapshot);
  });
});
