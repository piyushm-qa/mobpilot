import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { FileCode2, FolderOutput, Play, Plus, Save, Square, Trash2, Wand2, FileText, CheckCircle2, XCircle } from 'lucide-react';
import { hasCompanionWeb, type Project, type Run, type Script } from '@mobpilot/shared';
import { del, post, subscribe } from '../../lib/api';
import { keys, useDevicePlatform, useScripts } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx, duration, timeAgo } from '../../lib/format';
import { first, rules, useValidation } from '../../lib/validate';
import { useApp } from '../../store/app';
import { Badge, Button, Dialog, EmptyState, Field, IconButton, Input, PageHeader, Select, confirmDialog, toast } from '../../ui';
import { BrandLoader } from '../../brand/Loader';

// Monaco is ~5 MB — load it only when a script is opened.
const CodeEditor = lazy(() => import('../../ui/CodeEditor').then((m) => ({ default: m.CodeEditor })));

export function ScriptsView({ project }: { project: Project }) {
  const scripts = useScripts(project.id);
  const { scriptId, go } = useApp();
  const list = scripts.data ?? [];
  const current = list.find((s) => s.id === scriptId) ?? list[0];
  const [creating, setCreating] = useState(false);
  const framework = project.platform === 'web' ? 'Playwright Test' : `Appium · WebdriverIO + TypeScript${project.startUrl ? ' (app) · Playwright Test (web panel)' : ''}`;

  return (
    <div className="flex h-full flex-col">
      <PageHeader icon={<FileCode2 size={17} />} title="Scripts" subtitle={`${framework} · each save creates a new version`}
        actions={<Button icon={<Plus size={14} />} onClick={() => setCreating(true)}>New script</Button>} />
      {scripts.loading && !scripts.data ? <div className="flex flex-1 items-center justify-center"><BrandLoader size={64} label="Loading scripts…" /></div> : list.length === 0 ? (
        <EmptyState icon={<FileCode2 size={20} />} title="No scripts yet"
          body={`Ask the agent to automate your test cases (Studio → New session → Automate test cases). It writes ${framework} code with Page Objects and runs it.`}
          action={<div className="flex gap-2"><Button variant="primary" icon={<Wand2 size={14} />} onClick={() => go('studio')}>Open Studio</Button><Button onClick={() => setCreating(true)}>Start from a template</Button></div>} />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[250px_1fr]">
          <div className="min-h-0 overflow-y-auto border-r border-line p-2">
            {list.map((s) => (
              <button key={s.id} type="button" onClick={() => go('scripts', { scriptId: s.id })}
                className={cx('mb-0.5 block w-full rounded-control px-3 py-2 text-left', current?.id === s.id ? 'bg-surface-3' : 'hover:bg-surface-2')}>
                <div className="flex items-center gap-2"><span className="truncate text-body-s font-medium">{s.name}</span><span className="ml-auto font-mono text-caption text-fg-3">v{s.version}</span></div>
                <div className="mt-0.5 truncate text-caption text-fg-3">{Object.keys(s.files).length} files · {s.covers.length ? s.covers.join(', ') : 'no linked cases'} · {timeAgo(s.updatedAt)}</div>
              </button>
            ))}
          </div>
          {current && <ScriptEditor key={`${current.id}:${current.version}`} project={project} script={current} />}
        </div>
      )}
      <NewScriptDialog open={creating} project={project} onClose={() => setCreating(false)} />
    </div>
  );
}

