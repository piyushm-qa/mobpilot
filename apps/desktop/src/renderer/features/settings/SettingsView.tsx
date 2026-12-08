import { useEffect, useState } from 'react';
import { Bot, Cpu, Link2, Moon, Palette, Plug, Settings, ShieldCheck, Smartphone, Trash2, Webhook, Wrench } from 'lucide-react';
import type { AppSettings } from '@mobpilot/shared';
import { del, post, put } from '../../lib/api';
import { keys, useSettings, useWebhooks } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx } from '../../lib/format';
import { setTheme, themePref, type ThemePref } from '../../lib/theme';
import { useApp, type SettingsSection } from '../../store/app';
import { Badge, Button, Card, Field, IconButton, Input, PageHeader, Select, Switch, toast } from '../../ui';
import { InstallGuide } from '../setup/InstallGuide';
import { DoctorList } from '../setup/DoctorList';
import { IphoneSection } from './IphoneSection';
import { first, rules, useValidation } from '../../lib/validate';

type Section = SettingsSection;
const SECTIONS: { id: Section; label: string; icon: React.ReactNode }[] = [
  { id: 'environment', label: 'Environment', icon: <ShieldCheck size={15} /> },
  { id: 'iphone', label: 'iPhone', icon: <Smartphone size={15} /> },
  { id: 'drivers', label: 'Drivers', icon: <Cpu size={15} /> },
  { id: 'agent', label: 'Agent', icon: <Bot size={15} /> },
  { id: 'integrations', label: 'Integrations', icon: <Plug size={15} /> },
  { id: 'webhooks', label: 'Webhooks', icon: <Webhook size={15} /> },
  { id: 'appearance', label: 'Appearance', icon: <Palette size={15} /> },
];

async function saveSettings(patch: Partial<AppSettings> | Record<string, unknown>, msg = 'Settings saved') {
  try { await put('/settings', patch); invalidate(keys.settings); invalidate(keys.doctor); toast('success', msg); return true; }
  catch (e) { toast.error(e, 'Could not save'); return false; }
}

export function SettingsView() {
  const [section, setSection] = useState<Section>(() => useApp.getState().settingsSection ?? 'environment');
  return (
    <div className="flex h-full flex-col">
      <PageHeader icon={<Settings size={17} />} title="Settings" subtitle={`MobPilot v${window.mobpilot?.version ?? ''} · ${window.mobpilot?.platform ?? ''}`} />
      <div className="grid min-h-0 flex-1 grid-cols-[220px_1fr]">
        <nav aria-label="Settings sections" className="space-y-1 border-r border-line p-4">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" onClick={() => setSection(s.id)}
              aria-current={section === s.id ? 'page' : undefined}
              className={cx('flex h-10 w-full items-center gap-2.5 rounded-control px-3 text-body-s font-semibold transition-colors', section === s.id ? 'bg-accent-soft text-accent-text' : 'text-fg-2 hover:bg-surface-3 hover:text-fg')}>
              {s.icon}{s.label}
            </button>
          ))}
        </nav>
        <div className="min-h-0 overflow-y-auto">
          {/* Full width (a container, so sections can lay cards side by side when the pane is wide). */}
          <div className="@container px-8 py-7 animate-fade-in" key={section}>
            {section === 'environment' && <EnvironmentSection />}
            {section === 'iphone' && (
              <>
                <H title="iPhone" body="Test iPhone apps from this PC: go-ios talks to the iPhone over USB, and WebDriverAgent on the iPhone takes MobPilot's taps, typing and screenshots." />
                <IphoneSection save={saveSettings} />
              </>
            )}
            {section === 'drivers' && <DriversSection />}
            {section === 'agent' && <AgentSection />}
            {section === 'integrations' && <IntegrationsSection />}
            {section === 'webhooks' && <WebhooksSection />}
            {section === 'appearance' && <AppearanceSection />}
          </div>
        </div>
      </div>
    </div>
  );
}

function H({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-5 flex items-start gap-3">
      <div className="flex-1"><h2 className="text-title font-semibold">{title}</h2>{body && <p className="mt-1 text-label text-fg-3">{body}</p>}</div>
      {action}
    </div>
  );
}

function EnvironmentSection() {
  return (
    <>
      <H title="Environment" body="What this machine needs for agent sessions, Android, iPhone and web testing."
        action={<Button size="sm" icon={<Wrench size={13} />} onClick={() => useApp.getState().openSetup(true)}>Open setup guide</Button>} />
      <AndroidSdkField />
      <div className="mt-6"><DoctorList /></div>
      <InstallGuide />
    </>
  );
}

