import { describe, expect, it } from 'vitest';
import { blockedCounts, isEnvironmentError, isRunnerError } from './index';

describe('isEnvironmentError', () => {
  it('flags tooling and setup failures', () => {
    for (const t of [
      'Could not start Appium session: ECONNREFUSED 127.0.0.1:4723',
      'Error: device offline',
      'Compile error:\nspecs/a.e2e.ts:3 Expected ";"',
      "browserType.launch: Executable doesn't exist at /x/chrome",
      'UiAutomator2 instrumentation process is not running (probably crashed)',
      'adb: no devices/emulators found',
      'Claude CLI not found',
      'agent-device could not start: spawn ENOENT',
      'agent-browser did not answer in time.',
      'Unknown ref: e12. Refs belong to one page load: call web_snapshot again and use a ref from it.',
      'Ref @e4 is from a document that is no longer loaded',
      'The screen may have changed since get_ui_tree: call get_ui_tree again and use a ref from it.',
      'Codex not found ("codex"). Install Codex or set its path in Settings → Agent.',
      'Codex is not signed in. Open the Codex app (or run `codex login` in a terminal) and sign in, or add an account in Settings → Agent. Then try again.',
      'This Codex account is signed out. Sign it in again in Settings → Agent, then try again.',
      'Every Codex account is at its limit. The first is used again at 3:10 pm. Add another account in Settings → Agent, or try again then.',
      'No Claude Code account is signed in. Sign in or add an account in Settings → Agent.',
      "You've hit your 5-hour limit · resets 3:10pm (Europe/London)",
      'codex app-server exited with an error: connection reset',
      "Codex: You've hit your usage limit. Upgrade to Pro or try again in 2 hours.",
    ]) expect(isEnvironmentError(t), t).toBe(true);
  });
  it('keeps bugs in an app that happens to be called Codex', () => {
    for (const t of [
      'The Codex dashboard shows no projects after login',
      'Codex Notes crashes when a note is deleted',
    ]) expect(isEnvironmentError(t), t).toBe(false);
  });
  it('keeps real product failures', () => {
    for (const t of [
      'Expect $(`~cart_total`) to have text "$90.00" — received "$100.00"',
      'expect(page.getByRole("heading", { name: "Welcome" })).toBeVisible() failed',
      'App crashed: java.lang.NullPointerException in CheckoutActivity',
    ]) expect(isEnvironmentError(t), t).toBe(false);
  });
  it('does not treat rate-limit text as tooling, so a real bug about a 429 can still be filed', () => {
    for (const t of [
      'App shows no message when the server returns 429 Too Many Requests',
      'OTP resend has no limit: 20 requests in a minute, no 429 returned',
      'Rate limited (429): POST /auth/refresh, retry after 15 minutes',
    ]) expect(isEnvironmentError(t), t).toBe(false);
  });
  it('keeps what the app says or does, even when it sounds like tooling', () => {
    for (const t of [
      'The app says "Not logged in" after entering the correct OTP',
      'With the device offline, Save shows no message and the form is lost',
      'The Devices page lists "No device found" although one is paired',
      'Page shows "TypeError: items.map is not a function" instead of the list',
      'The console shows "SyntaxError: Unexpected token <" when the report opens',
      'The error page prints "connect ECONNREFUSED 10.0.0.4:5432"',
      'The app shows "socket hang up" after Pay',
      'The API answers SESSION_NOT_FOUND and the user is logged out',
      'Could not start session: the Start session button shows this message for a valid course',
      'adb logcat shows FATAL EXCEPTION in CheckoutActivity',
      'On the emulator and on the phone the app crashes when Back is pressed',
    ]) expect(isEnvironmentError(t), t).toBe(false);
  });
});

describe('isRunnerError', () => {
  it('reads the output of a script run, where any tooling word means the run broke', () => {
    for (const t of ['socket hang up', 'TypeError: $(...).foo is not a function', 'SESSION_NOT_FOUND', 'connect ECONNREFUSED 10.0.0.4:4723', 'no device', 'Appium server closed']) {
      expect(isRunnerError(t), t).toBe(true);
    }
    expect(isRunnerError('Expect $(`~cart_total`) to have text "$90.00" — received "$100.00"')).toBe(false);
  });
});

describe('blockedCounts', () => {
  it('counts blocked cases by reason, most first and those without a reason last', () => {
    const c = (status: 'blocked' | 'passed', blockedReason?: 'data' | 'bug') => ({ status, ...(blockedReason ? { blockedReason } : {}) });
    expect(blockedCounts([c('blocked'), c('blocked'), c('blocked'), c('blocked', 'bug'), c('blocked', 'data'), c('blocked', 'data'), c('passed')]))
      .toEqual([{ reason: 'data', count: 2 }, { reason: 'bug', count: 1 }, { count: 3 }]);
  });
});
