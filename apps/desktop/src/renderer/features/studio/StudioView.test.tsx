// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Device, Project } from '@mobpilot/shared';

const post = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({}));
vi.mock('../../lib/api', () => ({ post: (...a: unknown[]) => post(...a), get: vi.fn(async () => ({})), del: vi.fn() }));
let devices: Device[] = [];
vi.mock('../../lib/data', () => ({ useSettings: () => ({ data: {} }), useDevices: () => ({ data: devices, refetch: vi.fn() }) }));
// The mirrors have their own tests: here they only say what they would show.
vi.mock('./Mirror', () => ({
  DeviceMirror: ({ platform }: { platform: string }) => <div data-testid="mirror">{`phone ${platform}`}</div>,
  WebMirror: () => <div data-testid="mirror">browser</div>,
}));
vi.mock('./AgentPanel', () => ({ AgentPanel: () => null }));
vi.mock('./Inspector', () => ({ Inspector: () => null }));
vi.mock('./LogsPanel', () => ({ LogsPanel: () => null }));

const { StudioView, phoneTabs } = await import('./StudioView');
const { useApp } = await import('../../store/app');
const { useStudio } = await import('./state');

const base = {
  id: 'prj_1', name: 'Farm', platform: 'android', env: 'Dev', module: 'GEN', description: '', agentInstructions: '', createdAt: '', updatedAt: '',
} as Project;
const phone = (id: string, name: string, platform: Device['platform']): Device => ({ id, name, platform, state: 'device', isEmulator: false });
const pixel = phone('emulator-5554', 'Pixel 8', 'android');
const iphone = phone('00008110-001A2C3E0E12801E', 'QA iPhone', 'ios');
const iphone2 = phone('00008120-000A1B2C3D4E5F60', 'QA iPhone 15', 'ios');

// The right-hand panel has its own tabs; these are the mirror's.
const PANEL_TABS = new Set(['Agent', 'Inspector', 'Device logs', 'Console']);
const surfaceTabs = (): string[] => screen.getAllByRole('tab').map((t) => t.textContent ?? '').filter((n) => !PANEL_TABS.has(n));
const tab = (name: string): HTMLElement => screen.getByRole('tab', { name });
const mirror = (): string => screen.getByTestId('mirror').textContent ?? '';

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ deviceId: null });
  useStudio.setState({ surface: 'app', phone: 'android', webTab: undefined });
});
afterEach(() => { cleanup(); post.mockClear(); devices = []; });

