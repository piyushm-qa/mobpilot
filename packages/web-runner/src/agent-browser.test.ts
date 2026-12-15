import { describe, expect, it } from 'vitest';
import { CliToolError, type JsonCliRunner } from '@mobpilot/appium-runner';
import { AgentBrowserCli, refSelector } from './agent-browser';
import { NoMatchError, WebInputError } from './errors';
import { redactUrl } from './live';

/** A fake agent-browser: records each call's args and answers from `answers` (a function of the args). */
function fake(answer: (args: string[]) => Record<string, unknown> | Error = () => ({})) {
  const calls: string[][] = [];
  const run: JsonCliRunner = async (args) => {
    calls.push(args);
    const a = answer(args.slice(2));
    if (a instanceof Error) throw a;
    return a;
  };
  return { ab: new AgentBrowserCli(run, 'mobpilot-web-p1'), calls: () => calls.map((c) => c.join(' ')) };
}

describe('AgentBrowserCli', () => {
  it('names its own session on every call and keeps typed text after --', async () => {
    const { ab, calls } = fake();
    await ab.act('@e5', 'fill', '--session other');
    await ab.act('@e7', 'select', '-v');
    await ab.act('@e5', 'press', 'Enter');
    await ab.typeText('--json');
    expect(calls()).toEqual([
      '--session mobpilot-web-p1 fill @e5 -- --session other',
      '--session mobpilot-web-p1 select @e7 -- -v',
      '--session mobpilot-web-p1 focus @e5',
      '--session mobpilot-web-p1 press -- Enter',
      '--session mobpilot-web-p1 keyboard type -- --json',
    ]);
  });

  it('opens only http and https pages', async () => {
    const { ab, calls } = fake(() => ({ targetId: 'T1' }));
    await expect(ab.goto('file:///C:/Windows/win.ini')).rejects.toBeInstanceOf(WebInputError);
    await expect(ab.goto('javascript:alert(1)')).rejects.toBeInstanceOf(WebInputError);
    expect(await ab.goto('https://shop.example/cart')).toBe('T1');
    expect(calls()).toEqual(['--session mobpilot-web-p1 open -- https://shop.example/cart']);
  });

  it('opens, lists, switches and closes tabs by the ids the browser gave, never by text from the agent', async () => {
    // Shaped as agent-browser 0.45 answers `tab new` and `tab list`.
    const { ab, calls } = fake((a) => (a[1] === 'list'
      ? { tabs: [{ tabId: 't1', targetId: 'CC2980AF0BC5F954', url: 'https://shop.example/', title: 'Shop', active: false }, { tabId: 't2', targetId: '443CF3F4CF429B92', url: 'https://admin.example/', title: 'Admin', active: true }] }
      : a[1] === 'new' ? { tabId: 't2', targetId: '443CF3F4CF429B92' } : {}));
    expect(await ab.newTab()).toBe('443CF3F4CF429B92');
    expect(await ab.newTab('https://admin.example/')).toBe('443CF3F4CF429B92');
    await expect(ab.newTab('file:///etc/passwd')).rejects.toBeInstanceOf(WebInputError);
    expect(await ab.listTabs()).toEqual([
      { targetId: 'CC2980AF0BC5F954', url: 'https://shop.example/', title: 'Shop', active: false },
      { targetId: '443CF3F4CF429B92', url: 'https://admin.example/', title: 'Admin', active: true },
    ]);
    await ab.switchTab('CC2980AF0BC5F954');
    await ab.closeTab('443CF3F4CF429B92');
    await expect(ab.switchTab('--session other')).rejects.toBeInstanceOf(WebInputError);
    expect(calls()).toEqual([
      '--session mobpilot-web-p1 tab new',
      '--session mobpilot-web-p1 tab new -- https://admin.example/',
      '--session mobpilot-web-p1 tab list',
      '--session mobpilot-web-p1 tab CC2980AF0BC5F954',
      '--session mobpilot-web-p1 tab close 443CF3F4CF429B92',
    ]);
  });

  it('finds the new tab in the list when the browser does not say its id', async () => {
    const { ab } = fake((a) => (a[1] === 'list' ? { tabs: [{ targetId: 'AAAA1111BBBB', active: false }, { targetId: 'CCCC2222DDDD', active: true }] } : {}));
    expect(await ab.newTab('https://admin.example/')).toBe('CCCC2222DDDD');
  });

  it('starts Chrome, sets the viewport and returns the DevTools URL', async () => {
    const { ab, calls } = fake((a) => (a[0] === 'get' ? { cdpUrl: 'ws://127.0.0.1:9222/devtools/browser/x' } : {}));
    expect(await ab.start({ width: 1280, height: 800 })).toBe('ws://127.0.0.1:9222/devtools/browser/x');
    expect(calls()).toEqual(['--session mobpilot-web-p1 open', '--session mobpilot-web-p1 set viewport 1280 800', '--session mobpilot-web-p1 get cdp-url']);
  });

  it('turns stale and unknown refs into a 404 that says what to do', async () => {
    const { ab } = fake(() => new CliToolError('Ref @e4 is from a document that is no longer loaded', 'agent-browser', 'COMMAND_FAILED'));
    const e = await ab.act('@e4', 'click').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(NoMatchError);
    expect((e as Error).message).toMatch(/call web_snapshot again/);
    const other = fake(() => new CliToolError('Element is covered by <div#consent-banner>', 'agent-browser', 'COMMAND_FAILED'));
    await expect(other.ab.act('@e4', 'click')).rejects.toBeInstanceOf(CliToolError);
  });

  it('reads vitals without inventing values', async () => {
    const { ab } = fake(() => ({ cls: { entries: [], score: 0.02 }, fcp: 60, inp: null, lcp: { element: 'body', startTime: 812 }, ttfb: 1.8 }));
    expect(await ab.vitals()).toEqual({ lcpMs: 812, fcpMs: 60, ttfbMs: 1.8, cls: 0.02, inpMs: undefined });
  });

  it('clears and reads the request log', async () => {
    const { ab, calls } = fake((a) => (a[1] === 'requests' && a.length === 2 ? { requests: [{ method: 'GET', url: 'https://a/api', status: 500 }, { method: 'POST', url: 'https://a/b' }] } : { cleared: true }));
    await ab.clearRequests();
    expect(await ab.requests()).toEqual([{ method: 'GET', url: 'https://a/api', status: 500 }, { method: 'POST', url: 'https://a/b', status: undefined }]);
    expect(calls()).toEqual(['--session mobpilot-web-p1 network requests --clear', '--session mobpilot-web-p1 network requests']);
  });
});

describe('refSelector', () => {
  it('accepts e12 and @e12 only', () => {
    expect(refSelector('e12')).toBe('@e12');
    expect(refSelector('@e12')).toBe('@e12');
    for (const bad of ['#go', 'e12; close --all', '--session', 'e', '@e1234567']) expect(() => refSelector(bad)).toThrow(WebInputError);
  });
});

describe('redactUrl', () => {
  it('hides credential-looking query values and userinfo', () => {
    expect(redactUrl('https://user:pw@api.example/v1/x?access_token=abc&page=2&sig=9')).toBe('https://api.example/v1/x?access_token=REDACTED&page=2&sig=REDACTED');
  });
});
