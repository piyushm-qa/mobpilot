import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowLeft, ChevronDown, Download, FileText, Globe, Lightbulb, MonitorPlay, Plus, RefreshCw, ScanEye, Search, Smartphone, Sparkles, Trash2, Wand2,
} from 'lucide-react';
import { groupByComponent, insightClassLabel, insightVersion, projectUrls, type Insight, type InsightPriority, type InsightReport, type Project } from '@mobpilot/shared';
import { del, download, patch, post } from '../../lib/api';
import { keys, useDevices, useInsightReport, useInsights, useInsightVersions, useProject, useReviews, useSessions, type ReviewRow } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx, timeAgo } from '../../lib/format';
import { useApp } from '../../store/app';
import { Dialog, EmptyState, ErrorNote, Field, Input, Select, Skeleton, Textarea, confirmDialog, toast, type Tone } from '../../ui';
import { AppPicker } from '../projects/AppPicker';
import { EvidenceStrip } from '../qa/Evidence';
import { AgentConsole } from '../qa/AgentConsole';
import { SESSION_STATUS_LABEL } from '../studio/Composer';
import { StudioView } from '../studio/StudioView';

export const PRIORITY_TONE: Record<InsightPriority, Tone> = { P1: 'danger', P2: 'warning', P3: 'info', Discovery: 'accent' };
const PRIORITY_CHIP: Record<InsightPriority, string> = { P1: 'ins-p1', P2: 'ins-p2', P3: 'ins-p3', Discovery: 'ins-pd' };
const PRIORITY_HINT: Record<InsightPriority, string> = { P1: 'Do first', P2: 'Plan next', P3: 'Backlog', Discovery: 'Validate first' };
const PRIORITIES: InsightPriority[] = ['P1', 'P2', 'P3', 'Discovery'];
const STATUS_CHIP: Record<string, string> = { running: 'ins-p3', waiting: 'ins-p2', done: 'ins-qw', error: 'ins-p1', stopped: '' };
const delay = (i: number): CSSProperties => ({ ['--i' as string]: Math.min(i, 12) });

/** What a review looks at, in words. */
export const reviewTarget = (p: Project): string => (p.platform === 'web' ? projectUrls(p)[0]?.url ?? '' : p.appPackage ?? '');

/** Product insights: reviews of a website or app as real users would see it, with improvement and feature suggestions. */
export function InsightsView() {
  const reviewId = useApp((s) => s.reviewId);
  return reviewId ? <ReviewDetail key={reviewId} reviewId={reviewId} /> : <ReviewList />;
}

// ─── List ───────────────────────────────────────────────────────────────

