// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Device, Project } from '@mobpilot/shared';

const UDID = '00008110-001A2C3E0E12801E';
let alert: { text: string; buttons: string[] } | null = null;
const post = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({}));
const get = vi.fn(async (path: string): Promise<unknown> => (path.endsWith('/alert') ? { alert } : {}));
vi.mock('../../lib/api', () => ({ post: (...a: unknown[]) => post(...a), get: (p: string) => get(p), del: vi.fn() }));
let devices: Device[] = [];
vi.mock('../../lib/data', () => ({ useDevices: () => ({ data: devices, refetch: vi.fn() }) }));
vi.mock('./useFrames', () => ({ useFrames: () => ({ src: 'data:image/png;base64,iVBORw0KGgo=', fps: 2, error: null }) }));
vi.mock('./ActionOverlay', () => ({ ActionOverlay: () => null }));
vi.mock('./RecordButton', () => ({ RecordButton: () => <button type="button">Record</button> }));

const { DeviceMirror } = await import('./Mirror');
const { useApp } = await import('../../store/app');

const project = {
  id: 'prj_1', name: 'Farm', platform: 'android', appPackage: 'com.farm.app', iosBundleId: 'com.farm.ios', env: 'Dev', module: 'GEN',
  description: '', agentInstructions: '', createdAt: '', updatedAt: '',
} as Project;
const iphone: Device = { id: UDID, name: 'QA iPhone', platform: 'ios', state: 'device', isEmulator: false };
const pixel: Device = { id: 'emulator-5554', name: 'Pixel', platform: 'android', state: 'device', isEmulator: true };
const button = (name: string | RegExp) => screen.queryByRole('button', { name });

afterEach(() => { cleanup(); post.mockClear(); get.mockClear(); alert = null; });

describe('Studio mirror', () => {
  it('on an iPhone: Home and Lock instead of Back and Recent apps, no recording, and the app is the bundle ID', async () => {
    devices = [iphone];
    useApp.setState({ deviceId: UDID });
    render(<DeviceMirror project={project} />);
    expect(button('Home')).toBeTruthy();
    expect(button('Lock')).toBeTruthy();
    expect(button('Back')).toBeNull();
    expect(button('Recent apps')).toBeNull();
    expect(button('Record')).toBeNull();
    fireEvent.click(button(/launch app/i)!);
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/devices/${UDID}/apps/com.farm.ios/launch`));
    fireEvent.click(button('Close app')!);
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/devices/${UDID}/apps/com.farm.ios/stop`));
  });

  it('on an iPhone: shows an open pop-up and answers it with the button the tester picks', async () => {
    devices = [iphone];
    alert = { text: 'Allow “Farm” to use your location?', buttons: ['Allow Once', 'Don’t Allow'] };
    useApp.setState({ deviceId: UDID });
    render(<DeviceMirror project={project} />);
    expect(await screen.findByText('Allow “Farm” to use your location?')).toBeTruthy();
    fireEvent.click(button('Don’t Allow')!);
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/devices/${UDID}/alert`, { accept: true, button: 'Don’t Allow' }));
  });

  it('on Android: keeps Back, Recent apps and recording, never asks for pop-ups, and launches the package', async () => {
    devices = [pixel];
    useApp.setState({ deviceId: pixel.id });
    render(<DeviceMirror project={project} />);
    expect(button('Back')).toBeTruthy();
    expect(button('Recent apps')).toBeTruthy();
    expect(button('Record')).toBeTruthy();
    expect(button('Lock')).toBeNull();
    fireEvent.click(button(/launch app/i)!);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/devices/emulator-5554/apps/com.farm.app/launch'));
    expect(get.mock.calls.some(([p]) => p.endsWith('/alert'))).toBe(false);
  });
});
