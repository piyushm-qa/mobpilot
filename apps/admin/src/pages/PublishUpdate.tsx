import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Alert, Button, CharCount, ErrorNote, Field, FieldError, FilePicker, PageHeader, ProgressBar, Textarea, confirmDialog, cx, formatBytes, invalidate, toast, useQuery,
} from '@mobpilot/ui';
import { ArrowLeft } from 'lucide-react';
import { api, errorMessage, upload } from '../lib/http';
import { Link, navigate, useTitle } from '../lib/router';
import { compareVersions, formatDate, platformName, plural } from '../lib/format';
import type { Release, ReleaseList } from '../lib/types';
import { PLATFORMS, RELEASES, liveFor } from './Updates';

/** The manifest inside a .sig.json file (scripts/release-sign.mjs), as the server checks it. */
interface Manifest {
  platform: string;
  arch: string;
  kind: 'nsis' | 'deb';
  version: string;
  file: string;
  size: number;
}

interface Signed {
  manifest: string;
  signature: string;
  parsed: Manifest;
}

/** Reads a .sig.json file: { manifest: "<exact JSON text>", signature: "<base64>" }. */
export const readSignatureFile = async (file: File): Promise<Signed> => {
  const bad = new Error('This is not a signature file. Choose the .sig.json file that release:sign wrote next to the installer.');
  if (file.size > 16 * 1024) throw bad;
  let outer: unknown;
  try {
    outer = JSON.parse(await file.text());
  } catch {
    throw bad;
  }
  const o = outer as { manifest?: unknown; signature?: unknown };
  if (typeof o?.manifest !== 'string' || typeof o.signature !== 'string') throw bad;
  let parsed: Manifest;
  try {
    parsed = JSON.parse(o.manifest) as Manifest;
  } catch {
    throw bad;
  }
  if (typeof parsed?.version !== 'string' || typeof parsed.platform !== 'string' || typeof parsed.size !== 'number') throw bad;
  return { manifest: o.manifest, signature: o.signature, parsed };
};

type Stage =
  | { step: 'form' }
  | { step: 'uploading'; release: Release; progress: number }
  | { step: 'upload_failed'; release: Release; error: string }
  | { step: 'uploaded'; release: Release };

/**
 * Publish an update: details on the left (what is live, who will get it, how it reaches them),
 * the form on the right. The draft is made from the signed manifest first, then the installer is
 * uploaded and checked by the server, then the admin publishes it.
 */
