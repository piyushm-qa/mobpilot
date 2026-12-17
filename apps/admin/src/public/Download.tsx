import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Button, LogoLockup, Spinner, cx, formatBytes } from '@mobpilot/ui';
import { ArrowDown, Check, Copy, Download as DownloadIcon, Monitor } from 'lucide-react';
import { api, errorMessage } from '../lib/http';
import { formatDate } from '../lib/format';
import { RELEASE_OS, currentSystem, offerFor, pickInstaller, type System } from './detect';
import './download.css';

interface Installer {
  platform: string;
  arch: string;
  version: string;
  file_name: string;
  size_bytes: number;
  sha512: string;
  download_path: string;
  published_at: string | null;
  /** False for installers older than 4.1 (listed from the website): no sign-in and no in-app updates. */
  sign_in?: boolean;
}

type DesktopOs = 'windows' | 'linux';

const PLATFORMS: { os: DesktopOs; platform: string; name: string; needs: string; fileKind: string }[] = [
  { os: 'windows', platform: 'win32', name: 'Windows', needs: 'Windows 10 or 11', fileKind: 'Installer (.exe)' },
  { os: 'linux', platform: 'linux', name: 'Linux', needs: 'Ubuntu, Debian and other systems that install .deb packages', fileKind: 'Package (.deb)' },
];
const platformInfo = (platform: string) => PLATFORMS.find((p) => p.platform === platform);
const archName = (arch: string) => (arch === 'arm64' ? 'ARM 64-bit' : arch === 'x64' ? '64-bit' : arch);
/** "Windows", "Linux (ARM)": the name on a download button. */
const buttonName = (i: Installer) => `${platformInfo(i.platform)?.name ?? i.platform}${i.arch === 'arm64' ? ' (ARM)' : ''}`;

