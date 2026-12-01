import { describe, expect, it } from 'vitest';
import { buildTools } from './tools.js';
import type { ApiClient } from './api-client.js';

function fakeApi(responses: Record<string, unknown>): { api: ApiClient; calls: string[] } {
  const calls: string[] = [];
  const api = {
    call: async (method: string, path: string, body?: unknown) => {
      calls.push(`${method} ${path}${body ? ` ${JSON.stringify(body)}` : ''}`);
      for (const [k, v] of Object.entries(responses)) if (`${method} ${path}`.startsWith(k)) return v;
      return {};
    },
  } as unknown as ApiClient;
  return { api, calls };
}

const web = { projectId: 'prj_1', sessionId: 'ses_1', platform: 'web' as const };
const names = (scope: Parameters<typeof buildTools>[1]) => buildTools(fakeApi({}).api, scope).map((t) => t.name);

describe('Product insights tools', () => {
  it('replace the QA writing tools in a review session, and only there', () => {
    const review = names({ ...web, insights: true });
    expect(review).toEqual(expect.arrayContaining(['save_insights', 'get_insights', 'save_insight_report', 'get_context', 'screenshot', 'web_act', 'ask_user']));
    for (const qa of ['save_test_cases', 'update_test_case', 'report_bug', 'write_script', 'run_script']) expect(review).not.toContain(qa);
    const qaSession = names(web);
    expect(qaSession).toContain('report_bug');
    expect(qaSession).not.toContain('save_insights');
  });

  it('save findings and the report through the API and say what was saved', async () => {
    const { api, calls } = fakeApi({
      'POST /projects/prj_1/insights': { saved: [{ code: 'IMP-001', title: 'Keep filters' }], unknownEvidence: ['art_x'], note: 'These evidence ids are not screenshots of this review and were left out.' },
      'GET /projects/prj_1/insights': [{ code: 'IMP-001', kind: 'recommendation', priority: 'P2', decision: 'rejected', title: 'Keep filters' }],
    });
    const tools = buildTools(api, { ...web, insights: true });
    const run = (n: string, a: Record<string, unknown>) => tools.find((t) => t.name === n)!.handler(a);
    const saved = await run('save_insights', { insights: [{ kind: 'recommendation', title: 'Keep filters', currentBehavior: 'Filters reset', evidence: ['art_x'] }] });
    expect(saved.content[0]!.text).toBe('Saved: IMP-001 Keep filters\nThese evidence ids are not screenshots of this review and were left out. (art_x)');
    expect((await run('get_insights', {})).content[0]!.text).toBe('IMP-001 [recommendation, P2, team: rejected] Keep filters');
    await run('save_insight_report', { summary: 'S' });
    expect(calls.at(-1)).toBe('PUT /projects/prj_1/insights/report {"summary":"S"}');
  });

  it('read the current version by default and an earlier one on request', async () => {
    const { api, calls } = fakeApi({ 'GET /projects/prj_1/insights/versions': { current: 3, versions: [3, 2, 1] }, 'GET /projects/prj_1/insights?': [] });
    const run = (a: Record<string, unknown>) => buildTools(api, { ...web, insights: true }).find((t) => t.name === 'get_insights')!.handler(a);
    expect((await run({})).content[0]!.text).toBe('Nothing saved in version 3 yet.');
    await run({ version: 2 });
    expect(calls.filter((c) => c.startsWith('GET /projects/prj_1/insights?'))).toEqual(['GET /projects/prj_1/insights?version=3', 'GET /projects/prj_1/insights?version=2']);
  });

  it('picture a suggested change on the web (not on an app-only review)', async () => {
    const { api, calls } = fakeApi({ 'POST /web/prj_1/preview': { artifact: { id: 'art_after' }, base64: 'AA', unmatched: ['.nope'] } });
    const tool = buildTools(api, { ...web, insights: true }).find((t) => t.name === 'web_preview_change')!;
    const r = await tool.handler({ css: '.total{font-size:20px}', edits: [{ selector: '.nope', text: 'x' }], label: 'Cart with fee' });
    expect(calls[0]).toBe('POST /web/prj_1/preview {"css":".total{font-size:20px}","edits":[{"selector":".nope","text":"x"}],"label":"Cart with fee"}');
    expect(r.content[0]).toMatchObject({ type: 'image', data: 'AA' });
    expect(r.content[1]!.text).toContain('artifactId: art_after (proposed concept; the page was reloaded)');
    expect(r.content[1]!.text).toContain('No element matched: .nope');
    expect(names({ projectId: 'prj_1', sessionId: 's', platform: 'android', insights: true })).not.toContain('web_preview_change');
    expect(names(web)).not.toContain('web_preview_change');
  });
});
