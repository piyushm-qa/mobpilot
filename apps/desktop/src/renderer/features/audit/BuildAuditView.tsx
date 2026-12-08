import { useMemo, useState, type ReactNode } from 'react';
import {
  AlertOctagon, Boxes, CheckCircle2, ChevronRight, Download, ExternalLink, FileSearch, Globe, HelpCircle, KeyRound, Network,
  ShieldAlert, ShieldCheck, Smartphone, Trash2,
} from 'lucide-react';
import type {
  AuditArea, AuditEndpoint, AuditFinding, AuditPermission, AuditSeverity, BuildAudit, IosBuildInfo, IosDistribution, PolicyRef, Project, SdkCategory,
} from '@mobpilot/shared';
import { api, del, get, post, put } from '../../lib/api';
import { useDevices } from '../../lib/data';
import { useLiveEvents } from '../../lib/live';
import { invalidate, useQuery } from '../../lib/query';
import { cx, timeAgo } from '../../lib/format';
import { useApp } from '../../store/app';
import { Badge, Button, EmptyState, ErrorNote, IconButton, Input, PageHeader, Select, Skeleton, Spinner, Tabs, confirmDialog, toast, type Tone } from '../../ui';

interface Job { running: boolean; step?: string; error?: string; auditId?: string }
type Summary = Pick<BuildAudit, 'id' | 'createdAt' | 'source' | 'counts'> & {
  platform?: 'android' | 'ios';
  app: Pick<BuildAudit['app'], 'packageName' | 'versionName' | 'versionCode' | 'targetSdk'> & { build?: string };
};

export const SEVERITY_TONE: Record<AuditSeverity, Tone> = { blocker: 'danger', high: 'danger', medium: 'warning', low: 'info', info: 'neutral' };
const SEVERITY_LABEL: Record<AuditSeverity, string> = { blocker: 'Blocker', high: 'High', medium: 'Medium', low: 'Low', info: 'Info' };
const AREA_LABEL: Record<AuditArea, string> = { 'google-play': 'Google Play', apple: 'Apple App Store', security: 'Security', privacy: 'Privacy', permissions: 'Permissions', quality: 'Quality' };
const PERM_TONE: Record<AuditPermission['status'], Tone> = { restricted: 'danger', unnecessary: 'warning', review: 'info', deprecated: 'neutral', ok: 'success' };
const PERM_LABEL: Record<AuditPermission['status'], string> = { restricted: 'Restricted', unnecessary: 'Looks unnecessary', review: 'Runtime / review', deprecated: 'No effect', ok: 'OK' };
const KIND_LABEL: Record<AuditEndpoint['kind'], string> = { 'first-party': 'App backend', 'non-production': 'Dev / staging / local', 'third-party': 'Third-party', sdk: 'SDK vendor' };
const KIND_TONE: Record<AuditEndpoint['kind'], Tone> = { 'first-party': 'accent', 'non-production': 'warning', 'third-party': 'neutral', sdk: 'info' };
const CATEGORY_LABEL: Record<SdkCategory, string> = {
  framework: 'Framework', analytics: 'Analytics', attribution: 'Attribution', ads: 'Advertising', crash: 'Crash & monitoring', push: 'Push & engagement',
  payments: 'Payments', auth: 'Login & identity', 'session-replay': 'Session replay', networking: 'Networking', database: 'Data & storage', maps: 'Maps & location',
  media: 'Media', chat: 'Chat, voice & video', security: 'Security', ml: 'Machine learning', 'ota-updates': 'Over-the-air updates', other: 'Other',
};
const DISTRIBUTION_LABEL: Record<IosDistribution, string> = {
  development: 'Development', 'ad-hoc': 'Ad hoc', enterprise: 'Enterprise', 'app-store': 'App Store / TestFlight', unknown: 'Unknown signing',
};
const DECISIONS: { value: NonNullable<AuditFinding['status']>; label: string }[] = [
  { value: 'fix', label: 'Needs fix' }, { value: 'accepted', label: 'Accepted' }, { value: 'not-applicable', label: 'Not applicable' },
];

type Tab = 'findings' | 'permissions' | 'endpoints' | 'secrets' | 'sdks' | 'build';
const openLink = (url: string) => void window.mobpilot?.openExternal(url);
const fmtMb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

