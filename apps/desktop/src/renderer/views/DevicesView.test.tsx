// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { DevicesView } from './DevicesView';
import { useDevicesStore } from '../store/devices';

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  useDevicesStore.setState({
    devices: [], emulators: [], loading: false, screenshot: null,
  });
  window.mobpilot = {
    listDevices: vi.fn().mockResolvedValue([
      { id: 'emulator-5554', name: 'Pixel 7', platform: 'android',
        state: 'device', isEmulator: true },
    ]),
    listEmulators: vi.fn().mockResolvedValue([{ name: 'Pixel_7_API_34' }]),
    getDevice: vi.fn(),
    screenshot: vi.fn(),
    startBridge: vi.fn(),
    stopBridge: vi.fn(),
    startEmulator: vi.fn(),
  };
});

describe('DevicesView', () => {
  it('lists devices returned by the engine after refresh', async () => {
    render(<DevicesView />);
    await waitFor(() => {
      expect(screen.getByText('Pixel 7')).toBeDefined();
    });
    expect(window.mobpilot.listDevices).toHaveBeenCalled();
  });

  it('shows available emulators', async () => {
    render(<DevicesView />);
    await waitFor(() => {
      expect(screen.getByText('Pixel_7_API_34')).toBeDefined();
    });
  });
});