function ReviewList() {
  const reviews = useReviews(5000);
  const go = useApp((s) => s.go);
  const [creating, setCreating] = useState(false);
  const list = reviews.data ?? [];
  return (
    <div className="ins relative flex h-full flex-col overflow-hidden">
      <div className="ins-grid pointer-events-none absolute inset-0" aria-hidden />
      <header className="relative flex flex-wrap items-end gap-4 px-8 pt-8 pb-6">
        <div className="min-w-0">
          <div className="ins-label">Product insights</div>
          <h1 className="ins-title mt-1 text-h2 leading-tight font-bold tracking-tight">See your product through your users' eyes</h1>
          <p className="mt-1.5 max-w-[640px] text-body-s text-fg-3">The agent uses a website or app like its real users, then tells you what to improve, why, and how it will look after the change.</p>
        </div>
        <button type="button" className="ins-btn ml-auto" onClick={() => setCreating(true)}><Plus size={15} />New review</button>
      </header>
      <div className="relative min-h-0 flex-1 overflow-auto px-8 pb-8">
        {reviews.loading && !reviews.data && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40 rounded-card" />)}</div>}
        {reviews.error && <ErrorNote error={reviews.error} />}
        {reviews.data && list.length === 0 && <Welcome onStart={() => setCreating(true)} />}
        {list.length > 0 && (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {list.map((r, i) => <ReviewCard key={r.project.id} row={r} index={i} onOpen={() => go('insights', { reviewId: r.project.id })} />)}
          </div>
        )}
      </div>
      <NewReviewDialog open={creating} onClose={() => setCreating(false)} onStarted={(id) => { setCreating(false); invalidate(keys.reviews); go('insights', { reviewId: id }); }} />
    </div>
  );
}

function Welcome({ onStart }: { onStart: () => void }) {
  const steps: [ReactNode, string, string][] = [
    [<Globe key="g" size={18} />, 'Give a URL or pick an app', 'A website, a web app, or the app on your Android phone or iPhone.'],
    [<ScanEye key="s" size={18} />, 'The agent explores like your users', 'First-time, returning and role users, with screenshots of every rough edge.'],
    [<Wand2 key="w" size={18} />, 'Get clear suggestions', 'What to change, why, and a picture of how it will look after.'],
  ];
  return (
    <div className="ins-card ins-scan ins-rise mx-auto mt-6 max-w-[760px] p-8 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-tile bg-accent-soft text-accent-text"><Lightbulb size={22} /></span>
      <h2 className="mt-4 text-h4 font-semibold">No reviews yet</h2>
      <p className="mx-auto mt-1 max-w-[520px] text-body-s text-fg-3">Start one and watch the agent work in Studio. You can regenerate later and compare versions.</p>
      <div className="mt-6 grid gap-3 text-left sm:grid-cols-3">
        {steps.map(([icon, title, body], i) => (
          <div key={title} className="ins-card ins-rise p-4" style={delay(i + 1)}>
            <div className="flex items-center gap-2 text-accent-text">{icon}<span className="ins-label">Step {i + 1}</span></div>
            <div className="mt-2 text-body-s font-semibold">{title}</div>
            <div className="mt-1 text-caption text-fg-3">{body}</div>
          </div>
        ))}
      </div>
      <button type="button" className="ins-btn mt-6" onClick={onStart}><Sparkles size={15} />Start the first review</button>
    </div>
  );
}

function ReviewCard({ row, index, onOpen }: { row: ReviewRow; index: number; onOpen: () => void }) {
  const { project: p, counts: c, session: s } = row;
  const live = s?.status === 'running' || s?.status === 'waiting';
  const stat = (n: number | undefined, label: string, cls = '') => (
    <div className="min-w-0"><div className={cx('text-h4 font-bold tabular-nums', cls)}>{n ?? 0}</div><div className="truncate text-caption text-fg-3">{label}</div></div>
  );
  return (
    <button type="button" onClick={onOpen} style={delay(index)} className="ins-card ins-lift ins-rise flex flex-col gap-4 p-5 text-left">
      <div className="flex items-start gap-3">
        <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-tile', p.platform === 'web' ? 'bg-info-soft text-info' : 'bg-success-soft text-success')}>
          {p.platform === 'web' ? <Globe size={16} /> : <Smartphone size={16} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-body-s font-semibold" title={p.name}>{p.name}</div>
          <div className="truncate text-caption text-fg-3" title={reviewTarget(p)}>{reviewTarget(p)}</div>
        </div>
        <span className="ins-chip text-fg-3">v{row.version ?? p.insightsVersion ?? 1}</span>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {stat(c.recommendations, 'Suggestions')}
        {stat(c.byPriority.P1, 'P1', 'text-danger')}
        {stat(c.quickWins, 'Quick wins', 'text-success')}
        {stat(c.defects, 'Defects', 'text-warning')}
      </div>
      <div className="flex items-center gap-2 text-caption text-fg-3">
        {s ? <span className={cx('flex items-center gap-2', STATUS_CHIP[s.status])}><span className={cx('ins-dot', live && 'ins-live')} /><span className="text-fg-2">{SESSION_STATUS_LABEL[s.status]}</span></span> : 'No session'}
        <span className="ml-auto">{timeAgo(s?.updatedAt ?? p.updatedAt)}</span>
      </div>
    </button>
  );
}

// ─── New review ─────────────────────────────────────────────────────────

/** A readable default name from a URL host or an app package. */
export function suggestReviewName(platform: 'web' | 'android', url: string, pkg: string): string {
  if (platform === 'web') { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }
  const parts = pkg.split('.').filter(Boolean);
  const last = parts[parts.length - 1] ?? '';
  return last ? last[0]!.toUpperCase() + last.slice(1) : '';
}

function NewReviewDialog({ open, onClose, onStarted }: { open: boolean; onClose: () => void; onStarted: (id: string) => void }) {
  const [platform, setPlatform] = useState<'web' | 'android'>('web');
  const [url, setUrl] = useState('');
  const [pkg, setPkg] = useState('');
  const [name, setName] = useState('');
  const [focus, setFocus] = useState('');
  const [env, setEnv] = useState<'Dev' | 'UAT' | 'Prod'>('Dev');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const devices = useDevices(4000);
  const deviceId = useApp((s) => s.deviceId);
  const online = (devices.data ?? []).filter((d) => d.state === 'device');
  const device = online.find((d) => d.id === deviceId) ?? online[0];
  // On an iPhone the app is a bundle ID; a package picked for another phone doesn't apply.
  const iphone = device?.platform === 'ios';
  useEffect(() => { setPkg(''); }, [iphone]);

  const urlOk = /^https?:\/\/[^\s/]+\.[^\s]+/i.test(url.trim());
  const problem = platform === 'web' ? (!url.trim() ? 'Enter the website address' : !urlOk ? 'Enter a full address starting with https://' : null)
    : (!device ? 'Connect an Android phone or an iPhone, or start an emulator' : !pkg ? 'Choose the app to review' : null);
  const autoName = suggestReviewName(platform, url.trim(), pkg);

  const start = async (): Promise<void> => {
    if (problem) { setError(problem); return; }
    setBusy(true); setError(null);
    try {
      const r = await post<{ project: Project }>('/insights/reviews', {
        name: name.trim() || autoName || 'Product review', platform, env, focus: focus.trim(),
        ...(platform === 'web' ? { url: url.trim() } : { ...(iphone ? { iosBundleId: pkg } : { appPackage: pkg }), deviceId: device?.id }),
      });
      setUrl(''); setPkg(''); setName(''); setFocus('');
      onStarted(r.project.id);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} width={720} title="New product review"
      description="The agent uses the product like its real users and saves every suggestion with a screenshot. Each review is kept as its own project."
      footer={<><button type="button" className="ins-ghost" onClick={onClose}>Cancel</button><button type="button" className="ins-btn" disabled={busy} onClick={() => void start()}><Lightbulb size={14} />{busy ? 'Starting…' : 'Start review'}</button></>}>
      <div className="ins space-y-4" style={{ background: 'none' }}>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="What to review">
          {([['web', 'Website or web app', <Globe key="g" size={16} />], ['android', 'Mobile app', <Smartphone key="s" size={16} />]] as const).map(([v, label, icon]) => (
            <button key={v} type="button" role="radio" aria-checked={platform === v} onClick={() => { setPlatform(v); setError(null); }}
              className={cx('ins-card flex items-center gap-2 px-3 py-2.5 text-body-s font-medium', platform === v ? 'text-fg' : 'text-fg-2')}
              style={platform === v ? { boxShadow: '0 0 0 2px var(--accent)', borderColor: 'transparent' } : undefined}>
              {icon}{label}
            </button>
          ))}
        </div>
        {platform === 'web' ? (
          <Field label="Website address" required>
            <Input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.example.com" />
          </Field>
        ) : (
          <Field label="App" required hint={device ? `On ${device.name || device.id}` : 'No device connected'}>
            <AppPicker platform={iphone ? 'ios' : 'android'} value={pkg} onChange={setPkg} />
          </Field>
        )}
        <Field label="Review name" hint={autoName ? `Leave empty to use "${autoName}"` : undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={autoName || 'e.g. Farm marketplace'} maxLength={80} />
        </Field>
        <Field label="What should the review focus on?" hint="Optional: audience, roles and journeys to cover, test accounts, what is out of scope.">
          <Textarea rows={4} value={focus} onChange={(e) => setFocus(e.target.value)}
 placeholder={'e.g. First-time buyers and sellers. Buyer test account: buyer@test.com / Test@123. Focus on search, checkout and order tracking; payments are out of scope.'} />
        </Field>
        <Field label="Environment">
          <div className="w-40"><Select value={env} onChange={(e) => setEnv(e.target.value as typeof env)}><option>Dev</option><option>UAT</option><option>Prod</option></Select></div>
        </Field>
        {env === 'Prod' && <p className="text-caption text-warning">On production the agent avoids purchases, posts, messages to real people and anything it cannot undo.</p>}
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}

// ─── Review ─────────────────────────────────────────────────────────────

type DetailTab = 'studio' | 'backlog' | 'defects' | 'questions' | 'report';

function ReviewDetail({ reviewId }: { reviewId: string }) {
  const go = useApp((s) => s.go);
  const project = useProject(reviewId);
  const insights = useInsights(reviewId, 4000);
  const versions = useInsightVersions(reviewId, 6000);
  const sessions = useSessions(reviewId, 5000);
  const latest = sessions.data?.[0];
  const live = latest?.status === 'running' || latest?.status === 'waiting';
  const all = insights.data ?? [];
  const newest = versions.data?.current ?? Math.max(1, ...all.map(insightVersion));
  const [pickedVersion, setPickedVersion] = useState<number | null>(null);
  const version = pickedVersion ?? newest;
  const report = useInsightReport(reviewId, version, 6000);
  const inVersion = all.filter((i) => insightVersion(i) === version);
  const recs = inVersion.filter((i) => i.kind === 'recommendation');
  const defects = inVersion.filter((i) => i.kind === 'defect');
  const questions = inVersion.filter((i) => i.kind === 'clarification');
  // Open on Studio while the agent is at work, so you see the browser; on the suggestions once it is done.
  const [picked, setPicked] = useState<DetailTab | null>(null);
  const tab: DetailTab = picked ?? (sessions.data && !live && all.length > 0 ? 'backlog' : 'studio');
  const setTab = setPicked;
  // The review's own Studio session: the latest one unless another is picked there.
  const [studioSession, setStudioSession] = useState<string | null | undefined>(undefined);
  const shownSession = studioSession === undefined ? latest?.id ?? null : studioSession;
  const [exporting, setExporting] = useState<'pdf' | 'md' | null>(null);
  const [regenOpen, setRegenOpen] = useState(false);
  const back = () => go('insights', { reviewId: null });

  if (project.error) return <div className="p-6"><ErrorNote error={project.error} /><button type="button" className="ins-ghost mt-3" onClick={back}>All reviews</button></div>;
  const p = project.data;
  if (!p) return <div className="space-y-2 p-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>;

  const exportAs = async (kind: 'pdf' | 'md'): Promise<void> => {
    setExporting(kind);
    try { await download(`/projects/${p.id}/insights/report.${kind}?version=${version}`, `${p.name}-product-insights-v${version}.${kind}`); }
    catch (e) { toast.error(e, 'Export failed'); } finally { setExporting(null); }
  };
  const remove = async (): Promise<void> => {
    if (!(await confirmDialog({ title: 'Delete this review?', body: 'The review, every version of its findings, screenshots and conversation are removed. Export the report first if you need it.', danger: true, confirmLabel: 'Delete' }))) return;
    try { await del(`/insights/reviews/${p.id}`); invalidate(keys.reviews); back(); } catch (e) { toast.error(e, 'Not deleted'); }
  };
  const versionList = versions.data?.versions ?? [newest];
  const tabs: { value: DetailTab; label: string; count?: number; icon?: ReactNode }[] = [
    { value: 'studio', label: 'Studio', icon: <MonitorPlay size={14} /> },
    { value: 'backlog', label: 'Suggestions', count: recs.length },
    { value: 'defects', label: 'Defect candidates', count: defects.length },
    { value: 'questions', label: 'Clarifications', count: questions.length },
    { value: 'report', label: 'Report' },
  ];

  return (
    <div className="ins relative flex h-full flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-6 py-4">
        <button type="button" onClick={back} aria-label="All reviews" title="All reviews" className="ins-ghost h-8 w-8 justify-center p-0"><ArrowLeft size={15} /></button>
        <div className="min-w-0">
          <div className="flex items-center gap-2"><h1 className="truncate text-title font-semibold" title={p.name}>{p.name}</h1>{live && <span className="ins-dot ins-live text-accent-text" title="The agent is working" />}</div>
          <div className="truncate text-caption text-fg-3" title={reviewTarget(p)}>{reviewTarget(p)} · {p.env}</div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="ins-ghost relative cursor-pointer pr-7">
            <span className="text-fg-3">Version</span>
            <select aria-label="Version" value={version} onChange={(e) => setPickedVersion(Number(e.target.value) === newest ? null : Number(e.target.value))}
              className="cursor-pointer appearance-none bg-transparent font-semibold text-fg outline-none">
              {versionList.map((v) => <option key={v} value={v}>v{v}{v === newest ? ' · latest' : ''}</option>)}
            </select>
            <ChevronDown size={13} className="pointer-events-none absolute right-2.5 text-fg-3" />
          </label>
          <button type="button" className="ins-btn" disabled={live} title={live ? 'The agent is still working on this review' : `Review the whole product again as version ${newest + 1}`} onClick={() => setRegenOpen(true)}>
            <RefreshCw size={14} />Regenerate
          </button>
          <button type="button" className="ins-ghost" disabled={exporting !== null} onClick={() => void exportAs('md')}><FileText size={14} />{exporting === 'md' ? 'Exporting…' : 'Export Markdown'}</button>
          <button type="button" className="ins-ghost" disabled={exporting !== null} onClick={() => void exportAs('pdf')}><Download size={14} />{exporting === 'pdf' ? 'Exporting…' : 'Export PDF'}</button>
          <button type="button" className="ins-ghost h-8 w-8 justify-center p-0" onClick={() => void remove()} aria-label="Delete review" title="Delete review"><Trash2 size={14} /></button>
        </div>
      </header>
      <div className="flex items-center gap-3 border-b border-line px-5">
        <div className="ins-tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} onClick={() => setTab(t.value)} className="ins-tab">
              <span className="flex items-center gap-1.5">{t.icon}{t.label}{t.count ? <span className="rounded-full bg-surface-3 px-1.5 text-caption text-fg-2">{t.count}</span> : null}</span>
            </button>
          ))}
        </div>
        {latest && (
          <span className="ml-auto flex items-center gap-2 text-caption text-fg-3">
            <span className={cx('ins-dot', STATUS_CHIP[latest.status], live && 'ins-live')} />
            {latest.status === 'waiting' ? <button type="button" onClick={() => setTab('studio')} className="font-semibold text-warning hover:underline">The agent needs your answer</button> : SESSION_STATUS_LABEL[latest.status]}
          </span>
        )}
      </div>
      {/* Studio: the live browser or device next to the agent conversation (questions are answered there). */}
      {tab === 'studio' && <div className="min-h-0 flex-1"><StudioView project={p} session={{ id: shownSession, set: setStudioSession }} /></div>}
      <div className={cx('min-h-0 flex-1 overflow-auto', tab === 'studio' && 'hidden')}>
        {pickedVersion !== null && <div className="mx-6 mt-4 rounded-card border border-line px-4 py-2 text-caption text-fg-3">Showing version {version}. <button type="button" className="font-semibold text-accent-text hover:underline" onClick={() => setPickedVersion(null)}>Back to the latest (v{newest})</button></div>}
        {insights.loading && !insights.data && <div className="space-y-3 p-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 rounded-card" />)}</div>}
        {insights.data && tab === 'backlog' && <Suggestions project={p} list={recs} live={live} />}
        {insights.data && tab === 'defects' && <FindingList project={p} list={defects} empty="No defect candidates. Broken behaviour the agent sees during the review appears here, to verify in QA." />}
        {insights.data && tab === 'questions' && <FindingList project={p} list={questions} empty="No open questions. When the agent can't judge something without a decision from the team, it asks here." />}
        {tab === 'report' && <ReportSummary report={report.data ?? null} />}
      </div>
      {tab !== 'studio' && <AgentConsole project={p} onOpenStudio={(sessionId) => { setStudioSession(sessionId ?? null); setTab('studio'); }} />}
      <RegenerateDialog project={p} next={newest + 1} open={regenOpen} onClose={() => setRegenOpen(false)}
        onStarted={() => { setRegenOpen(false); setPickedVersion(null); setStudioSession(undefined); setTab('studio'); invalidate(keys.insights(p.id)); invalidate(keys.sessions(p.id)); invalidate(keys.reviews); }} />
    </div>
  );
}

