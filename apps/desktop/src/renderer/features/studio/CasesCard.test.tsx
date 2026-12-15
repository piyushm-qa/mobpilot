// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AgentQuestion, QuestionAnswer } from '@mobpilot/shared';

const post = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({}));
vi.mock('../../lib/api', () => ({ post: (...a: unknown[]) => post(...a) }));

const { CasesCard } = await import('./CasesCard');

const base = { id: 'q_1', sessionId: 'ses_1', options: [], multiSelect: false, allowFreeText: true, createdAt: '' };
const titles: AgentQuestion = {
  ...base, kind: 'cases', header: 'Test cases', question: '3 test cases in 2 modules',
  cases: {
    cases: [
      { id: 'c1', title: 'Verify login with a valid account', module: 'LOGIN', moduleName: 'Sign in', priority: 'Critical', covers: 'SOW 4.2' },
      { id: 'c2', title: 'Verify login works', module: 'LOGIN', moduleName: 'Sign in', like: 'TC_LOGIN_001' },
      { id: 'c3', title: 'Verify a product can be added to the cart', module: 'CART' },
    ],
    leftOut: [{ what: 'Call interruption', why: 'the agent cannot receive a call' }], depth: 'standard',
  },
};
const removal: AgentQuestion = {
  ...base, kind: 'cleanup', header: 'Clean up test cases', question: 'Remove 2 of 40 test cases',
  cleanup: {
    total: 40,
    items: [
      { id: 'r1', code: 'TC_LOGIN_004', title: 'Login works again', module: 'LOGIN', reason: 'Repeats another', into: { code: 'TC_LOGIN_001', title: 'Login works' } },
      { id: 'r2', code: 'TC_LOGIN_005', title: 'Rotate the phone', module: 'LOGIN', reason: 'Cannot be run here' },
      { id: 'r3', code: 'TC_CART_002', title: 'Empty cart', module: 'CART', reason: 'Repeats another', kept: 'an open bug refers to it' },
    ],
  },
};
const box = (name: RegExp | string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;

afterEach(() => { cleanup(); post.mockReset(); post.mockImplementation(async () => ({})); });

describe('Studio → test cases to approve', () => {
  it('ticks every title but the ones that repeat a saved case, and approves what is ticked', async () => {
    render(<CasesCard q={titles} expired={false} />);
    expect(screen.getByText('Sign in')).toBeTruthy();
    expect(screen.getByText('Standard depth')).toBeTruthy();
    expect(screen.getByText('Looks the same as TC_LOGIN_001')).toBeTruthy();
    expect(screen.getByText(/the agent cannot receive a call/)).toBeTruthy();
    expect(box(/Verify login with a valid account/).checked).toBe(true);
    expect(box(/Verify login works/).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Approve 2 titles' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/questions/q_1/answer', { selected: ['Approve'], approved: true, removed: ['c2'] }));
    expect(await screen.findByText('2 titles approved, 1 taken off.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^approve/i })).toBeNull();
  });

  it('ticks a module at once, and never approves an empty list', () => {
    render(<CasesCard q={titles} expired={false} />);
    fireEvent.click(box('All of Sign in'));
    expect(box(/Verify login works/).checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Approve 3 titles' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Untick all' }));
    expect((screen.getByRole('button', { name: 'Approve 0 titles' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends what should change instead', async () => {
    render(<CasesCard q={titles} expired={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Request changes' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'What should change?' }), { target: { value: 'Add the refund flow' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/questions/q_1/answer', { selected: [], approved: false, text: 'Add the refund flow' }));
    expect(await screen.findByText('Changes requested')).toBeTruthy();
  });

  it('an answered list shows its outcome, and the ticks on request', () => {
    const answer: QuestionAnswer = { selected: ['Approve'], approved: true, removed: ['c3'], answeredAt: '' };
    render(<CasesCard q={titles} answer={answer} expired={false} />);
    expect(screen.getByText('2 titles approved, 1 taken off.')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the list' }));
    expect(box(/added to the cart/).checked).toBe(false);
    expect(box(/added to the cart/).disabled).toBe(true);
  });

  it('cannot be answered once the session ended', () => {
    render(<CasesCard q={titles} expired />);
    expect(screen.getByText('Expired')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('Studio → test cases to remove', () => {
  it('removes only what stays ticked; a case an open bug uses cannot be ticked', async () => {
    render(<CasesCard q={removal} expired={false} />);
    expect(screen.getByText('Repeats another · Covered by TC_LOGIN_001: Login works')).toBeTruthy();
    expect(screen.getByText('Stays: an open bug refers to it')).toBeTruthy();
    expect(box(/Empty cart/)).toMatchObject({ checked: false, disabled: true });
    fireEvent.click(box(/Rotate the phone/));
    fireEvent.click(screen.getByRole('button', { name: 'Remove 1 test case' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/questions/q_1/answer', { selected: ['Approve'], approved: true, removed: ['r2'] }));
    expect(await screen.findByText('1 test case removed, 2 kept.')).toBeTruthy();
  });

  it('with nothing ticked, keeps every test case', async () => {
    render(<CasesCard q={removal} expired={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Untick all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep all test cases' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/questions/q_1/answer', { selected: [], approved: false, text: undefined }));
    expect(await screen.findByText('Nothing removed')).toBeTruthy();
  });
});
