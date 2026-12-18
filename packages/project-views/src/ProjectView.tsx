import { useEffect, useState, type ReactNode } from 'react';
import {
  Badge, Button, DataTable, Dialog, EmptyState, ErrorNote, Input, PageHeader, Pagination, RefreshButton, Select, Spinner, StatusDot,
  Tabs, formatBytes, useQuery, type Column,
} from '@mobpilot/ui';
import { FileQuestion, Search } from 'lucide-react';
import { FilePreview } from './FilePreview';
import { RecordDetailBody } from './RecordDetail';
import { FILE_KIND_LABEL, KIND_LABEL, fileTitle, formatDate, humanize, levelTone, platformName, statusTone, timeAgo } from './format';
import type { FileDto, FileKind, FileList, ProjectDetail, RecordDetail, RecordDto, RecordKind, RecordList, ViewerApi } from './types';

type Tab = RecordKind | 'files';

const LIMIT = 50;

const statusCell = (header = 'Status'): Column<RecordDto> => ({
  key: 'status',
  header,
  className: 'whitespace-nowrap',
  cell: (x) => (x.status ? <span className="inline-flex items-center gap-2"><StatusDot tone={statusTone(x.status)} />{humanize(x.status)}</span> : '—'),
});

const titleCell = (onOpen: (r: RecordDto) => void, header = 'Title'): Column<RecordDto> => ({
  key: 'title',
  header,
  className: 'min-w-64',
  cell: (r) => (
    <button type="button" onClick={() => onOpen(r)} className="py-2 text-left font-semibold text-fg break-words hover:text-accent-text hover:underline">
      {r.title || 'Untitled'}
    </button>
  ),
});

const levelCell = (key: 'priority' | 'severity', header: string): Column<RecordDto> => ({
  key,
  header,
  cell: (r) => (r[key] ? <Badge tone={levelTone(r[key])}>{r[key]}</Badge> : '—'),
});

const updatedCell: Column<RecordDto> = {
  key: 'updated',
  header: 'Changed',
  className: 'whitespace-nowrap',
  cell: (r) => <span className="text-fg-2" title={r.local_updated_at ?? undefined}>{timeAgo(r.local_updated_at ?? r.synced_at)}</span>,
};

/** The list columns of each kind; the server fills code, title, status and the levels per kind. */
const columnsFor = (kind: RecordKind, onOpen: (r: RecordDto) => void): Column<RecordDto>[] => {
  switch (kind) {
    case 'test_case':
      return [
        { key: 'code', header: 'Code', className: 'whitespace-nowrap', cell: (r) => <span className="font-mono text-caption">{r.code ?? '—'}</span> },
        titleCell(onOpen),
        { key: 'module', header: 'Module', cell: (r) => <span className="text-fg-2">{r.module ?? '—'}</span> },
        levelCell('priority', 'Priority'),
        statusCell(),
        updatedCell,
      ];
    case 'bug':
      return [titleCell(onOpen), levelCell('severity', 'Severity'), statusCell(), { key: 'module', header: 'Module', cell: (r) => <span className="text-fg-2">{r.module ?? '—'}</span> }, updatedCell];
    case 'script':
      return [titleCell(onOpen, 'Name'), { key: 'framework', header: 'Framework', cell: (r) => humanize(r.status) }, { key: 'version', header: 'Version', cell: (r) => r.code ?? '—' }, updatedCell];
    case 'run':
      return [titleCell(onOpen, 'Script'), statusCell(), updatedCell];
    case 'pass':
      return [titleCell(onOpen, 'Pass'), statusCell(), updatedCell];
  }
};