/** This server's release files, or https links from the server's checked list; nothing else becomes a link. */
const safeHref = (path: string) => (/^\/api\/app\/releases\/[A-Za-z0-9-]+\/file$/.test(path) || /^https:\/\//.test(path) ? path : undefined);
const withSignIn = (files: Installer[]) => files.some((f) => f.sign_in !== false);

const DOWNLOAD_LINK = 'inline-flex shrink-0 items-center justify-center gap-2 rounded-control font-semibold whitespace-nowrap transition-colors';

/**
 * The public download page (/download, linked from the invite email). The top offers the
 * installer for the computer that opened it (detect.ts); every published file is listed below,
 * then what to do after installing.
 */
export function Download() {
  const [items, setItems] = useState<Installer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const system = useMemo(currentSystem, []);
  // Whether to show the sign-in steps: from the installer for this computer, else from all of them.
  const signIn = useMemo(() => {
    if (!items?.length) return true;
    const mine = pickInstaller(items, system);
    return mine ? mine.sign_in !== false : withSignIn(items);
  }, [items, system]);

  const load = () => {
    setError(null);
    setItems(null);
    api<{ downloads: Installer[] }>('/api/app/downloads', { noRetry: true }).then(
      (d) => setItems(d.downloads),
      (e: unknown) => setError(errorMessage(e)),
    );
  };
  useEffect(() => {
    document.title = 'Download MobPilot';
    load();
  }, []);

  return (
    <div className="grid min-h-screen grid-cols-1 gap-3 bg-bg p-3">
      <Hero items={items} error={error} system={system} signIn={signIn} onRetry={load} />
      {items && items.length > 0 && <AllDownloads items={items} system={system} signIn={signIn} />}
      {signIn && <AfterInstall />}
      <Footer />
    </div>
  );
}

// ─── Top: the download for this computer ─────────────────────────────────────

function Hero({ items, error, system, signIn, onRetry }: { items: Installer[] | null; error: string | null; system: System; signIn: boolean; onRetry: () => void }) {
  return (
    <section className="dl-hero relative -mx-3 -mt-3 overflow-hidden rounded-b-[20px] bg-surface-1 sm:rounded-b-[28px]">
      <nav className="relative z-[2] flex items-center justify-between gap-4 px-5 py-5 sm:px-10" aria-label="Download page">
        <LogoLockup height={30} />
        <div className="flex items-center gap-1 text-body-s font-semibold text-fg-2">
          {!!items?.length && (
            <a href="#all-downloads" className="hidden rounded-control px-3 py-2 hover:bg-surface-2 hover:text-fg sm:inline-block">All downloads</a>
          )}
          {signIn && <a href="#after-install" className="rounded-control px-3 py-2 hover:bg-surface-2 hover:text-fg">After you install</a>}
        </div>
      </nav>

      <div className="relative z-[2] mx-auto grid max-w-[46rem] justify-items-center gap-5 px-5 pt-12 text-center sm:pt-20">
        <h1 className="text-[clamp(2.5rem,6.4vw,4.5rem)] leading-[1.04] font-extrabold tracking-[-0.04em] text-balance text-fg">Download MobPilot</h1>
        <p className="max-w-[38rem] text-body text-fg-2 sm:text-[18px] sm:leading-[28px]">
          {signIn ? 'Install MobPilot on this computer, then sign in with the email and temporary password from your invite.' : 'Install MobPilot on this computer.'}
        </p>
      </div>

      <div className="relative mt-10 px-4 pt-[100px] pb-14 sm:mt-14 sm:pt-[170px] sm:pb-20">
        <div className="dl-stage" aria-hidden="true">
          {Array.from({ length: 14 }, (_, n) => <i key={n} />)}
        </div>
        <div className="dl-card-shadow relative z-[1] mx-auto w-full max-w-[600px] rounded-card border border-line bg-surface-1 p-6 sm:p-8">
          <HeroCard items={items} error={error} system={system} onRetry={onRetry} />
        </div>
      </div>
    </section>
  );
}

function HeroCard({ items, error, system, onRetry }: { items: Installer[] | null; error: string | null; system: System; onRetry: () => void }) {
  if (error) {
    return (
      <>
        <Alert tone="danger" title="Could not load the downloads">{error}</Alert>
        <Button variant="outline" className="mt-4" onClick={onRetry}>Try again</Button>
      </>
    );
  }
  if (!items) {
    return <div className="flex justify-center py-12" role="status"><Spinner size={22} /><span className="sr-only">Loading the downloads</span></div>;
  }

  const offer = offerFor(items, system);
  if (offer.kind === 'ready') {
    const i = offer.installer;
    const info = platformInfo(i.platform);
    return (
      <div>
        <div className="flex items-center gap-4">
          <OsTile os={RELEASE_OS[i.platform] ?? null} large />
          <div className="min-w-0">
            <h2 className="text-h4 font-bold text-fg">MobPilot {i.version} for {buttonName(i)}</h2>
            <p className="mt-0.5 text-body-s text-fg-3">
              <Facts parts={[info?.fileKind ?? i.file_name, archName(i.arch), formatBytes(i.size_bytes), i.published_at ? formatDate(i.published_at) : null]} />
            </p>
          </div>
        </div>
        <a href={safeHref(i.download_path)} download={i.file_name}
          className={cx(DOWNLOAD_LINK, 'mt-6 h-14 w-full bg-accent px-6 text-body text-accent-fg hover:bg-accent-hover')}>
          <DownloadIcon size={20} />Download for {buttonName(i)}
        </a>
        <p className="mt-4 text-center text-body-s text-fg-3">
          For {info?.needs ?? 'this computer'}.{' '}
          <a href="#all-downloads" className="font-semibold text-accent-text underline-offset-4 hover:underline">Other platforms</a>
        </p>
      </div>
    );
  }

  const title = offer.kind === 'none_published' ? 'No version is ready yet' : offer.kind === 'choose' ? 'Choose your download' : 'No download for this computer';
  const body = offer.kind === 'none_published' ? 'Ask your MobPilot admin when the first version will be published.' : offer.reason;
  return (
    <div>
      <div className="flex items-center gap-4">
        <OsTile os={null} large />
        <h2 className="text-h4 font-bold text-fg">{title}</h2>
      </div>
      <p className="mt-4 text-body text-fg-2">{body}</p>
      {offer.kind !== 'none_published' && (
        <a href="#all-downloads" className={cx(DOWNLOAD_LINK, 'mt-6 h-12 border border-line-strong bg-surface-1 px-5 text-body-s text-fg hover:bg-surface-2')}>
          <ArrowDown size={18} />See all downloads
        </a>
      )}
    </div>
  );
}

// ─── Every published file ────────────────────────────────────────────────────

function AllDownloads({ items, system, signIn }: { items: Installer[]; system: System; signIn: boolean }) {
  const mine = pickInstaller(items, system);
  return (
    <section id="all-downloads" className="scroll-mt-3 rounded-[20px] bg-surface-1 px-5 py-14 sm:rounded-[28px] sm:px-10 lg:px-16 lg:py-20">
      <div className="max-w-[40rem]">
        <h2 className="text-[clamp(1.75rem,3.6vw,2.5rem)] leading-[1.1] font-extrabold tracking-[-0.03em] text-fg">All downloads</h2>
        <p className="mt-3 text-body text-fg-2">
          {signIn ? 'The newest version for each platform. You install MobPilot once; after that, new versions arrive inside the app.' : 'The newest version for each platform.'}
        </p>
      </div>
      <div className="mt-10 grid grid-cols-1 gap-3 lg:grid-cols-2">
        {PLATFORMS.map((p) => (
          <PlatformCard key={p.platform} platform={p} files={items.filter((i) => i.platform === p.platform)} mine={mine} />
        ))}
      </div>
    </section>
  );
}

function PlatformCard({ platform, files, mine }: { platform: (typeof PLATFORMS)[number]; files: Installer[]; mine: Installer | null }) {
  const forThisComputer = !!mine && mine.platform === platform.platform;
  const commandFile = (forThisComputer ? mine : files[0])?.file_name ?? 'MobPilot.deb';
  return (
    <article className={cx('flex flex-col rounded-card bg-surface-2 p-6 sm:p-8', forThisComputer && 'ring-2 ring-accent')}>
      <header className="flex items-start gap-4">
        <OsTile os={platform.os} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="text-h4 font-bold text-fg">{platform.name}</h3>
            {forThisComputer && (
              <span className="inline-flex items-center gap-1.5 text-label font-semibold text-accent-text">
                <Check size={16} className="self-center" />This computer
              </span>
            )}
          </div>
          <p className="mt-0.5 text-body-s text-fg-3">{platform.needs}</p>
        </div>
      </header>

      <ul className="mt-6 grid gap-2">
        {files.length === 0 ? (
          <li className="rounded-tile bg-surface-1 px-4 py-4 text-body-s text-fg-2">Not published yet. Ask your MobPilot admin.</li>
        ) : (
          files.map((f) => {
            const primary = forThisComputer && f === mine;
            return (
              <li key={`${f.platform}-${f.arch}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-tile bg-surface-1 px-4 py-3.5">
                <div className="min-w-0">
                  <p className="text-body-s font-semibold text-fg">{platform.fileKind} · {archName(f.arch)}</p>
                  <p className="mt-0.5 text-caption text-fg-3">
                    <Facts parts={[`Version ${f.version}`, formatBytes(f.size_bytes), f.published_at ? formatDate(f.published_at) : null]} />
                  </p>
                </div>
                <a href={safeHref(f.download_path)} download={f.file_name} aria-label={`Download ${f.file_name}`}
                  className={cx(DOWNLOAD_LINK, 'h-10 px-4 text-label',
                    primary ? 'bg-accent text-accent-fg hover:bg-accent-hover' : 'border border-line-strong bg-surface-1 text-fg hover:bg-surface-2')}>
                  <DownloadIcon size={16} />Download
                </a>
              </li>
            );
          })
        )}
      </ul>

      {files.length > 0 && (
        <>
          <h4 className="mt-7 text-title font-bold text-fg">How to install</h4>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-body-s text-fg-2 marker:font-semibold marker:text-fg-3">
            {platform.os === 'windows' ? (
              <>
                <li>Open the installer you downloaded.</li>
                <li>If Windows says "Windows protected your PC", choose More info, then Run anyway.</li>
                <li>Choose "Only for me", then finish the setup.{withSignIn(files) && ' Updates then install without asking for an administrator.'}</li>
              </>
            ) : (
              <>
                <li>
                  In a terminal, in the folder with the file, run:
                  <CopyLine text={`sudo apt install ./${commandFile}`} />
                </li>
                <li>Open MobPilot from your app menu.</li>
              </>
            )}
          </ol>
          <details className="mt-auto pt-6 text-caption text-fg-3">
            <summary className="cursor-pointer font-semibold hover:text-fg-2">Check the {files.length === 1 ? 'file' : 'files'} (SHA-512)</summary>
            <dl className="mt-3 grid gap-3">
              {files.map((f) => (
                <div key={f.sha512}>
                  <dt className="font-semibold text-fg-2">{f.file_name}</dt>
                  <dd className="mt-1 font-mono break-all">{f.sha512}</dd>
                </div>
              ))}
            </dl>
          </details>
        </>
      )}
    </article>
  );
}

// ─── After installing ────────────────────────────────────────────────────────

const STEPS: ReactNode[] = [
  'Open MobPilot from the Start menu, the desktop shortcut or your app menu.',
  'Sign in with your email and the temporary password from your invite email. It works for 7 days.',
  'Choose your own password. MobPilot opens, and new versions arrive inside the app from now on.',
];

function AfterInstall() {
  // The installers from this server have its address built in. If someone's MobPilot asks
  // anyway (an installer from elsewhere, or the address changed), this page is on that server.
  const server = typeof window === 'undefined' ? '' : window.location.origin;
  return (
    <section id="after-install" className="scroll-mt-3 rounded-[20px] bg-brand px-5 py-14 text-white sm:rounded-[28px] sm:px-10 lg:px-16 lg:py-20">
      <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-20">
        <div className="grid justify-items-start gap-4">
          <h2 className="text-[clamp(1.75rem,3.6vw,2.5rem)] leading-[1.1] font-extrabold tracking-[-0.03em]">After you install</h2>
          <p className="max-w-[34rem] text-body text-white/80 sm:text-[17px] sm:leading-[27px]">
            MobPilot opens only after you sign in with the account your admin made for you.
          </p>
          {server && (
            <div className="mt-2 grid w-full max-w-[34rem] gap-2">
              <p className="text-body-s text-white/80">If MobPilot asks for the server address, use:</p>
              <CopyLine text={server} inverse />
            </div>
          )}
        </div>
        <ol className="grid gap-3">
          {STEPS.map((step, n) => (
            <li key={n} className="grid grid-cols-[32px_minmax(0,1fr)] items-start gap-3.5 rounded-[20px] bg-white/10 px-4 py-3.5 text-body">
              <span className="grid size-8 place-items-center rounded-control border border-white/40 text-label font-semibold">{n + 1}</span>
              <span className="pt-1">{step}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 rounded-[20px] bg-surface-1 px-5 py-8 sm:rounded-[28px] sm:px-10 lg:px-16">
      <LogoLockup height={26} />
      <p className="text-body-s text-fg-2">Questions about your account? Ask your MobPilot admin.</p>
      <p className="text-body-s text-fg-3">© {new Date().getFullYear()} MobPilot</p>
    </footer>
  );
}

// ─── Small pieces ────────────────────────────────────────────────────────────

/** "Package (.deb) · 64-bit · 91.2 MB", wrapping between the parts, never inside a date or size. */
function Facts({ parts }: { parts: (string | null)[] }) {
  const shown = parts.filter((p): p is string => !!p);
  return (
    <>
      {shown.map((p, n) => (
        <Fragment key={n}>
          {n > 0 && ' '}
          <span className="whitespace-nowrap">{p}{n < shown.length - 1 && ' ·'}</span>
        </Fragment>
      ))}
    </>
  );
}

/** The platform's mark in a tile: four panes for Windows, a penguin for Linux, a screen otherwise. */
function OsTile({ os, large }: { os: DesktopOs | null; large?: boolean }) {
  const size = large ? 30 : 24;
  return (
    <span className={cx('grid shrink-0 place-items-center rounded-tile bg-accent-soft text-accent-text', large ? 'size-14' : 'size-12')} aria-hidden="true">
      {os === 'windows' ? (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
          <path d="M3 3h8.4v8.4H3zM12.6 3H21v8.4h-8.4zM3 12.6h8.4V21H3zM12.6 12.6H21V21h-8.4z" />
        </svg>
      ) : os === 'linux' ? (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
          <ellipse cx="12" cy="11.8" rx="7.4" ry="10" />
          <ellipse cx="12" cy="15.6" rx="4.8" ry="5.9" fill="#fff" />
          <circle cx="9.9" cy="6.6" r="1.6" fill="#fff" />
          <circle cx="14.1" cy="6.6" r="1.6" fill="#fff" />
          <circle cx="10.2" cy="6.9" r="0.75" />
          <circle cx="13.8" cy="6.9" r="0.75" />
          <ellipse cx="12" cy="9.3" rx="2.1" ry="1.1" fill="var(--warning-solid)" />
          <ellipse cx="8.4" cy="21.9" rx="3" ry="1.4" fill="var(--warning-solid)" />
          <ellipse cx="15.6" cy="21.9" rx="3" ry="1.4" fill="var(--warning-solid)" />
        </svg>
      ) : (
        <Monitor size={size} />
      )}
    </span>
  );
}

function CopyLine({ text, inverse }: { text: string; inverse?: boolean }) {
  const [copied, setCopied] = useState(false);
  const done = () => {
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  // Browsers offer navigator.clipboard only on https or localhost; this page is plain http on the
  // office network, so the older copy command is the usual path.
  const copyOld = () => {
    const box = document.createElement('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.className = 'fixed opacity-0';
    document.body.appendChild(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    if (ok) done();
  };
  const copy = () => {
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, copyOld);
    else copyOld();
  };
  return (
    <span className={cx('mt-2 flex items-center gap-2 rounded-control py-1.5 pr-1.5 pl-3',
      inverse ? 'border border-white/25 bg-white/10' : 'border border-line bg-surface-1')}>
      <code className={cx('min-w-0 flex-1 font-mono text-code [overflow-wrap:anywhere]', inverse ? 'text-white' : 'text-fg')}>{text}</code>
      <button type="button" onClick={copy}
        className={cx('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control px-3 text-label font-semibold transition-colors',
          inverse ? 'text-white hover:bg-white/15' : 'text-fg-2 hover:bg-surface-3 hover:text-fg')}>
        {copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}
