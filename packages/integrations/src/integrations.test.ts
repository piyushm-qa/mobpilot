import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Bug } from '@mobpilot/shared';
import { bugMarkdown, fileClickUpTask, fileJiraIssue } from './index';

const bug: Bug = {
  id: 'bug_1', projectId: 'p', title: '[Cart] Total ignores discount', severity: 'High',
  steps: ['1. Open cart', 'Apply code SAVE10'], expected: 'Total drops 10%', actual: 'Total unchanged',
  environment: 'Pixel 8 · Android 15', attachments: [], status: 'open', createdAt: '', updatedAt: '', testCaseCode: 'TC_CART_004',
};

type Call = { url: string; init: RequestInit };
const fakeFetch = (responses: unknown[], calls: Call[]): typeof fetch =>
  (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift() as { status?: number; body?: unknown };
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;

describe('integrations', () => {
  it('formats a bug as markdown with normalised steps', () => {
    const md = bugMarkdown(bug);
    expect(md).toContain('1. Open cart\n2. Apply code SAVE10');
    expect(md).toContain('**Test case:** TC_CART_004');
  });

  it('files a ClickUp task with an attachment', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mp-int-'));
    const png = join(dir, 'a.png');
    await writeFile(png, 'img');
    const calls: Call[] = [];
    try {
      const r = await fileClickUpTask({ token: 'pk_1', listId: '42' }, bug, [{ path: png, mime: 'image/png' }],
        fakeFetch([{ body: { id: 't1', url: 'https://app.clickup.com/t/t1' } }, { body: {} }], calls));
      expect(r).toEqual({ id: 't1', url: 'https://app.clickup.com/t/t1' });
      expect(calls[0]!.url).toBe('https://api.clickup.com/api/v2/list/42/task');
      expect(JSON.parse(String(calls[0]!.init.body)).priority).toBe(2);
      expect(calls[1]!.url).toContain('/task/t1/attachment');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('retries Jira creation without priority on 400', async () => {
    const calls: Call[] = [];
    const r = await fileJiraIssue({ baseUrl: 'https://x.atlassian.net/', email: 'a@b', token: 't', projectKey: 'QA', issueType: 'Bug' }, bug, [],
      fakeFetch([{ status: 400, body: { errors: { priority: 'not on screen' } } }, { body: { id: '1', key: 'QA-7' } }], calls));
    expect(r).toEqual({ id: 'QA-7', url: 'https://x.atlassian.net/browse/QA-7' });
    expect(JSON.parse(String(calls[1]!.init.body)).fields.priority).toBeUndefined();
  });
});