function ScriptEditor({ project, script }: { project: Project; script: Script }) {
  const deviceId = useApp((s) => s.deviceId);
  const go = useApp((s) => s.go);
  const files = useMemo(() => Object.keys(script.files).sort((a, b) => (a === script.entry ? -1 : b === script.entry ? 1 : a.localeCompare(b))), [script]);
  const [file, setFile] = useState(script.entry);
  const [draft, setDraft] = useState<Record<string, string>>(script.files);
  const [saving, setSaving] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);
  const outRef = useRef<HTMLPreElement>(null);
  const unsub = useRef<(() => void) | null>(null);
  useEffect(() => () => unsub.current?.(), []);
  const dirty = files.some((f) => draft[f] !== script.files[f]);
  const needsDevice = script.framework === 'appium-wdio' && !deviceId;
  // Appium scripts run on Android here; on an iPhone they need a Mac (export the project and run it there).
  const platform = useDevicePlatform(deviceId);
  const onIphone = script.framework === 'appium-wdio' && platform === 'ios';

  useEffect(() => { if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight; }, [output]);

  const save = async () => {
    setSaving(true);
    try {
      await post(`/projects/${project.id}/scripts`, { id: script.id, name: script.name, framework: script.framework, files: draft, entry: script.entry, covers: script.covers });
      invalidate(keys.scripts(project.id));
      toast('success', `Saved ${script.name} v${script.version + 1}`);
    } catch (e) { toast.error(e, 'Save failed'); } finally { setSaving(false); }
  };

  const start = async () => {
    setOutput(''); setRun(null); setRunning(true);
    try {
      const r = await post<Run>(`/projects/${project.id}/scripts/${script.id}/run`, { deviceId: deviceId ?? undefined });
      setRun(r);
      unsub.current?.();
      unsub.current = subscribe<{ kind: 'output'; text: string } | { kind: 'done'; run: Run }>(`/projects/${project.id}/runs/${r.id}/stream`, (ev) => {
        if (ev.kind === 'output') setOutput((o) => (o + ev.text).slice(-200_000));
        else { setRun(ev.run); setRunning(false); invalidate(keys.runs(project.id)); invalidate(keys.testCases(project.id)); }
      }, { once: true, onEnd: () => setRunning(false) });
    } catch (e) { setRunning(false); toast.error(e, 'Could not start the run'); }
  };
  const cancel = async () => { if (run) await post(`/projects/${project.id}/runs/${run.id}/cancel`).catch(() => {}); };

  const exportProject = async () => {
    const dir = await window.mobpilot.chooseDirectory('Export a runnable project to…');
    if (!dir) return;
    try {
      const r = await post<{ dir: string; files: string[] }>(`/projects/${project.id}/scripts/${script.id}/export`, { dir });
      toast('success', `Exported ${r.files.length} files`, r.dir);
      void window.mobpilot.showItemInFolder(r.dir);
    } catch (e) { toast.error(e, 'Export failed'); }
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `Delete ${script.name}?`, body: 'All versions are removed. Run history is kept.', danger: true, confirmLabel: 'Delete' }))) return;
    await del(`/projects/${project.id}/scripts/${script.id}`).catch((e) => toast.error(e));
    invalidate(keys.scripts(project.id));
  };
  const heal = async () => {
    if (!run) return;
    try {
      const s = await post<{ id: string }>(`/projects/${project.id}/sessions`, { mode: 'heal', scriptId: script.id, runId: run.id, deviceId: deviceId ?? undefined, goal: `Fix the failures of ${script.name} v${script.version}` });
      invalidate(keys.sessions(project.id));
      go('studio', { sessionId: s.id });
    } catch (e) { toast.error(e); }
  };

  const showPanel = running || run;
  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <div className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto">
          {files.map((f) => (
            <button key={f} type="button" onClick={() => setFile(f)} title={f}
              className={cx('flex shrink-0 items-center gap-1.5 rounded-tag px-2.5 py-1 font-mono text-caption', file === f ? 'bg-surface-3 text-fg' : 'text-fg-3 hover:text-fg-2')}>
              <FileText size={12} />{f.split('/').pop()}{draft[f] !== script.files[f] && <span className="h-1.5 w-1.5 rounded-full bg-warning" />}
            </button>
          ))}
        </div>
        <IconButton label="Delete script" onClick={() => void remove()}><Trash2 size={14} /></IconButton>
        <Button size="sm" icon={<FolderOutput size={13} />} onClick={() => void exportProject()}>Export project</Button>
        <Button size="sm" icon={<Save size={13} />} disabled={!dirty} loading={saving} onClick={() => void save()}>Save v{script.version + 1}</Button>
        {running
          ? <Button size="sm" variant="danger" icon={<Square size={11} className="fill-current" />} onClick={() => void cancel()}>Stop</Button>
          : <Button size="sm" variant="primary" icon={<Play size={12} />} disabled={needsDevice || onIphone || dirty} title={dirty ? 'Save first' : needsDevice ? 'Select a device in Studio' : onIphone ? 'On an iPhone, Appium needs a Mac: export the scripts and run them there, or select an Android device in Studio' : ''} onClick={() => void start()}>Run</Button>}
      </div>
      <div className="min-h-0 flex-1">
        <Suspense fallback={<div className="flex h-full items-center justify-center"><BrandLoader size={48} /></div>}>
          <CodeEditor path={`${script.id}/${file}`} value={draft[file] ?? ''} onChange={(v) => setDraft((d) => ({ ...d, [file]: v }))} />
        </Suspense>
      </div>
      {showPanel && (
        <div className="flex h-[38%] min-h-[180px] flex-col border-t border-line bg-surface-1">
          <div className="flex items-center gap-2 border-b border-line px-3 py-1.5">
            <span className="text-caption font-semibold">Run output</span>
            {running && <Badge tone="accent" dot>running</Badge>}
            {run && !running && <RunBadge run={run} />}
            {run && !running && run.tests.length > 0 && <span className="text-caption text-fg-3">{run.tests.filter((t) => t.status === 'passed').length}/{run.tests.length} passed · {duration(run.durationMs)}</span>}
            <div className="flex-1" />
            {run && !running && run.status === 'failed' && <Button size="sm" variant="primary" icon={<Wand2 size={13} />} onClick={() => void heal()}>Heal with agent</Button>}
            {run && !running && <Button size="sm" variant="ghost" onClick={() => go('runs', { runId: run.id })}>Open run</Button>}
          </div>
          {run && !running && run.tests.length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-b border-line px-3 py-2">
              {run.tests.map((t, i) => (
                <span key={i} className={cx('inline-flex items-center gap-1 rounded-tag px-2 py-0.5 text-caption', t.status === 'passed' ? 'bg-success-soft text-success' : t.status === 'failed' ? 'bg-danger-soft text-danger' : 'bg-surface-3 text-fg-3')}>
                  {t.status === 'passed' ? <CheckCircle2 size={11} /> : <XCircle size={11} />}{t.title.split(' › ').pop()}
                </span>
              ))}
            </div>
          )}
          <pre ref={outRef} className="min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-caption leading-[1.55] whitespace-pre-wrap text-fg-2">{output || (running ? 'Starting…' : run?.output || run?.error || '')}</pre>
        </div>
      )}
    </div>
  );
}

