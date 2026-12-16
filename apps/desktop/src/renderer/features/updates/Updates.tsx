import { useEffect, useState, type ReactNode } from 'react';
import type { UpdateView } from '@mobpilot/shared';
import { ArrowUpCircle, Check, Copy, Download, ExternalLink, RefreshCw } from 'lucide-react';
import { installUpdate } from '../../lib/updates';
import { useApp } from '../../store/app';
import { cx } from '../../lib/format';
import { Alert, Button, Card, ProgressBar, SplitLayout, formatBytes, toast } from '../../ui';

const percent = (v: UpdateView): number => (v.progress ? Math.floor((v.progress.received / Math.max(1, v.progress.total)) * 100) : 0);
const dateTime = (ms: number): string => new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The one line that says where the update is. */
function headline(v: UpdateView): string | null {
  const o = v.offer;
  if (!o) return null;
  if (v.status === 'downloading') return `Getting version ${o.version}`;
  if (v.status === 'installing') return `Installing version ${o.version}`;
  if (v.status === 'failed') return `Version ${o.version} didn't download`;
  return `Version ${o.version} is ready`;
}

/** The sidebar's update row: only while there is an update to get or install. */
export function UpdateRow({ view, collapsed, tip }: { view: UpdateView | null; collapsed: boolean; tip: (children: ReactNode) => ReactNode }) {
  const title = view && headline(view);
  if (!view || !view.offer || !title || view.status === 'failed') return null;
  const ready = view.status === 'ready';
  const action = ready && !view.manual
    ? () => void installUpdate(view.offer!.version)
    : openUpdates;
  if (collapsed) {
    return (
      <button type="button" onClick={action} aria-label={`${title}. ${ready && !view.manual ? 'Install and restart' : 'Open updates'}`}
        className="group relative mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-control text-accent-text transition-colors hover:bg-surface-3">
        <ArrowUpCircle size={20} />
        {ready && <span aria-hidden="true" className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-accent ring-2 ring-surface-1" />}
        {tip(<>{title}<span className="mt-0.5 block font-medium opacity-80">{ready && !view.manual ? 'Install and restart' : view.status === 'downloading' ? `${percent(view)}%` : 'Open updates'}</span></>)}
      </button>
    );
  }
  return (
    <div className="mt-1 shrink-0 rounded-tile border border-line bg-surface-2 p-3">
      <div className="flex items-start gap-2">
        <ArrowUpCircle size={18} className="mt-px shrink-0 text-accent-text" />
        <div className="min-w-0 flex-1">
          <div className="text-label font-bold text-fg">{title}</div>
          {view.status === 'downloading' && <div className="mt-0.5 text-caption text-fg-3 tabular-nums">{percent(view)}% of {formatBytes(view.offer.size)}</div>}
        </div>
      </div>
      {view.status === 'downloading' && <ProgressBar value={percent(view)} label={`Downloading version ${view.offer.version}`} className="mt-2.5" />}
      {ready && !view.manual && <Button size="sm" variant="primary" className="mt-2.5 w-full" onClick={action}>Install and restart</Button>}
      {ready && view.manual && <Button size="sm" variant="outline" className="mt-2.5 w-full" onClick={action}>How to install</Button>}
    </div>
  );
}

const openUpdates = (): void => useApp.getState().go('settings', { settingsSection: 'updates' });

/** Install by hand: the terminal command with Copy, or the download page. */
function ManualInstall({ view }: { view: UpdateView }) {
  const [copied, setCopied] = useState(false);
  const m = view.manual;
  if (!m) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(m.command!); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { toast('error', "Couldn't copy the command"); }
  };
  return (
    <div className="space-y-3">
      {m.command && (
        <>
          <p className="text-body-s text-fg-2">Open a terminal, run this command, and type your password. Then start MobPilot again.</p>
          <div className="flex items-start gap-2 rounded-control border border-line bg-surface-2 p-3">
            <code className="min-w-0 flex-1 font-mono text-code break-all text-fg">{m.command}</code>
            <Button size="sm" variant="ghost" icon={copied ? <Check size={14} /> : <Copy size={14} />} onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</Button>
          </div>
        </>
      )}
      {m.download && (
        <>
          <p className="text-body-s text-fg-2">This copy of MobPilot can't update itself. Download the installer from the office server and run it; your projects stay.</p>
          <Button variant="primary" icon={<ExternalLink size={16} />} onClick={() => void window.mobpilot.openExternal(m.download!)}>Open the download page</Button>
        </>
      )}
    </div>
  );
}

