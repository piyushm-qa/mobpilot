import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The concept renderer needs Chromium: here it is faked (its own browser test is concept.int.test.ts).
const renderConcept = vi.fn(async (_spec: { html: string; width: number; allowOrigins: string[] }) => Buffer.from('\x89PNG fake'));
vi.mock('@mobpilot/web-runner', async (orig) => ({ ...(await orig<typeof import('@mobpilot/web-runner')>()), liveBrowser: () => ({ renderConcept }) }));
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import type { ProcessRunner } from '@mobpilot/ai-orchestrator';
import type { Insight, Project, Session } from '@mobpilot/shared';
import { createServer, type MobPilotServer } from './server';
import { insightsMarkdown, renderInsightsHtml, type InsightsReportData } from './reports/insights-report';

const TOKEN = 'test-token';
const H = { 'x-mobpilot-token': TOKEN };
let dir: string;
let srv: MobPilotServer;
let prompts: string[];

const fakeClaude: ProcessRunner = (_cmd, _args, stdin) => {
  prompts.push(stdin);
  async function* lines(): AsyncGenerator<string> { yield JSON.stringify({ type: 'system', subtype: 'init', session_id: 'c' }); }
  return { lines: lines(), send: () => {}, endInput: () => {}, kill: () => {}, exited: new Promise(() => {}) };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-insights-'));
  prompts = [];
  srv = await createServer({
    workspaceRoot: dir, token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0',
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))), watchIntervalMs: 60_000,
    runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude' },
    agentRunner: fakeClaude,
  });
});
afterEach(async () => {
  srv.ctx.agents.stopAll();
  await srv.app.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const call = async <T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown): Promise<{ status: number; body: T; raw: string; headers: Record<string, unknown> }> => {
  const r = await srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload !== undefined ? { payload: payload as object } : {}) });
  let body: unknown;
  try { body = r.json(); } catch { body = undefined; }
  return { status: r.statusCode, body: body as T, raw: r.body, headers: r.headers as Record<string, unknown> };
};
const startReview = async () => (await call<{ project: Project; session: Session }>('POST', '/insights/reviews', {
  name: 'Shop', platform: 'web', url: 'https://shop.example.com', focus: 'First-time buyers; checkout is out of scope',
})).body;
const rec = (title: string, extra: Partial<Insight> = {}) => ({ kind: 'recommendation', title, currentBehavior: 'Seen on the home page', classification: 'UX_IMPROVEMENT', priority: 'P2', ...extra });

