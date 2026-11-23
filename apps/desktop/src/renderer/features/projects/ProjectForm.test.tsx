// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Project } from '@mobpilot/shared';

const put = vi.fn(async (_p: string, b: unknown) => ({ ...(b as object), id: 'prj_1' }));
const post = vi.fn(async (_p: string, b: unknown) => ({ ...(b as object), id: 'prj_2' }));
vi.mock('../../lib/api', () => ({ put: (p: string, b: unknown) => put(p, b), post: (p: string, b: unknown) => post(p, b), get: vi.fn() }));
vi.mock('./AppPicker', () => ({ AppPicker: ({ value }: { value: string }) => <div>{value}</div> }));

const { ProjectForm, urlListError } = await import('./ProjectForm');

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