/** One kind of item: search, the filters its items offer, and the list. */
function RecordTab({ api, projectUuid, kind, errorText, onOpen }: {
  api: ViewerApi; projectUuid: string; kind: RecordKind; errorText: (e: unknown) => string; onOpen: (r: RecordDto) => void;
}) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<{ status?: string; severity?: string; priority?: string; module?: string }>({});
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const params = new URLSearchParams({ kind, page: String(page), limit: String(LIMIT) });
  if (query) params.set('search', query);
  for (const [k, v] of Object.entries(filter)) if (v) params.set(k, v);
  const path = `${api.base}/projects/${projectUuid}/records?${params}`;
  const { data, error, loading, refetch } = useQuery(`views:${path}`, () => api.get<RecordList>(path));
  const filtered = !!query || Object.values(filter).some(Boolean);
  const label = KIND_LABEL[kind];

  const facet = (key: 'status' | 'severity' | 'priority' | 'module', values: string[] | undefined, all: string) =>
    values && values.length > 1 ? (
      <Select compact aria-label={all} value={filter[key] ?? ''} className="w-full sm:w-48"
        onChange={(e) => { setFilter((f) => ({ ...f, [key]: e.target.value || undefined })); setPage(1); }}>
        <option value="">{all}</option>
        {values.map((v) => <option key={v} value={v}>{key === 'status' ? humanize(v) : v}</option>)}
      </Select>
    ) : null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-8 py-4">
        <div className="relative w-full sm:w-72">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-fg-3" />
          <Input compact type="search" aria-label={`Search ${label.many.toLowerCase()}`} placeholder={kind === 'test_case' ? 'Search code or title' : 'Search'}
            value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10" maxLength={100} />
        </div>
        {facet('module', data?.filters.modules, 'Every module')}
        {kind !== 'script' && facet('status', data?.filters.statuses, 'Every status')}
        {kind === 'bug' && facet('severity', data?.filters.severities, 'Every severity')}
        {kind === 'test_case' && facet('priority', data?.filters.priorities, 'Every priority')}
        <RefreshButton onRefresh={refetch} className="sm:ml-auto" />
      </div>
      {error && !data ? (
        <div className="px-8 py-6">
          <ErrorNote error={errorText(error)} />
          <Button variant="outline" className="mt-4" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : (
        <>
          <DataTable caption={label.many} columns={columnsFor(kind, onOpen)} rows={data?.records} rowKey={(r) => r.uuid} loading={loading}
            empty={filtered ? (
              <EmptyState icon={<Search size={22} />} title={`No ${label.one} matches`}
                action={<Button variant="outline" onClick={() => { setSearch(''); setQuery(''); setFilter({}); setPage(1); }}>Clear search and filters</Button>} />
            ) : (
              <EmptyState icon={<FileQuestion size={22} />} title={`No ${label.many.toLowerCase()} yet`} body="They show here a moment after the app saves them." />
            )} />
          {data && (
            <Pagination page={data.pagination.page} pages={data.pagination.pages} total={data.pagination.total} limit={data.pagination.limit}
              noun={label.many.toLowerCase()} onPage={setPage} />
          )}
        </>
      )}
    </>
  );
}

const FILE_KINDS: FileKind[] = ['screenshot', 'video', 'trace', 'log', 'report', 'document'];

function FilesTab({ api, projectUuid, errorText }: { api: ViewerApi; projectUuid: string; errorText: (e: unknown) => string }) {
  const [kind, setKind] = useState<FileKind | ''>('');
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page), limit: '24' });
  if (kind) params.set('kind', kind);
  const path = `${api.base}/projects/${projectUuid}/files?${params}`;
  const { data, error, loading, refetch } = useQuery(`views:${path}`, () => api.get<FileList>(path));
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-8 py-4">
        <Select compact aria-label="Kind of file" value={kind} className="w-full sm:w-56" onChange={(e) => { setKind(e.target.value as FileKind | ''); setPage(1); }}>
          <option value="">Every kind of file</option>
          {FILE_KINDS.map((k) => <option key={k} value={k}>{FILE_KIND_LABEL[k]}s</option>)}
        </Select>
        <RefreshButton onRefresh={refetch} className="sm:ml-auto" />
      </div>
      <div className="px-8 py-6">
        {error && !data ? (
          <>
            <ErrorNote error={errorText(error)} />
            <Button variant="outline" className="mt-4" onClick={() => void refetch()}>Try again</Button>
          </>
        ) : loading && !data ? (
          <div className="flex justify-center py-10"><Spinner size={20} /></div>
        ) : data && data.files.length === 0 ? (
          <EmptyState icon={<FileQuestion size={22} />} title={kind ? `No ${FILE_KIND_LABEL[kind]!.toLowerCase()}s` : 'No files yet'}
            body="Screenshots, videos, traces and documents show here once the app uploads them." />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {data?.files.map((f: FileDto) => <FilePreview key={f.uuid} api={api} file={f} />)}
          </div>
        )}
      </div>
      {data && (
        <Pagination page={data.pagination.page} pages={data.pagination.pages} total={data.pagination.total} limit={data.pagination.limit}
          noun="files" onPage={setPage} />
      )}
    </>
  );
}

