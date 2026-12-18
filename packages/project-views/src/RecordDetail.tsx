import { useState, type ReactNode } from 'react';
import { Alert, Badge, StatusDot, Tabs, cx } from '@mobpilot/ui';
import { ExternalLink } from 'lucide-react';
import { FileGrid } from './FilePreview';
import {
  formatDateTime, formatDuration, humanize, levelTone, obj, objList, safeLink, statusTone, text, textList,
} from './format';
import type { FileDto, RecordDetail as RecordDetailData, ViewerApi } from './types';

/*
 * One synced item as the desktop app saved it. The app's JSON is shown as text only (React
 * escapes it), links only when they are http(s), and nothing is ever rendered as HTML.
 */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 first:mt-0">
      <h3 className="mb-2 text-label font-bold text-fg-2">{title}</h3>
      {children}
    </section>
  );
}

/** Text as written, line breaks kept. Nothing when empty. */
function Prose({ title, value }: { title: string; value: unknown }) {
  const s = text(value).trim();
  if (!s) return null;
  return (
    <Section title={title}>
      <p className="text-body-s whitespace-pre-wrap break-words">{s}</p>
    </Section>
  );
}

function Steps({ value }: { value: unknown }) {
  const steps = textList(value);
  if (!steps.length) return null;
  return (
    <Section title="Steps">
      <ol className="list-decimal space-y-1.5 pl-5 text-body-s">
        {steps.map((s, i) => <li key={i} className="whitespace-pre-wrap break-words pl-1">{s}</li>)}
      </ol>
    </Section>
  );
}

