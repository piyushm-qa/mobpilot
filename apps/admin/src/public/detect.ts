/*
 * Which installer suits the computer that opened the download page.
 *
 * Read from the browser's own strings (navigator.userAgent and navigator.platform). The more exact
 * User-Agent Client Hints need https, and the office server is plain http, so they are not used.
 * Browsers on Windows report x64 even on ARM PCs; that is fine, because Windows on ARM runs the
 * x64 installer too.
 */

export type Os = 'windows' | 'linux' | 'mac' | 'android' | 'ios' | 'chromeos' | 'unknown';
/** `other` is a processor MobPilot has no build for, such as 32-bit ARM. */
export type Arch = 'x64' | 'arm64' | 'other';

export interface System {
  os: Os;
  /** null when the browser does not say. */
  arch: Arch | null;
}

export interface InstallerLike {
  platform: string;
  arch: string;
}

/** The release platforms the server publishes (apps/new_api/src/helpers/constants.ts). */
export const RELEASE_OS: Record<string, 'windows' | 'linux'> = { win32: 'windows', linux: 'linux' };
const PLATFORM_OF: Partial<Record<Os, string>> = { windows: 'win32', linux: 'linux' };

export const OS_NAME: Record<Os, string> = {
  windows: 'Windows',
  linux: 'Linux',
  mac: 'macOS',
  android: 'Android',
  ios: 'iPhone or iPad',
  chromeos: 'ChromeOS',
  unknown: 'this computer',
};

export function detectSystem(userAgent: string, platform = '', maxTouchPoints = 0): System {
  const ua = `${userAgent} ${platform}`;
  // Android and ChromeOS also say "Linux", so they are checked first.
  if (/android/i.test(ua)) return { os: 'android', arch: null };
  if (/iphone|ipad|ipod/i.test(ua)) return { os: 'ios', arch: null };
  if (/\bCrOS\b/.test(ua)) return { os: 'chromeos', arch: null };
  if (/windows|win32|win64/i.test(ua)) return { os: 'windows', arch: /\b(arm64|aarch64)\b/i.test(ua) ? 'arm64' : 'x64' };
  if (/macintosh|mac os|macintel|macppc/i.test(ua)) {
    // iPads ask for the desktop site and then look like a Mac, except for their touch screen.
    return { os: maxTouchPoints > 1 ? 'ios' : 'mac', arch: null };
  }
  if (/linux|x11/i.test(ua)) {
    if (/\b(aarch64|arm64|armv8)/i.test(ua)) return { os: 'linux', arch: 'arm64' };
    if (/\barm/i.test(ua)) return { os: 'linux', arch: 'other' };
    if (/x86_64|amd64|\bx64\b/i.test(ua)) return { os: 'linux', arch: 'x64' };
    if (/\b(i[3-6]86|x86)\b/i.test(ua)) return { os: 'linux', arch: 'other' };
    return { os: 'linux', arch: null };
  }
  return { os: 'unknown', arch: null };
}

/** The browser's own answer, for the page. */
export function currentSystem(): System {
  if (typeof navigator === 'undefined') return { os: 'unknown', arch: null };
  return detectSystem(navigator.userAgent ?? '', navigator.platform ?? '', navigator.maxTouchPoints ?? 0);
}

/** The installer for this computer, or null when none of the published ones runs on it. */
export function pickInstaller<T extends InstallerLike>(items: T[], system: System): T | null {
  const platform = PLATFORM_OF[system.os];
  if (!platform) return null;
  const mine = items.filter((i) => i.platform === platform);
  // A browser that does not name the processor is almost always on a 64-bit Intel or AMD PC.
  const exact = mine.find((i) => i.arch === (system.arch ?? 'x64'));
  if (exact) return exact;
  if (system.os === 'windows') return mine.find((i) => i.arch === 'x64') ?? null;
  return null;
}

/** What the top of the page offers. */
export type Offer<T> =
  | { kind: 'ready'; installer: T }
  | { kind: 'none_published' }
  | { kind: 'not_for_this_computer'; reason: string }
  | { kind: 'choose'; reason: string };

export function offerFor<T extends InstallerLike>(items: T[], system: System): Offer<T> {
  if (items.length === 0) return { kind: 'none_published' };
  const installer = pickInstaller(items, system);
  if (installer) return { kind: 'ready', installer };
  switch (system.os) {
    case 'windows':
    case 'linux': {
      const published = items.some((i) => i.platform === PLATFORM_OF[system.os]);
      return {
        kind: 'not_for_this_computer',
        reason: published
          ? `MobPilot for ${OS_NAME[system.os]} isn't published for this computer's processor yet. Ask your MobPilot admin.`
          : `MobPilot for ${OS_NAME[system.os]} isn't published yet. Ask your MobPilot admin when it will be.`,
      };
    }
    case 'mac':
      return { kind: 'not_for_this_computer', reason: 'MobPilot runs on Windows and Linux. There is no version for macOS.' };
    case 'android':
    case 'ios':
      return { kind: 'not_for_this_computer', reason: 'MobPilot is a desktop app. Open this page on your Windows or Linux computer to download it.' };
    default:
      return { kind: 'choose', reason: 'Choose the version for your computer below.' };
  }
}
