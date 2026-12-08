// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { DoctorCheck } from '@mobpilot/shared';

const checks: DoctorCheck[] = [
  { id: 'go-ios', label: 'go-ios', group: 'ios', required: false, status: 'ok', detail: 'bundled' },
  { id: 'apple-usb', label: "Apple's USB service", group: 'ios', required: false, status: 'warn', detail: 'Not running: Windows cannot see an iPhone yet' },
  { id: 'wda', label: 'WebDriverAgent', group: 'ios', required: false, status: 'warn', detail: 'Not installed on the iPhone' },
];
vi.mock('../../lib/api', () => ({ post: vi.fn() }));
vi.mock('../../lib/data', () => ({ keys: { doctor: 'doctor' }, useDoctor: () => ({ data: checks, refetch: vi.fn() }) }));
const { DoctorList } = await import('./DoctorList');

afterEach(cleanup);

describe('DoctorList optional label', () => {
  it('marks iPhone checks optional where they are optional for MobPilot as a whole', () => {
    render(<DoctorList groups={['ios']} />);
    expect(screen.getAllByText('optional')).toHaveLength(2);
  });

  it('labels none optional on a page that lists only what it needs (Settings → iPhone)', () => {
    render(<DoctorList groups={['ios']} allNeeded />);
    expect(screen.queryByText('optional')).toBeNull();
    expect(screen.getByText('WebDriverAgent')).toBeTruthy();
    expect(screen.getByText('2 items to set up')).toBeTruthy();
  });
});