/** Android SDK location: used by the setup wizard and Settings. */
export function AndroidSdkField({ compact }: { compact?: boolean }) {
  const settings = useSettings().data;
  const [value, setValue] = useState('');
  useEffect(() => { setValue(settings?.androidHome ?? ''); }, [settings?.androidHome]);
  const browse = async () => {
    const dir = await window.mobpilot.chooseDirectory('Select your Android SDK folder');
    if (dir) { setValue(dir); await saveSettings({ androidHome: dir }, 'Android SDK path saved'); }
  };
  return (
    <Card className={cx('p-4', compact && 'bg-surface-1')}>
      <Field label="Android SDK location" hint="Folder that contains platform-tools/ and emulator/. Leave empty to use ANDROID_HOME or the default location.">
        <div className="flex gap-2">
          <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="~/Android/Sdk" className="font-mono" />
          <Button onClick={() => void browse()}>Browse…</Button>
          <Button variant="primary" disabled={value === (settings?.androidHome ?? '')} onClick={() => void saveSettings({ androidHome: value })}>Save</Button>
        </div>
      </Field>
    </Card>
  );
}

/** Which tool drives phones and web pages during testing. Exported scripts (Appium, Playwright Test) don't change. */
function DriversSection() {
  const s = useSettings().data;
  return (
    <>
      <H title="Drivers" body="The tools MobPilot uses to drive Android phones and web pages while the agent tests. Scripts you write and export (Appium and Playwright Test) are not affected." />
      <Card className="space-y-5 p-5">
        <Field label="Android phones" hint="agent-device reads the screen as an accessibility snapshot with a ref on each element, and measures frames and memory. If it can't run on this computer, MobPilot uses adb automatically. iPhones always use go-ios and WebDriverAgent.">
          <Select aria-label="Android phone driver" className="w-72" value={s?.phoneDriver ?? 'agent-device'}
            onChange={(e) => void saveSettings({ phoneDriver: e.target.value }, 'Phone driver saved')}>
            <option value="agent-device">agent-device (recommended)</option>
            <option value="adb">adb only</option>
          </Select>
        </Field>
        <Field label="Web pages" hint="agent-browser drives the page, gives the agent snapshots with refs and measures Web Vitals; Playwright stays attached to the same browser for the mirror, screenshots and recordings. If agent-browser can't run here, MobPilot uses Playwright automatically. Open pages restart with the new driver.">
          <Select aria-label="Web page driver" className="w-72" value={s?.webDriver ?? 'agent-browser'}
            onChange={(e) => void saveSettings({ webDriver: e.target.value }, 'Web driver saved')}>
            <option value="agent-browser">agent-browser (recommended)</option>
            <option value="playwright">Playwright only</option>
          </Select>
        </Field>
      </Card>
    </>
  );
}

function AgentSection() {
  const settings = useSettings().data;
  const [bin, setBin] = useState('');
  const [model, setModel] = useState('');
  const [port, setPort] = useState('');
  useEffect(() => { setBin(settings?.claudeBin ?? ''); setModel(settings?.agentModel ?? ''); setPort(String(settings?.appiumPort ?? 4723)); }, [settings]);
  const dirty = bin !== (settings?.claudeBin ?? '') || model !== (settings?.agentModel ?? '') || port !== String(settings?.appiumPort ?? 4723);
  return (
    <>
      <H title="Agent" body="MobPilot runs the Claude Code CLI as its QA agent, with built-in QA guides and the MobPilot MCP tools." />
      <Card className="space-y-4 p-5">
        <Field label="Claude Code executable" hint="Leave empty to use `claude` from PATH. Sign in once in a terminal with `claude`, then /login."><Input value={bin} onChange={(e) => setBin(e.target.value)} placeholder="claude" className="font-mono" /></Field>
        <Field label="Model" hint="Optional model alias or id passed to --model (e.g. opus, sonnet). Empty uses your Claude Code default."><Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="default" className="font-mono" /></Field>
        <Field label="Appium port" hint="The bundled Appium server listens on 127.0.0.1 at this port. Takes effect after restarting MobPilot."><Input value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} className="w-32 font-mono" /></Field>
        <div className="flex justify-end"><Button variant="primary" disabled={!dirty} onClick={() => void saveSettings({ claudeBin: bin, agentModel: model, appiumPort: Number(port) || 4723 })}>Save</Button></div>
        <div className="flex items-start justify-between gap-4 border-t border-line pt-4">
          <div>
            <div className="text-body-s font-medium">Save bugs automatically</div>
            <div className="text-caption text-fg-3">When the agent finds a bug it is saved straight away and testing continues. Turn off to review each bug (Save / Not a bug) before it is saved.</div>
          </div>
          <Switch label="Save bugs automatically" checked={settings?.autoSaveBugs ?? true}
            onChange={(v) => void saveSettings({ autoSaveBugs: v }, v ? 'Bugs will be saved automatically' : 'Bugs will wait for your review')} />
        </div>
      </Card>
    </>
  );
}

