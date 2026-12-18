import { describe, expect, it } from 'vitest';
import { fileView, formatDuration, humanize, safeLink, statusTone, text, textList, timeAgo } from './format';

describe('reading the app JSON safely', () => {
  it('keeps only http and https links', () => {
    expect(safeLink('https://tracker.example/T-1')).toBe('https://tracker.example/T-1');
    expect(safeLink('http://jira.local/browse/A-2')).toBe('http://jira.local/browse/A-2');
    expect(safeLink('javascript:alert(1)')).toBeNull();
    expect(safeLink('data:text/html,<b>x</b>')).toBeNull();
    expect(safeLink('not a url')).toBeNull();
    expect(safeLink(42)).toBeNull();
  });

  it('reads text and lists without trusting their types', () => {
    expect(text('a')).toBe('a');
    expect(text(3)).toBe('3');
    expect(text({ toString: () => 'x' })).toBe('');
    expect(text(null)).toBe('');
    expect(textList(['one', 2, null, '  ', { a: 1 }])).toEqual(['one', '2']);
    expect(textList('one')).toEqual([]);
  });
});

describe('words and tones', () => {
  it('writes statuses in sentence case', () => {
    expect(humanize('still-failing')).toBe('Still failing');
    expect(humanize('test_case')).toBe('Test case');
    expect(humanize(null)).toBe('—');
  });

  it('gives each status a tone, neutral when unknown', () => {
    expect(statusTone('passed')).toBe('success');
    expect(statusTone('FAILED')).toBe('danger');
    expect(statusTone('open')).toBe('warning');
    expect(statusTone('something new')).toBe('neutral');
  });

  it('writes durations and ages', () => {
    expect(formatDuration(850)).toBe('850 ms');
    expect(formatDuration(12_400)).toBe('12 s');
    expect(formatDuration(65_000)).toBe('1 min 5 s');
    expect(formatDuration('x')).toBe('—');
    const now = Date.parse('2026-12-18T12:00:00Z');
    expect(timeAgo('2026-12-18T11:59:30Z', now)).toBe('Just now');
    expect(timeAgo('2026-12-18T09:00:00Z', now)).toBe('3 hours ago');
    expect(timeAgo(null, now)).toBe('Never');
  });
});

describe('how a file is shown', () => {
  it('shows pictures and videos, and offers the rest as downloads', () => {
    expect(fileView({ kind: 'screenshot', mime: 'image/png' })).toBe('image');
    expect(fileView({ kind: 'video', mime: 'video/webm' })).toBe('video');
    expect(fileView({ kind: 'trace', mime: 'application/zip' })).toBe('download');
    expect(fileView({ kind: 'screenshot', mime: null })).toBe('image');
    // An SVG can carry script: it is downloaded, never shown inline.
    expect(fileView({ kind: 'screenshot', mime: 'image/svg+xml' })).toBe('download');
    expect(fileView({ kind: 'document', mime: 'text/html' })).toBe('download');
  });
});
