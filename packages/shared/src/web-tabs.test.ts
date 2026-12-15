import { describe, expect, it } from 'vitest';
import { projectWebTabs, resolveWebTab, type ProjectUrl } from './index';

const project = (webUrls: ProjectUrl[]) => ({ platform: 'android' as const, startUrl: webUrls[0]?.url, webUrls });

describe('projectWebTabs', () => {
  it('names a tab after its URL, numbers a repeated name, and keys it for the agent', () => {
    expect(projectWebTabs(project([
      { kind: 'web', url: 'https://app.example.com' },
      { kind: 'admin', url: 'https://admin.example.com' },
      { kind: 'admin', url: 'https://admin2.example.com' },
      { kind: 'other', url: 'https://vendors.example.com', label: 'Vendor portal' },
    ]))).toEqual([
      { key: 'web-app', name: 'Web app', url: 'https://app.example.com' },
      { key: 'admin-panel', name: 'Admin panel', url: 'https://admin.example.com' },
      { key: 'admin-panel-2', name: 'Admin panel 2', url: 'https://admin2.example.com' },
      { key: 'vendor-portal', name: 'Vendor portal', url: 'https://vendors.example.com' },
    ]);
  });

  it('keeps every key a valid browser tab label, even from a name that has none', () => {
    const tabs = projectWebTabs(project([
      { kind: 'other', url: 'https://a.example.com', label: '24/7 Support' },
      { kind: 'other', url: 'https://b.example.com', label: '販売' },
      { kind: 'other', url: 'https://c.example.com', label: 'Support' },
    ]));
    expect(tabs.map((t) => t.key)).toEqual(['support', 'site-2', 'support-3']);
    for (const t of tabs) expect(t.key).toMatch(/^[a-z][a-z0-9_-]*$/);
    expect(tabs.map((t) => t.name)).toEqual(['24/7 Support', '販売', 'Support']);
  });

  it('gives a project saved with only a start URL one tab', () => {
    expect(projectWebTabs({ platform: 'web', startUrl: 'https://shop.example.com' })).toEqual([{ key: 'web-app', name: 'Web app', url: 'https://shop.example.com' }]);
    expect(projectWebTabs({ platform: 'android' })).toEqual([]);
  });
});

describe('resolveWebTab', () => {
  const p = project([{ kind: 'web', url: 'https://app.example.com' }, { kind: 'admin', url: 'https://admin.example.com' }]);

  it('finds a tab by key or by name, in any case', () => {
    expect(resolveWebTab(p, 'admin-panel')?.url).toBe('https://admin.example.com');
    expect(resolveWebTab(p, ' Admin Panel ')?.url).toBe('https://admin.example.com');
    expect(resolveWebTab(p, 'WEB-APP')?.key).toBe('web-app');
  });

  it('finds nothing for a tab the project does not have', () => {
    expect(resolveWebTab(p, 'billing')).toBeUndefined();
  });
});
