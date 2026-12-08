import { useState } from 'react';
import { Globe, Plus, Smartphone, TabletSmartphone, X } from 'lucide-react';
import { LIMITS, MAX_PROJECT_URLS, PROJECT_URL_KINDS, projectUrls, type Project, type ProjectInput, type ProjectUrl, type ProjectUrlKind } from '@mobpilot/shared';
import { post, put } from '../../lib/api';
import { keys } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { AppPicker } from './AppPicker';
import { cx } from '../../lib/format';
import { Badge, Button, CharCount, ErrorNote, Field, FieldError, IconButton, Input, Select, Textarea } from '../../ui';
import { first, rules, useValidation } from '../../lib/validate';

type UrlRow = { kind: ProjectUrlKind; url: string; label: string };
/** Which apps a mobile project has. Stored as the IDs themselves: `platform: 'android'` means "mobile app". */
export type MobileApps = 'android' | 'ios' | 'both';
type Draft = Pick<ProjectInput, 'name' | 'platform' | 'env' | 'module' | 'description' | 'agentInstructions'> & { apps: MobileApps; appPackage: string; appActivity: string; iosBundleId: string; webUrls: UrlRow[] };

const blank: Draft = { name: '', platform: 'android', apps: 'android', appPackage: '', appActivity: '', iosBundleId: '', webUrls: [], env: 'Dev', module: 'GEN', description: '', agentInstructions: '' };

/** The apps a saved project has, read from its IDs. */
export function mobileAppsOf(p: Pick<Project, 'appPackage' | 'iosBundleId'>): MobileApps {
  return p.iosBundleId ? (p.appPackage ? 'both' : 'ios') : 'android';
}

const TYPES = [
  { key: 'android', platform: 'android', apps: 'android', title: 'Android app', sub: 'Phones and emulators · Appium scripts', icon: <Smartphone size={18} /> },
  { key: 'ios', platform: 'android', apps: 'ios', title: 'iOS app', sub: 'iPhones over USB', icon: <Smartphone size={18} /> },
  { key: 'both', platform: 'android', apps: 'both', title: 'Android and iOS app', sub: 'One project, shared test cases and bugs', icon: <TabletSmartphone size={18} /> },
  { key: 'web', platform: 'web', apps: 'android', title: 'Website / web app', sub: 'Playwright Test scripts', icon: <Globe size={18} /> },
] as const;
const toRow = (u: ProjectUrl): UrlRow => ({ kind: u.kind, url: u.url, label: u.label ?? '' });

/** First problem in the URL list, in words, or false. */
export function urlListError(rows: UrlRow[], platform: Draft['platform']): string | false {
  if (platform === 'web' && !rows.length) return 'Add the URL of the website under test';
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const n = rows.length > 1 ? `URL ${i + 1}: ` : '';
    const url = r.url.trim();
    if (!url) return `${n}enter the URL, or remove this row`;
    let ok = false;
    try { const u = new URL(url); ok = (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname; } catch { ok = false; }
    if (!ok) return `${n}enter a full address starting with https:// or http://`;
    const key = url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) return `${n}this URL is already in the list`;
    seen.add(key);
    if (r.kind === 'other' && r.label.length > 60) return `${n}keep the name under 60 characters`;
  }
  return false;
}

