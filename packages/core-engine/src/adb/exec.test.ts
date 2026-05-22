import { describe, it, expect } from 'vitest';
import { AdbError } from './exec';

describe('AdbError', () => {
  it('carries the args and exit code', () => {
    const err = new AdbError('device offline', ['-s', 'X', 'shell', 'ls'], 1);
    expect(err.name).toBe('AdbError');
    expect(err.message).toBe('device offline');
    expect(err.args).toEqual(['-s', 'X', 'shell', 'ls']);
    expect(err.code).toBe(1);
  });
});
