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
