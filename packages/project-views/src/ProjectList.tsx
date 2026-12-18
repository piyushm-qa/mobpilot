import { useEffect, useState, type MouseEvent } from 'react';
import { Button, DataTable, EmptyState, ErrorNote, Input, Pagination, RefreshButton, Select, formatBytes, useQuery, type Column } from '@mobpilot/ui';
import { FolderOpen, Search } from 'lucide-react';
import { platformName, timeAgo } from './format';
import type { ProjectDto, ProjectList as ProjectListData, ViewerApi } from './types';

const LIMIT = 25;

/**
 * The organization's synced projects: who owns each, what it holds, and when it last synced.
 * `href` and `onOpen` open a project (a real link, so Ctrl+click opens a new tab).
 */
export function ProjectList({ api, owners, href, onOpen, errorText }: {
  api: ViewerApi;
  /** People to filter by (the organization's members). */
  owners?: { uuid: string; name: string }[];
  href: (projectUuid: string) => string;
  onOpen: (projectUuid: string) => void;
  errorText: (error: unknown) => string;
}) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [owner, setOwner] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
  if (query) params.set('search', query);
  if (owner) params.set('owner', owner);
  const path = `${api.base}/projects?${params}`;
  const { data, error, loading, refetch } = useQuery(`views:${path}`, () => api.get<ProjectListData>(path));
  const filtered = !!query || !!owner;

  const open = (uuid: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onOpen(uuid);
  };

  const columns: Column<ProjectDto>[] = [
    {
      key: 'name',
      header: 'Project',
      className: 'min-w-56',
      cell: (p) => (
        <div className="py-2">
          <a href={href(p.uuid)} onClick={open(p.uuid)} className="font-semibold text-fg break-words hover:text-accent-text hover:underline">{p.name}</a>
          <div className="text-caption text-fg-3">{platformName(p.platform)}</div>
        </div>
      ),
    },
    { key: 'owner', header: 'Owner', className: 'min-w-40', cell: (p) => <span className="break-words text-fg-2">{p.owner?.name ?? '—'}</span> },
    { key: 'cases', header: 'Test cases', align: 'right', cell: (p) => <span className="tabular-nums">{p.test_cases.toLocaleString()}</span> },
    {
      key: 'bugs',
      header: 'Bugs',
      align: 'right',
      className: 'whitespace-nowrap',
      cell: (p) => (
        <span className="tabular-nums">
          {p.bugs.toLocaleString()}
          {p.bugs_open > 0 && <span className="text-fg-3"> · {p.bugs_open.toLocaleString()} open</span>}
        </span>
      ),
    },
    { key: 'scripts', header: 'Scripts', align: 'right', cell: (p) => <span className="tabular-nums">{p.scripts.toLocaleString()}</span> },
    { key: 'runs', header: 'Runs', align: 'right', cell: (p) => <span className="tabular-nums">{p.runs.toLocaleString()}</span> },
    {
      key: 'files',
      header: 'Files',
      align: 'right',
      className: 'whitespace-nowrap',
      cell: (p) => <span className="tabular-nums">{p.files.toLocaleString()}{p.file_bytes > 0 && <span className="text-fg-3"> · {formatBytes(p.file_bytes)}</span>}</span>,
    },
    { key: 'synced', header: 'Last synced', className: 'whitespace-nowrap', cell: (p) => <span className="text-fg-2" title={p.last_synced_at ?? undefined}>{timeAgo(p.last_synced_at)}</span> },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-8 py-4">
        <div className="relative w-full sm:w-80">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-fg-3" />
          <Input compact type="search" aria-label="Search projects" placeholder="Search projects" value={search}
            onChange={(e) => setSearch(e.target.value)} className="pl-10" maxLength={100} />
        </div>
        {owners && owners.length > 0 && (
          <Select compact aria-label="Owner" value={owner} className="w-full sm:w-64" onChange={(e) => { setOwner(e.target.value); setPage(1); }}>
            <option value="">Everyone's projects</option>
            {owners.map((o) => <option key={o.uuid} value={o.uuid}>{o.name}</option>)}
          </Select>
        )}
        <RefreshButton onRefresh={refetch} className="sm:ml-auto" />
      </div>
      {error && !data ? (
        <div className="px-8 py-6">
          <ErrorNote error={errorText(error)} />
          <Button variant="outline" className="mt-4" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : (
        <>
          <DataTable
            caption="Projects"
            columns={columns}
            rows={data?.projects}
            rowKey={(p) => p.uuid}
            loading={loading}
            empty={filtered ? (
              <EmptyState icon={<Search size={22} />} title="No project matches" body="Try another name, or show everyone's projects."
                action={<Button variant="outline" onClick={() => { setSearch(''); setQuery(''); setOwner(''); setPage(1); }}>Clear search and filter</Button>} />
            ) : (
              <EmptyState icon={<FolderOpen size={22} />} title="No projects yet"
                body="Projects show here once someone in this organization signs in to the MobPilot app and creates or opens one." />
            )}
          />
          {data && (
            <Pagination page={data.pagination.page} pages={data.pagination.pages} total={data.pagination.total} limit={data.pagination.limit}
              noun="projects" onPage={(p) => { setPage(p); window.scrollTo(0, 0); }} />
          )}
        </>
      )}
    </>
  );
}