describe('Product insights reviews', () => {
  it('creates a separate review project and starts the agent in review mode with the focus', async () => {
    const { project, session } = await startReview();
    expect(project).toMatchObject({ name: 'Shop', platform: 'web', purpose: 'insights', startUrl: 'https://shop.example.com' });
    expect(session).toMatchObject({ mode: 'insights', title: 'Review of Shop' });
    expect(prompts[0]).toContain('PRODUCT INSIGHTS REVIEW');
    expect(prompts[0]).toContain('First-time buyers; checkout is out of scope');
    const list = (await call<{ project: Project; counts: { recommendations: number } }[]>('GET', '/insights/reviews')).body;
    expect(list.map((r) => r.project.id)).toEqual([project.id]);
  });

  it('asks for the URL or the app before starting', async () => {
    expect((await call('POST', '/insights/reviews', { name: 'X', platform: 'web' })).status).toBe(400);
    expect((await call('POST', '/insights/reviews', { name: 'X', platform: 'android' })).status).toBe(400);
    expect((await call('POST', '/insights/reviews', { name: 'X', platform: 'web', url: 'javascript:alert(1)' })).status).toBe(400);
  });

  it('numbers findings by kind, updates by code and keeps the team decision', async () => {
    const { project } = await startReview();
    const save = (insights: unknown[]) => call<{ saved: { code: string }[]; unknownEvidence?: string[] }>('POST', `/projects/${project.id}/insights`, { insights });
    const r1 = await save([rec('Keep filters after viewing a product'), { kind: 'defect', title: 'Search ignores the category', currentBehavior: 'All results shown', steps: ['Pick Shoes', 'Search "red"'] }, rec('Show delivery dates on the cart')]);
    expect(r1.body.saved.map((s) => s.code)).toEqual(['IMP-001', 'BUG-C-001', 'IMP-002']);
    const first = (await call<Insight[]>('GET', `/projects/${project.id}/insights`)).body.find((i) => i.code === 'IMP-001')!;
    await call('PATCH', `/projects/${project.id}/insights/${first.id}`, { decision: 'accepted' });
    await save([rec('Keep filters and scroll position after viewing a product', { code: 'IMP-001', priority: 'P1' })]);
    const list = (await call<Insight[]>('GET', `/projects/${project.id}/insights`)).body;
    expect(list.map((i) => i.code)).toEqual(['IMP-001', 'IMP-002', 'BUG-C-001']);
    expect(list[0]).toMatchObject({ title: 'Keep filters and scroll position after viewing a product', priority: 'P1', decision: 'accepted', id: first.id });
    expect((await save([rec('Wrong prefix', { code: 'CLAR-001' })])).status).toBe(400);
    // Evidence must be a screenshot of this review; anything else is dropped and reported back.
    const r2 = await save([rec('Make the logo link home', { evidence: ['art_not_here'] })]);
    expect(r2.body.unknownEvidence).toEqual(['art_not_here']);
  });

  it('draws the after picture and attaches it; re-saving a suggestion keeps its pictures; lists suggestions still without one', async () => {
    const { project } = await startReview();
    const save = (insights: unknown[]) => call<{ saved: { code: string }[]; missingAfter: string[] }>('POST', `/projects/${project.id}/insights`, { insights });
    const first = await save([rec('Add an estimate button to the hero', { component: 'Hero' }), rec('Name real farm clients in testimonials', { component: 'Testimonials' })]);
    expect(first.body.missingAfter).toEqual(['IMP-001', 'IMP-002']);

    const drawn = await call<{ artifact: { id: string; label: string }; attachedTo: string }>('POST', `/projects/${project.id}/insights/concept`, {
      html: '<section class="hero"><h1>Agriculture software</h1><a>Get a Project Estimate</a></section>', css: '.hero{padding:40px}', width: 1280, label: 'Hero with estimate button', code: 'IMP-001',
    });
    expect(drawn.status).toBe(200);
    expect(drawn.body.attachedTo).toBe('IMP-001');
    expect(drawn.body.artifact.label).toBe('Proposed concept — not implemented: Hero with estimate button');
    // Only the reviewed site's own origin may serve images and fonts to the drawing.
    expect(renderConcept.mock.calls.at(-1)![0]).toMatchObject({ width: 1280, allowOrigins: ['https://shop.example.com'] });

    // Fixing the text later without sending the pictures again keeps them.
    const again = await save([rec('Add a "Get a Project Estimate" button to the hero', { code: 'IMP-001', component: 'Hero' })]);
    expect(again.body.missingAfter).toEqual(['IMP-002']);
    const list = (await call<Insight[]>('GET', `/projects/${project.id}/insights`)).body;
    expect(list.find((i) => i.code === 'IMP-001')).toMatchObject({ component: 'Hero', conceptEvidence: [drawn.body.artifact.id] });

    expect((await call('POST', `/projects/${project.id}/insights/concept`, { html: '<p>x</p>', code: 'IMP-099' })).status).toBe(404);
    expect((await call('POST', `/projects/${project.id}/insights/concept`, { html: '<p>x</p>', width: 5000 })).status).toBe(400);
  });

  it('only accepts findings for review projects', async () => {
    const qa = (await call<Project>('POST', '/projects', { name: 'QA', platform: 'web', startUrl: 'https://qa.example.com' })).body;
    expect((await call('POST', `/projects/${qa.id}/insights`, { insights: [rec('Anything')] })).status).toBe(400);
  });

  it('builds a simple report: summary kept across updates, rejected findings left out, Markdown export', async () => {
    const { project } = await startReview();
    await call('POST', `/projects/${project.id}/insights`, { insights: [
      rec('Add order tracking to the account menu', { classification: 'NEW_FEATURE', priority: 'Discovery', effort: 'L' }),
      rec('Show the delivery fee on the cart page before checkout', {
        priority: 'P1', quickWin: true, effort: 'S', currentBehavior: 'The fee appears only on the payment page.',
        userProblem: 'Buyers find the real total late and may give up.', suggestion: 'Add an estimated delivery fee line under the subtotal.',
        expectedResult: 'The cart shows Subtotal, Delivery (est.) and Total before the Checkout button.',
      }),
      rec('Bigger hero image'),
      { kind: 'clarification', title: 'Guest checkout', currentBehavior: 'Is guest checkout planned for phase 2?' },
    ] });
    const bigger = (await call<Insight[]>('GET', `/projects/${project.id}/insights`)).body.find((i) => i.title === 'Bigger hero image')!;
    await call('PATCH', `/projects/${project.id}/insights/${bigger.id}`, { decision: 'rejected' });
    await call('PUT', `/projects/${project.id}/insights/report`, { summary: 'A clear shop with weak cost transparency.', coverage: [{ area: 'Web / buyer / Search', status: 'Explored' }] });
    await call('PUT', `/projects/${project.id}/insights/report`, { strengths: ['Fast search'] });
    const report = (await call<{ summary: string; strengths: string[]; coverage: unknown[]; version: number }>('GET', `/projects/${project.id}/insights/report`)).body;
    expect(report).toMatchObject({ version: 1, summary: 'A clear shop with weak cost transparency.', strengths: ['Fast search'], coverage: [{ area: 'Web / buyer / Search', status: 'Explored' }] });

    const md = await call('GET', `/projects/${project.id}/insights/report.md`);
    expect(md.status).toBe(200);
    expect(String(md.headers['content-disposition'])).toMatch(/Shop-product-insights-v1-\d{4}-\d{2}-\d{2}\.md/);
    expect(md.raw).toContain('# Product insights: Shop (version 1)');
    expect(md.raw).toContain('**2 suggestions** (P1 1, P2 0, P3 0, Discovery 1; 1 quick wins), **0 defect candidates**, **1 clarifications**. 1 finding(s) marked Rejected by the team are left out.');
    expect(md.raw).not.toContain('Bigger hero image');
    expect(md.raw).toContain([
      '#### IMP-002 · Show the delivery fee on the cart page before checkout', '', '_P1 · Quick win · Effort S_', '',
      '**What we see now:** The fee appears only on the payment page.', '', '**Why change it:** Buyers find the real total late and may give up.', '',
      '**Suggested improvement:** Add an estimated delivery fee line under the subtotal.', '',
      '**After the change:** The cart shows Subtotal, Delivery (est.) and Total before the Checkout button.',
    ].join('\n'));
    expect(md.raw).toContain('- **CLAR-001** Guest checkout: Is guest checkout planned for phase 2?');
    // PDF needs the desktop app's renderer.
    expect((await call('GET', `/projects/${project.id}/insights/report.pdf`)).status).toBe(503);
  });

  it('regenerates as a new version: earlier findings and report stay, numbering restarts, exports pick the version', async () => {
    const { project } = await startReview();
    await call('POST', `/projects/${project.id}/insights`, { insights: [rec('Keep filters after viewing a product')] });
    await call('PUT', `/projects/${project.id}/insights/report`, { summary: 'First look.' });
    // Still working: no second run on top of the first.
    expect((await call('POST', `/insights/reviews/${project.id}/regenerate`, {})).status).toBe(409);
    srv.ctx.agents.stopAll();
    for (const s of await srv.ctx.store.sessions.list(project.id)) await srv.ctx.agents.stop(project.id, s.id);
    const regen = await call<{ version: number; project: Project }>('POST', `/insights/reviews/${project.id}/regenerate`, { focus: 'New checkout' });
    expect(regen.status).toBe(200);
    expect(regen.body).toMatchObject({ version: 2, project: { insightsVersion: 2 } });
    expect(prompts.at(-1)).toContain('Regenerate the suggestions as version 2. Test the whole product again');
    expect(prompts.at(-1)).toContain('New checkout');

    const saved = await call<{ saved: { code: string }[]; version: number }>('POST', `/projects/${project.id}/insights`, { insights: [rec('Keep filters and scroll position after viewing a product')] });
    expect(saved.body).toMatchObject({ version: 2, saved: [{ code: 'IMP-001' }] });
    const v = (await call<{ current: number; versions: number[] }>('GET', `/projects/${project.id}/insights/versions`)).body;
    expect(v).toEqual({ current: 2, versions: [2, 1] });
    expect((await call<Insight[]>('GET', `/projects/${project.id}/insights?version=1`)).body.map((i) => i.title)).toEqual(['Keep filters after viewing a product']);
    expect((await call<Insight[]>('GET', `/projects/${project.id}/insights?version=2`)).body.map((i) => i.title)).toEqual(['Keep filters and scroll position after viewing a product']);
    expect((await call<{ summary: string } | null>('GET', `/projects/${project.id}/insights/report`)).body).toBeNull();
    expect((await call<{ summary: string }>('GET', `/projects/${project.id}/insights/report?version=1`)).body.summary).toBe('First look.');
    const v1 = await call('GET', `/projects/${project.id}/insights/report.md?version=1`);
    expect(v1.raw).toContain('# Product insights: Shop (version 1)');
    expect(v1.raw).toContain('Keep filters after viewing a product');
    expect(v1.raw).not.toContain('scroll position');
    const list = (await call<{ version: number; counts: { recommendations: number } }[]>('GET', '/insights/reviews')).body;
    expect(list[0]).toMatchObject({ version: 2, counts: { recommendations: 1 } });
  });

  it('deletes a review with everything in it', async () => {
    const { project } = await startReview();
    expect((await call('DELETE', `/insights/reviews/${project.id}`)).status).toBe(200);
    expect((await call('GET', `/projects/${project.id}`)).status).toBe(404);
  });
});

