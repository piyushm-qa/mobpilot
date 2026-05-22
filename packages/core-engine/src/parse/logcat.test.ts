import { describe, it, expect } from 'vitest';
import { parseLogLine } from './logcat';

describe('parseLogLine', () => {
  it('parses a threadtime-format logcat line', () => {
    const line = parseLogLine(
      '05-22 13:45:01.123  1234  5678 I ActivityManager: Start proc',
    );
    expect(line).toEqual({
      timestamp: '05-22 13:45:01.123',
      pid: 1234,
      tid: 5678,
      level: 'I',
      tag: 'ActivityManager',
      message: 'Start proc',
    });
  });

  it('parses an error-level line', () => {
    const line = parseLogLine(
      '05-22 13:45:02.456  1234  5678 E AndroidRuntime: FATAL EXCEPTION: main',
    );
    expect(line?.level).toBe('E');
    expect(line?.message).toBe('FATAL EXCEPTION: main');
  });

  it('returns null for non-log lines', () => {
    expect(parseLogLine('--------- beginning of main')).toBeNull();
    expect(parseLogLine('')).toBeNull();
  });
});
