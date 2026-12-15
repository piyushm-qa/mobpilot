// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../lib/api', () => ({ apiUrl: (p: string) => p }));
vi.mock('../../lib/data', () => ({ useArtifacts: () => ({ data: [
  { id: 'art_1', mime: 'image/png', label: 'Bug: Orders' }, { id: 'art_2', mime: 'image/png', label: 'Bug (highlighted): Orders' },
] }) }));
const { EvidenceStrip, bugRegions } = await import('./Evidence');
afterEach(cleanup);

const box = (x: number, label: string) => ({ x, y: 100, width: 50, height: 20, shape: 'rect' as const, label });

describe('bug evidence', () => {
  it('should show every marked area, and what is wrong with each in the full-screen view', () => {
    const { container } = render(<EvidenceStrip projectId="prj_1" ids={['art_2', 'art_1']} regions={[box(10, '96 px gap'), box(200, 'the others are 16')]} skipAnnotated />);
    const img = screen.getByAltText('Bug screenshot') as HTMLImageElement;
    Object.defineProperty(img, 'naturalWidth', { value: 400 });
    Object.defineProperty(img, 'naturalHeight', { value: 800 });
    fireEvent.load(img);

    expect(container.querySelectorAll('.bug-highlight')).toHaveLength(2);
    expect(screen.queryByText('96 px gap')).toBeNull();

    fireEvent.click(img);
    const big = screen.getAllByAltText('Bug screenshot').at(-1) as HTMLImageElement;
    Object.defineProperty(big, 'naturalWidth', { value: 400 });
    Object.defineProperty(big, 'naturalHeight', { value: 800 });
    fireEvent.load(big);
    expect(screen.getByText('96 px gap')).toBeTruthy();
    expect(screen.getByText('the others are 16')).toBeTruthy();
  });

  it('should read the one area older bugs have', () => {
    expect(bugRegions({ region: box(1, 'a') })).toHaveLength(1);
    expect(bugRegions({ region: box(1, 'a'), regions: [box(1, 'a'), box(2, 'b')] })).toHaveLength(2);
    expect(bugRegions({})).toEqual([]);
  });
});
