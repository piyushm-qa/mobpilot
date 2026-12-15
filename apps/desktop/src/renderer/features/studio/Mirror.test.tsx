// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Device, Project } from '@mobpilot/shared';

const UDID = '00008110-001A2C3E0E12801E';
let alert: { text: string; buttons: string[] } | null = null;
const post = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({}));
let web: Record<string, unknown> = {};
const get = vi.fn(async (path: string): Promise<unknown> => (path.endsWith('/alert') ? { alert } : path.startsWith('/web/') ? web : {}));
vi.mock('../../lib/api', () => ({ post: (...a: unknown[]) => post(...a), get: (p: string) => get(p), del: vi.fn() }));
let devices: Device[] = [];
vi.mock('../../lib/data', () => ({ useDevices: () => ({ data: devices, refetch: vi.fn() }) }));
vi.mock('./useFrames', () => ({ useFrames: () => ({ src: 'data:image/png;base64,iVBORw0KGgo=', fps: 2, error: null }) }));
vi.mock('./ActionOverlay', () => ({ ActionOverlay: () => null }));
vi.mock('./RecordButton', () => ({ RecordButton: () => <button type="button">Record</button> }));

const { DeviceMirror, WebMirror, fitScreen } = await import('./Mirror');
const { useApp } = await import('../../store/app');
const { useStudio } = await import('./state');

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
    render(<DeviceMirror project={project} platform="ios" />);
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
    render(<DeviceMirror project={project} platform="ios" />);
    expect(await screen.findByText('Allow “Farm” to use your location?')).toBeTruthy();
    fireEvent.click(button('Don’t Allow')!);
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/devices/${UDID}/alert`, { accept: true, button: 'Don’t Allow' }));
  });

  it('on Android: keeps Back, Recent apps and recording, never asks for pop-ups, and launches the package', async () => {
    devices = [pixel];
    useApp.setState({ deviceId: pixel.id });
    render(<DeviceMirror project={project} platform="android" />);
    expect(button('Back')).toBeTruthy();
    expect(button('Recent apps')).toBeTruthy();
    expect(button('Record')).toBeTruthy();
    expect(button('Lock')).toBeNull();
    fireEvent.click(button(/launch app/i)!);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/devices/emulator-5554/apps/com.farm.app/launch'));
    expect(get.mock.calls.some(([p]) => p.endsWith('/alert'))).toBe(false);
  });

  it('lists only the phones of its own platform, and needs no list for a single phone', () => {
    devices = [pixel, iphone];
    useApp.setState({ deviceId: UDID });
    render(<DeviceMirror project={project} platform="ios" />);
    expect(screen.queryByRole('combobox')).toBeNull();
    const name = screen.getByText('QA iPhone');
    expect(name.getAttribute('title')).toBe(UDID);
    expect(screen.queryByText(/Pixel/)).toBeNull();
  });

  it('with two phones of its platform, offers a list of only those', () => {
    const iphone2: Device = { id: '00008120-000A1B2C3D4E5F60', name: 'QA iPhone 15', platform: 'ios', state: 'device', isEmulator: false };
    devices = [pixel, iphone, iphone2];
    useApp.setState({ deviceId: UDID });
    render(<DeviceMirror project={project} platform="ios" />);
    const list = screen.getByRole('combobox', { name: 'iPhone' }) as HTMLSelectElement;
    expect(Array.from(list.options, (o) => o.value)).toEqual([UDID, iphone2.id]);
    fireEvent.change(list, { target: { value: iphone2.id } });
    expect(useApp.getState().deviceId).toBe(iphone2.id);
  });

  it('says which phone is missing when its platform has none connected, and never picks a phone of the other platform', async () => {
    devices = [pixel];
    useApp.setState({ deviceId: null });
    render(<DeviceMirror project={project} platform="ios" />);
    expect(await screen.findByText('No iPhone connected')).toBeTruthy();
    expect(screen.getByText(/tap Trust/)).toBeTruthy();
    expect(useApp.getState().deviceId).toBeNull();
    cleanup();
    devices = [iphone];
    render(<DeviceMirror project={project} platform="android" />);
    expect(await screen.findByText('No Android phone connected')).toBeTruthy();
  });

  it('on Android: a phone turned to landscape fits the column instead of spilling over the panels', async () => {
    devices = [pixel];
    useApp.setState({ deviceId: pixel.id });
    const { container } = render(<DeviceMirror project={project} platform="android" />);
    const shot = screen.getByAltText('Device screen') as HTMLImageElement;
    // A Pixel turned on its side: 2400 × 1080. jsdom has no layout, so the frame uses its 340 × 600 default space.
    Object.defineProperty(shot, 'naturalWidth', { value: 2400 });
    Object.defineProperty(shot, 'naturalHeight', { value: 1080 });
    fireEvent.load(shot);
    const frame = await waitFor(() => {
      const f = container.querySelector<HTMLElement>('[data-android-frame="landscape"]');
      expect(f).toBeTruthy();
      return f!;
    });
    const width = parseFloat(frame.style.width);
    const height = parseFloat(frame.style.height);
    expect(width).toBeLessThanOrEqual(340);
    expect(height).toBeLessThan(width);
    // The screen keeps the phone's proportions (within a pixel of rounding).
    expect(Math.abs((width - 10) / (height - 10) - 2400 / 1080)).toBeLessThan(0.05);
  });
});

describe('Studio browser', () => {
  it('starts on the portal used last when none is picked, and has no list of project URLs (they are tabs)', async () => {
    web = { running: true, url: 'https://admin.farm.example.com/orders', title: 'Orders', viewport: { width: 1280, height: 800 }, activeTab: 'admin-panel' };
    useStudio.setState({ webTab: undefined });
    const farm = { ...project, startUrl: 'https://app.farm.example.com', webUrls: [{ kind: 'web' as const, url: 'https://app.farm.example.com' }, { kind: 'admin' as const, url: 'https://admin.farm.example.com' }] };
    render(<WebMirror project={farm} />);
    await waitFor(() => expect(useStudio.getState().webTab).toBe('admin-panel'));
    expect((screen.getByRole('textbox', { name: 'Address' }) as HTMLInputElement).value).toBe('https://admin.farm.example.com/orders');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText('Open…')).toBeNull();
  });

  it("shows the portal picked in the Studio from that portal's own browser, and acts on it", async () => {
    web = { running: true, url: 'https://app.farm.example.com/', title: 'App', viewport: { width: 1280, height: 800 }, activeTab: 'admin-panel' };
    useStudio.setState({ webTab: 'web-app' });
    const farm = { ...project, startUrl: 'https://app.farm.example.com', webUrls: [{ kind: 'web' as const, url: 'https://app.farm.example.com' }, { kind: 'admin' as const, url: 'https://admin.farm.example.com' }] };
    render(<WebMirror project={farm} />);
    await waitFor(() => expect(get).toHaveBeenCalledWith('/web/prj_1?tab=web-app'));
    // Another portal used meanwhile does not take the view away.
    expect(useStudio.getState().webTab).toBe('web-app');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/web/prj_1/nav/back?tab=web-app', {}));
  });
});

describe('fitScreen', () => {
  it('fits an upright phone by height and a landscape phone by width, keeping its proportions', () => {
    expect(fitScreen({ w: 1080, h: 2400 }, { w: 400, h: 600 })).toEqual({ w: 270, h: 600 });
    expect(fitScreen({ w: 2400, h: 1080 }, { w: 400, h: 600 })).toEqual({ w: 400, h: 180 });
    expect(fitScreen({ w: 2400, h: 1080 }, { w: 2000, h: 300 })).toEqual({ w: 666, h: 300 });
  });

  it('never grows past the box, and draws nothing for an empty screenshot or box', () => {
    expect(fitScreen({ w: 0, h: 0 }, { w: 400, h: 600 })).toEqual({ w: 0, h: 0 });
    expect(fitScreen({ w: 1080, h: 2400 }, { w: -10, h: 600 })).toEqual({ w: 0, h: 0 });
  });
});
