import { describe, expect, it } from 'vitest';
import type { Artifact, Bug, Project } from '@mobpilot/shared';
import { imageHeightMm, orderBugs, renderBugReportHtml, splitModule, type BugReportData } from './bug-report';

const project: Project = {
  id: 'prj_1', name: 'FarmerProsperity', platform: 'android', appPackage: 'com.farm.app', env: 'Dev', module: 'GEN',
  description: '', agentInstructions: '', createdAt: '2026-11-17T10:00:00Z', updatedAt: '2026-11-17T10:00:00Z',
};

const bug = (over: Partial<Bug>): Bug => ({
  id: 'bug_x', projectId: 'prj_1', title: '[Home] Label truncated', severity: 'Low', priority: 'Low',
  steps: ['Open the app', 'Go home'], expected: 'Full label', actual: 'Truncated label',
  environment: 'OnePlus CPH2467 · Android 15 (API 35) · com.farm.app · Dev', attachments: [], status: 'open',
  createdAt: '2026-11-17T10:45:00Z', updatedAt: '2026-11-17T10:45:00Z', ...over,
} as Bug);

const shot = (id: string, label: string): Artifact => ({ id, projectId: 'prj_1', kind: 'screenshot', file: `${id}.png`, mime: 'image/png', label, createdAt: '' });

const data = (bugs: Bug[], artifacts: Artifact[] = []): BugReportData => ({
  project, bugs, artifacts: new Map(artifacts.map((a) => [a.id, a])),
  app: { packageName: 'com.farm.app', versionName: '1.0.0', versionCode: 7 }, generatedAt: new Date('2026-11-17T12:00:00Z'),
});

describe('bug report', () => {
  it('orders by priority then severity, with stable ids by creation order', () => {
    const bugs = [
      bug({ id: 'a', severity: 'High', priority: 'Low', createdAt: '2026-11-17T10:00:00Z' }),
      bug({ id: 'b', severity: 'Low', priority: 'High', createdAt: '2026-11-17T11:00:00Z' }),
      bug({ id: 'c', severity: 'High', priority: 'High', createdAt: '2026-11-17T12:00:00Z' }),
    ];
    expect(orderBugs(bugs).map((x) => `${x.bug.id}:${x.ref}`)).toEqual(['c:BUG-003', 'b:BUG-002', 'a:BUG-001']);
    expect(splitModule('[Checkout] Total wrong')).toEqual({ module: 'Checkout', title: 'Total wrong' });
    expect(splitModule('No module here')).toEqual({ module: '—', title: 'No module here' });
  });

  it('lays each bug out as Bug ID, Title, Priority, Status, Steps, Expected, Actual, Evidence, in that order', async () => {
    const html = await renderBugReportHtml(data([bug({ priority: 'High' })], []), async () => undefined);
    const sheet = html.slice(html.indexOf('<section class="bug"'));
    const rows = [...sheet.matchAll(/<th>([^<]+)<\/th>/g)].map((m) => m[1]);
    expect(rows).toEqual(['Bug ID', 'Title', 'Priority', 'Status', 'Steps to reproduce', 'Expected result', 'Actual result', 'Evidence']);
    expect(sheet).toContain('class="pill p-high"');
    expect(sheet).toContain('class="pill s-open">Open');
    expect(sheet).toContain('No evidence attached');
  });

  it('says a bug is closed and why: its latest retest, in the sheet and the summary', async () => {
    const closed = bug({
      id: 'bug_c', status: 'closed', retests: [
        { id: 'rt_1', sessionId: 'ses_1', result: 'still-failing', note: 'Still truncated', attempts: 2, environment: 'Pixel', attachments: [], at: '2026-12-01T09:00:00Z' },
        { id: 'rt_2', sessionId: 'ses_2', result: 'fixed', note: 'Label shows in full; OTP 123456 accepted', attempts: 2, environment: 'Pixel', attachments: [], at: '2026-12-07T09:00:00Z' },
      ],
    });
    const html = await renderBugReportHtml(data([closed]), async () => undefined);
    const summary = html.slice(html.indexOf('<table class="summary"'), html.indexOf('</table>'));
    expect(summary).toContain('<th>Status</th>');
    expect(summary).toContain('class="pill s-closed">Closed');
    const sheet = html.slice(html.indexOf('<section class="bug"'));
    expect(sheet).toContain('class="pill s-closed">Closed');
    // The latest retest only, with its note (secrets masked).
    expect(sheet).toMatch(/Retest \d{2} Dec 2026, \d{2}:\d{2}: Fixed, checked 2 times/);
    expect(sheet).toContain('Label shows in full; OTP [REDACTED] accepted');
    expect(sheet).not.toContain('Still truncated');
    expect(sheet).not.toContain('123456');
  });

  it('includes the reproduction details and the screenshots, highlighted one first', async () => {
    const b = bug({
      id: 'bug_1', title: '[Login] OTP accepted after expiry', description: 'Expired OTP still logs in.', category: 'Functional',
      severity: 'High', priority: 'High', reproducibility: 'Always', preconditions: 'Farmer account', testData: 'OTP 123456',
      testCaseCode: 'TC_GEN_004', attachments: ['art_plain', 'art_hl', 'art_gone'],
    });
    const html = await renderBugReportHtml(
      data([b], [shot('art_plain', 'Bug screenshot'), shot('art_hl', 'Bug (highlighted): OTP')]),
      async (a) => `data:image/png;base64,${a.id}`,
    );
    for (const text of ['FarmerProsperity', '1.0.0 (7)', 'com.farm.app', 'BUG-001', '[Login] OTP accepted after expiry',
      'Precondition:</b> Farmer account', 'Test data:</b> OTP [REDACTED]', 'Open the app', 'Full label', 'Truncated label',
      'OnePlus CPH2467', 'Problem highlighted', 'Original screenshot without highlight: art_plain', 'art_gone: file no longer available']) {
      expect(html, text).toContain(text);
    }
    // The highlighted copy is printed; its un-highlighted twin is referenced, not repeated.
    expect(html).toContain('base64,art_hl');
    expect(html).not.toContain('base64,art_plain');
    expect(html).toContain('class="pill p-high"');
  });

  it('prints additional screenshots beyond the highlighted/original pair', async () => {
    const b = bug({ attachments: ['hl', 'orig', 'extra'] });
    const html = await renderBugReportHtml(
      data([b], [shot('hl', 'Bug (highlighted)'), shot('orig', 'Bug screenshot'), shot('extra', 'Second screen')]),
      async (a) => `data:image/png;base64,${a.id}`,
    );
    expect(html).toContain('base64,hl');
    expect(html).toContain('base64,extra');
    expect(html.indexOf('base64,hl')).toBeLessThan(html.indexOf('base64,extra'));
    expect(html).not.toContain('base64,orig');
  });

  it('escapes text from the app under test, so it cannot inject markup', async () => {
    const html = await renderBugReportHtml(data([bug({ title: '<script>alert(1)</script>', actual: '<img src=x onerror=alert(1)>' })]), async () => undefined);
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain("default-src 'none'");
  });

  it('masks OTPs and passwords in the report while keeping the rest of the text', async () => {
    const html = await renderBugReportHtml(data([bug({
      preconditions: 'Existing account; Dev OTP 123456; build 1.0.0 (7).', testData: 'password=Hunter2!', steps: ['Enter OTP 654321'],
    })]), async () => undefined);
    expect(html).not.toContain('123456');
    expect(html).not.toContain('654321');
    expect(html).not.toContain('Hunter2');
    expect(html).toContain('Dev OTP [REDACTED]; build 1.0.0 (7).');
  });

  it('says so plainly when there are no bugs or no screenshots', async () => {
    expect(await renderBugReportHtml(data([]), async () => undefined)).toContain('No bugs have been reported');
    expect(await renderBugReportHtml(data([bug({})]), async () => undefined)).toContain('No evidence attached');
  });
});

