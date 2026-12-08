// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { invalidate, useQuery } from './query';

afterEach(cleanup);

describe('useQuery background refresh', () => {
  it('does not re-render when a refetch brings the same data, and does when it changes', async () => {
    let value = { n: 1 };
    let renders = 0;
    function View() { renders++; const q = useQuery('t/same', async () => ({ ...value })); return <span>{q.data?.n ?? '-'}</span>; }
    const { container } = render(<View />);
    await waitFor(() => expect(container.textContent).toBe('1'));
    const settled = renders;
    await act(async () => { invalidate('t/same'); await new Promise((r) => setTimeout(r, 10)); });
    expect(renders).toBe(settled);
    value = { n: 2 };
    await act(async () => { invalidate('t/same'); await new Promise((r) => setTimeout(r, 10)); });
    expect(container.textContent).toBe('2');
    expect(renders).toBeGreaterThan(settled);
  });
});

describe('useQuery cached copies', () => {
  // A poll far in the future: anything that shows the new value came from the mount or a visibility change.
  const LONG = 60_000;
  function view(key: string, read: () => { n: number }, pollMs?: number) {
    return function View() { const q = useQuery(key, async () => ({ ...read() }), { pollMs }); return <span>{q.data?.n ?? '-'}</span>; };
  }

  it('fetches a polled query again on mount, so a page opened later never shows an old copy as current', async () => {
    let value = { n: 1 };
    const View = view('t/polled', () => value, LONG);
    const first = render(<View />);
    await waitFor(() => expect(first.container.textContent).toBe('1'));
    first.unmount();
    value = { n: 2 }; // e.g. the pass ended while another page was open
    const again = render(<View />);
    await waitFor(() => expect(again.container.textContent).toBe('2'));
  });

  it('keeps using the cached copy of a query that is not polled (server events refresh those)', async () => {
    let value = { n: 1 };
    const View = view('t/plain', () => value);
    const first = render(<View />);
    await waitFor(() => expect(first.container.textContent).toBe('1'));
    first.unmount();
    value = { n: 2 };
    const again = render(<View />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(again.container.textContent).toBe('1');
  });

  it('refreshes a polled query as soon as the window is visible again', async () => {
    let value = { n: 1 };
    const View = view('t/visible', () => value, LONG);
    const { container } = render(<View />);
    await waitFor(() => expect(container.textContent).toBe('1'));
    value = { n: 2 };
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await new Promise((r) => setTimeout(r, 10)); });
    expect(container.textContent).toBe('2');
  });
});