export function ProjectForm({ project, onSaved, onCancel, submitLabel }: { project?: Project; onSaved: (p: Project) => void; onCancel?: () => void; submitLabel?: string }) {
  const [d, setD] = useState<Draft>(() => project ? {
    ...blank, ...project, apps: mobileAppsOf(project), appPackage: project.appPackage ?? '', appActivity: project.appActivity ?? '', iosBundleId: project.iosBundleId ?? '', webUrls: projectUrls(project).map(toRow),
  } : blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));


  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = {
        name: d.name, platform: d.platform, env: d.env, module: d.module, description: d.description, agentInstructions: d.agentInstructions,
        // The app left out is cleared, so switching an Android project to iOS-only removes its package.
        ...(d.platform === 'android' ? {
          appPackage: d.apps === 'ios' ? '' : d.appPackage.trim(),
          appActivity: d.apps === 'ios' ? '' : d.appActivity,
          iosBundleId: d.apps === 'android' ? '' : d.iosBundleId.trim(),
        } : {}),
        webUrls: d.webUrls.map((u) => ({ kind: u.kind, url: u.url.trim(), ...(u.kind === 'other' && u.label.trim() ? { label: u.label.trim() } : {}) })),
      };
      const saved = project ? await put<Project>(`/projects/${project.id}`, body) : await post<Project>('/projects', body);
      invalidate(keys.projects);
      invalidate(keys.project(saved.id));
      onSaved(saved);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const v = useValidation({
    name: first(rules.required(d.name, 'Project name'), rules.max(d.name, LIMITS.projectName, 'Project name')),
    description: rules.max(d.description, LIMITS.projectDescription, 'Description'),
    agentInstructions: rules.max(d.agentInstructions, LIMITS.agentInstructions, 'Agent instructions'),
    // Each app the project has needs its ID; the connected phone decides which one the agent tests.
    appPackage: d.platform === 'android' && d.apps !== 'ios' && first(rules.required(d.appPackage, 'Android package'), rules.packageName(d.appPackage)),
    iosBundleId: d.platform === 'android' && d.apps !== 'android' && first(rules.required(d.iosBundleId, 'iOS bundle ID'), rules.bundleId(d.iosBundleId)),
    webUrls: urlListError(d.webUrls, d.platform),
    module: first(rules.required(d.module, 'Module code'), !/^[A-Z0-9]{1,12}$/.test(d.module) && 'Use 1–12 capital letters or digits'),
    appActivity: d.platform === 'android' && d.apps !== 'ios' && d.appActivity.trim() !== '' && !/^[.\w$]+$/.test(d.appActivity.trim()) && 'Use an activity like .MainActivity',
  });

  return (
    <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); if (v.check()) void submit(); }}>
      <Field label="Project name" required error={v.err('name')}><Input autoFocus value={d.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Shopper app — release 4.2" /></Field>

      <div>
        <span className="mb-1.5 block text-caption font-medium text-fg-2">What are you testing?</span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {TYPES.map((t) => {
            const on = t.platform === 'web' ? d.platform === 'web' : d.platform === 'android' && d.apps === t.apps;
            // A saved project keeps its kind (mobile or web); a mobile one can still add or drop an app.
            const locked = !!project && project.platform !== t.platform;
            return (
              <button key={t.key} type="button" disabled={locked} aria-pressed={on}
                onClick={() => setD((x) => ({ ...x, platform: t.platform, apps: t.apps, webUrls: t.platform === 'web' && !x.webUrls.length ? [{ kind: 'web', url: '', label: '' }] : x.webUrls }))}
                className={cx('flex min-w-0 items-center gap-3 rounded-card border px-3.5 py-3 text-left transition-colors disabled:opacity-60',
                  on ? 'border-accent bg-accent-soft' : 'border-line bg-surface-1 hover:border-line-strong')}>
                <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-control', on ? 'bg-accent text-white' : 'bg-surface-3 text-fg-2')}>{t.icon}</span>
                <span className="min-w-0"><span className="block text-body-s font-medium">{t.title}</span><span className="block text-caption text-fg-3">{t.sub}</span></span>
              </button>
            );
          })}
        </div>
      </div>

      {d.platform === 'android' && (
        // minmax(0, 1fr): a long package name or device line must not push the second column off the dialog.
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
          {d.apps !== 'ios' && (<>
            <div className={cx('min-w-0', v.err('appPackage') && 'mp-invalid')}>
              <span className="mb-1.5 flex items-center gap-0.5 text-caption font-medium text-fg-2">Android package<span className="text-danger" aria-hidden="true">*</span></span>
              <AppPicker platform="android" label="Android package" value={d.appPackage} onChange={(pkg) => set('appPackage', pkg)} />
              {v.err('appPackage') && <FieldError>{v.err('appPackage')}</FieldError>}
            </div>
            <Field className="min-w-0" label="Launch activity" error={v.err('appActivity')}><Input value={d.appActivity} onChange={(e) => set('appActivity', e.target.value)} placeholder=".MainActivity" className="font-mono" /></Field>
          </>)}
          {d.apps !== 'android' && (
            <div className={cx('min-w-0 sm:col-span-2', v.err('iosBundleId') && 'mp-invalid')}>
              <span className="mb-1.5 flex items-center gap-0.5 text-caption font-medium text-fg-2">iOS bundle ID<span className="text-danger" aria-hidden="true">*</span></span>
              <AppPicker platform="ios" label="iOS bundle ID" value={d.iosBundleId} onChange={(id) => set('iosBundleId', id)} />
              {v.err('iosBundleId')
                ? <FieldError>{v.err('iosBundleId')}</FieldError>
                : <span className="mt-1 block text-caption text-fg-3">The iPhone itself is set up once, in Settings → iPhone, and works for every project.</span>}
            </div>
          )}
          {d.apps === 'both' && <p className="text-caption text-fg-3 sm:col-span-2">The connected phone decides which app the agent tests. Test cases and bugs are shared.</p>}
        </div>
      )}

      <UrlList platform={d.platform} rows={d.webUrls} error={v.err('webUrls')} onChange={(rows) => set('webUrls', rows)} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Environment" required>
          <Select value={d.env} onChange={(e) => set('env', e.target.value as Draft['env'])}><option>Dev</option><option>UAT</option><option>Prod</option></Select>
        </Field>
        <Field label="Default module code" required error={v.err('module')} hint="Used in test ids, e.g. TC_LOGIN_001">
          <Input value={d.module} maxLength={12} onChange={(e) => set('module', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} className="font-mono" />
        </Field>
      </div>
      <Field label="Description" error={v.err('description')}
        hint={d.description.length > 4000
          ? 'Long text is fine, but for a full SOW / PRD upload the file under Documents: the agent reads documents in full and can cite sections.'
          : 'What the product does — gives the agent context.'}>
        <Textarea rows={d.description.length> 600 ? 6 : 2} value={d.description} onChange={(e) => set('description', e.target.value)} placeholder="Grocery delivery app: browse, cart, checkout with cards and UPI…" />
        <CharCount value={d.description} max={LIMITS.projectDescription} soft={2000} />
      </Field>
      <Field label="Standing instructions for the agent" error={v.err('agentInstructions')} hint="Rules that apply to every session (test accounts, areas to avoid, conventions).">
        <Textarea rows={3} value={d.agentInstructions} onChange={(e) => set('agentInstructions', e.target.value)} placeholder="Never place real orders. Use test card 4111 1111 1111 1111…" />
        <CharCount value={d.agentInstructions} max={LIMITS.agentInstructions} soft={2000} />
      </Field>
      <ErrorNote error={error} />
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        {v.count > 0 && <span className="mr-auto text-caption text-danger">Fix {v.count} field{v.count > 1 ? 's' : ''} to continue</span>}
        {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" variant="primary" loading={busy}>{submitLabel ?? (project ? 'Save changes' : 'Create project')}</Button>
      </div>
    </form>
  );
}

/**
 * The product's web URLs: the web version of the app, an admin panel, other portals. The first one is
 * the main URL (the browser opens it first; web scripts start from it).
 */
function UrlList({ platform, rows, error, onChange }: { platform: Draft['platform']; rows: UrlRow[]; error?: string; onChange: (rows: UrlRow[]) => void }) {
  const update = (i: number, patch: Partial<UrlRow>): void => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const web = platform === 'web';
  const nextKind = (): ProjectUrlKind => (!rows.some((r) => r.kind === 'web') ? 'web' : !rows.some((r) => r.kind === 'admin') ? 'admin' : 'other');
  const add = (): void => onChange([...rows, { kind: nextKind(), url: '', label: '' }]);
  return (
    <div className={cx('min-w-0', error && 'mp-invalid')}>
      <span className="mb-1.5 flex items-center gap-0.5 text-caption font-medium text-fg-2">
        {web ? 'Website URLs' : 'Web URLs'}
        {web ? <span className="text-danger" aria-hidden="true">*</span> : <span className="ml-1 font-normal text-fg-3">(optional)</span>}
      </span>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-1 gap-2 rounded-control border border-line p-2 sm:grid-cols-[170px_minmax(0,1fr)_auto] sm:items-center sm:border-0 sm:p-0">
            <Select value={r.kind} aria-label={`Type of URL ${i + 1}`} onChange={(e) => update(i, { kind: e.target.value as ProjectUrlKind })}>
              {PROJECT_URL_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
            </Select>
            <div className="flex min-w-0 gap-2">
              {r.kind === 'other' && (
                <Input value={r.label} onChange={(e) => update(i, { label: e.target.value })} placeholder="Name, e.g. Vendor portal" aria-label={`Name of URL ${i + 1}`} className="w-40 min-w-0 shrink" />
              )}
              <Input value={r.url} onChange={(e) => update(i, { url: e.target.value.trim() })} aria-label={`URL ${i + 1}`} className="min-w-0 flex-1 font-mono"
 placeholder={r.kind === 'admin' ? 'https://admin.staging.example.com' : 'https://staging.example.com'} />
            </div>
            <div className="flex items-center justify-end gap-1.5">
              {i === 0 && rows.length > 1 && <Badge tone="accent">Main</Badge>}
              <IconButton size="sm" label={`Remove URL ${i + 1}`} disabled={web && rows.length === 1} onClick={() => onChange(rows.filter((_, j) => j !== i))}><X size={13} /></IconButton>
            </div>
          </div>
        ))}
        <Button size="sm" variant="ghost" icon={<Plus size={13} />} disabled={rows.length>= MAX_PROJECT_URLS} onClick={add}>
          {rows.length ? 'Add another URL' : 'Add a web URL'}
        </Button>
      </div>
      {error ? <FieldError>{error}</FieldError> : (
        <span className="mt-1 block text-caption text-fg-3">
          {web
            ? 'The site under test first (tests start there), then any admin panel or other portal on the same backend.'
            : 'Add the web version of the app, the admin panel or any other portal on the same backend. The agent tests them with the app: admin creates data → the app shows it, and each feature works the same on the web and in the app.'}
        </span>
      )}
    </div>
  );
}
