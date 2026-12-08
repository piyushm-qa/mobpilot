// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Project } from '@mobpilot/shared';

const put = vi.fn(async (_p: string, b: unknown) => ({ ...(b as object), id: 'prj_1' }));
const post = vi.fn(async (_p: string, b: unknown) => ({ ...(b as object), id: 'prj_2' }));
vi.mock('../../lib/api', () => ({ put: (p: string, b: unknown) => put(p, b), post: (p: string, b: unknown) => post(p, b), get: vi.fn() }));
vi.mock('./AppPicker', () => ({
  AppPicker: ({ value, label, onChange }: { value: string; label?: string; onChange: (v: string) => void }) => (
    <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const { ProjectForm, mobileAppsOf, urlListError } = await import('./ProjectForm');

const legacy = {
  id: 'prj_1', name: 'Farmmm', platform: 'android', appPackage: 'com.wmt.farmerprosperity.android', env: 'Dev', module: 'GEN',
  description: '', agentInstructions: '', startUrl: 'https://admin.farm.example.com', createdAt: '', updatedAt: '',
} as Project;

afterEach(() => { cleanup(); put.mockClear(); post.mockClear(); });

describe('Project form → web URLs', () => {
  it('shows an older project\'s single URL as the admin panel and saves several URLs', async () => {
    render(<ProjectForm project={legacy} onSaved={() => {}} />);
    expect((screen.getByRole('combobox', { name: 'Type of URL 1' }) as HTMLSelectElement).value).toBe('admin');
    fireEvent.click(screen.getByRole('button', { name: /add another url/i }));
    // A second row defaults to the web version of the app.
    expect((screen.getByRole('combobox', { name: 'Type of URL 2' }) as HTMLSelectElement).value).toBe('web');
    fireEvent.change(screen.getByRole('textbox', { name: 'URL 2' }), { target: { value: 'https://app.farm.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /add another url/i }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Type of URL 3' }), { target: { value: 'other' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of URL 3' }), { target: { value: 'Vendor portal' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'URL 3' }), { target: { value: 'https://vendor.farm.example.com' } });
    expect(screen.getByText('Main')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]![1]).toMatchObject({ webUrls: [
      { kind: 'admin', url: 'https://admin.farm.example.com' },
      { kind: 'web', url: 'https://app.farm.example.com' },
      { kind: 'other', url: 'https://vendor.farm.example.com', label: 'Vendor portal' },
    ] });
    expect(put.mock.calls[0]![1]).not.toHaveProperty('startUrl');
  });

  it('blocks saving an empty, invalid or repeated URL', async () => {
    render(<ProjectForm project={legacy} onSaved={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /add another url/i }));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('URL 2: enter the URL, or remove this row')).toBeTruthy();
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove URL 2' }));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  });

  it('validates the list', () => {
    const row = (url: string, kind: 'web' | 'admin' | 'other' = 'web') => ({ kind, url, label: '' });
    expect(urlListError([], 'web')).toBe('Add the URL of the website under test');
    expect(urlListError([], 'android')).toBe(false);
    expect(urlListError([row('admin.example.com')], 'android')).toMatch(/starting with https/);
    expect(urlListError([row('javascript:alert(1)')], 'android')).toMatch(/starting with https/);
    expect(urlListError([row('https://a.example.com'), row('https://A.example.com/', 'admin')], 'android')).toBe('URL 2: this URL is already in the list');
    expect(urlListError([row('https://a.example.com'), row('http://localhost:3000', 'admin')], 'android')).toBe(false);
  });

  it('keeps every row inside the dialog: wide columns shrink and stack on narrow windows', () => {
    const { container } = render(<ProjectForm project={legacy} onSaved={() => {}} />);
    // grid-cols-[1fr_…] let the app picker's long text push "Launch activity" past the dialog edge.
    const grids = Array.from(container.querySelectorAll('[class*="grid-cols-"]'), (e) => e.className);
    expect(grids.some((c) => c.includes('grid-cols-[1fr'))).toBe(false);
    expect(grids.some((c) => c.includes('sm:grid-cols-[minmax(0,1fr)_200px]') && c.includes('grid-cols-1'))).toBe(true);
    expect(grids.every((c) => c.includes('grid-cols-1'))).toBe(true);
  });
});

describe('Project form → Android, iOS or both', () => {
  const android = () => screen.queryByRole('textbox', { name: 'Android package' });
  const ios = () => screen.queryByRole('textbox', { name: 'iOS bundle ID' });
  const card = (name: RegExp) => screen.getByRole('button', { name });
  const save = (label = /save changes/i) => fireEvent.click(screen.getByRole('button', { name: label }));

  it('offers Android, iOS, both and web when creating a project, and shows only the IDs the choice needs', () => {
    render(<ProjectForm onSaved={() => {}} />);
    expect(card(/^Android app/).getAttribute('aria-pressed')).toBe('true');
    expect(android()).toBeTruthy();
    expect(ios()).toBeNull();
    fireEvent.click(card(/^iOS app/));
    expect(android()).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Launch activity' })).toBeNull();
    expect(ios()).toBeTruthy();
    // The iPhone is set up once for the whole app, not per project.
    expect(screen.getByText(/set up once, in Settings → iPhone, and works for every project/)).toBeTruthy();
    fireEvent.click(card(/^Android and iOS app/));
    expect(android()).toBeTruthy();
    expect(ios()).toBeTruthy();
    expect(card(/^Website/)).toBeTruthy();
  });

  it('requires every ID the choice needs and checks their format', async () => {
    render(<ProjectForm onSaved={() => {}} />);
    fireEvent.change(screen.getByRole('textbox', { name: /project name/i }), { target: { value: 'Shopper' } });
    fireEvent.click(card(/^Android and iOS app/));
    save(/create project/i);
    expect(await screen.findByText('Android package is required')).toBeTruthy();
    expect(screen.getByText('iOS bundle ID is required')).toBeTruthy();
    fireEvent.change(ios()!, { target: { value: 'com farm' } });
    expect(await screen.findByText('Use a bundle ID like com.example.app')).toBeTruthy();
    fireEvent.change(android()!, { target: { value: 'com.shop' } });
    fireEvent.change(ios()!, { target: { value: 'com.shop.ios' } });
    save(/create project/i);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1]).toMatchObject({ platform: 'android', appPackage: 'com.shop', iosBundleId: 'com.shop.ios' });
  });

  it('creates an iOS-only project without asking for an Android package', async () => {
    render(<ProjectForm onSaved={() => {}} />);
    fireEvent.change(screen.getByRole('textbox', { name: /project name/i }), { target: { value: 'Shopper iOS' } });
    fireEvent.click(card(/^iOS app/));
    fireEvent.change(ios()!, { target: { value: 'com.shop.ios' } });
    save(/create project/i);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1]).toMatchObject({ platform: 'android', appPackage: '', appActivity: '', iosBundleId: 'com.shop.ios' });
  });

  it('opens a saved project on the apps it has, and lets it add or drop one', async () => {
    render(<ProjectForm project={legacy} onSaved={() => {}} />);
    expect(card(/^Android app/).getAttribute('aria-pressed')).toBe('true');
    expect(ios()).toBeNull();
    // Mobile stays mobile once saved; the Android, iOS and both choices stay open.
    expect((card(/^Website/) as HTMLButtonElement).disabled).toBe(true);
    expect((card(/^iOS app/) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(card(/^Android and iOS app/));
    fireEvent.change(ios()!, { target: { value: 'com.wmt.farm.ios' } });
    save();
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]![1]).toMatchObject({ appPackage: 'com.wmt.farmerprosperity.android', iosBundleId: 'com.wmt.farm.ios' });
    cleanup();

    render(<ProjectForm project={{ ...legacy, iosBundleId: 'com.wmt.farm.ios' }} onSaved={() => {}} />);
    expect(card(/^Android and iOS app/).getAttribute('aria-pressed')).toBe('true');
    expect((ios() as HTMLInputElement).value).toBe('com.wmt.farm.ios');
    // Dropping Android clears its package and launch activity, instead of leaving them saved but hidden.
    fireEvent.click(card(/^iOS app/));
    save();
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[1]![1]).toMatchObject({ appPackage: '', appActivity: '', iosBundleId: 'com.wmt.farm.ios' });
  });

  it('keeps a saved web project a web project', () => {
    render(<ProjectForm project={{ ...legacy, platform: 'web', appPackage: undefined }} onSaved={() => {}} />);
    expect(card(/^Website/).getAttribute('aria-pressed')).toBe('true');
    for (const name of [/^Android app/, /^iOS app/, /^Android and iOS app/]) expect((card(name) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reads the apps from the saved IDs', () => {
    expect(mobileAppsOf({ appPackage: 'com.shop' })).toBe('android');
    expect(mobileAppsOf({ iosBundleId: 'com.shop.ios' })).toBe('ios');
    expect(mobileAppsOf({ appPackage: 'com.shop', iosBundleId: 'com.shop.ios' })).toBe('both');
    expect(mobileAppsOf({})).toBe('android');
  });
});
