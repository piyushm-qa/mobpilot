import { useState } from 'react';
import { CheckCircle2, Copy, Download, ExternalLink } from 'lucide-react';
import type { DoctorCheck } from '@mobpilot/shared';
import { useDoctor } from '../../lib/data';
import { Button, Card, StatusDot, toast } from '../../ui';

type OS = 'win32' | 'darwin' | 'linux';
interface Tool {
  id: string;
  name: string;
  why: string;
  optional?: boolean;
  links: Partial<Record<OS | 'all', { label: string; url: string }[]>>;
  commands?: Partial<Record<OS, string>>;
  after?: Partial<Record<OS | 'all', string>>;
}

const PT = 'https://dl.google.com/android/repository/platform-tools-latest-';
const TOOLS: Tool[] = [
  {
    id: 'claude', name: 'Claude Code CLI', why: 'The AI agent that explores the app, writes test cases, bugs and scripts.',
    links: { all: [{ label: 'Install guide', url: 'https://docs.anthropic.com/en/docs/claude-code/setup' }] },
    commands: { win32: 'irm https://claude.ai/install.ps1 | iex', linux: 'curl -fsSL https://claude.ai/install.sh | bash', darwin: 'curl -fsSL https://claude.ai/install.sh | bash' },
    after: { all: 'Then run `claude` once in a terminal and sign in. Restart MobPilot afterwards.' },
  },
  {
    id: 'adb', name: 'Android platform-tools (adb)', why: 'Talks to the phone or emulator: screen, taps, apps and logs.',
    links: {
      win32: [{ label: 'platform-tools for Windows (.zip)', url: `${PT}windows.zip` }, { label: 'Google USB driver', url: 'https://developer.android.com/studio/run/win-usb' }],
      linux: [{ label: 'platform-tools for Linux (.zip)', url: `${PT}linux.zip` }],
      darwin: [{ label: 'platform-tools for macOS (.zip)', url: `${PT}darwin.zip` }],
    },
    commands: { linux: 'sudo apt install -y android-sdk-platform-tools', darwin: 'brew install --cask android-platform-tools', win32: 'winget install Google.PlatformTools' },
    after: {
      win32: 'Unzip to e.g. `C:\\Android\\platform-tools` and set **Android SDK location** above to `C:\\Android`. Install your phone maker\'s USB driver if the phone isn\'t listed.',
      linux: 'Or unzip to `~/Android/Sdk/platform-tools` and set the SDK location above.',
      darwin: 'Or unzip to `~/Library/Android/sdk/platform-tools` and set the SDK location above.',
    },
  },
  {
    id: 'java', name: 'Java JDK 17', why: 'Required by the Appium UiAutomator2 driver to build its server on the device.',
    links: { all: [{ label: 'Eclipse Temurin 17', url: 'https://adoptium.net/temurin/releases/?version=17' }] },
    commands: { win32: 'winget install EclipseAdoptium.Temurin.17.JDK', linux: 'sudo apt install -y openjdk-17-jdk', darwin: 'brew install --cask temurin@17' },
    after: { win32: 'Tick "Set JAVA_HOME" in the installer, then restart MobPilot.', all: 'Restart MobPilot after installing so it picks up JAVA_HOME.' },
  },
  {
    id: 'playwright', name: 'Playwright Chromium', why: 'The browser used for web projects. MobPilot downloads it for you.',
    links: {}, after: { all: 'Press **Install Chromium** in the checks list above (about 150 MB).' },
  },
  {
    id: 'apple-usb', name: 'Apple Devices app', why: 'Only for iPhone testing: Windows needs Apple’s USB driver to see an iPhone.', optional: true,
    links: { win32: [{ label: 'Apple Devices in the Microsoft Store', url: 'https://apps.microsoft.com/search?query=Apple%20Devices' }] },
    after: {
      win32: 'Or install iTunes, which has the same driver. Then connect the iPhone, unlock it, tap **Trust**, and finish in **Settings → iPhone**.',
      darwin: 'Not needed on a Mac: macOS has Apple’s USB service built in.',
      linux: 'On Linux install `usbmuxd` from your distribution instead.',
    },
  },
  {
    id: 'emulator', name: 'Android Studio (emulator)', why: 'Only needed if you test on a virtual device instead of a phone.', optional: true,
    links: { all: [{ label: 'Download Android Studio', url: 'https://developer.android.com/studio' }] },
    after: { all: 'Open **Device Manager → Create device**, pick a Pixel image (API 30+), and finish. It then shows up in Devices.' },
  },
  {
    id: 'scrcpy', name: 'scrcpy', why: 'Optional high-FPS external mirror window.', optional: true,
    links: { all: [{ label: 'scrcpy releases', url: 'https://github.com/Genymobile/scrcpy/releases/latest' }] },
    commands: { win32: 'winget install Genymobile.scrcpy', linux: 'sudo apt install -y scrcpy', darwin: 'brew install scrcpy' },
  },
];

