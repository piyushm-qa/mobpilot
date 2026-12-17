// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { LOCK_MESSAGE, SIGNED_OUT_MESSAGE, type AccessAccount, type AccessState } from '@mobpilot/shared';
import type { AccessView, FormResult } from '../../../preload';
import { AccessScreen } from './AccessScreen';
import { initials, useAccess, viewOpen } from '../../lib/access';

const account: AccessAccount = { userId: 'u1', sessionId: 's1', email: 'asha@office.test', name: 'Asha Rao' };
const SERVER = 'http://192.168.1.20:8790';
const view = (state: AccessState, extra: Partial<AccessView> = {}): AccessView => ({ state, server: SERVER, memoryOnly: false, ...extra });

const ok: FormResult = { ok: true };
/** The main process, as the window sees it through the bridge. Made again for each test. */
let bridge: {
  get: ReturnType<typeof vi.fn>; signIn: ReturnType<typeof vi.fn>; forgotPassword: ReturnType<typeof vi.fn>;
  changePassword: ReturnType<typeof vi.fn>; signOut: ReturnType<typeof vi.fn>; setServer: ReturnType<typeof vi.fn>;
  check: ReturnType<typeof vi.fn>; onChange: ReturnType<typeof vi.fn>;
};
let push: ((v: AccessView) => void) | undefined;

beforeEach(() => {
  push = undefined;
  bridge = {
    get: vi.fn(async () => null),
    signIn: vi.fn(async () => ok),
    forgotPassword: vi.fn(async () => ok),
    changePassword: vi.fn(async () => ok),
    signOut: vi.fn(async () => undefined),
    setServer: vi.fn(async () => ok),
    check: vi.fn(async () => null),
    onChange: vi.fn((fn: (v: AccessView) => void) => { push = fn; return () => { push = undefined; }; }),
  };
  (window as unknown as { mobpilot: unknown }).mobpilot = { signIn: true, access: bridge };
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { mobpilot?: unknown }).mobpilot;
});

const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

