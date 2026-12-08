// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const UDID = '00008110-001A2C3E0E12801E';
const preview = (problem: string | null = null) => ({
  profile: { name: 'QA development', teamName: 'Webmob QA', teamId: 'ABCDE12345', expires: '2030-01-01T00:00:00Z', development: true, deviceCount: 2, allDevices: false },
  bundleId: 'com.webmob.WebDriverAgentRunner.xctrunner',
  includesDevice: !problem,
  problem,
});
let profileAnswer = preview();
const post = vi.fn(async (path: string, _body?: unknown): Promise<unknown> => (path === '/ios/profile' ? profileAnswer : { bundleId: 'com.webmob.WebDriverAgentRunner.xctrunner' }));
vi.mock('../../lib/api', () => ({ post: (p: string, b?: unknown) => post(p, b) }));
vi.mock('../../lib/data', () => ({
  keys: { settings: 'settings', doctor: 'doctor' },
  useDevices: () => ({ data: [{ id: UDID, name: 'QA iPhone', platform: 'ios', state: 'device', isEmulator: false }, { id: 'emulator-5554', name: 'Pixel', platform: 'android', state: 'device', isEmulator: true }] }),
  useSettings: () => ({ data: {} }),
}));
vi.mock('../setup/DoctorList', () => ({ DoctorList: () => null }));

const { IphoneSection } = await import('./IphoneSection');

const chooseFile = vi.fn();
beforeEach(() => {
  profileAnswer = preview();
  chooseFile.mockReset().mockResolvedValueOnce('C:\\Users\\qa\\Signing\\dev.p12').mockResolvedValueOnce('C:\\Users\\qa\\Signing\\QA.mobileprovision');
  (window as unknown as { mobpilot: unknown }).mobpilot = { chooseFile };
});
afterEach(() => { cleanup(); post.mockClear(); });

const pickBoth = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Choose the certificate' }));
  await screen.findByText('dev.p12');
  fireEvent.click(screen.getByRole('button', { name: 'Choose the profile' }));
  await screen.findByText('QA development');
};

describe('Settings → iPhone', () => {
  it('lists only iPhones, previews the profile and installs WebDriverAgent, then forgets the password', async () => {
    render(<IphoneSection save={async () => true} />);
    expect(screen.getByRole('option', { name: `QA iPhone · ${UDID}` })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Pixel/ })).toBeNull();
    await pickBoth();
    expect(chooseFile.mock.calls.map((c) => c[1])).toEqual([['p12'], ['mobileprovision']]);
    expect(post).toHaveBeenCalledWith('/ios/profile', { path: 'C:\\Users\\qa\\Signing\\QA.mobileprovision', udid: UDID });
    expect(screen.getByText('This profile includes the selected iPhone.')).toBeTruthy();
    // Before the install it says what will happen, not that it already has.
    expect(screen.getByText(/WebDriverAgent will be installed as/)).toBeTruthy();

    const password = screen.getByLabelText(/Certificate password/) as HTMLInputElement;
    expect(password.type).toBe('password');
    fireEvent.change(password, { target: { value: 'Hunter2-cert-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Install WebDriverAgent' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/ios/wda/install', {
      udid: UDID, p12Path: 'C:\\Users\\qa\\Signing\\dev.p12', profilePath: 'C:\\Users\\qa\\Signing\\QA.mobileprovision', password: 'Hunter2-cert-pass',
    }));
    await waitFor(() => expect(password.value).toBe(''));
  });

  it('will not install with a profile that leaves this iPhone out, and says why', async () => {
    profileAnswer = preview(`The profile "QA development" does not include this iPhone (UDID ${UDID}). Ask the developer to register the UDID and send a new profile.`);
    render(<IphoneSection save={async () => true} />);
    await pickBoth();
    expect(screen.getByText(/does not include this iPhone/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Install WebDriverAgent' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