const osName = (os: OS) => (os === 'win32' ? 'Windows' : os === 'darwin' ? 'macOS' : 'Linux');

/** Download links + install commands for every tool, for this OS; tools that already pass are collapsed. */
export function InstallGuide() {
  const os = ((window.mobpilot?.platform ?? 'linux') as OS);
  const doctor = useDoctor();
  const byId = new Map((doctor.data ?? []).map((c) => [c.id, c] as const));
  const [showAll, setShowAll] = useState(false);
  const status = (t: Tool): DoctorCheck['status'] | undefined => byId.get(t.id)?.status;
  const missing = TOOLS.filter((t) => status(t) !== 'ok');
  const list = showAll ? TOOLS : missing;

  return (
    <Card className="mt-5 p-5">
      <div className="mb-1 flex items-center gap-2">
        <Download size={15} className="text-accent" />
        <h3 className="text-body-s font-semibold">Downloads & install guide</h3>
        <span className="text-caption text-fg-3">for {osName(os)}</span>
        <div className="flex-1" />
        <button type="button" className="text-caption text-fg-3 hover:text-fg-2" onClick={() => setShowAll(!showAll)}>{showAll ? 'Only show missing' : 'Show all tools'}</button>
      </div>
      <p className="mb-4 text-label text-fg-3">
        {missing.length === 0 ? 'Everything is installed. Nice.' : `${missing.length} tool${missing.length > 1 ? 's' : ''} to install. After installing, press Re-check above.`}
      </p>
      {list.length === 0 && <div className="flex items-center gap-2 text-body-s text-success"><CheckCircle2 size={15} />All tools are ready.</div>}
      {/* Two columns in a wide Settings pane; one in the setup wizard. */}
      <div className="grid items-start gap-3 @5xl:grid-cols-2">
        {list.map((t) => {
          const s = status(t);
          const links = [...(t.links.all ?? []), ...(t.links[os] ?? [])];
          const cmd = t.commands?.[os];
          const after = t.after?.[os] ?? t.after?.all;
          return (
            <div key={t.id} className="rounded-card border border-line bg-surface-2 p-3.5">
              <div className="flex items-center gap-2">
                <span className="text-body-s font-semibold">{t.name}</span>
                {t.optional && <span className="text-caption text-fg-3">optional</span>}
                <div className="flex-1" />
                {s && (
                  <span className="flex items-center gap-1.5 text-caption text-fg-2">
                    <StatusDot tone={s === 'ok' ? 'success' : s === 'error' ? 'danger' : 'warning'} />{s === 'ok' ? 'Installed' : s === 'error' ? 'Missing' : 'Not set up'}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-label text-fg-3">{t.why}</p>
              {links.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {links.map((l) => (
                    <Button key={l.url} size="sm" variant="secondary" icon={<ExternalLink size={13} />} onClick={() => void window.mobpilot.openExternal(l.url)}>{l.label}</Button>
                  ))}
                </div>
              )}
              {cmd && <Command text={cmd} shell={os === 'win32' ? 'PowerShell' : 'Terminal'} />}
              {after && <p className="mt-2 text-caption text-fg-2" dangerouslySetInnerHTML={{ __html: inline(after) }} />}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Command({ text, shell }: { text: string; shell: string }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast('success', 'Copied'); } catch { toast('error', 'Could not copy'); }
  };
  return (
    <div className="mt-2.5 flex items-center gap-2 rounded-control border border-line bg-surface-1 py-1.5 pr-1.5 pl-3">
      <span className="shrink-0 text-caption text-fg-3">{shell}</span>
      <code className="min-w-0 flex-1 truncate font-mono text-caption">{text}</code>
      <Button size="sm" variant="ghost" icon={<Copy size={12} />} onClick={() => void copy()}>Copy</Button>
    </div>
  );
}

/** `code` and **bold** only — the strings are ours, but escape anyway. */
function inline(s: string) {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
    .replace(/`([^`]+)`/g, '<code class="font-mono text-caption text-fg">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b class="font-semibold text-fg">$1</b>');
}
