import { describe, expect, it } from 'vitest';
import { casePlatform, changedTestCaseFields, guessModulePlatform, invalidatesResult, modulePlatforms, onPlatformTab, splitsMobileAndWeb, type TestCase } from './index';

const tc = { title: 'Login', module: 'LOGIN', type: 'Functional', priority: 'High', preconditions: '', steps: ['Open', 'Tap'], expected: 'Home' } as Partial<TestCase>;

describe('test case changes', () => {
  it('lists changed content fields, comparing steps by value and treating missing text as empty', () => {
    expect(changedTestCaseFields(tc, { ...tc, steps: ['Open', 'Tap'] })).toEqual([]);
    expect(changedTestCaseFields(tc, { ...tc, testData: '' })).toEqual([]);
    expect(changedTestCaseFields(tc, { ...tc, steps: ['Open'], priority: 'Low' })).toEqual(['priority', 'steps']);
    // Fields not given are not "changed".
    expect(changedTestCaseFields(tc, { title: 'Login' })).toEqual([]);
  });

  it('invalidates a result only when what the tester does or checks changes', () => {
    expect(invalidatesResult(tc, { ...tc, priority: 'Low', type: 'Smoke', module: 'AUTH' })).toBe(false);
    for (const change of [{ title: 'x' }, { steps: ['x'] }, { expected: 'x' }, { preconditions: 'x' }, { testData: 'x' }]) {
      expect(invalidatesResult(tc, { ...tc, ...change }), JSON.stringify(change)).toBe(true);
    }
  });
});

describe('testCaseCoverage', () => {
  it('counts cases per module and type and lists the categories still missing', async () => {
    const { testCaseCoverage, TEST_CASE_TYPES } = await import('./index');
    const rows = testCaseCoverage([
      { module: 'LOGIN', type: 'Functional' }, { module: 'LOGIN', type: 'Functional' }, { module: 'LOGIN', type: 'Security' },
      { module: 'CART', type: 'UI' },
    ]);
    expect(rows.map((r) => r.module)).toEqual(['CART', 'LOGIN']);
    expect(rows[1]).toMatchObject({ total: 3, byType: { Functional: 2, Security: 1 } });
    expect(rows[1]!.missing).toHaveLength(TEST_CASE_TYPES.length - 2);
    expect(rows[1]!.missing).toContain('Boundary');
    expect(rows[1]!.missing).not.toContain('Security');
  });
});

describe('App / Web split of test cases', () => {
  const tc = (module: string, title: string, steps: string[], preconditions = ''): Pick<TestCase, 'module' | 'title' | 'preconditions' | 'steps' | 'expected'> =>
    ({ module, title, preconditions, steps, expected: 'Works' });
  const appCases = [tc('FAUTH', 'Verify farmer can log in', ['Open the app', 'Tap **Log in**'], 'App installed'), tc('FAUTH', 'Verify OTP screen', ['Tap **Send OTP**'])];
  const webCases = [tc('AAUTH', 'Verify admin can log in to the web panel', ['Click **Sign in**']), tc('AAUTH', 'Verify admin logout', ['Click **Logout**'], 'Admin logged in on the browser')];
  const parity = [tc('PARITY', 'Verify the same KPIs in the app and on the web', ['Tap Dashboard in the app', 'Click Dashboard in the browser'])];

  it('guesses a module from the wording of its cases', () => {
    expect(guessModulePlatform(appCases)).toBe('app');
    expect(guessModulePlatform(webCases)).toBe('web');
    expect(guessModulePlatform(parity)).toBe('both');
    expect(guessModulePlatform([...appCases, ...webCases])).toBe('both');
  });

  it('prefers what the project says, and treats web projects as web only', () => {
    const cases = [...appCases, ...webCases, ...parity];
    const android = modulePlatforms({ platform: 'android', modules: { AAUTH: { platform: 'both' } } }, cases);
    expect(android.get('AAUTH')).toEqual({ platform: 'both', guessed: false });
    expect(android.get('FAUTH')).toEqual({ platform: 'app', guessed: true });
    expect(modulePlatforms({ platform: 'web' }, appCases).get('FAUTH')).toEqual({ platform: 'web', guessed: false });
    expect(onPlatformTab('both', 'app') && onPlatformTab('both', 'web')).toBe(true);
    expect(onPlatformTab('web', 'app')).toBe(false);
  });

  it('keeps a mobile module of a web project as mobile (its scope of work covers both)', () => {
    const p = { platform: 'web' as const, modules: { FAUTH: { platform: 'app' as const } } };
    const platforms = modulePlatforms(p, [...appCases, ...webCases]);
    expect(platforms.get('FAUTH')).toEqual({ platform: 'app', guessed: false });
    expect(platforms.get('AAUTH')).toEqual({ platform: 'web', guessed: false });
    expect(splitsMobileAndWeb(p, [...platforms.values()].map((x) => x.platform))).toBe(true);
    expect(splitsMobileAndWeb({ platform: 'web' }, ['web'])).toBe(false);
    // A case can run somewhere else than its module, e.g. a global case.
    expect(casePlatform({ module: 'AAUTH', platform: 'both' }, platforms)).toBe('both');
    expect(casePlatform({ module: 'AAUTH' }, platforms)).toBe('web');
  });
});

describe('bugSurface', () => {
  const b = (title: string, environment = '', surface?: 'app' | 'web') => ({ title, environment, surface });
  it('uses the saved side, else the title, else the environment line', async () => {
    const { bugSurface } = await import('./index');
    const android = { platform: 'android' as const };
    expect(bugSurface(b('Orders – Web – Dev – x', '', 'app'), android)).toBe('app');
    expect(bugSurface(b('Orders – Web – UAT – x'), android)).toBe('web');
    expect(bugSurface(b('Orders – Mobile – Dev – x', 'Web · https://a'), android)).toBe('app');
    expect(bugSurface(b('No platform in title', 'Web · https://a · Chromium'), android)).toBe('web');
    expect(bugSurface(b('No platform in title', 'OnePlus · Android 15'), android)).toBe('app');
    expect(bugSurface(b('Orders – Mobile – Dev – x'), { platform: 'web' })).toBe('web');
  });
});
