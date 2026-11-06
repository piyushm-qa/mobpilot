import { useState } from 'react';
import { Globe, Smartphone } from 'lucide-react';
import { LIMITS, type Project, type ProjectInput } from '@mobpilot/shared';
import { post, put } from '../../lib/api';
import { keys } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { AppPicker } from './AppPicker';
import { cx } from '../../lib/format';
import { Button, CharCount, ErrorNote, Field, FieldError, Input, Select, Textarea } from '../../ui';
import { first, rules, useValidation } from '../../lib/validate';

type Draft = Pick<ProjectInput, 'name' | 'platform' | 'env' | 'module' | 'description' | 'agentInstructions'> & { appPackage: string; appActivity: string; startUrl: string };

const blank: Draft = { name: '', platform: 'android', appPackage: '', appActivity: '', startUrl: '', env: 'Dev', module: 'GEN', description: '', agentInstructions: '' };

export function ProjectForm({ project, onSaved, onCancel, submitLabel }: { project?: Project; onSaved: (p: Project) => void; onCancel?: () => void; submitLabel?: string }) {
  const [d, setD] = useState<Draft>(() => project ? {
    ...blank, ...project, appPackage: project.appPackage ?? '', appActivity: project.appActivity ?? '', startUrl: project.startUrl ?? '',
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
        ...(d.platform === 'android' ? { appPackage: d.appPackage, appActivity: d.appActivity } : {}),
        startUrl: d.startUrl,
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
    appPackage: d.platform === 'android' && first(rules.required(d.appPackage, 'App under test'), d.appPackage.trim() && rules.packageName(d.appPackage)),
    startUrl: d.platform === 'web' ? first(rules.required(d.startUrl, 'Start URL'), d.startUrl.trim() && rules.url(d.startUrl)) : d.startUrl.trim() !== '' && rules.url(d.startUrl),
    module: first(rules.required(d.module, 'Module code'), !/^[A-Z0-9]{1,12}$/.test(d.module) && 'Use 1–12 capital letters or digits'),
    appActivity: d.platform === 'android' && d.appActivity.trim() !== '' && !/^[.\w$]+$/.test(d.appActivity.trim()) && 'Use an activity like .MainActivity',
  });

  return (
    <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); if (v.check()) void submit(); }}>
      <Field label="Project name" required error={v.err('name')}><Input autoFocus value={d.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Shopper app — release 4.2" /></Field>

      <div>
        <span className="mb-1.5 block text-[12px] font-medium text-fg-2">What are you testing?</span>
        <div className="grid grid-cols-2 gap-2">
          {([['android', 'Android app', 'Appium + WebdriverIO scripts', <Smartphone key="a" size={18} />], ['web', 'Website / web app', 'Playwright Test scripts', <Globe key="w" size={18} />]] as const).map(([v, t, s, icon]) => (
            <button key={v} type="button" disabled={!!project} onClick={() => set('platform', v)}
              className={cx('flex items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors disabled:opacity-60',
                d.platform === v ? 'border-accent bg-accent-soft' : 'border-line bg-surface-1 hover:border-line-strong')}>
              <span className={cx('flex h-9 w-9 items-center justify-center rounded-lg', d.platform === v ? 'bg-accent text-white' : 'bg-surface-3 text-fg-2')}>{icon}</span>
              <span><span className="block text-[13px] font-medium">{t}</span><span className="block text-[12px] text-fg-3">{s}</span></span>
            </button>
          ))}
        </div>
      </div>

      {d.platform === 'android' ? (
        <div className="grid grid-cols-[1fr_200px] items-end gap-3">
          <div className={v.err('appPackage') ? 'mp-invalid' : ''}>
            <span className="mb-1.5 flex items-center gap-0.5 text-[12px] font-medium text-fg-2">App under test<span className="text-danger">*</span></span>
            <AppPicker value={d.appPackage} onChange={(pkg) => set('appPackage', pkg)} />
            {v.err('appPackage') && <FieldError>{v.err('appPackage')}</FieldError>}
          </div>
          <Field label="Launch activity" error={v.err('appActivity')}><Input value={d.appActivity} onChange={(e) => set('appActivity', e.target.value)} placeholder=".MainActivity" className="font-mono" /></Field>
          <Field className="col-span-2" label="Admin panel / web app URL" error={v.err('startUrl')}
            hint="If the app has a web side on the same backend, the agent tests both together, e.g. admin creates data → the app shows it.">
            <Input value={d.startUrl} onChange={(e) => set('startUrl', e.target.value.trim())} placeholder="https://admin.staging.example.com" className="font-mono" />
          </Field>
        </div>
      ) : (
        <Field label="Start URL" required error={v.err('startUrl')} hint="The page each test starts from"><Input value={d.startUrl} onChange={(e) => set('startUrl', e.target.value.trim())} placeholder="https://staging.example.com" className="font-mono" /></Field>
      )}

      <div className="grid grid-cols-2 gap-3">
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
        <Textarea rows={d.description.length > 600 ? 6 : 2} value={d.description} onChange={(e) => set('description', e.target.value)} placeholder="Grocery delivery app: browse, cart, checkout with cards and UPI…" />
        <CharCount value={d.description} max={LIMITS.projectDescription} soft={2000} />
      </Field>
      <Field label="Standing instructions for the agent" error={v.err('agentInstructions')} hint="Rules that apply to every session (test accounts, areas to avoid, conventions).">
        <Textarea rows={3} value={d.agentInstructions} onChange={(e) => set('agentInstructions', e.target.value)} placeholder="Never place real orders. Use test card 4111 1111 1111 1111…" />
        <CharCount value={d.agentInstructions} max={LIMITS.agentInstructions} soft={2000} />
      </Field>
      <ErrorNote error={error} />
      <div className="flex justify-end gap-2 pt-1">
        {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
        {v.count > 0 && <span className="mr-auto text-[12px] text-danger">Fix {v.count} field{v.count > 1 ? 's' : ''} to continue</span>}
        <Button type="submit" variant="primary" loading={busy}>{submitLabel ?? (project ? 'Save changes' : 'Create project')}</Button>
      </div>
    </form>
  );
}
