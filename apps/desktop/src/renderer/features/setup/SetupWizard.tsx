import { useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Bot, Cable, Check, FolderPlus, ShieldCheck, Smartphone, Sparkles, Usb } from 'lucide-react';
import { post, put } from '../../lib/api';
import { keys, useDevices, useDoctor, useEmulators, useProjects } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx } from '../../lib/format';
import { useApp } from '../../store/app';
import { Badge, Button, Card, RefreshButton, StatusDot, toast } from '../../ui';
import { BrandWaves, LogoLockup, LogoMark } from '../../brand/Logo';
import { DoctorList, doctorSummary } from './DoctorList';
import { InstallGuide } from './InstallGuide';
import { ProjectForm } from '../projects/ProjectForm';
import { AndroidSdkField } from '../settings/SettingsView';

const STEPS = [
  { id: 'welcome', label: 'Welcome', icon: <Sparkles size={15} /> },
  { id: 'env', label: 'Environment', icon: <ShieldCheck size={15} /> },
  { id: 'device', label: 'Device', icon: <Smartphone size={15} /> },
  { id: 'project', label: 'First project', icon: <FolderPlus size={15} /> },
] as const;
type Step = (typeof STEPS)[number]['id'];

/** First-run guide: checks what this machine needs, helps fix it, then creates a project. */
export function SetupWizard() {
  const [step, setStep] = useState<Step>('welcome');
  const idx = STEPS.findIndex((s) => s.id === step);
  const doctor = useDoctor();
  const projects = useProjects();
  const { blocking } = doctorSummary(doctor.data);

  const finish = async (projectId?: string) => {
    await put('/settings', { onboardingDone: true }).catch(() => {});
    invalidate(keys.settings);
    const app = useApp.getState();
    if (projectId) app.go('studio', { projectId });
    app.openSetup(false);
  };

  const next = () => setStep(STEPS[Math.min(idx + 1, STEPS.length - 1)]!.id);
  const back = () => setStep(STEPS[Math.max(idx - 1, 0)]!.id);

  return (
    <div className="flex h-full bg-bg">
      <aside className="flex w-[280px] shrink-0 flex-col border-r border-line bg-surface-1 p-6">
        <LogoLockup height={30} />
        <div className="mt-2 text-caption text-fg-3">Setup guide · v{window.mobpilot?.version}</div>
        <ol className="mt-10 space-y-1">
          {STEPS.map((s, i) => (
            <li key={s.id}>
              <button type="button" onClick={() => setStep(s.id)}
                className={cx('flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-left text-body-s transition-colors',
                  s.id === step ? 'bg-surface-3 font-medium text-fg' : 'text-fg-3 hover:text-fg-2')}>
                <span className={cx('flex h-6 w-6 items-center justify-center rounded-full border text-caption',
                  i < idx ? 'border-success bg-success text-white' : s.id === step ? 'border-accent text-accent' : 'border-line-strong')}>
                  {i < idx ? <Check size={12} strokeWidth={3} /> : i + 1}
                </span>
                {s.label}
                {s.id === 'env' && doctor.data && <span className="ml-auto">{blocking.length ? <Badge tone="danger">{blocking.length}</Badge> : <Check size={14} className="text-success" />}</span>}
              </button>
            </li>
          ))}
        </ol>
        <div className="flex-1" />
        <button type="button" className="text-left text-caption text-fg-3 hover:text-fg-2" onClick={() => void finish()}>Skip setup for now →</button>
        <BrandWaves className="-mx-6 -mb-6 mt-5 block h-32 w-[calc(100%+48px)] max-w-none shrink-0" />
      </aside>

      <section className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[760px] px-10 py-12 animate-fade-in" key={step}>
          {step === 'welcome' && <Welcome />}
          {step === 'env' && (
            <>
              <StepHead title="Check your environment" body="MobPilot needs a few tools on this machine. Required items are marked; each one has instructions, and some have a one-click fix." />
              <AndroidSdkField compact />
              <div className="mt-6"><DoctorList /></div>
              <InstallGuide />
            </>
          )}
          {step === 'device' && <DeviceStep />}
          {step === 'project' && (
            <>
              <StepHead title="Create your first project" body="You can add your SOW / PRD documents right after this. The agent reads them and asks you questions before it starts testing." />
              {projects.data && projects.data.length > 0 && (
                <Card className="mb-5 flex items-center gap-3 px-4 py-3">
                  <Check size={16} className="text-success" />
                  <span className="text-body-s">You already have {projects.data.length} project{projects.data.length > 1 ? 's' : ''}.</span>
                  <div className="flex-1" />
                  <Button size="sm" onClick={() => void finish()}>Go to projects</Button>
                </Card>
              )}
              <Card className="p-5">
                <ProjectForm submitLabel="Create & open Studio" onSaved={(p) => { toast('success', 'Project created'); void finish(p.id); }} />
              </Card>
            </>
          )}

          {step !== 'project' && (
            <div className="mt-10 flex items-center gap-2">
              {idx > 0 && <Button variant="ghost" icon={<ArrowLeft size={15} />} onClick={back}>Back</Button>}
              <div className="flex-1" />
              {step === 'env' && blocking.length > 0 && <span className="mr-2 text-caption text-fg-3">You can continue and fix these later in Settings.</span>}
              <Button variant="primary" size="lg" onClick={next}>{step === 'welcome' ? 'Get started' : 'Continue'} <ArrowRight size={15} /></Button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function StepHead({ title, body }: { title: string; body: ReactNode }) {
  return (
    <div className="mb-7">
      <h1 className="text-h3 font-bold tracking-[-0.01em]">{title}</h1>
      <p className="mt-2 max-w-[600px] text-body-s text-fg-2">{body}</p>
    </div>
  );
}

function Welcome() {
  const items: [ReactNode, string, string][] = [
    [<Bot key="1" size={17} />, 'Agent that asks before it acts', 'Reads your SOW / PRD, asks clarifying questions and gets your approval on a test plan.'],
    [<Smartphone key="2" size={17} />, 'Real devices and browsers', 'Drives Android phones through Appium (UiAutomator2), iPhones through WebDriverAgent and websites through Playwright, with a live mirror.'],
    [<Sparkles key="3" size={17} />, 'Real automation code', 'Generates WebdriverIO + TypeScript (Page Objects) and Playwright Test scripts that you can export and run in CI.'],
    [<ShieldCheck key="4" size={17} />, 'Manual-QA grade artefacts', 'Structured test cases and bug reports. Environment and tooling errors never pollute your bug list.'],
  ];
  return (
    <>
      <div className="mb-8 flex items-center gap-4">
        <LogoMark size={56} />
        <div>
          <h1 className="text-h2 font-extrabold tracking-[-0.02em]">Welcome to MobPilot</h1>
          <p className="text-body-s text-fg-2">An AI QA studio for Android apps, iPhone apps and websites.</p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {items.map(([icon, t, b]) => (
          <Card key={t} className="p-4">
            <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-control bg-accent-soft text-accent">{icon}</div>
            <div className="text-body-s font-semibold">{t}</div>
            <div className="mt-1 text-label text-fg-3">{b}</div>
          </Card>
        ))}
      </div>
      <p className="mt-6 text-label text-fg-3">This guide takes about two minutes: it checks your tools, helps you connect a device, and creates your first project.</p>
    </>
  );
}

function DeviceStep() {
  const devices = useDevices(3000);
  const avds = useEmulators();
  const [starting, setStarting] = useState<string | null>(null);
  const list = devices.data ?? [];

  const start = async (name: string) => {
    setStarting(name);
    try {
      await post('/emulators', { name });
      toast('info', `Starting ${name}`, 'The emulator appears below once it has booted (usually 20–60 s).');
    } catch (e) { toast.error(e); } finally { setTimeout(() => setStarting(null), 4000); }
  };

  return (
    <>
      <StepHead title="Connect an Android device" body="Only needed for Android apps. Web projects use the bundled Chromium, so you can skip this step. For an iPhone, finish the set-up later in Settings → iPhone." />
      <Card className="mb-5 p-4">
        <div className="mb-3 flex items-center gap-2 text-body-s font-semibold"><Cable size={15} /> Detected devices<div className="flex-1" /><RefreshButton label="Refresh" onRefresh={() => Promise.all([devices.refetch(), avds.refetch()])} /></div>
        {devices.error ? (
          <div className="text-label text-danger">Couldn't query ADB: {devices.error.message}. Check the Android SDK step, then press Refresh.</div>
        ) : !devices.data ? (
          <div className="text-label text-fg-3">Looking for devices…</div>
        ) : list.length === 0 ? <div className="text-label text-fg-3">No devices yet. MobPilot checks every 3 seconds. Make sure USB debugging is on and you accepted the prompt on the phone.</div> : (
          <div className="space-y-1.5">
            {list.map((d) => (
              <div key={d.id} className="flex items-center gap-3 rounded-control bg-surface-2 px-3 py-2">
                <StatusDot tone={d.state === 'device' ? 'success' : 'warning'} pulse={d.state === 'device'} />
                <span className="text-body-s font-medium">{d.name}</span>
                <span className="font-mono text-caption text-fg-3">{d.id}</span>
                <div className="flex-1" />
                <Badge tone={d.state === 'device' ? 'success' : 'warning'}>{d.state === 'device' ? 'ready' : d.state === 'unauthorized' ? 'accept prompt on phone' : d.state}</Badge>
              </div>
            ))}
          </div>
        )}
      </Card>
      <div className="grid grid-cols-2 gap-4">
        <Card className="p-4">
          <div className="mb-3 flex items-center gap-2 text-body-s font-semibold"><Usb size={15} /> Physical phone (USB)</div>
          <ol className="list-decimal space-y-1.5 pl-4 text-label text-fg-2">
            <li>Open <b>Settings → About phone</b> and tap <b>Build number</b> 7 times.</li>
            <li>In <b>Settings → System → Developer options</b>, turn on <b>USB debugging</b>.</li>
            <li>Connect the USB cable and choose <b>File transfer</b> mode if asked.</li>
            <li>Accept <b>“Allow USB debugging?”</b> on the phone (tick “Always allow”).</li>
            <li>Many phones also need <b>“USB debugging (Security settings)”</b> turned on so taps work.</li>
          </ol>
        </Card>
        <Card className="p-4">
          <div className="mb-3 flex items-center gap-2 text-body-s font-semibold"><Smartphone size={15} /> Emulator (AVD)</div>
          {(avds.data ?? []).length === 0 ? (
            <p className="text-label text-fg-3">No emulators found. Create one in Android Studio → <b>Device Manager</b>, then come back. A Pixel image with API 33+ is recommended.</p>
          ) : (
            <div className="space-y-1.5">
              {(avds.data ?? []).map((a) => (
                <div key={a.name} className="flex items-center gap-2 rounded-control bg-surface-2 px-3 py-1.5">
                  <span className="truncate text-label">{a.name.replace(/_/g, ' ')}</span>
                  <div className="flex-1" />
                  <Button size="sm" loading={starting === a.name} onClick={() => void start(a.name)}>Start</Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