/** Label and value pairs in two columns; pairs without a value are left out. */
function Facts({ items }: { items: [string, ReactNode][] }) {
  const shown = items.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== '—');
  if (!shown.length) return null;
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {shown.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-caption text-fg-3">{k}</dt>
          <dd className="mt-0.5 text-body-s break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const Status = ({ value }: { value: string }) =>
  value ? <span className="inline-flex items-center gap-2"><StatusDot tone={statusTone(value)} />{humanize(value)}</span> : null;

const Level = ({ value }: { value: string }) => (value ? <Badge tone={levelTone(value)}>{value}</Badge> : null);

function Files({ api, files, title = 'Evidence' }: { api: ViewerApi; files: FileDto[]; title?: string }) {
  if (!files.length) return null;
  return (
    <Section title={title}>
      <FileGrid api={api} files={files} />
    </Section>
  );
}

function TestCaseBody({ data }: { data: Record<string, unknown> }) {
  return (
    <>
      <Facts items={[
        ['Status', <Status value={text(data.status)} />],
        ['Priority', <Level value={text(data.priority)} />],
        ['Module', [text(data.module), text(data.submodule)].filter(Boolean).join(' · ')],
        ['Type', text(data.type)],
        ['Role', text(data.role)],
        ['Platform', text(data.platform)],
        ['Phase', [text(data.phase), text(data.release)].filter(Boolean).join(' · ')],
        ['Scope of work', text(data.sowRef)],
        ['Blocked because', humanize(text(data.blockedReason) || null)],
      ]} />
      <Prose title="Preconditions" value={data.preconditions} />
      <Prose title="Test data" value={data.testData} />
      <Steps value={data.steps} />
      <Prose title="Expected result" value={data.expected} />
      <Prose title="Actual result" value={data.actual} />
      <Prose title="Notes" value={data.notes} />
    </>
  );
}

function BugBody({ api, data, files }: { api: ViewerApi; data: Record<string, unknown>; files: FileDto[] }) {
  const ticket = obj(data.external);
  const ticketUrl = safeLink(ticket.url);
  const retests = objList(data.retests);
  return (
    <>
      <Facts items={[
        ['Status', <Status value={text(data.status)} />],
        ['Severity', <Level value={text(data.severity)} />],
        ['Priority', <Level value={text(data.priority)} />],
        ['Category', text(data.category)],
        ['Module', text(data.module)],
        ['Happens', text(data.reproducibility)],
        ['Test case', text(data.testCaseCode)],
        ['Ticket', ticketUrl ? (
          <a href={ticketUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent-text hover:underline">
            {[humanize(text(ticket.system) || null), text(ticket.id)].filter((s) => s && s !== '—').join(' ')}<ExternalLink size={14} />
          </a>
        ) : ''],
      ]} />
      {text(data.note).trim() && <Alert tone="warning" title="Note" className="mt-5">{text(data.note)}</Alert>}
      <Prose title="Summary" value={data.description} />
      <Prose title="Environment" value={data.environment} />
      <Prose title="Preconditions" value={data.preconditions} />
      <Prose title="Test data" value={data.testData} />
      <Steps value={data.steps} />
      <Prose title="Expected result" value={data.expected} />
      <Prose title="Actual result" value={data.actual} />
      <Files api={api} files={files} title="Attachments" />
      {retests.length > 0 && (
        <Section title="Retests">
          <ul className="space-y-2 text-body-s">
            {retests.map((r, i) => (
              <li key={text(r.id) || i} className="rounded-card border border-line px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Status value={text(r.result)} />
                  <span className="text-caption text-fg-3">{formatDateTime(text(r.at) || text(r.createdAt) || null)}</span>
                </div>
                {text(r.note) && <p className="mt-1 whitespace-pre-wrap break-words text-fg-2">{text(r.note)}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

function ScriptBody({ data }: { data: Record<string, unknown> }) {
  const files = obj(data.files);
  const names = Object.keys(files).filter((k) => typeof files[k] === 'string').sort((a, b) =>
    a === text(data.entry) ? -1 : b === text(data.entry) ? 1 : a.localeCompare(b));
  const [open, setOpen] = useState(names[0] ?? '');
  return (
    <>
      <Facts items={[
        ['Framework', humanize(text(data.framework) || null)],
        ['Version', text(data.version)],
        ['Runs first', text(data.entry)],
        ['Covers', textList(data.covers).join(', ')],
        ['Portal', text(data.portal)],
      ]} />
      {names.length > 0 && (
        <Section title="Files">
          {names.length > 1 && (
            <div className="mb-2 overflow-x-auto">
              <Tabs variant="segmented" size="sm" value={open} onChange={setOpen} items={names.map((n) => ({ value: n, label: n }))} />
            </div>
          )}
          <pre className="max-h-[60vh] overflow-auto rounded-card border border-line bg-surface-2 p-4 font-mono text-caption leading-relaxed">
            <code>{text(files[open])}</code>
          </pre>
        </Section>
      )}
    </>
  );
}

function RunBody({ api, data, files }: { api: ViewerApi; data: Record<string, unknown>; files: FileDto[] }) {
  const tests = objList(data.tests);
  return (
    <>
      <Facts items={[
        ['Status', <Status value={text(data.status)} />],
        ['Script', [text(data.scriptName), text(data.scriptVersion) && `version ${text(data.scriptVersion)}`].filter(Boolean).join(', ')],
        ['Framework', humanize(text(data.framework) || null)],
        ['Device', text(data.deviceId)],
        ['Started', formatDateTime(text(data.startedAt) || null)],
        ['Took', formatDuration(data.durationMs)],
        ['Flaky', data.flaky === true ? 'Passed and failed in different runs of this version' : ''],
      ]} />
      {text(data.error).trim() && <Alert tone="danger" title="The run stopped with an error" className="mt-5"><span className="whitespace-pre-wrap break-words">{text(data.error)}</span></Alert>}
      {tests.length > 0 && (
        <Section title="Tests">
          <ul className="divide-y divide-line rounded-card border border-line text-body-s">
            {tests.map((t, i) => (
              <li key={i} className="px-3 py-2">
                <div className="flex items-start justify-between gap-3">
                  <span className="inline-flex min-w-0 items-start gap-2"><span className="mt-1.5"><StatusDot tone={statusTone(text(t.status))} /></span><span className="break-words">{text(t.title) || 'Untitled test'}</span></span>
                  <span className="shrink-0 text-caption text-fg-3 tabular-nums">{formatDuration(t.durationMs)}</span>
                </div>
                {text(t.error).trim() && <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap break-words rounded-control bg-surface-2 p-2 font-mono text-caption text-danger">{text(t.error)}</pre>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Files api={api} files={files} />
      {text(data.output).trim() && (
        <Section title="Output">
          <pre className="max-h-[50vh] overflow-auto rounded-card border border-line bg-surface-2 p-4 font-mono text-caption leading-relaxed whitespace-pre-wrap break-words">{text(data.output)}</pre>
        </Section>
      )}
    </>
  );
}

function PassBody({ data }: { data: Record<string, unknown> }) {
  const counts = obj(data.counts);
  const results = objList(data.results);
  return (
    <>
      <Facts items={[
        ['Kind', humanize(text(data.kind) || null)],
        ['Environment', text(data.environment)],
        ['Started', formatDateTime(text(data.createdAt) || null)],
        ['Cases', text(counts.total)],
        ['Passed', text(counts.passed)],
        ['Failed', text(counts.failed)],
        ['Blocked', text(counts.blocked)],
        ['Not run', text(counts.notRun)],
        ['Regressions', text(counts.regressions)],
      ]} />
      <Prose title="What changed" value={data.notes} />
      {results.length > 0 && (
        <Section title="Results">
          <ul className="divide-y divide-line rounded-card border border-line text-body-s">
            {results.map((r, i) => (
              <li key={i} className="flex items-start justify-between gap-3 px-3 py-2">
                <span className="font-semibold">{text(r.code)}</span>
                <span className="min-w-0 flex-1 break-words text-fg-2">{text(r.actual)}</span>
                <Status value={text(r.status)} />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

/** The body of an item's detail: what it says, its evidence, and when it was synced. */
export function RecordDetailBody({ api, record, files }: { api: ViewerApi; record: RecordDetailData; files: FileDto[] }) {
  const data = obj(record.data);
  return (
    <div>
      {record.truncated && (
        <Alert tone="info" title="Shortened" className="mb-5">This item was too large to sync whole, so its longest fields were cut down.</Alert>
      )}
      {record.kind === 'test_case' && <TestCaseBody data={data} />}
      {record.kind === 'bug' && <BugBody api={api} data={data} files={files} />}
      {record.kind === 'script' && <ScriptBody data={data} />}
      {record.kind === 'run' && <RunBody api={api} data={data} files={files} />}
      {record.kind === 'pass' && <PassBody data={data} />}
      {record.kind !== 'bug' && record.kind !== 'run' && <Files api={api} files={files} />}
      <p className={cx('mt-6 border-t border-line pt-4 text-caption text-fg-3')}>
        Changed in the app {formatDateTime(record.local_updated_at)} · synced {formatDateTime(record.synced_at)}
        {record.synced_by && ` by ${record.synced_by.name}`}
      </p>
    </div>
  );
}