describe('insights report rendering', () => {
  const art = (id: string, label: string) => ({ id, projectId: 'p', kind: 'screenshot', file: `${id}.png`, mime: 'image/png', label, createdAt: '' });
  const base = (insights: Partial<Insight>[]): InsightsReportData => ({
    project: { id: 'p', name: 'Shop <b>', platform: 'web', startUrl: 'https://s.example.com', env: 'Dev', module: 'GEN', description: '', agentInstructions: '', purpose: 'insights', createdAt: '', updatedAt: '' },
    version: 2,
    insights: insights.map((i, n) => ({ id: `i${n}`, projectId: 'p', code: `IMP-00${n + 1}`, kind: 'recommendation', title: 't', currentBehavior: 'c', decision: 'open', createdAt: '', updatedAt: '', ...i }) as Insight),
    rejected: 0, artifacts: new Map([['art_1', art('art_1', 'Home')], ['art_2', art('art_2', 'Proposed concept — not implemented: Home with fee')]]),
    generatedAt: new Date('2026-11-24T10:00:00Z'),
  } as InsightsReportData);

  it('shows now and after pictures side by side, numbers screenshots once and escapes everything', async () => {
    const d = base([{ title: '<script>x</script>', evidence: ['art_1'], conceptEvidence: ['art_2'], expectedResult: 'Fee under the subtotal' }, { evidence: ['art_1'] }]);
    const html = await renderInsightsHtml(d, async () => 'data:image/jpeg;base64,AA');
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).toContain('Shop &lt;b&gt;');
    expect(html).toContain('Product insights · version 2');
    expect(html).toContain('After the change · proposed concept, not implemented');
    expect(html.match(/EV-001/g)!.length).toBe(2);
    expect(html.match(/EV-002/g)!.length).toBe(1);
    const md = insightsMarkdown(d);
    expect(md).toContain('**Screens:** now EV-001 · after (proposed concept, not implemented) EV-002');
    expect(md).toContain('- EV-001: Home (art_1), used by IMP-001, IMP-002');
  });

  it('groups suggestions by component, in the order the components were reviewed, with the proposed layout', async () => {
    const d = base([
      { title: 'Footer links', component: 'Footer', createdAt: '2026-11-26T10:05:00Z' },
      { title: 'Estimate button', component: 'Hero', createdAt: '2026-11-26T10:01:00Z', proposedFlow: '1. Headline\n2. Two buttons' },
      { title: 'Proof line', component: 'Hero', createdAt: '2026-11-26T10:02:00Z' },
    ]);
    const md = insightsMarkdown(d);
    expect(md.indexOf('### Hero')).toBeLessThan(md.indexOf('### Footer'));
    expect(md.indexOf('#### IMP-002 · Estimate button')).toBeLessThan(md.indexOf('#### IMP-003 · Proof line'));
    expect(md).toContain('**Proposed layout:** 1. Headline\n2. Two buttons');
    const html = await renderInsightsHtml(d, async () => 'data:image/png;base64,AA');
    expect(html).toContain('<h2>Suggestions by component</h2><h3 class="comp">Hero</h3>');
    expect(html).toContain('Proposed layout');
  });
});