describe('all-projects bug report', () => {
  const other: Project = { ...project, id: 'prj_2', name: 'AgroAdmin', platform: 'web', appPackage: undefined, startUrl: 'https://admin.example.com' };

  it('groups bugs by project, labels ids with the project, and lists every project on the cover', async () => {
    const farm = data([bug({ id: 'f1', title: '[Home] Farm bug', priority: 'High' })]);
    const admin: BugReportData = { ...data([bug({ id: 'a1', title: '[Users] Admin bug', priority: 'Low', projectId: 'prj_2' })]), project: other, app: undefined };
    const empty: BugReportData = { ...data([]), project: { ...project, id: 'prj_3', name: 'EmptyProj' } };
    const html = await renderBugReportHtml([farm, admin, empty], async () => undefined);

    expect(html).toContain('<h1>All projects</h1>');
    expect(html).toContain('3 (2 with bugs)');
    // Cover lists all projects, including the one with no bugs.
    for (const name of ['FarmerProsperity', 'AgroAdmin', 'EmptyProj', 'https://admin.example.com']) expect(html, name).toContain(name);
    // Summary has a heading per project with bugs.
    expect(html).toContain('FarmerProsperity · 1 bug');
    expect(html).toContain('AgroAdmin · 1 bug');
    expect(html).not.toContain('EmptyProj · 0');
    // Bug sheets carry the project in the id, and anchors don't clash between projects.
    expect(html).toContain('FarmerProsperity · BUG-001');
    expect(html).toContain('AgroAdmin · BUG-001');
    expect(html).toContain('id="prj_1-BUG-001"');
    expect(html).toContain('id="prj_2-BUG-001"');
    expect(html.match(/<section class="bug"/g)).toHaveLength(2);
  });
});

describe('automatic layout', () => {
  it('gives short bugs a large screenshot and long bugs a smaller one, never below the readable minimum', () => {
    const short = bug({ steps: ['Open app'], expected: 'Ok', actual: 'Not ok' });
    const long = bug({
      preconditions: 'x'.repeat(400), steps: Array.from({ length: 9 }, () => 'y'.repeat(150)),
      expected: 'z'.repeat(400), actual: 'w'.repeat(400),
    });
    const tooLong = bug({ steps: Array.from({ length: 30 }, () => 'y'.repeat(150)) });
    expect(imageHeightMm(short, 0)).toBe(165);
    expect(imageHeightMm(long, 1)).toBeLessThan(imageHeightMm(short, 0));
    expect(imageHeightMm(long, 1)).toBeGreaterThanOrEqual(75);
    // When nothing readable fits, the evidence moves to a fresh page at a comfortable size.
    expect(imageHeightMm(tooLong, 0)).toBe(145);
  });

  it('applies the computed height to the screenshot and lets landscape images use the full width', async () => {
    const html = await renderBugReportHtml(data([bug({ attachments: ['s1'] })], [shot('s1', 'Bug (highlighted)')]), async () => 'data:image/jpeg;base64,AA==');
    expect(html).toMatch(/<figure style="max-width:100%"><img [^>]*style="max-height:\d+mm"/);
  });
});