/** One item, opened from a list: its full content and evidence. */
function RecordDialog({ api, projectUuid, record, onClose, errorText }: {
  api: ViewerApi; projectUuid: string; record: RecordDto; onClose: () => void; errorText: (e: unknown) => string;
}) {
  const path = `${api.base}/projects/${projectUuid}/records/${record.uuid}`;
  const { data, error } = useQuery(`views:${path}`, () => api.get<{ record: RecordDetail; files: FileDto[] }>(path));
  const title = [record.code, record.title || 'Untitled'].filter(Boolean).join(' · ');
  return (
    <Dialog open onClose={onClose} width={960} title={title} description={humanize(KIND_LABEL[record.kind].one)}>
      {data ? <RecordDetailBody api={api} record={data.record} files={data.files} />
        : error ? <ErrorNote error={errorText(error)} />
        : <div className="flex justify-center py-10"><Spinner size={20} /></div>}
    </Dialog>
  );
}

/**
 * One synced project: its header, then tabs for test cases, bugs, scripts, runs, passes and files.
 * `back` sits above the title (a link to the organization).
 */
export function ProjectView({ api, projectUuid, back, errorText }: {
  api: ViewerApi; projectUuid: string; back?: ReactNode; errorText: (e: unknown) => string;
}) {
  const path = `${api.base}/projects/${projectUuid}`;
  const { data, error, refetch } = useQuery(`views:${path}`, () => api.get<{ project: ProjectDetail }>(path));
  const [tab, setTab] = useState<Tab>('test_case');
  const [open, setOpen] = useState<RecordDto | null>(null);

  if (!data) {
    return (
      <>
        {back && <div className="px-8 pt-6">{back}</div>}
        <div className="px-8 py-6">
          {error ? (
            <>
              <ErrorNote error={errorText(error)} />
              <Button variant="outline" className="mt-4" onClick={() => void refetch()}>Try again</Button>
            </>
          ) : <Spinner size={20} />}
        </div>
      </>
    );
  }

  const p = data.project;
  const about = [
    platformName(p.platform),
    p.owner ? `Owner ${p.owner.name}` : null,
    `Synced ${timeAgo(p.last_synced_at).toLowerCase()}`,
    p.file_bytes > 0 ? `${formatBytes(p.file_bytes)} of files` : null,
  ].filter(Boolean).join(' · ');

  return (
    <>
      {back && <div className="px-8 pt-6">{back}</div>}
      <PageHeader title={p.name} subtitle={<>{about}{p.deleted && <Badge tone="neutral" className="ml-2">Deleted in the app</Badge>}</>} />
      {p.description?.trim() && <p className="border-b border-line px-8 py-4 text-body-s whitespace-pre-wrap text-fg-2">{p.description}</p>}
      <div className="overflow-x-auto border-b border-line px-6">
        <Tabs value={tab} onChange={setTab} items={[
          { value: 'test_case', label: 'Test cases', count: p.test_cases },
          { value: 'bug', label: 'Bugs', count: p.bugs },
          { value: 'script', label: 'Scripts', count: p.scripts },
          { value: 'run', label: 'Runs', count: p.runs },
          { value: 'pass', label: 'Test passes' },
          { value: 'files', label: 'Files', count: p.files },
        ]} />
      </div>
      {tab === 'files'
        ? <FilesTab api={api} projectUuid={projectUuid} errorText={errorText} />
        : <RecordTab key={tab} api={api} projectUuid={projectUuid} kind={tab} errorText={errorText} onOpen={setOpen} />}
      {open && <RecordDialog api={api} projectUuid={projectUuid} record={open} onClose={() => setOpen(null)} errorText={errorText} />}
      <p className="px-8 pb-8 text-caption text-fg-3">Started in the app {formatDate(p.local_created_at)}. Read-only: changes are made in the MobPilot app.</p>
    </>
  );
}