function RegenerateDialog({ project, next, open, onClose, onStarted }: { project: Project; next: number; open: boolean; onClose: () => void; onStarted: () => void }) {
  const [focus, setFocus] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const devices = useDevices(10_000);
  const deviceId = useApp((s) => s.deviceId);
  const online = (devices.data ?? []).filter((d) => d.state === 'device');
  const device = online.find((d) => d.id === deviceId) ?? online[0];
  const start = async (): Promise<void> => {
    setBusy(true); setError(null);
    try { await post(`/insights/reviews/${project.id}/regenerate`, { focus: focus.trim(), ...(project.platform === 'android' && device ? { deviceId: device.id } : {}) }); setFocus(''); onStarted(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} width={660} title={`Regenerate as version ${next}`}
      description={`The agent reviews the whole product again from the start and saves its suggestions as version ${next}. Earlier versions stay as they are: switch between them with the Version menu.`}
      footer={<><button type="button" className="ins-ghost" onClick={onClose}>Cancel</button><button type="button" className="ins-btn" disabled={busy} onClick={() => void start()}><RefreshCw size={14} />{busy ? 'Starting…' : `Start version ${next}`}</button></>}>
      <div className="space-y-3">
        <Field label="Anything to focus on this time?" hint="Optional, e.g. the new checkout released this week, or a buyer account to use.">
          <Textarea rows={3} value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. Check the redesigned search and filters" />
        </Field>
        {project.platform === 'android' && !device && <p className="text-caption text-warning">Connect the phone first.</p>}
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}

// ─── Suggestions ────────────────────────────────────────────────────────

function Suggestions({ project, list, live }: { project: Project; list: Insight[]; live: boolean }) {
  const [priority, setPriority] = useState<InsightPriority | ''>('');
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const f = q.trim().toLowerCase();
    return list.filter((i) => (!priority || i.priority === priority)
      && (!f || `${i.code} ${i.title} ${i.component ?? ''} ${i.module ?? ''} ${i.role ?? ''} ${i.suggestion ?? ''} ${i.userProblem ?? ''}`.toLowerCase().includes(f)));
  }, [list, priority, q]);
  const groups = useMemo(() => groupByComponent(shown), [shown]);
  const noAfter = list.filter((i) => !i.conceptEvidence?.length).length;
  if (!list.length) {
    return <EmptyState icon={<Lightbulb size={20} />} title={live ? 'The agent is exploring…' : 'No suggestions in this version'}
      body="Each suggestion appears here as soon as the agent saves it: what to change, why, and a screenshot. Open Studio to watch the screen." />;
  }
  return (
    <div className="px-6 py-4">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-64">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search suggestions" aria-label="Search suggestions"
            className="h-8 w-full rounded-full border border-line bg-transparent pr-3 pl-8 text-label outline-none placeholder:text-fg-3 focus:border-accent" />
        </div>
        {(['', ...PRIORITIES] as const).map((p) => (
          <button key={p || 'all'} type="button" onClick={() => setPriority(p)} aria-pressed={priority === p}
            className={cx('ins-chip h-7 cursor-pointer px-3 transition-opacity', p ? PRIORITY_CHIP[p] : 'text-fg-2', priority !== p && 'opacity-55 hover:opacity-100')}>
            {p || 'All'} <span className="font-medium opacity-80">{p ? list.filter((i) => i.priority === p).length : list.length}</span>
          </button>
        ))}
        <span className="ml-auto text-caption text-fg-3">
          {groups.length} component{groups.length === 1 ? '' : 's'} · {shown.length} of {list.length}
          {noAfter > 0 && <span className="text-warning"> · {noAfter} without an after picture</span>}
        </span>
      </div>
      <div className="space-y-8">
        {groups.map((g, gi) => (
          <section key={g.component} aria-label={g.component}>
            <div className="mb-3 flex items-center gap-2">
              <span className="ins-dot text-accent-text" aria-hidden />
              <h2 className="text-body-s font-semibold">{g.component}</h2>
              <span className="text-caption text-fg-3">{g.items.length} suggestion{g.items.length === 1 ? '' : 's'}</span>
            </div>
            <div className="space-y-4">
              {g.items.map((i, n) => <SuggestionCard key={i.id} project={project} insight={i} index={gi + n} />)}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/** The four parts every suggestion answers, with older findings falling back to their detailed fields. */
export function simpleView(i: Insight): { now: string; why: string; change: string; after: string } {
  return { now: i.currentBehavior ?? '', why: i.userProblem ?? '', change: i.suggestion ?? '', after: i.expectedResult ?? i.expectedBenefit ?? '' };
}

const DECISION_LABEL: Record<Insight['decision'], string> = { open: 'Open', accepted: 'Accepted', rejected: 'Rejected' };

function Part({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  if (!children) return null;
  return <div className={cx('min-w-0', className)}><div className="ins-label mb-1">{label}</div><div className="text-body-s leading-relaxed whitespace-pre-wrap">{children}</div></div>;
}

function Decision({ project, insight: i }: { project: Project; insight: Insight }) {
  const decide = async (decision: Insight['decision']): Promise<void> => {
    try { await patch(`/projects/${project.id}/insights/${i.id}`, { decision }); invalidate(keys.insights(project.id)); invalidate(keys.reviews); }
    catch (e) { toast.error(e, 'Not saved'); }
  };
  return (
    <div className="flex items-center gap-2">
      <button type="button" aria-pressed={i.decision === 'accepted'} onClick={() => void decide(i.decision === 'accepted' ? 'open' : 'accepted')}
        className={cx('ins-chip h-7 cursor-pointer px-3', i.decision === 'accepted' ? 'ins-qw' : 'text-fg-3 opacity-70 hover:opacity-100')}>Accept</button>
      <button type="button" aria-pressed={i.decision === 'rejected'} onClick={() => void decide(i.decision === 'rejected' ? 'open' : 'rejected')}
        title="Rejected findings stay here but are left out of the exported report"
        className={cx('ins-chip h-7 cursor-pointer px-3', i.decision === 'rejected' ? 'ins-p1' : 'text-fg-3 opacity-70 hover:opacity-100')}>Reject</button>
    </div>
  );
}

function SuggestionCard({ project, insight: i, index }: { project: Project; insight: Insight; index: number }) {
  const [more, setMore] = useState(false);
  const s = simpleView(i);
  const where = [i.role, i.module, i.screen].filter(Boolean).join(' · ');
  return (
    <article className={cx('ins-card ins-rise p-5', i.decision === 'rejected' && 'opacity-55')} style={delay(index)}>
      <div className="flex flex-wrap items-center gap-2">
        {i.priority && <span className={cx('ins-chip', PRIORITY_CHIP[i.priority])} title={PRIORITY_HINT[i.priority]}>{i.priority}</span>}
        {i.quickWin && <span className="ins-chip ins-qw">Quick win</span>}
        <span className="font-mono text-caption text-fg-3">{i.code}</span>
        <span className="ml-auto text-caption text-fg-3">{DECISION_LABEL[i.decision]}</span>
      </div>
      <h3 className="mt-2 text-title leading-snug font-semibold">{i.title}</h3>
      {where && <div className="mt-0.5 text-caption text-fg-3">{where}</div>}
      <div className="mt-4 grid gap-5 md:grid-cols-2">
        <Part label="Why change it">{s.why || s.now}</Part>
        <Part label="Suggested improvement">{s.change}</Part>
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <div className="ins-now min-w-0 pl-3">
          <div className="ins-label mb-1.5 text-accent-text">Now</div>
          {s.why && s.now && <p className="mb-2 text-label text-fg-2">{s.now}</p>}
          {i.evidence?.length ? <EvidenceStrip projectId={project.id} ids={i.evidence} /> : <p className="text-caption text-fg-3">No screenshot attached.</p>}
        </div>
        <div className="ins-after min-w-0 pl-3">
          <div className="ins-label mb-1.5 text-accent-text">After the change</div>
          {s.after ? <p className="mb-2 text-label whitespace-pre-wrap text-fg-2">{s.after}</p> : <p className="mb-2 text-caption text-fg-3">Not described yet.</p>}
          {i.conceptEvidence?.length ? (
            <div className="ins-shot-after p-1.5"><EvidenceStrip projectId={project.id} ids={i.conceptEvidence} /><div className="px-1 pt-1 text-caption text-accent-text">Proposed concept, not implemented</div></div>
          ) : <p className="text-caption text-warning">No after picture yet.</p>}
        </div>
      </div>
      {i.proposedFlow && <Part label="Proposed layout" className="mt-4">{i.proposedFlow}</Part>}
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-3">
        <Decision project={project} insight={i} />
        <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more} className="ml-auto flex items-center gap-1 text-caption text-fg-3 hover:text-fg">
          More details <ChevronDown size={13} className={cx('transition-transform', more && 'rotate-180')} />
        </button>
      </div>
      {more && <MoreDetails insight={i} />}
    </article>
  );
}

function MoreDetails({ insight: i }: { insight: Insight }) {
  const rows: [string, ReactNode][] = [
    ['Category', i.classification ? insightClassLabel(i.classification) : ''],
    ['Persona and goal', [i.persona, i.userGoal].filter(Boolean).join(': ')],
    ['Impact / reach / effort', [i.impact, i.reach, i.effort].some(Boolean) ? `${i.impact ?? '?'} / ${i.reach ?? '?'} / ${i.effort ?? '?'} · confidence ${i.confidence ?? '?'}` : ''],
    ['Expected benefit', i.expectedBenefit ?? ''],
    ['Requirement alignment', i.scopeAlignment ? `${i.scopeAlignment}${i.requirementRefs?.length ? ` (${i.requirementRefs.join(', ')})` : ''}` : ''],
    ['Risks and trade-offs', i.risks ?? ''],
    ['Acceptance criteria', i.acceptanceCriteria?.length ? <ul className="list-disc pl-4">{i.acceptanceCriteria.map((a, n) => <li key={n}>{a}</li>)}</ul> : ''],
    ['How to validate', i.validation ?? ''],
  ];
  const shown = rows.filter(([, v]) => v);
  if (!shown.length) return <p className="mt-3 text-caption text-fg-3">No further details.</p>;
  return (
    <div className="animate-fade-in mt-3 divide-y divide-line">
      {shown.map(([k, v]) => <div key={k} className="grid grid-cols-[180px_1fr] gap-3 py-1.5 text-label"><div className="text-fg-3">{k}</div><div className="whitespace-pre-wrap">{v}</div></div>)}
    </div>
  );
}

function FindingList({ project, list, empty }: { project: Project; list: Insight[]; empty: string }) {
  if (!list.length) return <EmptyState icon={<Lightbulb size={20} />} title="Nothing here yet" body={empty} />;
  return (
    <div className="space-y-4 px-6 py-4">
      {list.map((i, n) => (
        <article key={i.id} className={cx('ins-card ins-rise p-5', i.decision === 'rejected' && 'opacity-55')} style={delay(n)}>
          <div className="flex items-center gap-2"><span className="font-mono text-caption text-fg-3">{i.code}</span><span className="ml-auto text-caption text-fg-3">{DECISION_LABEL[i.decision]}</span></div>
          <h3 className="mt-1.5 text-title font-semibold">{i.title}</h3>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            {i.kind === 'defect' ? <>
              <Part label="Steps">{i.steps?.length ? <ol className="list-decimal pl-4">{i.steps.map((s, k) => <li key={k}>{s}</li>)}</ol> : null}</Part>
              <div className="space-y-3"><Part label="Expected">{i.expected}</Part><Part label="Actual">{i.currentBehavior}</Part></div>
            </> : <>
              <Part label="Question">{i.currentBehavior}</Part>
              <Part label="Why it matters">{i.userProblem}</Part>
            </>}
          </div>
          {i.evidence?.length ? <div className="mt-3"><EvidenceStrip projectId={project.id} ids={i.evidence} /></div> : null}
          <div className="mt-4 border-t border-line pt-3"><Decision project={project} insight={i} /></div>
        </article>
      ))}
    </div>
  );
}

function ReportSummary({ report: r }: { report: InsightReport | null }) {
  if (!r) return <EmptyState icon={<FileText size={20} />} title="The report is not written yet" body="The agent writes the summary, coverage and limitations as the review goes on. Exports always include whatever is saved so far." />;
  const card = (title: string, body: ReactNode, i: number, wide = false) => <section className={cx('ins-card ins-rise space-y-2 p-5', wide && '@5xl:col-span-2')} style={delay(i)}><div className="ins-label">{title}</div>{body}</section>;
  const list = (items: string[]) => (items.length ? <ul className="list-disc space-y-1 pl-5 text-label">{items.map((x, n) => <li key={n}>{x}</li>)}</ul> : <p className="text-label text-fg-3">Nothing yet.</p>);
  const COVERAGE_CHIP: Record<string, string> = { Explored: 'ins-qw', 'Partially Explored': 'ins-p3', 'Not Explored': 'text-fg-3', Blocked: 'ins-p1', 'Not Applicable': 'text-fg-3' };
  return (
    <div className="@container px-6 py-4">
      <div className="grid items-start gap-4 @5xl:grid-cols-2">
        {card('Summary', <p className="text-body-s leading-relaxed whitespace-pre-wrap">{r.summary || 'Not written yet.'}</p>, 0, true)}
        {card('What was covered', r.coverage.length ? (
          <div className="space-y-1.5">{r.coverage.map((c, n) => <div key={n} className="flex flex-wrap items-center gap-2 text-label"><span className={cx('ins-chip', COVERAGE_CHIP[c.status])}>{c.status}</span><span>{c.area}</span>{c.note && <span className="text-fg-3">{c.note}</span>}</div>)}</div>
        ) : <p className="text-label text-fg-3">No coverage inventory yet.</p>, 1, true)}
        {card('Worth keeping', list(r.strengths), 2)}
        {card('Limits of this review', list(r.limitations), 3)}
        {r.method && card('How it was reviewed', <p className="text-label leading-relaxed whitespace-pre-wrap text-fg-2">{r.method}</p>, 4, true)}
        <p className="text-caption text-fg-3 @5xl:col-span-2">Updated {timeAgo(r.updatedAt)} · Expert review with simulated personas, not validated customer research.</p>
      </div>
    </div>
  );
}