function IntegrationsSection() {
  const s = useSettings().data;
  return (
    <>
      <H title="Integrations" body="File bugs straight into your tracker with steps, environment and screenshots attached, and set up voice input. Tokens and keys are encrypted with the OS keychain." />
      <div className="grid items-start gap-4 @5xl:grid-cols-2">
        <JiraCard s={s} />
        <ClickUpCard s={s} />
        <VoiceCard s={s} />
      </div>
    </>
  );
}

/** Speech to text for the mic in the message boxes: Groq's hosted Whisper with a key, otherwise Whisper on this PC. */
function VoiceCard({ s }: { s?: AppSettings }) {
  const on = !!s?.voice?.hasGroqKey;
  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center gap-2"><span className="text-body-s font-semibold">Voice input (speech to text)</span>{on ? <Badge tone="success">Groq</Badge> : <Badge>faster-whisper on this PC</Badge>}</div>
      <p className="text-label text-fg-3">
        {on ? 'Click the mic, speak, click again: the recording goes to Groq (whisper-large-v3-turbo) and the exact text is added to the message box.'
          : 'Click the mic, speak, click again: faster-whisper on this PC writes the exact text into the message box. The audio stays here. Optional: add a Groq API key to send recordings to Groq instead.'}
      </p>
      <SecretInput name="groqApiKey" has={on} label="Groq API key (console.groq.com → API Keys)" />
    </Card>
  );
}

function SecretInput({ name, has, label }: { name: 'jiraToken' | 'clickupToken' | 'groqApiKey'; has?: boolean; label: string }) {
  const [v, setV] = useState('');
  const save = async (value: string | null) => {
    try { await put(`/settings/secrets/${name}`, { value }); invalidate(keys.settings); setV(''); toast('success', value ? 'Token saved' : 'Token removed'); }
    catch (e) { toast.error(e); }
  };
  return (
    <Field label={label} required hint={has ? 'A token is stored. Enter a new one to replace it.' : undefined}>
      <div className="flex gap-2">
        <Input type="password" value={v} onChange={(e) => setV(e.target.value)} placeholder={has ? '••••••••••••' : 'Paste API token'} className="font-mono" />
        <Button disabled={!v} onClick={() => void save(v)}>Save token</Button>
        {has && <Button variant="ghost" onClick={() => void save(null)}>Remove</Button>}
      </div>
    </Field>
  );
}

function TestButton({ system }: { system: 'jira' | 'clickup' }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button size="sm" variant="outline" loading={busy} icon={<Link2 size={13} />} onClick={async () => {
 setBusy(true);
 try { const r = await post<{ ok: boolean; message: string }>(`/integrations/${system}/test`); toast(r.ok ? 'success' : 'error', r.ok ? 'Connection works' : 'Connection failed', r.message); }
 catch (e) { toast.error(e); } finally { setBusy(false); }
 }}>Test connection</Button>
  );
}

function JiraCard({ s }: { s?: AppSettings }) {
  const [d, setD] = useState({ baseUrl: '', email: '', projectKey: '', issueType: 'Bug' });
  useEffect(() => { if (s?.jira) setD({ baseUrl: s.jira.baseUrl, email: s.jira.email, projectKey: s.jira.projectKey, issueType: s.jira.issueType || 'Bug' }); }, [s?.jira]);
  const v = useValidation({
    baseUrl: first(rules.required(d.baseUrl, 'Site URL'), d.baseUrl && rules.url(d.baseUrl)),
    email: first(rules.required(d.email, 'Account email'), d.email && rules.email(d.email)),
    projectKey: first(rules.required(d.projectKey, 'Project key'), d.projectKey && !/^[A-Z][A-Z0-9_]{1,9}$/.test(d.projectKey) && 'Project keys are 2–10 capital letters/digits, e.g. APP'),
    issueType: rules.required(d.issueType, 'Issue type'),
  });
  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center gap-2"><span className="text-body-s font-semibold">Jira Cloud</span>{s?.jira?.hasToken ? <Badge tone="success">connected</Badge> : <Badge>not configured</Badge>}<div className="flex-1" /><TestButton system="jira" /></div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Site URL" required error={v.err('baseUrl')}><Input value={d.baseUrl} onChange={(e) => setD({ ...d, baseUrl: e.target.value.trim() })} placeholder="https://acme.atlassian.net" /></Field>
        <Field label="Account email" required error={v.err('email')}><Input value={d.email} onChange={(e) => setD({ ...d, email: e.target.value.trim() })} placeholder="qa@acme.com" /></Field>
        <Field label="Project key" required error={v.err('projectKey')}><Input value={d.projectKey} onChange={(e) => setD({ ...d, projectKey: e.target.value.trim().toUpperCase() })} placeholder="APP" className="font-mono" /></Field>
        <Field label="Issue type" required error={v.err('issueType')}><Input value={d.issueType} onChange={(e) => setD({ ...d, issueType: e.target.value })} placeholder="Bug" /></Field>
      </div>
      <div className="flex justify-end"><Button variant="primary" onClick={() => { if (v.check()) void saveSettings({ jira: d }); }}>Save</Button></div>
      <SecretInput name="jiraToken" has={s?.jira?.hasToken} label="API token (id.atlassian.com → Security → API tokens)" />
    </Card>
  );
}