export function PublishUpdate() {
  useTitle('Publish an update');
  const { data: list } = useQuery('releases', () => api<ReleaseList>(RELEASES));
  const [installer, setInstaller] = useState<File | null>(null);
  const [sigFile, setSigFile] = useState<File | null>(null);
  const [signed, setSigned] = useState<Signed | null>(null);
  const [sigError, setSigError] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [updateType, setUpdateType] = useState<'optional' | 'required'>('optional');
  const [stage, setStage] = useState<Stage>({ step: 'form' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    setSigned(null);
    setSigError(null);
    if (!sigFile) return;
    let current = true;
    readSignatureFile(sigFile).then(
      (s) => current && setSigned(s),
      (e: unknown) => current && setSigError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
  }, [sigFile]);

  // Leaving the page during an upload would stop it.
  useEffect(() => {
    if (stage.step !== 'uploading') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [stage.step]);

  const m = signed?.parsed;
  const live = m ? liveFor(list, m.platform) : undefined;
  const installerError = !installer
    ? 'Choose the installer'
    : !/\.(exe|deb)$/i.test(installer.name)
      ? 'Choose the .exe for Windows or the .deb for Ubuntu'
      : m && installer.size !== m.size
        ? `This signature belongs to another file: it expects ${m.file} (${formatBytes(m.size)})`
        : list && installer.size > list.max_size_bytes
          ? `The server takes installers up to ${formatBytes(list.max_size_bytes)}`
          : undefined;
  const versionError = m && live && (compareVersions(m.version, live.version) ?? 1) <= 0
    ? `Version ${m.version} is not newer than the live ${live.version}. Build a higher version.`
    : undefined;
  const signatureError = !sigFile ? 'Choose the signature file' : sigError ?? versionError ?? undefined;
  const notesError = notes.length > 4000 ? 'Keep the notes under 4000 characters' : undefined;
  const ready = !installerError && !signatureError && !notesError && !!signed;

  const sendFile = async (release: Release) => {
    const controller = new AbortController();
    abort.current = controller;
    setStage({ step: 'uploading', release, progress: 0 });
    try {
      const onProgress = (progress: number) => setStage((s) => (s.step === 'uploading' ? { ...s, progress } : s));
      const data = list?.storage === 'blob'
        ? await (await import('../lib/blobUpload')).uploadToBlob(`${RELEASES}/${release.uuid}`, installer!, onProgress, controller.signal)
        : await upload<{ release: Release }>(`${RELEASES}/${release.uuid}/file`, installer!, onProgress, controller.signal);
      setStage({ step: 'uploaded', release: data.release });
    } catch (e) {
      const cancelled = e instanceof DOMException && e.name === 'AbortError';
      setStage({ step: 'upload_failed', release, error: cancelled ? 'The upload was cancelled.' : errorMessage(e) });
    } finally {
      abort.current = null;
      invalidate('releases');
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (!ready || !signed) return;
    setBusy(true);
    try {
      const data = await api<{ release: Release }>(RELEASES, {
        method: 'POST',
        body: { manifest: signed.manifest, signature: signed.signature, notes: notes.trim(), update_type: updateType },
      });
      setBusy(false);
      await sendFile(data.release);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const publish = async (release: Release) => {
    const where = platformName(release.platform);
    const ok = await confirmDialog({
      title: `Publish ${release.version} for ${platformName(release.platform, release.arch)}?`,
      body: release.update_type === 'required'
        ? `Everyone on ${where} with an older version must install it before they can keep using MobPilot. Their app finds it within the hour.`
        : `Everyone on ${where} with an older version sees it in the app within the hour, and chooses when to install it.`,
      confirmLabel: 'Publish',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api(`${RELEASES}/${release.uuid}/publish`, { method: 'POST' });
      toast('success', `${release.version} for ${where} is live`);
      invalidate('releases');
      navigate('/updates');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const deleteDraft = async (release: Release) => {
    setBusy(true);
    try {
      await api(`${RELEASES}/${release.uuid}`, { method: 'DELETE' });
      invalidate('releases');
      setStage({ step: 'form' });
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };

  const locked = stage.step !== 'form';

  return (
    <>
      <PageHeader
        title="Publish an update"
        subtitle={<Link to="/updates" className="inline-flex items-center gap-1 font-semibold text-accent-text hover:underline"><ArrowLeft size={14} />Back to updates</Link>}
      />
      <div className="grid lg:flex-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <aside aria-label="About this update" className="border-b border-line bg-surface-2 px-8 py-6 lg:border-r lg:border-b-0">
          <Details title="Live now">
            <ul className="space-y-1">
              {PLATFORMS.map((p) => {
                const r = liveFor(list, p);
                return (
                  <li key={p} className="flex items-baseline justify-between gap-4">
                    <span>{platformName(p)}</span>
                    <span className="text-fg-2 tabular-nums">{r ? `${r.version}, since ${formatDate(r.published_at)}` : 'None yet'}</span>
                  </li>
                );
              })}
            </ul>
          </Details>
          <Details title="Who gets it">
            {m ? <Audience list={list} platform={m.platform} version={m.version} /> : 'Choose the files to see who will get this version.'}
          </Details>
          <Details title="How it reaches people">
            The app checks for updates when it starts and every hour. An optional update shows a notice with Install and restart;
            a required one must be installed before the app can be used again. Running agents are never stopped by a notice.
          </Details>
          <Details title="Before you start">
            Build the installer and sign it on this PC with the release key. Signing writes a .sig.json file next to the installer;
            the steps are in docs/OFFICE_SERVER.md.
          </Details>
        </aside>

        <div className="px-8 py-6">
          <form onSubmit={submit} noValidate className="max-w-2xl space-y-6">
            <FileField label="Installer" error={tried || (installer && m) ? installerError : undefined} hint="The .exe for Windows or the .deb for Ubuntu.">
              <FilePicker label="Installer" accept=".exe,.deb" file={installer} onFile={setInstaller} disabled={locked}
                invalid={(tried || !!(installer && m)) && !!installerError} />
            </FileField>
            <FileField label="Signature file" error={tried || sigError || versionError ? signatureError : undefined}
              hint="The .sig.json file next to the installer.">
              <FilePicker label="Signature file" accept=".json,application/json" file={sigFile} onFile={setSigFile} disabled={locked}
                invalid={(tried || !!sigError || !!versionError) && !!signatureError} />
            </FileField>

            {m && !sigError && (
              <div className="rounded-tile border border-line px-4 py-3">
                <div className="text-label font-semibold">MobPilot {m.version} for {platformName(m.platform, m.arch)}</div>
                <div className="mt-0.5 text-caption text-fg-3 break-all">{m.file} · {formatBytes(m.size)}</div>
              </div>
            )}

            <Field label="What's new" error={notesError} hint="Shown in the app's update notice.">
              <Textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={locked} />
            </Field>
            <CharCount value={notes} max={4000} />

            <fieldset>
              <legend className="mb-2 text-label font-semibold">Update type</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <Choice name="update_type" checked={updateType === 'optional'} disabled={locked} onChange={() => setUpdateType('optional')}
                  title="Optional" body="People choose when to install it." />
                <Choice name="update_type" checked={updateType === 'required'} disabled={locked} onChange={() => setUpdateType('required')}
                  title="Required" body="People must install it before they can keep using MobPilot." />
              </div>
            </fieldset>

            {error && <ErrorNote error={error} />}

            {stage.step === 'form' && (
              <Button type="submit" variant="primary" size="lg" loading={busy}>Upload</Button>
            )}
          </form>

          <div className="max-w-2xl" aria-live="polite">
            {stage.step === 'uploading' && (
              <div className="mt-6">
                <div className="flex items-baseline justify-between gap-4 text-body-s">
                  <span className="font-semibold">Uploading {installer?.name}</span>
                  <span className="text-fg-2 tabular-nums">{Math.round(stage.progress * 100)}%</span>
                </div>
                <ProgressBar className="mt-2" value={stage.progress * 100} label="Upload progress" />
                <p className="mt-2 text-caption text-fg-3">
                  {stage.progress >= 1 ? 'Checking the file against its signature…' : 'Keep this page open until the upload finishes.'}
                </p>
                <Button variant="outline" className="mt-4" onClick={() => abort.current?.abort()}>Cancel upload</Button>
              </div>
            )}
            {stage.step === 'upload_failed' && (
              <div className="mt-6 space-y-4">
                <Alert tone="danger" title="The upload did not finish">{stage.error} The draft is kept, so you can try again.</Alert>
                <div className="flex flex-wrap gap-3">
                  <Button variant="primary" onClick={() => void sendFile(stage.release)} disabled={busy}>Try the upload again</Button>
                  <Button variant="outline" onClick={() => void deleteDraft(stage.release)} loading={busy}>Delete the draft</Button>
                </div>
              </div>
            )}
            {stage.step === 'uploaded' && (
              <div className="mt-6 space-y-4">
                <Alert tone="success" title="Uploaded and checked">
                  The file matches its signature. Publish it now, or keep it as a draft and publish it later from Updates.
                </Alert>
                <div className="flex flex-wrap gap-3">
                  <Button variant="primary" size="lg" loading={busy} onClick={() => void publish(stage.release)}>Publish now</Button>
                  <Button variant="outline" size="lg" disabled={busy} onClick={() => navigate('/updates')}>Keep as draft</Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * A required file field. Not a <label> like Field: a label around the picker would pass every click
 * on the chosen file's name to its first button, which is Remove.
 */
function FileField({ label, hint, error, children }: { label: string; hint: string; error?: string; children: ReactNode }) {
  return (
    <div className={cx(error && 'mp-invalid')}>
      <span className="mb-1.5 flex items-center gap-0.5 text-label font-semibold text-fg">
        {label}<span className="text-danger" aria-hidden="true">*</span>
      </span>
      {children}
      {error ? <FieldError>{error}</FieldError> : <span className="mt-1.5 block text-caption text-fg-3">{hint}</span>}
    </div>
  );
}

function Details({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-6 last:mb-0">
      <h2 className="text-label font-semibold">{title}</h2>
      <div className="mt-1.5 text-body-s text-fg-2">{children}</div>
    </section>
  );
}

/** People on that platform whose app runs an older version (from the last 30 days of check-ins). */
function Audience({ list, platform, version }: { list: ReleaseList | undefined; platform: string; version: string }) {
  const rows = (list?.clients ?? []).filter((c) => c.platform === platform);
  const older = rows.filter((c) => compareVersions(c.version, version) === -1).reduce((n, c) => n + c.people, 0);
  const unknown = rows.filter((c) => compareVersions(c.version, version) === null).reduce((n, c) => n + c.people, 0);
  return (
    <>
      {older === 0
        ? `No one on ${platformName(platform)} has run an older version in the last 30 days.`
        : `${plural(older, 'person', 'people')} on ${platformName(platform)} with an older version, counted from the last 30 days.`}
      {unknown > 0 && ` ${plural(unknown, 'more person', 'more people')} run a version the app could not report.`}
    </>
  );
}

function Choice({ name, checked, disabled, onChange, title, body }: {
  name: string; checked: boolean; disabled?: boolean; onChange: () => void; title: string; body: string;
}) {
  return (
    <label className={cx('flex cursor-pointer items-start gap-3 rounded-tile border px-4 py-3 transition-colors',
      checked ? 'border-accent bg-accent-soft' : 'border-line-strong hover:border-fg-3', disabled && 'cursor-default opacity-60')}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} className="mt-1 accent-[var(--color-accent)]" />
      <span>
        <span className="block text-label font-semibold">{title}</span>
        <span className="mt-0.5 block text-caption text-fg-2">{body}</span>
      </span>
    </label>
  );
}
