// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Handoff } from '@mobpilot/shared';

vi.mock('../../lib/api', () => ({ post: vi.fn() }));
vi.mock('../../lib/data', () => ({ keys: {}, useAgentDetails: () => ({}) }));
const { HandoffList } = await import('./AgentDetails');

afterEach(cleanup);

const handoff = (i: number, note?: string): Handoff => ({
  id: `h${i}`, teamId: 't1', fromSession: 's1', fromSurface: 'admin', toSurface: 'web', title: `Check number ${i}`,
  check: 'Look at it', status: 'passed', note, createdAt: new Date(Date.UTC(2026, 11, 15, 8, i)).toISOString(),
});
const names = (key: string): string => (key === 'admin' ? 'Admin panel' : 'Web app');

describe('HandoffList', () => {
  it('should show the newest six hand-offs until asked for all of them', () => {
    render(<HandoffList list={Array.from({ length: 8 }, (_, i) => handoff(i + 1))} surfaceName={names} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    // Newest first: the last two sent are on top, the first two wait behind "Show all".
    expect(screen.getAllByRole('listitem')[0]!.textContent).toContain('Check number 8');
    expect(screen.queryByText('Check number 2')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show all 8 hand-offs' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Show the newest 6' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
  });

  it('should offer no "Show all" when every hand-off is already shown', () => {
    render(<HandoffList list={[handoff(1), handoff(2)]} surfaceName={names} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('should shorten a long note to its first lines, and open it on request', () => {
    const long = 'The vendor was suspended and signed out. '.repeat(10);
    render(<HandoffList list={[handoff(1, long), handoff(2, 'Short note')]} surfaceName={names} />);
    // The whole note stays in the page (for search and screen readers); only its height is cut.
    const note = screen.getByText(long.trim(), { normalizer: (t) => t.trim() });
    expect(note.className).toContain('line-clamp-3');
    expect(screen.getAllByRole('button', { name: 'Show more' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(note.className).not.toContain('line-clamp-3');
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Short note').className).not.toContain('line-clamp-3');
  });

  it('should say the status in words', () => {
    render(<HandoffList list={[{ ...handoff(1), status: 'blocked' }]} surfaceName={names} />);
    expect(screen.getByText('Blocked')).toBeTruthy();
    expect(screen.getByRole('listitem').textContent).toContain('Admin panelWeb app');
  });
});
