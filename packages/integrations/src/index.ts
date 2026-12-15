import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { isCommonBug, placeLabel, type Bug, type Project } from '@mobpilot/shared';

export interface Attachment {
  path: string;
  mime: string;
}

export interface FiledIssue {
  id: string;
  url: string;
}

type Fetch = typeof fetch;

export class IntegrationError extends Error {
  constructor(system: string, status: number, body: string) {
    super(`${system} API ${status}: ${body.slice(0, 400)}`);
    this.name = 'IntegrationError';
  }
}

type Where = Pick<Project, 'platform' | 'startUrl' | 'webUrls'>;

/** The places of a common bug as a numbered list. */
function placesMarkdown(bug: Bug, project?: Where): string[] {
  if (!isCommonBug(bug)) return [];
  const lines = bug.places!.map((x, i) => {
    const extra = [x.testCaseCode, x.external ? `also filed as ${x.external.id}` : ''].filter(Boolean).join(', ');
    return `${i + 1}. ${placeLabel(x, project)}${x.note ? `: ${x.note.replace(/\s*\n\s*/g, ' ')}` : ''}${extra ? ` (${extra})` : ''}`;
  });
  return [`### Found in ${bug.places!.length} places`, 'The same problem in each of these places. Fixed only when every place is fixed.', ...lines, ''];
}

/** Markdown body shared by both trackers. */
export function bugMarkdown(bug: Bug, project?: Where): string {
  return [
    `**Severity:** ${bug.severity} · **Priority:** ${bug.priority ?? bug.severity}${bug.reproducibility ? ` · **Reproducibility:** ${bug.reproducibility}` : ''}${bug.testCaseCode ? ` · **Test case:** ${bug.testCaseCode}` : ''}`,
    ...(bug.preconditions ? ['', `### Preconditions\n${bug.preconditions}`] : []),
    ...(bug.testData ? ['', `### Test data\n${bug.testData}`] : []),
    '',
    ...placesMarkdown(bug, project),
    '### Steps to reproduce',
    ...bug.steps.map((s, i) => `${i + 1}. ${s.replace(/^\d+[.)]\s*/, '')}`),
    '',
    `### Expected\n${bug.expected}`,
    '',
    `### Actual\n${bug.actual}`,
    '',
    `### Environment\n${bug.environment}`,
    '',
    '_Reported by MobPilot_',
  ].join('\n');
}

const CLICKUP_PRIORITY: Record<Bug['severity'], number> = { Critical: 1, High: 2, Medium: 3, Low: 4 };

/** ClickUp REST v2: create a task in a list, then upload screenshots as attachments. */
export async function fileClickUpTask(
  cfg: { token: string; listId: string },
  bug: Bug,
  attachments: Attachment[],
  doFetch: Fetch = fetch,
  project?: Where,
): Promise<FiledIssue> {
  const res = await doFetch(`https://api.clickup.com/api/v2/list/${encodeURIComponent(cfg.listId)}/task`, {
    method: 'POST',
    headers: { Authorization: cfg.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: bug.title,
      markdown_description: bugMarkdown(bug, project),
      priority: CLICKUP_PRIORITY[bug.priority ?? bug.severity],
      tags: ['mobpilot', 'bug'],
    }),
  });
  if (!res.ok) throw new IntegrationError('ClickUp', res.status, await res.text());
  const task = (await res.json()) as { id: string; url: string };
  for (const a of attachments) {
    const form = new FormData();
    form.append('attachment', new Blob([await readFile(a.path)], { type: a.mime }), basename(a.path));
    const up = await doFetch(`https://api.clickup.com/api/v2/task/${task.id}/attachment`, {
      method: 'POST', headers: { Authorization: cfg.token }, body: form,
    });
    if (!up.ok) throw new IntegrationError('ClickUp attachment', up.status, await up.text());
  }
  return { id: task.id, url: task.url };
}

/** Jira Cloud REST v3 uses Atlassian Document Format; convert our markdown-ish body to plain paragraphs. */
function adf(text: string): unknown {
  return {
    type: 'doc',
    version: 1,
    content: text.split('\n').filter((l) => l.trim() !== '').map((line) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: line.replace(/^#+\s*/, '').replace(/\*\*/g, '') }],
    })),
  };
}

const JIRA_PRIORITY: Record<Bug['severity'], string> = { Critical: 'Highest', High: 'High', Medium: 'Medium', Low: 'Low' };

/** Jira Cloud REST v3: create an issue, then attach screenshots. */
export async function fileJiraIssue(
  cfg: { baseUrl: string; email: string; token: string; projectKey: string; issueType: string },
  bug: Bug,
  attachments: Attachment[],
  doFetch: Fetch = fetch,
  project?: Where,
): Promise<FiledIssue> {
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const auth = `Basic ${Buffer.from(`${cfg.email}:${cfg.token}`).toString('base64')}`;
  const create = async (withPriority: boolean): Promise<Response> => doFetch(`${base}/rest/api/3/issue`, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: cfg.projectKey },
        issuetype: { name: cfg.issueType || 'Bug' },
        summary: bug.title.slice(0, 250),
        description: adf(bugMarkdown(bug, project)),
        labels: ['mobpilot'],
        ...(withPriority ? { priority: { name: JIRA_PRIORITY[bug.priority ?? bug.severity] } } : {}),
      },
    }),
  });
  let res = await create(true);
  // Some Jira screens don't expose priority; retry without it.
  if (res.status === 400) res = await create(false);
  if (!res.ok) throw new IntegrationError('Jira', res.status, await res.text());
  const issue = (await res.json()) as { id: string; key: string };
  for (const a of attachments) {
    const form = new FormData();
    form.append('file', new Blob([await readFile(a.path)], { type: a.mime }), basename(a.path));
    const up = await doFetch(`${base}/rest/api/3/issue/${issue.key}/attachments`, {
      method: 'POST', headers: { Authorization: auth, 'X-Atlassian-Token': 'no-check' }, body: form,
    });
    if (!up.ok) throw new IntegrationError('Jira attachment', up.status, await up.text());
  }
  return { id: issue.key, url: `${base}/browse/${issue.key}` };
}

/** Cheap credential check used by Settings → Integrations → Test. */
export async function testClickUp(token: string, listId: string, doFetch: Fetch = fetch): Promise<string> {
  const res = await doFetch(`https://api.clickup.com/api/v2/list/${encodeURIComponent(listId)}`, { headers: { Authorization: token } });
  if (!res.ok) throw new IntegrationError('ClickUp', res.status, await res.text());
  const list = (await res.json()) as { name?: string };
  return `Connected to list "${list.name ?? listId}"`;
}

export async function testJira(cfg: { baseUrl: string; email: string; token: string; projectKey: string }, doFetch: Fetch = fetch): Promise<string> {
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const res = await doFetch(`${base}/rest/api/3/project/${encodeURIComponent(cfg.projectKey)}`, {
    headers: { Authorization: `Basic ${Buffer.from(`${cfg.email}:${cfg.token}`).toString('base64')}`, Accept: 'application/json' },
  });
  if (!res.ok) throw new IntegrationError('Jira', res.status, await res.text());
  const p = (await res.json()) as { name?: string };
  return `Connected to project "${p.name ?? cfg.projectKey}"`;
}
