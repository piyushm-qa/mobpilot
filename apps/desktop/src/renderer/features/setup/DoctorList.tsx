import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, RefreshCw, Wrench, XCircle } from 'lucide-react';
import type { DoctorCheck } from '@mobpilot/shared';
import { post } from '../../lib/api';
import { keys, useDoctor } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx } from '../../lib/format';
import { Button, Skeleton, StatusDot, toast } from '../../ui';
import { Markdown } from '../../ui/Markdown';

const GROUPS: { id: DoctorCheck['group']; label: string; desc: string }[] = [
  { id: 'agent', label: 'AI agent', desc: 'Claude Code drives exploration, test design and script generation.' },
  { id: 'android', label: 'Android testing', desc: 'ADB, a JDK and the bundled Appium + UiAutomator2 driver.' },
  { id: 'ios', label: 'iPhone testing', desc: "go-ios, Apple's USB service and WebDriverAgent on the iPhone." },
  { id: 'web', label: 'Web testing', desc: 'Playwright with a bundled Chromium.' },
  { id: 'optional', label: 'Optional', desc: 'Nice to have.' },
];

export function doctorSummary(checks: DoctorCheck[] = []) {
  const blocking = checks.filter((c) => c.required && c.status === 'error');
  const warnings = checks.filter((c) => c.status === 'warn');
  return { blocking, warnings, ok: blocking.length === 0 };
}

/**
 * `allNeeded`: every check shown is needed on this page (Settings → iPhone lists only what iPhone testing needs),
 * so none is labelled optional there, even when it is optional for MobPilot as a whole.
 */
export function DoctorList({ groups, allNeeded = false }: { groups?: DoctorCheck['group'][]; allNeeded?: boolean }) {
  const doctor = useDoctor();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => { setRefreshing(true); invalidate(keys.doctor); await doctor.refetch(); setRefreshing(false); };
  const checks = doctor.data ?? [];
  // A view of some groups (Settings → iPhone) sums up only those groups.
  const scoped = groups ? checks.filter((c) => groups.includes(c.group)) : checks;
  const { blocking, warnings } = doctorSummary(scoped);
  const shown = GROUPS.filter((g) => (!groups || groups.includes(g.id)) && checks.some((c) => c.group === g.id));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        {/* The summary in words with a dot, not a pill. */}
        <span className="flex items-center gap-2 text-label font-semibold text-fg">
          {doctor.data ? (
            blocking.length > 0
              ? <><StatusDot tone="danger" />{blocking.length} required item{blocking.length > 1 ? 's' : ''} missing</>
              : groups && warnings.length > 0
                ? <><StatusDot tone="warning" />{warnings.length} item{warnings.length > 1 ? 's' : ''} to set up</>
                : <><StatusDot tone="success" />{groups ? 'All checks pass' : 'All required checks pass'}</>
          ) : <><StatusDot tone="neutral" /><span className="font-medium text-fg-2">Checking your system…</span></>}
        </span>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" icon={<RefreshCw size={13} className={cx(refreshing && 'animate-spin')} />} onClick={refresh}>Re-check</Button>
      </div>
      {!doctor.data && <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>}
      {/* Groups flow into two columns when the surrounding @container (Settings) is wide, each column as tall as its
          groups: a short group never leaves a hole beside a long one. One column elsewhere, and for a single group
          (Settings → iPhone), which would otherwise sit in half the width with its paths cut off. */}
      <div className={cx('gap-5', shown.length > 1 && '@5xl:columns-2')}>
      {shown.map((g) => {
        const items = checks.filter((c) => c.group === g.id);
        if (!items.length) return null;
        return (
          <section key={g.id} className="mb-4 break-inside-avoid last:mb-0">
            <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
              <h3 className="text-body-s font-semibold">{g.label}</h3>
              <span className="text-caption text-fg-3">{g.desc}</span>
            </div>
            <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-1">
              {items.map((c) => <CheckRow key={c.id} check={c} needed={c.required || allNeeded} />)}
            </div>
          </section>
        );
      })}
      </div>
    </div>
  );
}

function CheckRow({ check: c, needed }: { check: DoctorCheck; needed: boolean }) {
  const [open, setOpen] = useState(c.status === 'error' && needed);
  const [fixing, setFixing] = useState(false);
  const [output, setOutput] = useState<string | null>(null);
  const icon = c.status === 'ok' ? <CheckCircle2 size={16} className="shrink-0 text-success" />
    : c.status === 'warn' ? <AlertTriangle size={16} className="shrink-0 text-warning" />
      : <XCircle size={16} className={cx('shrink-0', needed ? 'text-danger' : 'text-warning')} />;

  const fix = async () => {
    setFixing(true);
    setOutput(null);
    try {
      const r = await post<{ ok: boolean; output: string }>(`/system/fix/${c.id}`);
      setOutput(r.output);
      toast(r.ok ? 'success' : 'error', r.ok ? `${c.label}: fixed` : `${c.label}: fix failed`);
      invalidate(keys.doctor);
    } catch (e) {
      toast.error(e);
    } finally {
      setFixing(false);
    }
  };

  return (
    <div className="px-3.5 py-2">
      <div className="flex items-center gap-3">
        {icon}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-body-s font-medium">{c.label}</span>
            {c.version && <span className="font-mono text-caption text-fg-3">{c.version}</span>}
            {!needed && c.status !== 'ok' && <span className="text-caption text-fg-3">optional</span>}
          </div>
          <div className="truncate text-caption text-fg-3" title={c.detail}>{c.detail}</div>
        </div>
        {c.fix && c.status !== 'ok' && <Button size="sm" variant="primary" loading={fixing} icon={<Wrench size={13} />} onClick={fix}>{c.fix.label}</Button>}
        {c.help && c.status !== 'ok' && (
          <button type="button" onClick={() => setOpen(!open)} className="flex items-center gap-1 text-caption text-fg-2 hover:text-fg">
            How to fix <ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} />
          </button>
        )}
      </div>
      {open && c.help && c.status !== 'ok' && (
        <div className="mt-3 ml-7 rounded-control border border-line bg-surface-2 px-3.5 py-2.5 animate-fade-in">
          <Markdown className="text-label">{c.help}</Markdown>
        </div>
      )}
      {fixing && <div className="mt-2 ml-7 text-caption text-fg-3">Downloading… this can take a minute.</div>}
      {output && <pre className="mt-2 ml-7 max-h-40 overflow-auto rounded-control bg-surface-2 p-2.5 font-mono text-caption whitespace-pre-wrap text-fg-3">{output.slice(-3000)}</pre>}
    </div>
  );
}