/** What can be done now: install, wait for the download, install by hand, or try again. */
function UpdateActions({ view, size = 'md' }: { view: UpdateView; size?: 'md' | 'lg' }) {
  const o = view.offer;
  if (!o) return null;
  if (view.status === 'downloading') return <ProgressBar value={percent(view)} label={`Downloading version ${o.version}`} />;
  if (view.status === 'installing') return <Button size={size} variant="primary" loading>Installing</Button>;
  if (view.status === 'failed') {
    return <Button size={size} variant="outline" icon={<RefreshCw size={16} />} loading={view.checking} onClick={() => void window.mobpilot.updates.check()}>Try again</Button>;
  }
  if (view.manual) return <ManualInstall view={view} />;
  return <Button size={size} variant="primary" icon={<Download size={16} />} onClick={() => void installUpdate(o.version)}>Install and restart</Button>;
}

function Notes({ notes }: { notes: string | null }) {
  if (!notes) return null;
  return (
    <div className="mt-4">
      <div className="text-label font-semibold text-fg">What's new</div>
      <p className="mt-1 text-body-s whitespace-pre-wrap break-words text-fg-2">{notes}</p>
    </div>
  );
}

/** A required update blocks MobPilot until it is installed. Running work keeps going until then. */
export function RequiredUpdate({ view }: { view: UpdateView }) {
  const o = view.offer!;
  return (
    <SplitLayout headline="Update MobPilot to carry on" lead={`Your admin made version ${o.version} required. Your projects and work are saved, and MobPilot starts again after the update.`}>
      <h2 className="text-h3 font-bold tracking-[-0.01em]">Version {o.version}</h2>
      <p className="mt-1 text-body-s text-fg-2">You have version {view.current} · {formatBytes(o.size)}</p>
      {view.problem && <Alert tone="warning" className="mt-6" title={view.problem} />}
      <div className="mt-8"><UpdateActions view={view} size="lg" /></div>
      {view.status === 'downloading' && <p className="mt-2 text-caption text-fg-3 tabular-nums">{percent(view)}% downloaded</p>}
      <Notes notes={o.notes} />
    </SplitLayout>
  );
}

/** On the sign-in and locked screens: an update can be installed without signing in. */
export function UpdateNotice({ view }: { view: UpdateView | null }) {
  const title = view && headline(view);
  if (!view?.offer || !title) return null;
  return (
    <div className="mt-6 rounded-tile border border-line bg-surface-2 p-4">
      <div className="flex items-center gap-2 text-label font-bold text-fg"><ArrowUpCircle size={18} className="text-accent-text" />{title}</div>
      {view.problem && <p className="mt-1 text-body-s text-fg-2">{view.problem}</p>}
      <div className="mt-3"><UpdateActions view={view} /></div>
    </div>
  );
}

/** Says once whether the update started before this launch went in. */
export function useUpdateOutcome(view: UpdateView | null): void {
  const outcome = view?.outcome;
  useEffect(() => {
    if (!outcome) return;
    if (outcome.kind === 'updated') toast('success', `Updated to version ${outcome.version}`);
    else {
      toast('warning', "The update didn't finish", `MobPilot is still on version ${view?.current}. It offers version ${outcome.version} again in the sidebar.`);
      void window.mobpilot.updates.check();
    }
    void window.mobpilot.updates.dismiss();
  }, [outcome?.kind, outcome?.version]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Settings → Updates: this version, the last check, and the update when there is one. */
export function UpdatesSection({ view }: { view: UpdateView | null }) {
  if (!view) {
    return <p className="text-body-s text-fg-2">This copy of MobPilot doesn't take updates from an office server.</p>;
  }
  const title = headline(view);
  return (
    <Card className="p-6">
      <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
        <div><dt className="text-caption text-fg-3">This version</dt><dd className="mt-1 text-body-s font-semibold text-fg tabular-nums">{view.current}</dd></div>
        <div><dt className="text-caption text-fg-3">Last checked</dt><dd className="mt-1 text-body-s text-fg">{view.checkedAt ? dateTime(view.checkedAt) : 'Not yet'}</dd></div>
        <div>
          <dt className="text-caption text-fg-3">Status</dt>
          <dd className={cx('mt-1 text-body-s', title ? 'font-semibold text-fg' : 'text-fg')}>{title ?? (view.checkedAt ? 'Up to date' : 'Not checked yet')}{view.offer?.required ? ' · required' : ''}</dd>
        </div>
      </dl>
      {view.problem && <Alert tone="warning" className="mt-5" title={view.problem} />}
      {view.offer && (
        <div className="mt-5 border-t border-line pt-5">
          <UpdateActions view={view} />
          <Notes notes={view.offer.notes} />
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-3 border-t border-line pt-5">
        <Button variant="outline" icon={<RefreshCw size={16} />} loading={view.checking} onClick={() => void window.mobpilot.updates.check()}>Check for updates</Button>
      </div>
    </Card>
  );
}
