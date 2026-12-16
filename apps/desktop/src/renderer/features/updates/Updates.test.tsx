// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { UpdateView } from '@mobpilot/shared';
import { ConfirmHost } from '../../ui';
import { RequiredUpdate, UpdateNotice, UpdateRow, UpdatesSection } from './Updates';
import { runningWork } from '../../lib/updates';

const view = (over: Partial<UpdateView> = {}): UpdateView => ({ current: '4.1.0', status: 'idle', checking: false, ...over });
const offer = { version: '4.1.1', required: false, notes: 'Faster bug reports', size: 150 * 1024 * 1024 };
const ready = (over: Partial<UpdateView> = {}) => view({ status: 'ready', offer, checkedAt: Date.parse('2026-12-16T10:00:00Z'), ...over });

let bridge: Record<string, ReturnType<typeof vi.fn>>;
let running = { agents: 0, runs: 0, recordings: 0 };
beforeEach(() => {
  running = { agents: 0, runs: 0, recordings: 0 };
  bridge = {
    get: vi.fn(async () => null), check: vi.fn(async () => null), install: vi.fn(async () => null), dismiss: vi.fn(async () => undefined),
    activity: vi.fn(async () => running), onChange: vi.fn(() => () => undefined),
  };
  (window as unknown as { mobpilot: unknown }).mobpilot = { signIn: true, updates: bridge, openExternal: vi.fn(async () => undefined) };
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { mobpilot?: unknown }).mobpilot;
});

const tip = (c: React.ReactNode) => <span role="tooltip">{c}</span>;
const press = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

describe('The sidebar row', () => {
  it('shows nothing while up to date', () => {
    const { container } = render(<UpdateRow view={view()} collapsed={false} tip={tip} />);
    expect(container.textContent).toBe('');
  });

  it('shows the download as it goes', () => {
    render(<UpdateRow view={view({ status: 'downloading', offer, progress: { received: offer.size / 4, total: offer.size } })} collapsed={false} tip={tip} />);
    expect(screen.getByText('Getting version 4.1.1')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25');
  });

  it('installs at once when nothing is running', async () => {
    render(<><UpdateRow view={ready()} collapsed={false} tip={tip} /><ConfirmHost /></>);
    expect(screen.getByText('Version 4.1.1 is ready')).toBeTruthy();
    press(/install and restart/i);
    await waitFor(() => expect(bridge['install']).toHaveBeenCalledOnce());
  });

  it('asks first when installing would stop running work, and Cancel keeps it', async () => {
    running = { agents: 2, runs: 1, recordings: 0 };
    render(<><UpdateRow view={ready()} collapsed={false} tip={tip} /><ConfirmHost /></>);
    press(/install and restart/i);
    expect(await screen.findByText(/2 agents and 1 test run are running/)).toBeTruthy();
    press(/^cancel$/i);
    await waitFor(() => expect(screen.queryByText(/are running/)).toBeNull());
    expect(bridge['install']).not.toHaveBeenCalled();
  });

  it('names the update in the collapsed rail', () => {
    render(<UpdateRow view={ready()} collapsed tip={tip} />);
    expect(screen.getByRole('button', { name: 'Version 4.1.1 is ready. Install and restart' })).toBeTruthy();
  });
});

describe('Installing by hand', () => {
  it('gives the terminal command with Copy on Ubuntu', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const command = "sudo apt install '/home/a/.config/MobPilot/updates/4.1.1/MobPilot-4.1.1-amd64.deb'";
    render(<UpdateNotice view={ready({ manual: { command }, problem: 'The password prompt was closed. Try again, or install it from a terminal.' })} />);
    expect(screen.getByText(command)).toBeTruthy();
    expect(screen.getByText(/password prompt was closed/)).toBeTruthy();
    press(/^copy$/i);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(command));
    expect(await screen.findByRole('button', { name: /copied/i })).toBeTruthy();
  });

  it('opens the download page for a copy that cannot update itself', () => {
    render(<UpdateNotice view={ready({ manual: { download: 'http://192.168.1.20:8790/download' } })} />);
    press(/open the download page/i);
    expect((window.mobpilot as unknown as { openExternal: ReturnType<typeof vi.fn> }).openExternal).toHaveBeenCalledWith('http://192.168.1.20:8790/download');
  });
});

describe('A required update', () => {
  it('says what the admin decided and offers the install', async () => {
    render(<><RequiredUpdate view={ready({ offer: { ...offer, required: true } })} /><ConfirmHost /></>);
    expect(screen.getByText('Update MobPilot to carry on')).toBeTruthy();
    expect(screen.getByText(/made version 4\.1\.1 required/)).toBeTruthy();
    expect(screen.getByText('Faster bug reports')).toBeTruthy();
    press(/install and restart/i);
    await waitFor(() => expect(bridge['install']).toHaveBeenCalledOnce());
  });

  it('offers Try again when the download failed', () => {
    render(<RequiredUpdate view={view({ status: 'failed', offer: { ...offer, required: true }, problem: 'Not enough free disk space for the update: it needs about 350 MB.' })} />);
    expect(screen.getByText(/Not enough free disk space/)).toBeTruthy();
    press(/try again/i);
    expect(bridge['check']).toHaveBeenCalledOnce();
  });
});

describe('Settings → Updates', () => {
  it('shows this version and the last check, and checks on request', () => {
    render(<UpdatesSection view={view({ checkedAt: Date.parse('2026-12-16T10:00:00Z') })} />);
    expect(screen.getByText('4.1.0')).toBeTruthy();
    expect(screen.getByText('Up to date')).toBeTruthy();
    press(/check for updates/i);
    expect(bridge['check']).toHaveBeenCalledOnce();
  });

  it('marks a required update and shows its notes', () => {
    render(<UpdatesSection view={ready({ offer: { ...offer, required: true } })} />);
    expect(screen.getByText('Version 4.1.1 is ready · required')).toBeTruthy();
    expect(screen.getByText('Faster bug reports')).toBeTruthy();
  });
});

describe('runningWork', () => {
  it('lists what runs in plain words', () => {
    expect(runningWork({ agents: 0, runs: 0, recordings: 0 })).toBeNull();
    expect(runningWork({ agents: 1, runs: 0, recordings: 0 })).toBe('1 agent');
    expect(runningWork({ agents: 2, runs: 1, recordings: 1 })).toBe('2 agents, 1 test run and 1 screen recording');
  });
});
