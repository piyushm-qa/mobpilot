export interface AndroidTarget {
  deviceId: string;
  appPackage?: string;
  appActivity?: string;
  /** Keep app data between runs (default true — generated tests should log in themselves). */
  noReset?: boolean;
}

/** Deterministic per-device systemPort so parallel devices don't collide. */
export function systemPortFor(deviceId: string): number {
  let h = 0;
  for (const c of deviceId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 8200 + (h % 100);
}

/** W3C capabilities for UiAutomator2 (Appium 2 `appium:` vendor prefix). */
export function androidCapabilities(t: AndroidTarget): Record<string, unknown> {
  const caps: Record<string, unknown> = {
    platformName: 'Android',
    'appium:automationName': 'UiAutomator2',
    'appium:udid': t.deviceId,
    'appium:noReset': t.noReset ?? true,
    'appium:autoGrantPermissions': true,
    'appium:newCommandTimeout': 240,
    'appium:systemPort': systemPortFor(t.deviceId),
    'appium:uiautomator2ServerInstallTimeout': 120_000,
    'appium:adbExecTimeout': 60_000,
    'appium:printPageSourceOnFindFailure': false,
  };
  if (t.appPackage) {
    caps['appium:appPackage'] = t.appPackage;
    if (t.appActivity) caps['appium:appActivity'] = t.appActivity;
    caps['appium:appWaitActivity'] = '*';
  }
  return caps;
}

export interface IosTarget {
  /** The iPhone's UDID, or "auto" for the first one connected. */
  udid: string;
  bundleId?: string;
  /** Keep app data between runs (default true — generated tests should log in themselves). */
  noReset?: boolean;
}

/**
 * W3C capabilities for Appium's XCUITest driver. It drives an iPhone only from a Mac with Xcode (or a
 * device cloud), so MobPilot uses these for exported projects, not for runs on this PC.
 */
export function iosCapabilities(t: IosTarget): Record<string, unknown> {
  const caps: Record<string, unknown> = {
    platformName: 'iOS',
    'appium:automationName': 'XCUITest',
    'appium:udid': t.udid,
    'appium:noReset': t.noReset ?? true,
    'appium:newCommandTimeout': 240,
    'appium:wdaLaunchTimeout': 120_000,
    'appium:wdaConnectionTimeout': 120_000,
    'appium:printPageSourceOnFindFailure': false,
  };
  if (t.bundleId) caps['appium:bundleId'] = t.bundleId;
  return caps;
}
