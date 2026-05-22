import { describe, it, expect } from 'vitest';
import { parseLogLine, matchesFilter } from './logcat';
import type { LogLine } from '@mobpilot/shared';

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

const SAMPLE: LogLine = {
  timestamp: '05-22 13:45:01.123', pid: 1234, tid: 5678,
  level: 'I', tag: 'ActivityManager', message: 'Start proc',
};

describe('matchesFilter', () => {
  it('passes everything for an empty filter', () => {
    expect(matchesFilter(SAMPLE, {})).toBe(true);
  });

  it('treats level as a minimum severity', () => {
    expect(matchesFilter(SAMPLE, { level: 'I' })).toBe(true);
    expect(matchesFilter(SAMPLE, { level: 'W' })).toBe(false);
    expect(matchesFilter({ ...SAMPLE, level: 'E' }, { level: 'W' })).toBe(true);
  });

  it('matches tag and message as substrings and pid exactly', () => {
    expect(matchesFilter(SAMPLE, { tag: 'Activity' })).toBe(true);
    expect(matchesFilter(SAMPLE, { tag: 'Nope' })).toBe(false);
    expect(matchesFilter(SAMPLE, { message: 'proc' })).toBe(true);
    expect(matchesFilter(SAMPLE, { process: 1234 })).toBe(true);
    expect(matchesFilter(SAMPLE, { process: 9999 })).toBe(false);
  });
});
