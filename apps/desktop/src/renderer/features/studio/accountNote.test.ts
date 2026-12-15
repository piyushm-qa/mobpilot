import { describe, expect, it } from 'vitest';
import { resetTime } from '@mobpilot/shared';
import { accountNote } from './accountNote';

const NOW = new Date(2026, 11, 14, 9, 0).getTime();
const RESETS = new Date(2026, 11, 14, 15, 10).toISOString();
const AT = resetTime(RESETS, NOW);

describe('accountNote', () => {
  it('should say which account reached which limit, when it resets, and which account carries on', () => {
    expect(accountNote({ from: 'Personal', to: 'Work', why: 'limit', what: '5-hour limit', resetsAt: RESETS }, NOW))
      .toBe(`Personal reached its 5-hour limit (resets ${AT}). Carrying on with Work.`);
    expect(accountNote({ from: 'Personal', to: 'Work', why: 'limit' }, NOW)).toBe('Personal reached its limit. Carrying on with Work.');
  });

  it('should say a key ran out of credit', () => {
    expect(accountNote({ from: 'Team key', to: 'Personal', why: 'limit', what: 'credit balance' }, NOW))
      .toBe('Team key ran out of credit. Carrying on with Personal.');
  });

  it('should say an account is signed out, without a reset time', () => {
    expect(accountNote({ from: 'Work', to: 'Personal', why: 'signed-out', resetsAt: RESETS }, NOW)).toBe('Work is signed out. Carrying on with Personal.');
  });

  it('should not call an account taken off the list by the name the server gives it', () => {
    expect(accountNote({ from: 'A removed account', to: 'Work', why: 'removed' }, NOW)).toBe('Its account was taken off the list. Carrying on with Work.');
    expect(accountNote({ from: 'Old plan', to: 'Work', why: 'removed' }, NOW)).toBe('Old plan was taken off the list. Carrying on with Work.');
  });

  it('should say when the first account is free again when no other account is free now', () => {
    expect(accountNote({ from: 'Work', why: 'limit', what: '5-hour limit', resetsAt: RESETS }, NOW))
      .toBe(`Work reached its 5-hour limit. No other account is free now: the first is used again at ${AT}.`);
    expect(accountNote({ from: 'Work', why: 'signed-out' }, NOW)).toBe('Work is signed out. No other account is free now.');
  });
});