export function RunBadge({ run }: { run: Run }) {
  const tone = run.status === 'passed' ? 'success' : run.status === 'running' ? 'running' : run.status === 'queued' ? 'queued' : run.status === 'cancelled' ? 'skipped' : run.status === 'error' ? 'warning' : 'danger';
  return <Badge tone={tone} dot className="capitalize">{run.status === 'error' ? 'environment error' : run.status}{run.flaky ? ' · flaky' : ''}</Badge>;
}

// ─── Templates ──────────────────────────────────────────────────────────────

function appiumTemplate(name: string, pkg: string) {
  const cls = name.replace(/(^|[^a-zA-Z0-9])+([a-zA-Z0-9])/g, (_m, _a, c: string) => c.toUpperCase()).replace(/^./, (c) => c.toUpperCase()) || 'Home';
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'home';
  return {
    entry: `specs/${slug}.e2e.ts`,
    files: {
      [`pages/${slug}.page.ts`]: `/** Page Object for the ${name} screen. Prefer ~accessibility ids, then resource-ids. */\nclass ${cls}Page {\n  get title() { return $('android=new UiSelector().packageName("${pkg}")'); }\n\n  async waitForOpen() {\n    await this.title.waitForDisplayed({ timeout: 15_000 });\n  }\n}\n\nexport default new ${cls}Page();\n`,
      [`specs/${slug}.e2e.ts`]: `import ${cls}Page from '../pages/${slug}.page';\n\ndescribe('${name}', () => {\n  it('TC_GEN_001 opens the ${name} screen', async () => {\n    await ${cls}Page.waitForOpen();\n    await expect(${cls}Page.title).toBeDisplayed();\n  });\n});\n`,
    },
  };
}

function playwrightTemplate(name: string) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'home';
  return {
    entry: `tests/${slug}.spec.ts`,
    files: {
      [`tests/${slug}.spec.ts`]: `import { test, expect } from '@playwright/test';\n\ntest.describe('${name}', () => {\n  test('TC_GEN_001 loads the start page', async ({ page }) => {\n    await page.goto('/');\n    await expect(page).toHaveTitle(/.+/);\n  });\n});\n`,
    },
  };
}

function NewScriptDialog({ open, project, onClose }: { open: boolean; project: Project; onClose: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [web, setWeb] = useState(project.platform === 'web');
  const go = useApp((s) => s.go);
  const v = useValidation({ name: first(rules.required(name, 'Script name'), rules.max(name, 120, 'Script name'), name.trim() && !/[a-z0-9]/i.test(name) && 'Use at least one letter or digit') });
  const create = async () => {
    if (!v.check()) return;
    setBusy(true);
    try {
      const t = web ? playwrightTemplate(name) : appiumTemplate(name, project.appPackage ?? 'com.example');
      const s = await post<Script>(`/projects/${project.id}/scripts`, { name, framework: web ? 'playwright' : 'appium-wdio', ...t, covers: [] });
      invalidate(keys.scripts(project.id));
      go('scripts', { scriptId: s.id });
      setName('');
      onClose();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title="New script" description="Starts from a minimal template. The agent usually writes these for you."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void create()}>Create</Button></>}>
      <Field label="Name" required error={v.err('name')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Login" onKeyDown={(e) => { if (e.key === 'Enter') void create(); }} /></Field>
      {hasCompanionWeb(project) && (
        <Field label="Tests" required className="mt-3">
          <Select value={web ? 'web' : 'app'} onChange={(e) => setWeb(e.target.value === 'web')}>
            <option value="app">The app (Appium)</option>
            <option value="web">The web panel (Playwright)</option>
          </Select>
        </Field>
      )}
    </Dialog>
  );
}
