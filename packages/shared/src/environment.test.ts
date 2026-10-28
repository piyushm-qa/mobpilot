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
    ]) expect(isEnvironmentError(t), t).toBe(true);
  });
  it('keeps real product failures', () => {
    for (const t of [
      'Expect $(`~cart_total`) to have text "$90.00" — received "$100.00"',
      'expect(page.getByRole("heading", { name: "Welcome" })).toBeVisible() failed',
      'App crashed: java.lang.NullPointerException in CheckoutActivity',
    ]) expect(isEnvironmentError(t), t).toBe(false);
  });
});
