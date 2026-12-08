import { describe, expect, it } from 'vitest';
import { isEnvironmentError } from './index';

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
    ]) expect(isEnvironmentError(t), t).toBe(true);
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
});