describe('Studio phone tabs', () => {
  it('an Android phone and an iPhone give an Android tab and an iOS tab, each showing only its own phones', async () => {
    devices = [pixel, iphone];
    useApp.setState({ deviceId: pixel.id });
    render(<StudioView project={{ ...base, appPackage: 'com.farm.app', iosBundleId: 'com.farm.ios' }} />);
    expect(surfaceTabs()).toEqual(['Android', 'iOS']);
    expect(tab('Android').getAttribute('aria-selected')).toBe('true');
    expect(mirror()).toBe('phone android');

    fireEvent.click(tab('iOS'));
    expect(mirror()).toBe('phone ios');
    expect(useApp.getState().deviceId).toBe(iphone.id);
    expect(tab('iOS').getAttribute('aria-selected')).toBe('true');

    // Back on Android, the Android phone in use before is picked again.
    fireEvent.click(tab('Android'));
    expect(useApp.getState().deviceId).toBe(pixel.id);
    expect(mirror()).toBe('phone android');
  });

  it('opens a platform on the phone used last on it, when it is still connected', () => {
    devices = [pixel, iphone, iphone2];
    localStorage.setItem('mobpilot.deviceId.ios', iphone2.id);
    useApp.setState({ deviceId: pixel.id });
    render(<StudioView project={{ ...base, appPackage: 'com.farm.app', iosBundleId: 'com.farm.ios' }} />);
    fireEvent.click(tab('iOS'));
    expect(useApp.getState().deviceId).toBe(iphone2.id);
  });

  it('follows a phone picked somewhere else, such as the Devices page', async () => {
    devices = [pixel, iphone];
    useApp.setState({ deviceId: pixel.id });
    render(<StudioView project={{ ...base, appPackage: 'com.farm.app' }} />);
    act(() => useApp.getState().setDevice(iphone.id));
    expect(tab('iOS').getAttribute('aria-selected')).toBe('true');
    expect(mirror()).toBe('phone ios');
    await waitFor(() => expect(useStudio.getState().phone).toBe('ios'));
  });

  it('shows a platform when the project has its app or one of its phones is connected, and both when neither says', () => {
    expect(phoneTabs({ platform: 'android', appPackage: 'com.farm.app' }, [pixel])).toEqual(['android']);
    expect(phoneTabs({ platform: 'android', appPackage: 'com.farm.app' }, [pixel, iphone])).toEqual(['android', 'ios']);
    expect(phoneTabs({ platform: 'android', iosBundleId: 'com.farm.ios' }, [])).toEqual(['ios']);
    expect(phoneTabs({ platform: 'android' }, [])).toEqual(['android', 'ios']);
    expect(phoneTabs({ platform: 'android' }, [{ ...iphone, state: 'offline' }])).toEqual(['android', 'ios']);
    expect(phoneTabs({ platform: 'web' }, [pixel])).toEqual([]);
  });

  it('an iOS-only project with no phone connected opens on its iOS tab', async () => {
    render(<StudioView project={{ ...base, iosBundleId: 'com.farm.ios' }} />);
    expect(surfaceTabs()).toEqual(['iOS']);
    await waitFor(() => expect(mirror()).toBe('phone ios'));
    expect(tab('iOS').getAttribute('aria-selected')).toBe('true');
  });
});

describe('Studio web tabs', () => {
  const withWeb = {
    ...base, appPackage: 'com.farm.app', startUrl: 'https://app.farm.example.com',
    webUrls: [
      { kind: 'web' as const, url: 'https://app.farm.example.com' },
      { kind: 'admin' as const, url: 'https://admin.farm.example.com' },
      { kind: 'admin' as const, url: 'https://ops.farm.example.com' },
    ],
  };

  it('gives every web URL its own tab, named after it, with the URL on hover', () => {
    devices = [pixel];
    render(<StudioView project={withWeb} />);
    expect(surfaceTabs()).toEqual(['Android', 'Web app', 'Admin panel', 'Admin panel 2']);
    expect(tab('Admin panel 2').getAttribute('title')).toBe('https://ops.farm.example.com');
  });

  it('a web tab shows the browser and switches its tab, so the page and sign-in stay as they were', async () => {
    devices = [pixel];
    render(<StudioView project={withWeb} />);
    fireEvent.click(tab('Admin panel 2'));
    expect(mirror()).toBe('browser');
    expect(tab('Admin panel 2').getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(post).toHaveBeenCalledWith('/web/prj_1/tab', { tab: 'admin-panel-2' }));

    // The agent names a tab by its name or key: the Studio follows.
    act(() => useStudio.getState().setWebTab('Admin panel'));
    expect(tab('Admin panel').getAttribute('aria-selected')).toBe('true');
    act(() => useStudio.getState().setSurface('app'));
    expect(tab('Android').getAttribute('aria-selected')).toBe('true');
    expect(mirror()).toBe('phone android');
  });

  it('a web project needs tabs only for two URLs or more', () => {
    const web = { ...base, platform: 'web' as const, startUrl: 'https://shop.example.com' };
    const { unmount } = render(<StudioView project={web} />);
    expect(surfaceTabs()).toEqual([]);
    expect(mirror()).toBe('browser');
    unmount();
    render(<StudioView project={{ ...web, webUrls: [{ kind: 'web', url: 'https://shop.example.com' }, { kind: 'admin', url: 'https://admin.shop.example.com' }] }} />);
    expect(surfaceTabs()).toEqual(['Web app', 'Admin panel']);
    expect(tab('Web app').getAttribute('aria-selected')).toBe('true');
  });
});
