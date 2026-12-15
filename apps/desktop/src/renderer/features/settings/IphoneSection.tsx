import { useEffect, useState } from 'react';
import { FileCheck2, FileKey2 } from 'lucide-react';
import type { AppSettings } from '@mobpilot/shared';
import { post } from '../../lib/api';
import { keys, useDevices, useSettings } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { Button, Card, Field, Input, Select, toast } from '../../ui';
import { DoctorList } from '../setup/DoctorList';
import { rules, useValidation } from '../../lib/validate';

/** What the API reads from a picked profile. Other team devices' UDIDs are never sent back. */
interface ProfilePreview {
  profile: { name: string; teamName?: string; teamId?: string; expires?: string; development: boolean; deviceCount: number; allDevices: boolean };
  /** The bundle ID WebDriverAgent gets under this profile. */
  bundleId: string;
  includesDevice?: boolean;
  /** Why the profile can't be used for this iPhone, or null. */
  problem: string | null;
}

const DEFAULT_WDA = 'com.facebook.WebDriverAgentRunner.xctrunner';
const fileName = (p: string): string => p.split(/[\\/]/).pop() ?? p;

/**
 * iPhone set-up: the checks (go-ios, Apple's USB service, the iPhone, WebDriverAgent), the WebDriverAgent install and
 * the two settings behind it. The certificate and the profile are picked in the file picker and read where they are;
 * the password is sent once with the install and kept only in this form until then.
 */
export function IphoneSection({ save }: { save: (patch: Partial<AppSettings>, msg?: string) => Promise<boolean> }) {
  const s = useSettings().data;
  return (
    // Wide: the install form on the left; the checks and the two settings stacked on the right, about as tall.
    // Narrow: the checks first, then the form, then the settings.
    <div className="grid items-start gap-4 @5xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div className="@5xl:col-start-2 @5xl:row-start-1"><DoctorList groups={['ios']} allNeeded /></div>
      <div className="@5xl:col-start-1 @5xl:row-span-2 @5xl:row-start-1"><WdaInstallCard /></div>
      <div className="@5xl:col-start-2 @5xl:row-start-2"><IphoneSettingsCard s={s} save={save} /></div>
    </div>
  );
}

function FilePick({ path, label, icon, onChoose }: { path: string | null; label: string; icon: React.ReactNode; onChoose: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-control border border-line bg-surface-1 px-3">
        <span className="shrink-0 text-fg-3">{icon}</span>
        <span className={path ? 'min-w-0 truncate font-mono text-label' : 'text-label text-fg-3'} title={path ?? undefined}>{path ? fileName(path) : 'No file chosen'}</span>
      </div>
      <Button aria-label={label} onClick={onChoose}>Choose…</Button>
    </div>
  );
}