describe('Sign in', () => {
  it('checks the fields in the window and sends nothing while one is wrong', async () => {
    render(<AccessScreen view={view({ kind: 'signed_out' })} />);
    press(/^sign in$/i);
    expect(await screen.findByText('Email is required')).toBeTruthy();
    expect(screen.getByText('Password is required')).toBeTruthy();
    type(/^email/i, 'not an email');
    press(/^sign in$/i);
    expect(await screen.findByText('Enter a valid email address')).toBeTruthy();
    expect(bridge.signIn).not.toHaveBeenCalled();
  });

  it('sends the trimmed email and the password as typed, and shows a refusal on its field', async () => {
    bridge.signIn.mockResolvedValueOnce({ ok: false, field: 'password', message: 'Email or password is wrong' });
    render(<AccessScreen view={view({ kind: 'signed_out' })} />);
    type(/^email/i, '  asha@office.test ');
    type(/^password/i, ' with spaces ');
    press(/^sign in$/i);
    await waitFor(() => expect(bridge.signIn).toHaveBeenCalledWith('asha@office.test', ' with spaces '));
    const field = screen.getByLabelText(/^password/i);
    await waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
    expect(screen.getByText('Email or password is wrong')).toBeTruthy();
    // The button works again for the next try.
    expect((screen.getByRole('button', { name: /^sign in$/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows an answer with no field under the form', async () => {
    bridge.signIn.mockResolvedValueOnce({ ok: false, message: "Can't reach the office server" });
    render(<AccessScreen view={view({ kind: 'signed_out' })} />);
    type(/^email/i, 'asha@office.test');
    type(/^password/i, 'pw');
    press(/^sign in$/i);
    expect(await screen.findByText("Can't reach the office server")).toBeTruthy();
  });

  it('says why the person was signed out', () => {
    render(<AccessScreen view={view({ kind: 'signed_out', reason: 'suspended' })} />);
    expect(screen.getByText(SIGNED_OUT_MESSAGE.suspended)).toBeTruthy();
  });

  it('says the sign-in is not kept on a computer without a keyring', () => {
    render(<AccessScreen view={view({ kind: 'signed_out' }, { memoryOnly: true })} />);
    expect(screen.getByText(/sign in each time you open MobPilot/i)).toBeTruthy();
  });

  it('asks for the email before sending a reset link, and never says whether the account exists', async () => {
    render(<AccessScreen view={view({ kind: 'signed_out' })} />);
    press(/forgot your password/i);
    expect(await screen.findByText(/enter your email above/i)).toBeTruthy();
    expect(bridge.forgotPassword).not.toHaveBeenCalled();
    type(/^email/i, ' asha@office.test ');
    press(/forgot your password/i);
    await waitFor(() => expect(bridge.forgotPassword).toHaveBeenCalledWith('asha@office.test'));
    expect(await screen.findByText(/If asha@office\.test has an account/)).toBeTruthy();
  });
});

describe('The server address', () => {
  it('asks for it first when none is set, and shows what the main process refused', async () => {
    bridge.setServer.mockResolvedValueOnce({ ok: false, message: 'Use https, or http only on the office network' });
    render(<AccessScreen view={view({ kind: 'signed_out' }, { server: '' })} />);
    expect(screen.queryByRole('button', { name: /^sign in$/i })).toBeNull();
    type(/^server address/i, 'http://example.com');
    press(/continue/i);
    await waitFor(() => expect(bridge.setServer).toHaveBeenCalledWith('http://example.com'));
    expect(await screen.findByText('Use https, or http only on the office network')).toBeTruthy();
  });

  it('can be changed from the sign-in screen, starting from the current address', async () => {
    render(<AccessScreen view={view({ kind: 'signed_out' })} />);
    expect(screen.getByText(SERVER)).toBeTruthy();
    press(/^change$/i);
    const input = (await screen.findByLabelText(/^server address/i)) as HTMLInputElement;
    expect(input.value).toBe(SERVER);
    type(/^server address/i, 'http://192.168.1.44:8790');
    press(/^save$/i);
    await waitFor(() => expect(bridge.setServer).toHaveBeenCalledWith('http://192.168.1.44:8790'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('Choose your own password', () => {
  const fill = (current: string, next: string, repeat: string) => {
    type(/^temporary password/i, current);
    type(/^new password/i, next);
    type(/^repeat the new password/i, repeat);
    press(/save and open mobpilot/i);
  };

  it('refuses a short, repeated or mismatched password before asking the server', async () => {
    render(<AccessScreen view={view({ kind: 'choose_password', account })} />);
    expect(screen.getByText(account.email)).toBeTruthy();
    fill('Temp-pass-1234', 'short', 'short');
    expect(await screen.findByText('Use at least 8 characters')).toBeTruthy();
    fill('Temp-pass-1234', 'Temp-pass-1234', 'Temp-pass-1234');
    expect(await screen.findByText('Choose a password different from the current one')).toBeTruthy();
    fill('Temp-pass-1234', 'blue river morning', 'blue river evening');
    expect(await screen.findByText('The two passwords are not the same')).toBeTruthy();
    expect(bridge.changePassword).not.toHaveBeenCalled();
  });

  it('sends the temporary and the new password, and shows a wrong temporary one on its field', async () => {
    bridge.changePassword.mockResolvedValueOnce({ ok: false, field: 'current', message: 'The current password is wrong' });
    render(<AccessScreen view={view({ kind: 'choose_password', account })} />);
    fill('Temp-pass-1234', 'blue river morning', 'blue river morning');
    await waitFor(() => expect(bridge.changePassword).toHaveBeenCalledWith('Temp-pass-1234', 'blue river morning'));
    expect(await screen.findByText('The current password is wrong')).toBeTruthy();
    expect(screen.getByLabelText(/^temporary password/i).getAttribute('aria-invalid')).toBe('true');
  });

  it('gives password managers the account name', () => {
    const { container } = render(<AccessScreen view={view({ kind: 'choose_password', account })} />);
    const username = container.querySelector('input[autocomplete="username"]') as HTMLInputElement;
    expect(username.value).toBe(account.email);
  });

  it('can sign out instead', () => {
    render(<AccessScreen view={view({ kind: 'choose_password', account })} />);
    press(/sign out/i);
    expect(bridge.signOut).toHaveBeenCalledOnce();
  });
});

describe('Locked', () => {
  it('explains the lock, and says so when trying again still finds no server', async () => {
    bridge.check.mockResolvedValueOnce(view({ kind: 'locked', reason: 'offline_too_long', account }));
    render(<AccessScreen view={view({ kind: 'locked', reason: 'offline_too_long', account })} />);
    expect(screen.getByText(LOCK_MESSAGE.offline_too_long)).toBeTruthy();
    press(/try again/i);
    await waitFor(() => expect(bridge.check).toHaveBeenCalledOnce());
    expect(await screen.findByText(`Still can't reach the office server at ${SERVER}`)).toBeTruthy();
  });

  it('names the moved clock', () => {
    render(<AccessScreen view={view({ kind: 'locked', reason: 'clock', account })} />);
    expect(screen.getByText(LOCK_MESSAGE.clock)).toBeTruthy();
  });
});

describe('useAccess', () => {
  it('is open in a build without sign-in, and never asks the bridge', () => {
    (window as unknown as { mobpilot: unknown }).mobpilot = { signIn: false, access: bridge };
    const { result } = renderHook(() => useAccess());
    expect(viewOpen(result.current)).toBe(true);
    expect(bridge.get).not.toHaveBeenCalled();
  });

  it('starts closed with sign-in, then follows what the main process pushes', async () => {
    bridge.get.mockResolvedValueOnce(view({ kind: 'signed_out' }));
    const { result, unmount } = renderHook(() => useAccess());
    expect(result.current.state.kind).toBe('starting');
    expect(viewOpen(result.current)).toBe(false);
    await waitFor(() => expect(result.current.state.kind).toBe('signed_out'));
    act(() => push?.(view({ kind: 'signed_in', account, online: true, offlineUntil: 0 })));
    expect(viewOpen(result.current)).toBe(true);
    unmount();
    expect(push).toBeUndefined();
  });

  it('keeps the app open while running work finishes after the offline time ran out', () => {
    expect(viewOpen(view({ kind: 'locked', reason: 'offline_too_long', account }, { graceUntil: 1 }))).toBe(true);
    expect(viewOpen(view({ kind: 'locked', reason: 'offline_too_long', account }))).toBe(false);
  });
});

describe('initials', () => {
  it('takes the first and last name, or the email when there is no name', () => {
    expect(initials('Asha Rao', 'a@b.c')).toBe('AR');
    expect(initials('  Asha  Devi Rao ', 'a@b.c')).toBe('AR');
    expect(initials('Asha', 'a@b.c')).toBe('AS');
    expect(initials('', 'piyush@office.test')).toBe('PI');
  });
});
