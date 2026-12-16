import { describe, expect, it } from 'vitest';
import { detectSystem, offerFor, pickInstaller } from './detect';

const UA = {
  chromeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  firefoxWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  edgeWindowsArm: 'Mozilla/5.0 (Windows NT 10.0; ARM64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  chromeUbuntu: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  firefoxUbuntu: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  firefoxLinuxArm: 'Mozilla/5.0 (X11; Linux aarch64; rv:133.0) Gecko/20100101 Firefox/133.0',
  chromiumPi32: 'Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  safariIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chromebook: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const win = { platform: 'win32', arch: 'x64', file_name: 'MobPilot-Setup-x64.exe' };
const deb = { platform: 'linux', arch: 'x64', file_name: 'MobPilot-amd64.deb' };
const debArm = { platform: 'linux', arch: 'arm64', file_name: 'MobPilot-arm64.deb' };

describe('detectSystem', () => {
  it.each([
    ['Chrome on Windows', UA.chromeWindows, 'Win32', { os: 'windows', arch: 'x64' }],
    ['Firefox on Windows', UA.firefoxWindows, 'Win32', { os: 'windows', arch: 'x64' }],
    ['Edge on a Windows ARM PC that says so', UA.edgeWindowsArm, 'Win32', { os: 'windows', arch: 'arm64' }],
    ['Chrome on Ubuntu', UA.chromeUbuntu, 'Linux x86_64', { os: 'linux', arch: 'x64' }],
    ['Firefox on Ubuntu', UA.firefoxUbuntu, 'Linux x86_64', { os: 'linux', arch: 'x64' }],
    ['Firefox on ARM Linux', UA.firefoxLinuxArm, 'Linux aarch64', { os: 'linux', arch: 'arm64' }],
    ['32-bit Raspberry Pi', UA.chromiumPi32, 'Linux armv7l', { os: 'linux', arch: 'other' }],
    ['Safari on a Mac', UA.safariMac, 'MacIntel', { os: 'mac', arch: null }],
    ['Android, which also says Linux', UA.chromeAndroid, 'Linux armv8l', { os: 'android', arch: null }],
    ['iPhone, which also says Mac OS X', UA.safariIphone, 'iPhone', { os: 'ios', arch: null }],
    ['Chromebook, which also says Linux', UA.chromebook, 'Linux x86_64', { os: 'chromeos', arch: null }],
  ])('%s', (_name, ua, platform, expected) => {
    expect(detectSystem(ua, platform)).toEqual(expected);
  });

  it('an iPad asking for the desktop site looks like a Mac but has a touch screen', () => {
    expect(detectSystem(UA.safariMac, 'MacIntel', 5)).toEqual({ os: 'ios', arch: null });
  });

  it('reads the platform when the browser trims its user agent', () => {
    expect(detectSystem('Mozilla/5.0', 'Linux x86_64')).toEqual({ os: 'linux', arch: 'x64' });
    expect(detectSystem('Mozilla/5.0', 'Win32')).toEqual({ os: 'windows', arch: 'x64' });
    expect(detectSystem('', '')).toEqual({ os: 'unknown', arch: null });
  });
});

describe('pickInstaller', () => {
  it('gives Windows the Windows installer and Linux the .deb', () => {
    expect(pickInstaller([win, deb], { os: 'windows', arch: 'x64' })).toBe(win);
    expect(pickInstaller([win, deb], { os: 'linux', arch: 'x64' })).toBe(deb);
  });

  it('matches the processor on Linux, and never hands an ARM computer the x64 package', () => {
    expect(pickInstaller([deb, debArm], { os: 'linux', arch: 'arm64' })).toBe(debArm);
    expect(pickInstaller([deb], { os: 'linux', arch: 'arm64' })).toBeNull();
    expect(pickInstaller([deb, debArm], { os: 'linux', arch: 'other' })).toBeNull();
  });

  it('assumes x64 when a Linux browser does not name the processor', () => {
    expect(pickInstaller([debArm, deb], { os: 'linux', arch: null })).toBe(deb);
  });

  it('falls back to the x64 installer on a Windows ARM PC, which runs it', () => {
    expect(pickInstaller([win], { os: 'windows', arch: 'arm64' })).toBe(win);
  });

  it('offers nothing to a Mac, a phone or an unknown system', () => {
    for (const os of ['mac', 'android', 'ios', 'chromeos', 'unknown'] as const) {
      expect(pickInstaller([win, deb], { os, arch: null })).toBeNull();
    }
  });
});

describe('offerFor', () => {
  it('offers the matching installer', () => {
    expect(offerFor([win, deb], { os: 'linux', arch: 'x64' })).toEqual({ kind: 'ready', installer: deb });
  });

  it('says so when nothing is published at all', () => {
    expect(offerFor([], { os: 'windows', arch: 'x64' })).toEqual({ kind: 'none_published' });
  });

  it('names the missing platform instead of offering the wrong one', () => {
    const offer = offerFor([win], { os: 'linux', arch: 'x64' });
    expect(offer).toMatchObject({ kind: 'not_for_this_computer' });
    expect(offer.kind === 'not_for_this_computer' && offer.reason).toContain("MobPilot for Linux isn't published yet");
  });

  it('tells a Linux ARM computer its processor has no build yet', () => {
    const offer = offerFor([deb], { os: 'linux', arch: 'arm64' });
    expect(offer.kind === 'not_for_this_computer' && offer.reason).toContain("processor");
  });

  it('turns Macs and phones away politely, and lets an unknown system choose', () => {
    expect(offerFor([win], { os: 'mac', arch: null })).toMatchObject({ kind: 'not_for_this_computer' });
    expect(offerFor([win], { os: 'android', arch: null })).toMatchObject({ kind: 'not_for_this_computer' });
    expect(offerFor([win], { os: 'unknown', arch: null })).toMatchObject({ kind: 'choose' });
  });
});