function WdaInstallCard() {
  const devices = useDevices(5000);
  const iphones = (devices.data ?? []).filter((d) => d.platform === 'ios' && d.state === 'device');
  const [udid, setUdid] = useState('');
  const [p12, setP12] = useState<string | null>(null);
  const [profilePath, setProfilePath] = useState<string | null>(null);
  const [preview, setPreview] = useState<ProfilePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  // Keep a connected iPhone selected.
  useEffect(() => {
    if (!iphones.some((d) => d.id === udid)) setUdid(iphones[0]?.id ?? '');
  }, [devices.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Read the profile again when it or the iPhone changes: whether it includes this iPhone depends on both.
  useEffect(() => {
    if (!profilePath) { setPreview(null); setPreviewError(null); return; }
    let live = true;
    post<ProfilePreview>('/ios/profile', { path: profilePath, ...(udid ? { udid } : {}) })
      .then((r) => { if (live) { setPreview(r); setPreviewError(null); } })
      .catch((e: unknown) => { if (live) { setPreview(null); setPreviewError(e instanceof Error ? e.message : String(e)); } });
    return () => { live = false; };
  }, [profilePath, udid]);

  const choose = async (kind: 'p12' | 'profile') => {
    const path = kind === 'p12'
      ? await window.mobpilot?.chooseFile('Choose the development certificate', ['p12'])
      : await window.mobpilot?.chooseFile('Choose the provisioning profile', ['mobileprovision']);
    if (!path) return;
    if (kind === 'p12') setP12(path);
    else setProfilePath(path);
  };

  const install = async () => {
    if (!udid || !p12 || !profilePath) return;
    setBusy(true);
    try {
      const r = await post<{ bundleId: string }>('/ios/wda/install', { udid, p12Path: p12, profilePath, ...(password ? { password } : {}) });
      toast('success', 'WebDriverAgent installed', `${r.bundleId}. On the iPhone, trust the developer in Settings → General → VPN & Device Management.`);
      invalidate(keys.settings);
      invalidate(keys.doctor);
    } catch (e) {
      toast.error(e, 'WebDriverAgent was not installed');
    } finally {
      setBusy(false);
      setPassword('');
    }
  };

  const expires = preview?.profile.expires ? new Date(preview.profile.expires).toLocaleDateString() : undefined;
  return (
    <Card className="space-y-4 p-5">
      <div>
        <h3 className="text-body-s font-semibold">Install WebDriverAgent</h3>
        <p className="mt-1 text-label text-fg-3">
          WebDriverAgent is the test runner MobPilot puts on the iPhone to read the screen and tap. Sign it with your team’s
          development certificate and profile: once per iPhone, and again when the profile expires. Ask the developer for
          both files, never for the distribution certificate.
        </p>
      </div>
      <Field label="iPhone" required>
        {iphones.length ? (
          <Select value={udid} onChange={(e) => setUdid(e.target.value)}>
            {iphones.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.id}</option>)}
          </Select>
        ) : (
          <p className="text-label text-fg-3">No iPhone is ready. Connect it with a USB cable, unlock it and tap Trust.</p>
        )}
      </Field>
      {/* The two files side by side when the pane is wide. */}
      <div className="grid items-start gap-4 @5xl:grid-cols-2">
        <Field label="Development certificate (.p12)" required hint="The certificate with its private key. MobPilot reads it where it is and never copies it.">
          <FilePick path={p12} label="Choose the certificate" icon={<FileKey2 size={15} />} onChoose={() => void choose('p12')} />
        </Field>
        <Field label="Provisioning profile (.mobileprovision)" required hint="A development profile that includes this iPhone’s UDID.">
          <FilePick path={profilePath} label="Choose the profile" icon={<FileCheck2 size={15} />} onChoose={() => void choose('profile')} />
        </Field>
      </div>
      {preview && (
        <div className="rounded-control border border-line bg-surface-2 px-3.5 py-3">
          <div className="text-body-s font-medium">{preview.profile.name}</div>
          <div className="mt-0.5 text-caption text-fg-3">
            {[
              preview.profile.teamName && `${preview.profile.teamName}${preview.profile.teamId ? ` (${preview.profile.teamId})` : ''}`,
              expires && `expires ${expires}`,
              preview.profile.allDevices ? 'all devices' : `${preview.profile.deviceCount} device${preview.profile.deviceCount === 1 ? '' : 's'}`,
            ].filter(Boolean).join(' · ')}
          </div>
          <div className="mt-2 text-caption text-fg-2">WebDriverAgent will be installed as <span className="font-mono">{preview.bundleId}</span></div>
          {preview.problem
            ? <p className="mt-2 text-caption text-danger">{preview.problem}</p>
            : preview.includesDevice && <p className="mt-2 text-caption text-success">This profile includes the selected iPhone.</p>}
        </div>
      )}
      {previewError && <p className="text-label text-danger">{previewError}</p>}
      {/* The password and the install button on one line: the last step of the form. */}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <Field label="Certificate password" hint="Sent once with this install. MobPilot never saves it." className="w-full max-w-sm">
          <Input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-3 pb-6">
          {busy && <span className="text-caption text-fg-3">Signing and installing. This can take a few minutes.</span>}
          <Button variant="primary" loading={busy} disabled={!udid || !p12 || !profilePath || !!preview?.problem || !!previewError} onClick={() => void install()}>
            Install WebDriverAgent
          </Button>
        </div>
      </div>
    </Card>
  );
}

function IphoneSettingsCard({ s, save }: { s?: AppSettings; save: (patch: Partial<AppSettings>, msg?: string) => Promise<boolean> }) {
  const [bundle, setBundle] = useState('');
  const [bin, setBin] = useState('');
  useEffect(() => { setBundle(s?.wdaBundleId ?? ''); setBin(s?.goIosPath ?? ''); }, [s?.wdaBundleId, s?.goIosPath]);
  const v = useValidation({ bundle: bundle.trim() !== '' && rules.bundleId(bundle) });
  const dirty = bundle !== (s?.wdaBundleId ?? '') || bin !== (s?.goIosPath ?? '');
  return (
    <Card className="space-y-4 p-5">
      <h3 className="text-body-s font-semibold">iPhone settings</h3>
      <Field label="WebDriverAgent bundle ID" error={v.err('bundle')}
        hint={`Filled in by the install. Enter it yourself if WebDriverAgent was installed from Xcode. Empty uses ${DEFAULT_WDA}.`}>
        <Input value={bundle} onChange={(e) => setBundle(e.target.value.trim())} placeholder={DEFAULT_WDA} className="font-mono" />
      </Field>
      <Field label="go-ios executable" hint="Leave empty to use the copy that comes with MobPilot.">
        <Input value={bin} onChange={(e) => setBin(e.target.value)} placeholder="ios" className="font-mono" />
      </Field>
      <div className="flex justify-end">
        <Button variant="primary" disabled={!dirty} onClick={() => { if (v.check()) void save({ wdaBundleId: bundle.trim(), goIosPath: bin.trim() }, 'iPhone settings saved'); }}>Save</Button>
      </div>
    </Card>
  );
}
