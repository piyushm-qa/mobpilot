import { describe, expect, it } from 'vitest';
import { approvedMatch, sameCase, titleSimilarity } from './index';

describe('sameCase', () => {
  const saved = [
    { code: 'TC_LOGIN_001', module: 'LOGIN', title: 'Verify login is rejected for an unregistered email' },
    { code: 'TC_LOGIN_002', module: 'LOGIN', title: 'Login with a valid email and password' },
    { code: 'TC_ORDER_001', module: 'ORDER', title: 'Quantity 0 is rejected', role: 'Buyer' },
  ];
  const find = (c: { module: string; title: string; role?: string }) => sameCase(c, saved)?.code;

  it('finds the same title however it is worded', () => {
    expect(find({ module: 'LOGIN', title: 'Check that login is rejected for unregistered emails' })).toBe('TC_LOGIN_001');
    expect(find({ module: 'LOGIN', title: 'Verify user can login with valid email and password' })).toBe('TC_LOGIN_002');
  });

  it('keeps cases that only look alike', () => {
    expect(find({ module: 'LOGIN', title: 'Login with an invalid email and password' })).toBeUndefined();
    expect(find({ module: 'LOGIN', title: 'Login without a valid email and password' })).toBeUndefined();
    expect(find({ module: 'ORDER', title: 'Quantity 1001 is rejected' })).toBeUndefined();
    // Another module or another role is other coverage.
    expect(find({ module: 'WLOGIN', title: 'Login with a valid email and password' })).toBeUndefined();
    expect(find({ module: 'ORDER', title: 'Quantity 0 is rejected', role: 'Seller' })).toBeUndefined();
  });
});

describe('approvedMatch', () => {
  const approved = [
    { module: 'LOGIN', title: 'Login is rejected for an unregistered email' },
    { module: 'LOGIN', title: 'Login is rejected for a wrong password' },
    { module: 'CART', title: 'Total updates when an item is removed' },
  ];
  it('accepts a reworded title', () => {
    expect(approvedMatch({ module: 'LOGIN', title: 'Verify that the login form rejects an unregistered email address' }, approved)).toBe(approved[0]);
    expect(approvedMatch({ module: 'CART', title: 'Verify the cart total updates after removing an item' }, approved)).toBe(approved[2]);
    expect(approvedMatch({ module: 'LOGIN', title: 'Login is rejected for a wrong password' }, approved)).toBe(approved[1]);
  });
  it('refuses a case nobody approved', () => {
    expect(approvedMatch({ module: 'LOGIN', title: 'Placeholder of the phone field is spelled correctly' }, approved)).toBeUndefined();
    expect(approvedMatch({ module: 'CART', title: 'Coupon lowers the price' }, approved)).toBeUndefined();
  });
});

describe('titleSimilarity', () => {
  it('ignores the words every title uses', () => {
    expect(titleSimilarity('Verify that the user can log out', 'Log out works correctly')).toBe(1);
    expect(titleSimilarity('', '')).toBe(0);
  });
});