export function BuildAuditView({ project }: { project: Project }) {
  const base = `/projects/${project.id}/audits`;
  const list = useQuery(project.platform === 'web' ? null : base, () => get<Summary[]>(base));
  const job = useQuery(project.platform === 'web' ? null : `${base}/job`, () => get<Job>(`${base}/job`));
  const [selected, setSelected] = useState<string | null>(null);
  const auditId = selected ?? list.data?.[0]?.id ?? null;
  const audit = useQuery(auditId ? `${base}/${auditId}` : null, () => get<BuildAudit>(`${base}/${auditId}`));
  const devices = useDevices();
  const deviceId = useApp((s) => s.deviceId);
  // Only an Android phone can hand over its app; an iPhone build is audited from its .ipa file.
  const ready = (devices.data ?? []).filter((d) => d.state === 'device' && d.platform !== 'ios');
  const device = ready.find((d) => d.id === deviceId) ?? ready[0];

  useLiveEvents((e) => {
    if (e.type !== 'audit.progress' || e.projectId !== project.id) return;
    void job.refetch();
    if (!e.running) {
      invalidate(base);
      if (e.error) toast('error', 'Build audit failed', e.error);
      else { setSelected(null); toast('success', 'Build audit finished'); }
    }
  });

  const start = async (body: Record<string, unknown>) => {
    try { await post(base, body); void job.refetch(); } catch (e) { toast.error(e, 'Could not start the audit'); }
  };
  const fromDevice = () => start({ deviceId: device?.id });
  const fromFile = async () => {
    const path = await window.mobpilot?.chooseFile('Choose an .apk or .ipa to audit', ['apk', 'ipa']);
    if (path) await start({ path });
  };
  const running = job.data?.running ?? false;

  if (project.platform === 'web') {
    return (
      <div className="flex h-full flex-col">
        <PageHeader icon={<ShieldCheck size={17} />} title="Build audit" />
        <EmptyState icon={<Globe size={20} />} title="Build audits are for mobile apps" body="This project tests a website. Build audits inspect an Android or iPhone build's permissions, SDKs, endpoints, credentials and store-policy compliance." />
      </div>
    );
  }

  const actions = (
    <>
      {(list.data?.length ?? 0) > 1 && (
        <Select value={auditId ?? ''} onChange={(e) => setSelected(e.target.value)} className="w-[230px]" aria-label="Audit history">
          {list.data!.map((a) => (
            <option key={a.id} value={a.id}>
              {a.platform === 'ios' ? 'iOS' : 'Android'} {a.app.versionName ?? a.app.packageName}{a.app.build ? ` (${a.app.build})` : ''} · {new Date(a.createdAt).toLocaleString()}
            </option>
          ))}
        </Select>
      )}
      <Button icon={<FileSearch size={14} />} disabled={running} onClick={() => void fromFile()} title="An .apk, or the .ipa of an iPhone build">Audit a build file…</Button>
      {project.appPackage && (
        <Button variant="primary" icon={<Smartphone size={14} />} disabled={running || !device} onClick={() => void fromDevice()}
          title={!device ? 'Connect an Android phone, or audit a build file' : `Copy ${project.appPackage} from ${device.name || device.id} and audit it`}>
          {list.data?.length ? 'Re-audit installed app' : 'Audit installed app'}
        </Button>
      )}
    </>
  );

  return (
    <div className="flex h-full flex-col">
      <PageHeader icon={<ShieldCheck size={17} />} title="Build audit"
        subtitle="Review the build before testing: APIs, credentials, packages, permissions, security and Google Play / Apple guidelines." actions={actions} />
      {running && (
        <div className="mx-8 mt-4 flex items-center gap-3 rounded-tile border border-accent/30 bg-accent-soft/40 px-4 py-3 text-body-s animate-fade-in">
          <Spinner size={16} className="text-accent" />
          <span className="font-medium">{job.data?.step ?? 'Auditing…'}</span>
          <span className="text-fg-3">Large builds take a minute or two.</span>
        </div>
      )}
      {list.loading && !list.data ? <div className="space-y-3 px-8 py-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>
        : list.error ? <div className="px-8 py-6"><ErrorNote error={list.error} /></div>
        : !list.data?.length ? (
          !running && (
            <EmptyState icon={<ShieldCheck size={20} />} title="No audit yet"
              body={project.appPackage
                ? <>Copies <b>{project.appPackage}</b> from a connected Android phone, or reads an .apk or .ipa you pick, and checks its manifest, code, SDKs, endpoints and hard-coded credentials against Google Play and Apple rules. An iPhone can’t hand over its app, so audit an iPhone build from its .ipa. Nothing is installed or tapped. The agent also reads the audit before it plans tests.</>
                : <>Reads the .ipa you pick (an iPhone can’t hand over its app) and checks its Info.plist, signing, code, SDKs, endpoints and hard-coded credentials against Apple rules. Ask the developer for the .ipa of the build under test. Nothing is installed or tapped. The agent also reads the audit before it plans tests.</>}
              action={<div className="flex gap-2">{actions}</div>} />
          )
        ) : audit.data ? <AuditBody key={audit.data.id} audit={audit.data} projectAppId={audit.data.platform === 'ios' ? project.iosBundleId : project.appPackage} onChanged={() => void audit.refetch()} onDeleted={() => { setSelected(null); invalidate(base); }} />
        : <div className="space-y-3 px-8 py-6">{[0, 1].map((i) => <Skeleton key={i} className="h-24" />)}</div>}
    </div>
  );
}

