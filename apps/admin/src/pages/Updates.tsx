import { useState } from 'react';
import {
  Alert, Button, Card, CharCount, DataTable, Dialog, EmptyState, ErrorNote, Field, PageHeader, RefreshButton, RowMenu, StatusDot, Textarea,
  confirmDialog, formatBytes, invalidate, toast, useQuery, type Column, type MenuItem,
} from '@mobpilot/ui';
import { Ban, CircleCheck, Download, PencilLine, Plus, Rocket, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/http';
import { can, useMe } from '../lib/session';
import { navigate, useTitle } from '../lib/router';
import { compareVersions, formatDate, platformName, plural, releaseState } from '../lib/format';
import type { Release, ReleaseList } from '../lib/types';

export const RELEASES = '/api/admin/releases';
export const PLATFORMS = ['win32', 'linux'] as const;

/** The live release of a platform, if any. */
export const liveFor = (list: ReleaseList | undefined, platform: string) =>
  list?.releases.find((r) => r.platform === platform && r.status === 'published' && r.is_latest);

const what = (r: Release) => `${r.version} for ${platformName(r.platform, r.arch)}`;

type Action = 'publish' | 'required' | 'optional' | 'withdraw' | 'delete';

const ACTIONS: Record<Action, (r: Release) => {
  title: string; body: string; confirm: string; danger?: boolean; done: string; failed: string; request: () => Promise<unknown>;
}> = {
  publish: (r) => ({
    title: `Publish ${what(r)}?`,
    body: r.update_type === 'required'
      ? `Everyone on ${platformName(r.platform)} with an older version must install it before they can keep using MobPilot. Their app finds it within the hour.`
      : `Everyone on ${platformName(r.platform)} with an older version sees it in the app within the hour, and chooses when to install it.`,
    confirm: 'Publish',
    done: `${what(r)} is live`,
    failed: `Could not publish ${what(r)}`,
    request: () => api(`${RELEASES}/${r.uuid}/publish`, { method: 'POST' }),
  }),
  required: (r) => ({
    title: `Make ${what(r)} required?`,
    body: `People on ${platformName(r.platform)} with an older version must install it before they can keep using MobPilot.`,
    confirm: 'Make required',
    done: `${what(r)} is now required`,
    failed: `Could not change ${what(r)}`,
    request: () => api(`${RELEASES}/${r.uuid}`, { method: 'PATCH', body: { update_type: 'required' } }),
  }),
  optional: (r) => ({
    title: `Make ${what(r)} optional?`,
    body: 'People choose when to install it.',
    confirm: 'Make optional',
    done: `${what(r)} is now optional`,
    failed: `Could not change ${what(r)}`,
    request: () => api(`${RELEASES}/${r.uuid}`, { method: 'PATCH', body: { update_type: 'optional' } }),
  }),
  withdraw: (r) => ({
    title: `Withdraw ${what(r)}?`,
    body: r.is_latest
      ? `The app stops offering it, and the version published before it is live again. People who already installed ${r.version} keep it.`
      : 'It can no longer be downloaded.',
    confirm: 'Withdraw',
    danger: true,
    done: `${what(r)} is withdrawn`,
    failed: `Could not withdraw ${what(r)}`,
    request: () => api(`${RELEASES}/${r.uuid}/withdraw`, { method: 'POST' }),
  }),
  delete: (r) => ({
    title: `Delete the draft of ${what(r)}?`,
    body: 'Its uploaded file is removed too.',
    confirm: 'Delete draft',
    danger: true,
    done: `The draft of ${what(r)} is deleted`,
    failed: `Could not delete the draft of ${what(r)}`,
    request: () => api(`${RELEASES}/${r.uuid}`, { method: 'DELETE' }),
  }),
};

/** New versions of the app: what is live on each platform, who runs what, and every release. */
export function Updates() {
  useTitle('Updates');
  const me = useMe();
  const { data, error, loading, refetch } = useQuery('releases', () => api<ReleaseList>(RELEASES));
  const [notesFor, setNotesFor] = useState<Release | null>(null);
  const canCreate = can(me, 'releases.create');

  const run = async (r: Release, action: Action) => {
    const spec = ACTIONS[action](r);
    if (!(await confirmDialog({ title: spec.title, body: spec.body, danger: spec.danger, confirmLabel: spec.confirm }))) return;
    try {
      await spec.request();
      toast('success', spec.done);
    } catch (e) {
      toast('error', spec.failed, errorMessage(e));
    }
    invalidate('releases');
  };

  const menuFor = (r: Release): MenuItem[] => {
    const update = can(me, 'releases.update');
    const items: MenuItem[] = [];
    if (update && r.status === 'draft' && r.uploaded) items.push({ label: 'Publish', icon: <Rocket size={16} />, run: () => void run(r, 'publish') });
    if (update && r.status === 'published') {
      items.push(r.update_type === 'required'
        ? { label: 'Make optional', icon: <CircleCheck size={16} />, run: () => void run(r, 'optional') }
        : { label: 'Make required', icon: <CircleCheck size={16} />, run: () => void run(r, 'required') });
    }
    if (update && r.status !== 'withdrawn') items.push({ label: 'Edit notes', icon: <PencilLine size={16} />, run: () => setNotesFor(r) });
    if (update && r.status === 'published') items.push({ label: 'Withdraw', icon: <Ban size={16} />, danger: true, run: () => void run(r, 'withdraw') });
    if (can(me, 'releases.delete') && r.status === 'draft') items.push({ label: 'Delete draft', icon: <Trash2 size={16} />, danger: true, run: () => void run(r, 'delete') });
    return items;
  };

  const columns: Column<Release>[] = [
    {
      key: 'version',
      header: 'Version',
      className: 'min-w-56',
      cell: (r) => (
        <div className="py-2">
          <div className="font-semibold text-fg tabular-nums">{r.version}</div>
          {r.notes && <div className="mt-0.5 max-w-md text-caption whitespace-pre-line text-fg-3 break-words">{r.notes}</div>}
        </div>
      ),
    },
    { key: 'platform', header: 'Platform', cell: (r) => <span className="whitespace-nowrap">{platformName(r.platform, r.arch)}</span> },
    {
      key: 'state',
      header: 'State',
      cell: (r) => {
        const s = releaseState(r);
        return <span className="inline-flex items-center gap-2 whitespace-nowrap"><StatusDot tone={s.tone} />{s.label}</span>;
      },
    },
    { key: 'type', header: 'Update', cell: (r) => <span className="whitespace-nowrap">{r.update_type === 'required' ? 'Required' : 'Optional'}</span> },
    { key: 'size', header: 'Size', align: 'right', cell: (r) => <span className="whitespace-nowrap tabular-nums text-fg-2">{formatBytes(r.size_bytes)}</span> },
    {
      key: 'date',
      header: 'Date',
      cell: (r) => (
        <span className="whitespace-nowrap text-fg-2 tabular-nums">
          {r.withdrawn_at ? `Withdrawn ${formatDate(r.withdrawn_at)}` : r.published_at ? `Published ${formatDate(r.published_at)}` : `Added ${formatDate(r.created_at)}`}
        </span>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      className: 'w-14',
      cell: (r) => {
        const items = menuFor(r);
        return items.length ? <RowMenu name={`Version ${what(r)}`} items={items} /> : null;
      },
    },
  ];

  return (
    <>
      <PageHeader
        title="Updates"
        subtitle="New versions of the MobPilot app. When you publish one, everyone with an older version sees it in the app."
        actions={<>
          <RefreshButton onRefresh={refetch} />
          {canCreate && (
            <Button variant="primary" icon={<Plus size={18} />} disabled={data ? !data.enabled : true} onClick={() => navigate('/updates/new')}>Publish update</Button>
          )}
        </>}
      />

      {error && !data ? (
        <div className="px-8 py-6">
          <ErrorNote error={errorMessage(error)} />
          <Button variant="outline" className="mt-4" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : (
        <>
          {data && !data.enabled && (
            <div className="px-8 pt-6">
              <Alert tone="warning" title="Updates are off on this server">
                Set BLOB_READ_WRITE_TOKEN and RELEASE_PUBLIC_KEYS in the API function's secrets (npx supabase secrets set). The steps are in docs/CLOUD_SERVER.md.
              </Alert>
            </div>
          )}

          <section aria-label="Live versions" className="grid gap-4 px-8 py-6 md:grid-cols-2">
            {PLATFORMS.map((p) => <PlatformCard key={p} platform={p} list={data} loading={loading && !data} />)}
          </section>

          <h2 className="border-t border-line px-8 pt-6 pb-3 text-title font-bold">All versions</h2>
          <DataTable
            caption="All versions"
            columns={columns}
            rows={data?.releases}
            rowKey={(r) => r.uuid}
            loading={loading}
            empty={(
              <EmptyState
                icon={<Download size={22} />}
                title="No versions yet"
                body="Build and sign a new version on this PC, then publish it here. The steps are in docs/CLOUD_SERVER.md."
                action={canCreate && data?.enabled && <Button variant="primary" icon={<Plus size={18} />} onClick={() => navigate('/updates/new')}>Publish update</Button>}
              />
            )}
          />
        </>
      )}

      {notesFor && <NotesDialog release={notesFor} onClose={() => setNotesFor(null)} />}
    </>
  );
}

/** The live version of one platform, and which versions people ran in the last 30 days. */
export function PlatformCard({ platform, list, loading }: { platform: string; list: ReleaseList | undefined; loading?: boolean }) {
  const live = liveFor(list, platform);
  const inUse = (list?.clients ?? [])
    .filter((c) => c.platform === platform)
    .sort((a, b) => (compareVersions(b.version, a.version) ?? 0));
  return (
    <Card className="p-5">
      <h3 className="text-label font-semibold text-fg-2">{platformName(platform)}</h3>
      {loading ? (
        <div className="mt-2 h-8" />
      ) : live ? (
        <>
          <div className="mt-1 text-h3 font-bold tabular-nums">{live.version}</div>
          <div className="text-caption text-fg-3">
            Live since {formatDate(live.published_at)} · {live.update_type === 'required' ? 'Required' : 'Optional'}
          </div>
        </>
      ) : (
        <div className="mt-1 text-body-s text-fg-3">No version published yet</div>
      )}
      <div className="mt-4 border-t border-line pt-3">
        <div className="text-caption text-fg-3">In use in the last 30 days</div>
        {inUse.length === 0 ? (
          <div className="mt-1 text-body-s text-fg-3">No one yet</div>
        ) : (
          <ul className="mt-1 space-y-1">
            {inUse.map((c) => {
              const behind = live && compareVersions(c.version, live.version) === -1;
              return (
                <li key={c.version ?? 'unknown'} className="flex items-baseline justify-between gap-4 text-body-s">
                  <span className="tabular-nums">
                    {c.version ?? 'Unknown version'}
                    {behind && <span className="text-fg-3"> · older</span>}
                  </span>
                  <span className="shrink-0 text-fg-2 tabular-nums">{plural(c.people, 'person', 'people')}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}

function NotesDialog({ release, onClose }: { release: Release; onClose: () => void }) {
  const [notes, setNotes] = useState(release.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`${RELEASES}/${release.uuid}`, { method: 'PATCH', body: { notes: notes.trim() } });
      toast('success', `Notes saved for ${what(release)}`);
      invalidate('releases');
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={`What's new in ${what(release)}`} description="Shown in the app's update notice" width={600}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={notes.length > 4000} onClick={() => void save()}>Save</Button>
      </>}>
      <Field label="Notes">
        <Textarea rows={8} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <CharCount value={notes} max={4000} />
      {error && <ErrorNote error={error} className="mt-3" />}
    </Dialog>
  );
}
