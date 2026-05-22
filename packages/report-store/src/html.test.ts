import { describe, it, expect } from 'vitest';
import { renderHtmlReport } from './html';
import type { RunRecord } from './types';

const record: RunRecord = {
  id: 'run-1',
  kind: 'dsl',
  deviceId: 'EMU1',
  savedAt: '2026-05-22T10:00:00.000Z',
  result: {
    name: 'login flow',
    status: 'failed',
    startedAt: '2026-05-22T10:00:00.000Z',
    durationMs: 1234,
    steps: [
      { action: 'open_app', status: 'passed', durationMs: 200 },
      { action: 'tap', status: 'failed', durationMs: 50, error: 'no node matched <b>x</b>' },
    ],
  },
};

describe('renderHtmlReport', () => {
  it('renders the run name, status, device and a row per step', () => {
    const html = renderHtmlReport(record);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('login flow');
    expect(html).toContain('failed');
    expect(html).toContain('EMU1');
    expect(html).toContain('open_app');
    expect(html).toContain('tap');
  });

  it('HTML-escapes user-controlled text to prevent injection', () => {
    const evil: RunRecord = {
      ...record,
      deviceId: '"><img src=x>',
      result: { ...record.result, name: '<script>alert(1)</script>' },
    };
    const html = renderHtmlReport(evil);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('no node matched &lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('&quot;&gt;&lt;img src=x&gt;');
  });
});