function AuditBody({ audit, projectAppId, onChanged, onDeleted }: { audit: BuildAudit; projectAppId?: string; onChanged: () => void; onDeleted: () => void }) {
  const [tab, setTab] = useState<Tab>('findings');
  const [sev, setSev] = useState<AuditSeverity | 'clarify' | null>(null);
  const a = audit.app;
  const c = audit.counts;
  const ios = audit.platform === 'ios' ? audit.ios : undefined;
  const base = `/projects/${audit.projectId}/audits/${audit.id}`;

  const exportReport = async () => {
    try {
      const md = await api<string>('GET', `${base}/report.md`);
      const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `build-audit-${a.packageName}-${a.versionName ?? audit.id}.md`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { toast.error(e, 'Export failed'); }
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Delete this audit?', body: 'Decisions recorded on its findings are kept only if a newer audit exists.', danger: true, confirmLabel: 'Delete' }))) return;
    await del(base).catch((e) => toast.error(e));
    onDeleted();
  };

  const cards: { key: AuditSeverity | 'clarify'; label: string; value: number; tone: string }[] = [
    { key: 'blocker', label: 'Blockers', value: c.blocker, tone: 'text-danger' },
    { key: 'high', label: 'High', value: c.high, tone: 'text-danger' },
    { key: 'medium', label: 'Medium', value: c.medium, tone: 'text-warning' },
    { key: 'low', label: 'Low', value: c.low, tone: 'text-info' },
    { key: 'clarify', label: 'Need your answer', value: c.clarify, tone: 'text-warning' },
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="@container space-y-5 px-8 py-6 animate-fade-in">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-body-s font-semibold">{a.packageName}</span>
          {ios ? (
            <>
              {a.versionName && <Badge>v{a.versionName}{ios.build ? ` (${ios.build})` : ''}</Badge>}
              <Badge tone={a.debuggable ? 'warning' : 'success'}>{DISTRIBUTION_LABEL[ios.distribution]}</Badge>
              <Badge tone="accent">{a.framework}</Badge>
              <Badge>iOS {ios.minimumOS ?? '?'} and later</Badge>
            </>
          ) : (
            <>
              {a.versionName && <Badge>v{a.versionName}{a.versionCode ? ` (${a.versionCode})` : ''}</Badge>}
              <Badge tone={a.debuggable || a.signing.debugCert ? 'warning' : 'success'}>{a.debuggable || a.signing.debugCert ? 'Debug build' : 'Release build'}</Badge>
              <Badge tone="accent">{a.framework}</Badge>
              <Badge>target SDK {a.targetSdk ?? '?'} · min {a.minSdk ?? '?'}</Badge>
            </>
          )}
          {projectAppId && projectAppId !== a.packageName && <Badge tone="warning">Not this project's app ({projectAppId})</Badge>}
          <span className="text-caption text-fg-3">{timeAgo(audit.createdAt)} · {audit.source.kind === 'device' ? 'from the connected device' : audit.source.path} · rules as of {audit.rulesAsOf}</span>
          <div className="flex-1" />
          <Button size="sm" icon={<Download size={13} />} onClick={() => void exportReport()}>Export report (.md)</Button>
          <IconButton label="Delete audit" size="sm" onClick={() => void remove()}><Trash2 size={13} /></IconButton>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {cards.map((k) => (
            <button key={k.key} type="button" onClick={() => { setTab('findings'); setSev(sev === k.key ? null : k.key); }}
              className={cx('rounded-card border bg-surface-1 px-4 py-3 text-left transition-colors hover:border-line-strong', sev === k.key ? 'border-accent' : 'border-line')}>
              <div className={cx('text-h4 leading-none font-semibold tabular-nums', k.value ? k.tone : 'text-fg-3')}>{k.value}</div>
              <div className="mt-1.5 text-caption text-fg-3">{k.label}</div>
            </button>
          ))}
        </div>

        <Tabs value={tab} onChange={setTab} className="border-b border-line pb-2" items={[
          { value: 'findings', label: 'Findings', count: audit.findings.length, icon: <ShieldAlert size={13} /> },
          { value: 'permissions', label: 'Permissions', count: audit.permissions.length, icon: <KeyRound size={13} /> },
          { value: 'endpoints', label: 'APIs & endpoints', count: audit.endpoints.length, icon: <Network size={13} /> },
          { value: 'secrets', label: 'Credentials', count: audit.secrets.length, icon: <AlertOctagon size={13} /> },
          { value: 'sdks', label: 'SDKs & packages', count: audit.sdks.length, icon: <Boxes size={13} /> },
          { value: 'build', label: 'Build & internals', icon: <Smartphone size={13} /> },
        ]} />

        {tab === 'findings' && <Findings audit={audit} sev={sev} onClearSev={() => setSev(null)} onChanged={onChanged} />}
        {tab === 'permissions' && <Permissions list={audit.permissions} fromDevice={audit.source.kind === 'device'} ios={!!ios} />}
        {tab === 'endpoints' && <Endpoints audit={audit} />}
        {tab === 'secrets' && <Secrets audit={audit} />}
        {tab === 'sdks' && <Sdks audit={audit} />}
        {tab === 'build' && (ios ? <IosBuildDetails audit={audit} ios={ios} /> : <BuildInfo audit={audit} />)}
      </div>
    </div>
  );
}

// ─── Findings ───────────────────────────────────────────────────────────────

function Findings({ audit, sev, onClearSev, onChanged }: { audit: BuildAudit; sev: AuditSeverity | 'clarify' | null; onClearSev: () => void; onChanged: () => void }) {
  const [area, setArea] = useState<AuditArea | 'all'>('all');
  const areas = useMemo(() => [...new Set(audit.findings.map((f) => f.area))], [audit.findings]);
  const list = audit.findings.filter((f) => (area === 'all' || f.area === area) && (!sev || (sev === 'clarify' ? !!f.clarify : f.severity === sev)));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1">
        {(['all', ...areas] as const).map((x) => (
          <button key={x} type="button" onClick={() => setArea(x)} className={cx('rounded-tag px-2.5 py-1 text-caption', area === x ? 'bg-surface-3 text-fg' : 'text-fg-3 hover:text-fg-2')}>
            {x === 'all' ? 'All areas' : AREA_LABEL[x]} <span className="text-fg-3">{x === 'all' ? audit.findings.length : audit.findings.filter((f) => f.area === x).length}</span>
          </button>
        ))}
        {sev && <Badge tone="accent" className="ml-2">{sev === 'clarify' ? 'Needs your answer' : SEVERITY_LABEL[sev]}<button type="button" onClick={onClearSev} className="ml-1 opacity-70 hover:opacity-100">×</button></Badge>}
      </div>
      {list.length === 0 && <div className="rounded-card border border-line bg-surface-1 py-10 text-center text-body-s text-fg-3"><CheckCircle2 size={18} className="mx-auto mb-2 text-success" />Nothing here.</div>}
      {list.map((f) => <FindingCard key={f.id} audit={audit} f={f} onChanged={onChanged} />)}
    </div>
  );
}

function FindingCard({ audit, f, onChanged }: { audit: BuildAudit; f: AuditFinding; onChanged: () => void }) {
  const [open, setOpen] = useState(f.severity === 'blocker' || f.severity === 'high');
  const [all, setAll] = useState(false);
  const [note, setNote] = useState(f.note ?? '');
  const [busy, setBusy] = useState(false);
  const decide = async (status: NonNullable<AuditFinding['status']>) => {
    setBusy(true);
    try {
      await put(`/projects/${audit.projectId}/audits/${audit.id}/findings/${encodeURIComponent(f.id)}`, { status: f.status === status ? 'open' : status, note: note.trim() || undefined });
      onChanged();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const affects = f.affects ?? [];
  const decided = f.status && f.status !== 'open';
  return (
    <div className={cx('overflow-hidden rounded-card border bg-surface-1', f.severity === 'blocker' ? 'border-danger/45' : 'border-line', decided && 'opacity-75')}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface-2/50">
        <ChevronRight size={14} className={cx('mt-1 shrink-0 text-fg-3 transition-transform', open && 'rotate-90')} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={SEVERITY_TONE[f.severity]}>{SEVERITY_LABEL[f.severity]}</Badge>
            <Badge>{AREA_LABEL[f.area]}</Badge>
            {f.clarify && !decided && <Badge tone="warning"><HelpCircle size={11} />Needs your answer</Badge>}
            {decided && <Badge tone={f.status === 'fix' ? 'danger' : 'success'}>{DECISIONS.find((d) => d.value === f.status)?.label}</Badge>}
          </div>
          <div className="mt-1.5 text-body-s leading-snug font-semibold">{f.title}</div>
        </div>
      </button>
      {open && (
        // On a wide pane: what was found on the left, what to do and the team's answer on the right.
        <div className="grid gap-3 border-t border-line px-4 py-3 pl-11 text-body-s @5xl:grid-cols-2 @5xl:gap-x-6">
          <div className="min-w-0 space-y-3">
            <p className="text-fg-2">{f.detail}</p>
            {affects.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(all ? affects : affects.slice(0, 8)).map((x) => <code key={x} className="rounded-tag bg-surface-3 px-1.5 py-0.5 font-mono text-caption break-all text-fg-2">{x}</code>)}
                {affects.length > 8 && <button type="button" className="text-caption text-accent" onClick={() => setAll(!all)}>{all ? 'Show less' : `+${affects.length - 8} more`}</button>}
              </div>
            )}
            {!!f.policy?.length && <PolicyLinks refs={f.policy} />}
          </div>
          <div className="min-w-0 space-y-3">
            <div className="rounded-control border border-success/25 bg-success-soft/30 px-3 py-2"><span className="font-semibold text-success">What to do · </span>{f.recommendation}</div>
            {f.clarify && <div className="rounded-control border border-warning/30 bg-warning-soft/30 px-3 py-2"><span className="font-semibold text-warning">Question for the team · </span>{f.clarify}</div>}
            {/* The note gets its own line, so its example placeholder is never cut off. */}
            <div className="space-y-2 pt-1">
              <Input compact value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} placeholder="Answer / note (e.g. “SMS is used for OTP only — switch to SMS Retriever”)" className="w-full" />
              <div className="flex flex-wrap gap-2">
                {DECISIONS.map((d) => (
                  <Button key={d.value} size="sm" disabled={busy} variant={f.status === d.value ? (d.value === 'fix' ? 'danger' : 'primary') : 'outline'} onClick={() => void decide(d.value)}>{d.label}</Button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PolicyLinks({ refs }: { refs: PolicyRef[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {refs.map((p) => (
        <button key={p.url} type="button" onClick={() => openLink(p.url)} title={p.url}
          className="inline-flex items-center gap-1.5 rounded-tag border border-line bg-surface-2 px-2 py-1 text-left text-caption text-fg-2 hover:border-accent hover:text-fg">
          <span className={cx('shrink-0 rounded-kbd px-1 text-caption font-semibold whitespace-nowrap', p.source === 'Apple' ? 'bg-surface-4 text-fg' : p.source === 'Google Play' ? 'bg-success-soft text-success' : 'bg-info-soft text-info')}>{p.source}</span>
          {p.name}<ExternalLink size={11} className="text-fg-3" />
        </button>
      ))}
    </div>
  );
}

// ─── Permissions ────────────────────────────────────────────────────────────

function Permissions({ list, fromDevice, ios }: { list: AuditPermission[]; fromDevice: boolean; ios?: boolean }) {
  const [filter, setFilter] = useState<AuditPermission['status'] | 'all'>('all');
  const shown = list.filter((p) => filter === 'all' || p.status === filter);
  const statuses = (['restricted', 'unnecessary', 'review', 'deprecated', 'ok'] as const).filter((s) => list.some((p) => p.status === s));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {(['all', ...statuses] as const).map((s) => (
          <button key={s} type="button" onClick={() => setFilter(s)} className={cx('rounded-tag px-2.5 py-1 text-caption', filter === s ? 'bg-surface-3 text-fg' : 'text-fg-3 hover:text-fg-2')}>
            {s === 'all' ? 'All' : PERM_LABEL[s]} <span className="text-fg-3">{s === 'all' ? list.length : list.filter((p) => p.status === s).length}</span>
          </button>
        ))}
      </div>
      <Table head={['Permission', 'Type', 'Status', ...(fromDevice ? ['On device'] : []), ios ? 'Text in the pop-up / note' : 'Why / note']}>
        {shown.map((p) => (
          <tr key={p.name} className="border-t border-line align-top">
            <td className="px-3 py-2.5"><div className="font-medium">{p.label}</div><div className="font-mono text-caption break-all text-fg-3">{p.name}{p.maxSdk ? ` (≤ API ${p.maxSdk})` : ''}</div></td>
            <td className="px-3 py-2.5 text-fg-2 capitalize">{ios ? (p.protection === 'dangerous' ? 'sensitive' : 'standard') : p.protection}</td>
            <td className="px-3 py-2.5"><Badge tone={PERM_TONE[p.status]}>{PERM_LABEL[p.status]}</Badge></td>
            {fromDevice && <td className="px-3 py-2.5 text-caption text-fg-3">{p.granted === undefined ? '—' : p.granted ? <span className="text-success">Granted</span> : 'Not granted'}</td>}
            <td className="px-3 py-2.5 text-label text-fg-2">
              {p.purpose}{p.note && <div className="mt-1 text-fg-3">{p.note}</div>}
              {p.policy && <div className="mt-1.5"><PolicyLinks refs={[p.policy]} /></div>}
            </td>
          </tr>
        ))}
      </Table>
      {!ios && <p className="text-caption text-fg-3">“Looks unnecessary” means no code using it was found in the build. Libraries often add permissions through their own manifest. Confirm with the team before removing one.</p>}
    </div>
  );
}

// ─── Endpoints ──────────────────────────────────────────────────────────────

function Endpoints({ audit }: { audit: BuildAudit }) {
  const [q, setQ] = useState('');
  const [openHost, setOpenHost] = useState<string | null>(null);
  const groups = (['first-party', 'non-production', 'third-party', 'sdk'] as const)
    .map((k) => ({ k, items: audit.endpoints.filter((e) => e.kind === k && (!q || e.host.includes(q.toLowerCase()) || e.urls.some((u) => u.includes(q)))) }))
    .filter((g) => g.items.length);
  return (
    <div className="space-y-4">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter hosts or URLs…" className="max-w-sm" />
      {groups.length === 0 && <div className="text-body-s text-fg-3">No network endpoints found in the build.</div>}
      {groups.map((g) => (
        <section key={g.k}>
          <div className="mb-2 flex items-center gap-2 text-label font-semibold"><Badge tone={KIND_TONE[g.k]}>{KIND_LABEL[g.k]}</Badge><span className="text-fg-3">{g.items.length}</span></div>
          <div className="overflow-hidden rounded-card border border-line bg-surface-1">
            {g.items.map((e) => (
              <div key={e.host} className="border-b border-line last:border-0">
                <button type="button" onClick={() => setOpenHost(openHost === e.host ? null : e.host)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-2/50">
                  <ChevronRight size={13} className={cx('text-fg-3 transition-transform', openHost === e.host && 'rotate-90')} />
                  <span className="font-mono text-label">{e.host}</span>
                  {e.schemes.includes('http') && <Badge tone="warning">http</Badge>}
                  {e.owner && <span className="text-caption text-fg-3">{e.owner}</span>}
                  <span className="ml-auto text-caption text-fg-3">{e.urls.length} URL{e.urls.length === 1 ? '' : 's'}</span>
                </button>
                {openHost === e.host && (
                  <ul className="space-y-0.5 bg-surface-2/40 px-9 py-2">{e.urls.map((u) => <li key={u} className="font-mono text-caption break-all text-fg-2">{u}</li>)}</ul>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
      {audit.apiPaths.length > 0 && (
        <section>
          <div className="mb-2 text-label font-semibold">API routes found in code <span className="font-normal text-fg-3">{audit.apiPaths.length}</span></div>
          <div className="flex flex-wrap gap-1.5 rounded-card border border-line bg-surface-1 p-3">
            {audit.apiPaths.map((p) => <code key={p} className="rounded-tag bg-surface-3 px-1.5 py-0.5 font-mono text-caption text-fg-2">{p}</code>)}
          </div>
        </section>
      )}
      <p className="text-caption text-fg-3">Found by scanning the code, resources and bundled JS/Dart for URLs. Endpoints built at runtime from config are not listed.</p>
    </div>
  );
}

// ─── Credentials, SDKs, build ───────────────────────────────────────────────

function Secrets({ audit }: { audit: BuildAudit }) {
  if (!audit.secrets.length) return <div className="rounded-card border border-line bg-surface-1 py-10 text-center text-body-s text-fg-3"><CheckCircle2 size={18} className="mx-auto mb-2 text-success" />No hard-coded credentials detected.</div>;
  return (
    <div className="space-y-3">
      <Table head={['Kind', 'Value (masked)', 'Found in', 'Severity', 'Why it matters']}>
        {audit.secrets.map((s, i) => (
          <tr key={i} className="border-t border-line align-top">
            <td className="px-3 py-2.5 font-medium">{s.kind}</td>
            <td className="px-3 py-2.5 font-mono text-caption">{s.value}</td>
            <td className="px-3 py-2.5 font-mono text-caption break-all text-fg-3">{s.file}</td>
            <td className="px-3 py-2.5"><Badge tone={SEVERITY_TONE[s.severity]}>{SEVERITY_LABEL[s.severity]}</Badge></td>
            <td className="px-3 py-2.5 text-label text-fg-2">{s.note}</td>
          </tr>
        ))}
      </Table>
      <p className="text-caption text-fg-3">Values are masked here and in exports. Anything inside an APK can be extracted with free tools.</p>
    </div>
  );
}

function Sdks({ audit }: { audit: BuildAudit }) {
  const cats = [...new Set(audit.sdks.map((s) => s.category))];
  if (!audit.sdks.length) return <div className="text-body-s text-fg-3">No known SDKs detected.</div>;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {cats.map((cat) => (
        <div key={cat} className="rounded-card border border-line bg-surface-1 p-3">
          <div className="mb-2 text-caption font-bold text-fg-3">{CATEGORY_LABEL[cat]}</div>
          <div className="space-y-2">
            {audit.sdks.filter((s) => s.category === cat).map((s) => (
              <div key={s.id}>
                <div className="text-body-s font-medium">{s.name}</div>
                {(s.collects || s.note) && <div className="text-caption text-fg-3">{s.collects ? `Collects: ${s.collects}` : ''}{s.collects && s.note ? ' · ' : ''}{s.note}</div>}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function BuildInfo({ audit }: { audit: BuildAudit }) {
  const a = audit.app;
  const nsc = a.networkSecurityConfig;
  const yes = (v: boolean, good = false): ReactNode => <span className={v === good ? 'text-success' : 'text-warning'}>{v ? 'Yes' : 'No'}</span>;
  const rows: [string, ReactNode][] = [
    ['Package', <span key="p" className="font-mono">{a.packageName}</span>],
    ['Version', `${a.versionName ?? '?'} (${a.versionCode ?? '?'})`],
    ['SDK levels', `min ${a.minSdk ?? '?'} · target ${a.targetSdk ?? '?'} · compile ${a.compileSdk ?? '?'}`],
    ['Framework', a.framework],
    ['Debuggable', yes(a.debuggable)],
    ['testOnly', yes(a.testOnly)],
    ['Signing', `${[a.signing.v1 && 'v1 (JAR)', a.signing.v2plus && 'v2+ (APK Signature Scheme)'].filter(Boolean).join(', ') || 'unsigned'}${a.signing.debugCert ? ' — debug certificate' : ''}`],
    ['Backup', a.allowBackup ? 'Allowed' : 'Disabled'],
    ['Cleartext traffic', a.usesCleartextTraffic === null ? (nsc.baseCleartext === null ? 'Platform default' : nsc.baseCleartext ? 'Allowed (network config)' : 'Blocked (network config)') : a.usesCleartextTraffic ? 'Allowed' : 'Blocked'],
    ['Network security config', nsc.present ? `Present${nsc.pinning ? ' · certificate pinning' : ''}${nsc.userCerts ? ' · trusts user CAs' : ''}${nsc.cleartextDomains.length ? ` · cleartext for ${nsc.cleartextDomains.length} domain(s)` : ''}` : 'None'],
    ['Native code', a.nativeLibs ? `${a.nativeLibs} libraries · ${a.abis.join(', ')}` : 'None'],
    ['16 KB page size', a.pageSize16k === null ? 'n/a (no 64-bit native code)' : a.pageSize16k ? <span key="k" className="text-success">Compatible</span> : <span key="k" className="text-danger">Not compatible</span>],
    ['Size', `${fmtMb(a.sizeBytes)} · ${audit.source.files.join(', ')}`],
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-px overflow-hidden rounded-card border border-line bg-line md:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-3 bg-surface-1 px-4 py-2.5 text-body-s"><span className="w-44 shrink-0 text-fg-3">{k}</span><span className="min-w-0 break-words">{v}</span></div>
        ))}
      </div>
      <section>
        <div className="mb-2 text-label font-semibold">Exported components <span className="font-normal text-fg-3">{audit.exported.length} — other apps can start or query these</span></div>
        <Table head={['Type', 'Component', 'Protection']}>
          {audit.exported.map((c) => (
            <tr key={`${c.type}:${c.name}`} className="border-t border-line">
              <td className="px-3 py-2 text-fg-2 capitalize">{c.type}</td>
              <td className="px-3 py-2 font-mono text-caption break-all">{c.name}</td>
              <td className="px-3 py-2 text-caption">{c.launcher ? <Badge tone="success">Launcher</Badge> : c.permission ? <span className="font-mono text-fg-3">{c.permission}</span> : <Badge tone="warning">Open</Badge>}</td>
            </tr>
          ))}
        </Table>
      </section>
    </div>
  );
}

/** An iPhone build: what its Info.plist, entitlements, profile and executable say. */
function IosBuildDetails({ audit, ios }: { audit: BuildAudit; ios: IosBuildInfo }) {
  const a = audit.app;
  const ats = ios.ats;
  const list = (xs: string[], none = 'None'): ReactNode => (xs.length ? <span className="font-mono text-caption">{xs.join(', ')}</span> : none);
  const atsText = [
    ats.arbitraryLoads && 'plain HTTP allowed everywhere',
    ats.arbitraryLoadsInWebContent && 'web views load anything',
    ats.localNetworking && 'local network allowed',
    ats.insecureDomains.length && `plain HTTP or old TLS for ${ats.insecureDomains.join(', ')}`,
    ats.pinnedDomains.length && `pinned: ${ats.pinnedDomains.join(', ')}`,
  ].filter(Boolean).join(' · ');
  const p = ios.profile;
  const rows: [string, ReactNode][] = [
    ['Bundle ID', <span key="b" className="font-mono">{a.packageName}</span>],
    ['Version (build)', `${a.versionName ?? '?'} (${ios.build ?? '?'})`],
    ['Minimum iOS', `${ios.minimumOS ?? '?'} · ${ios.deviceFamily.join(', ') || '?'}`],
    ['Framework', a.framework],
    ['Signing', `${DISTRIBUTION_LABEL[ios.distribution]}${a.debuggable ? ' · debuggable (get-task-allow)' : ''}`],
    ['Encrypted', ios.encrypted === null ? 'Unknown: the executable could not be read' : ios.encrypted
      ? <span key="e" className="text-warning">Yes (App Store / TestFlight): strings in the code could not be read</span> : 'No'],
    ['Provisioning profile', p ? `${p.name}${p.teamName ? ` · ${p.teamName}` : ''}${p.expires ? ` · expires ${new Date(p.expires).toLocaleDateString()}` : ''} · ${ios.distribution === 'enterprise' ? 'all devices' : `${p.devices.length} device${p.devices.length === 1 ? '' : 's'}`}` : 'None (App Store style)'],
    ['Push', ios.pushEnvironment ?? 'Not set up'],
    ['App Transport Security', atsText ? <span key="a" className={ats.arbitraryLoads ? 'text-warning' : undefined}>{atsText}</span> : 'On (HTTPS only)'],
    ['URL schemes', list(ios.urlSchemes)],
    ['Associated domains', list(ios.associatedDomains)],
    ['Privacy manifest', ios.privacyManifest ? 'Present' : <span key="m" className="text-warning">Missing</span>],
    ['Background modes', list(ios.backgroundModes)],
    ['File sharing', ios.fileSharing ? 'On: the Documents folder shows in the Files app' : 'Off'],
    ['Architectures', a.abis.join(', ') || '?'],
    ['Size', `${fmtMb(a.sizeBytes)} · ${audit.source.files.join(', ')}`],
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-px overflow-hidden rounded-card border border-line bg-line md:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-3 bg-surface-1 px-4 py-2.5 text-body-s"><span className="w-44 shrink-0 text-fg-3">{k}</span><span className="min-w-0 break-words">{v}</span></div>
        ))}
      </div>
      {ios.entitlements.length > 0 && (
        <section>
          <div className="mb-2 text-label font-semibold">Entitlements <span className="font-normal text-fg-3">{ios.entitlements.length}: capabilities the app is signed with</span></div>
          <div className="rounded-card border border-line bg-surface-1 px-4 py-3 font-mono text-caption break-words text-fg-2">{ios.entitlements.join(' · ')}</div>
        </section>
      )}
      {ios.frameworks.length > 0 && (
        <section>
          <div className="mb-2 text-label font-semibold">Embedded frameworks <span className="font-normal text-fg-3">{ios.frameworks.length}</span></div>
          <div className="rounded-card border border-line bg-surface-1 px-4 py-3 font-mono text-caption break-words text-fg-2">{ios.frameworks.join(' · ')}</div>
        </section>
      )}
    </div>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-card border border-line bg-surface-1">
      <table className="w-full text-left text-body-s">
        <thead className="bg-surface-2 text-left mp-overline">
          <tr>{head.map((h) => <th key={h} className="px-3 py-3">{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** Compact status for other screens (Studio): latest audit counts + a jump link. */
export function useLatestAudit(project: Project) {
  const base = `/projects/${project.id}/audits`;
  return useQuery(project.platform === 'web' ? null : `${base}/latest`, () => get<BuildAudit | undefined>(`${base}/latest`));
}