function ClickUpCard({ s }: { s?: AppSettings }) {
  const [listId, setListId] = useState('');
  useEffect(() => { setListId(s?.clickup?.listId ?? ''); }, [s?.clickup?.listId]);
  const v = useValidation({ listId: first(rules.required(listId, 'List ID'), listId && !/^[\w-]{3,40}$/.test(listId) && 'Paste only the list id, e.g. 901234567') });
  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center gap-2"><span className="text-body-s font-semibold">ClickUp</span>{s?.clickup?.hasToken ? <Badge tone="success">connected</Badge> : <Badge>not configured</Badge>}<div className="flex-1" /><TestButton system="clickup" /></div>
      <Field label="List ID" required error={v.err('listId')} hint="Open the list in ClickUp → ⋯ → Copy link; the number at the end is the list id.">
        <div className="flex gap-2"><Input value={listId} onChange={(e) => setListId(e.target.value.trim())} placeholder="901234567" className="font-mono" /><Button variant="primary" onClick={() => { if (v.check()) void saveSettings({ clickup: { listId } }); }}>Save</Button></div>
      </Field>
      <SecretInput name="clickupToken" has={s?.clickup?.hasToken} label="Personal API token (Settings → Apps)" />
    </Card>
  );
}

function WebhooksSection() {
  const hooks = useWebhooks();
  const [url, setUrl] = useState('');
  const v = useValidation({ url: first(rules.required(url, 'Webhook URL'), url && rules.url(url)) });
  const add = async () => {
    if (!v.check()) return;
    try { await post('/webhooks', { url }); setUrl(''); invalidate(keys.webhooks); toast('success', 'Webhook added'); } catch (e) { toast.error(e); }
  };
  return (
    <>
      <H title="Webhooks" body="MobPilot POSTs JSON to these URLs on run.finished, bug.created, bug.updated (closed, reopened or retested), script.saved and device events (Slack, Teams or CI via a relay)." />
      <Card className="p-5">
        <Field label="Webhook URL" required error={v.err('url')}>
          <div className="flex gap-2"><Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.example.com/mobpilot" onKeyDown={(e) => { if (e.key === 'Enter') void add(); }} /><Button variant="primary" onClick={() => void add()}>Add</Button></div>
        </Field>
        <div className="mt-4 divide-y divide-line">
          {(hooks.data ?? []).length === 0 && <div className="py-3 text-label text-fg-3">No webhooks yet.</div>}
          {(hooks.data ?? []).map((h) => (
            <div key={h.id} className="flex items-center gap-3 py-2.5">
              <Webhook size={14} className="text-fg-3" /><span className="min-w-0 flex-1 truncate font-mono text-label">{h.url}</span>
              <IconButton size="sm" label="Remove" onClick={() => void del(`/webhooks/${h.id}`).then(() => invalidate(keys.webhooks))}><Trash2 size={13} /></IconButton>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

function AppearanceSection() {
  const [pref, setPref] = useState<ThemePref>(themePref());
  const pick = (p: ThemePref) => { setPref(p); setTheme(p); };
  return (
    <>
      <H title="Appearance" />
      <Card className="p-5">
        <div className="mb-3 flex items-center gap-2 text-body-s font-medium"><Moon size={14} /> Theme</div>
        <div className="grid grid-cols-3 gap-2">
          {(['light', 'dark', 'system'] as const).map((p) => (
            <button key={p} type="button" onClick={() => pick(p)}
              className={cx('rounded-card border p-3 text-left capitalize transition-colors', pref === p ? 'border-accent bg-accent-soft' : 'border-line hover:border-line-strong')}>
              <div className={cx('mb-2 h-14 rounded-control border border-line', p === 'dark' ? 'bg-[#0e0b1e]' : p === 'light' ? 'bg-[#f7f6fb]' : 'bg-gradient-to-r from-[#f7f6fb] to-[#0e0b1e]')} />
              <span className="text-body-s">{p}</span>
            </button>
          ))}
        </div>
      </Card>
    </>
  );
}
