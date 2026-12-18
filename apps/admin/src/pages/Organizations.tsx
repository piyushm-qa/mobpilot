import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  Button, DataTable, Dialog, EmptyState, ErrorNote, Field, Input, PageHeader, Pagination, RefreshButton, Select, StatusDot,
  first, formatBytes, invalidate, rules, toast, useQuery, useValidation, type Column,
} from '@mobpilot/ui';
import { Building2, Plus, Search } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/http';
import { can, useMe } from '../lib/session';
import { Link, navigate, useTitle } from '../lib/router';
import { ORG_STATUS, formatDate, orgState } from '../lib/format';
import type { AdminUser, Organization, OrganizationPage, OrgStatus, Page } from '../lib/types';

export const ORGS = '/api/admin/organizations';
const LIMIT = 25;

/** People who belong to no organization yet, to make one of them an owner or add them. */
export const usePeopleWithoutOrganization = () =>
  useQuery('users?organization=none', () => api<Page<AdminUser>>('/api/admin/user-management/users?organization=none&limit=100'));

/** Every organization that uses MobPilot: its trial or status, owner, people, projects and storage. */
export function Organizations() {
  useTitle('Organizations');
  const me = useMe();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<OrgStatus | ''>('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
  if (query) params.set('search', query);
  if (status) params.set('status', status);
  const { data, error, loading, refetch } = useQuery(`organizations?${params}`, () => api<OrganizationPage>(`${ORGS}?${params}`));
  const filtered = !!query || !!status;

  const columns: Column<Organization>[] = [
    {
      key: 'name',
      header: 'Organization',
      className: 'min-w-56',
      cell: (o) => (
        <div className="py-2">
          <Link to={`/organizations/${o.uuid}`} className="font-semibold text-fg break-words hover:text-accent-text hover:underline">{o.name}</Link>
          <div className="text-caption text-fg-3">Since {formatDate(o.created_at)}</div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      className: 'whitespace-nowrap',
      cell: (o) => {
        const s = orgState(o);
        return <span className="inline-flex items-center gap-2" title={o.status_reason ?? undefined}><StatusDot tone={s.tone} />{s.label}</span>;
      },
    },
    {
      key: 'owner',
      header: 'Owner',
      className: 'min-w-52',
      cell: (o) => o.owner ? (
        <div className="py-2">
          <div className="break-words">{o.owner.name}</div>
          <div className="text-caption text-fg-3 break-all">{o.owner.email}</div>
        </div>
      ) : <span className="text-fg-3">No owner yet</span>,
    },
    { key: 'users', header: 'People', align: 'right', cell: (o) => <span className="tabular-nums">{o.users.toLocaleString()}</span> },
    { key: 'projects', header: 'Projects', align: 'right', cell: (o) => <span className="tabular-nums">{o.projects.toLocaleString()}</span> },
    { key: 'storage', header: 'Files', align: 'right', className: 'whitespace-nowrap', cell: (o) => <span className="tabular-nums text-fg-2">{o.file_bytes ? formatBytes(o.file_bytes) : '—'}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Organizations"
        subtitle="Companies using MobPilot: their free trial, their people and everything their testers do in the app"
        actions={can(me, 'organizations.create') && (
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setCreating(true)}>New organization</Button>
        )}
      />
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-8 py-4">
        <div className="relative w-full sm:w-80">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-fg-3" />
          <Input compact type="search" aria-label="Search organizations" placeholder="Search name or owner" value={search}
            onChange={(e) => setSearch(e.target.value)} className="pl-10" maxLength={100} />
        </div>
        <Select compact aria-label="Status" value={status} className="w-full sm:w-56" onChange={(e) => { setStatus(e.target.value as OrgStatus | ''); setPage(1); }}>
          <option value="">All statuses</option>
          {(Object.keys(ORG_STATUS) as OrgStatus[]).map((s) => <option key={s} value={s}>{ORG_STATUS[s]}</option>)}
        </Select>
        <RefreshButton onRefresh={refetch} className="sm:ml-auto" />
      </div>
      {error && !data ? (
        <div className="px-8 py-6">
          <ErrorNote error={errorMessage(error)} />
          <Button variant="outline" className="mt-4" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : (
        <>
          <DataTable
            caption="Organizations"
            columns={columns}
            rows={data?.organizations}
            rowKey={(o) => o.uuid}
            loading={loading}
            empty={filtered ? (
              <EmptyState icon={<Search size={22} />} title="No organization matches" body="Try another name, or show every status."
                action={<Button variant="outline" onClick={() => { setSearch(''); setQuery(''); setStatus(''); setPage(1); }}>Clear search and filter</Button>} />
            ) : (
              <EmptyState icon={<Building2 size={22} />} title="No organizations yet"
                body="Approve a free-trial request in Users, or create an organization yourself."
                action={can(me, 'organizations.create') && <Button variant="primary" icon={<Plus size={18} />} onClick={() => setCreating(true)}>New organization</Button>} />
            )}
          />
          {data && (
            <Pagination page={data.pagination.page} pages={data.pagination.pages} total={data.pagination.total} limit={data.pagination.limit}
              noun="organizations" onPage={(p) => { setPage(p); window.scrollTo(0, 0); }} />
          )}
        </>
      )}
      {creating && (
        <NewOrganizationDialog
          onClose={() => setCreating(false)}
          onCreated={(o) => {
            setCreating(false);
            invalidate('organizations');
            invalidate('users');
            toast('success', `${o.name} is created`, 'Its 14-day free trial starts today.');
            navigate(`/organizations/${o.uuid}`);
          }}
        />
      )}
    </>
  );
}

/** A new organization: its name and, optionally, an owner from the people who belong to none. */
function NewOrganizationDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (o: Organization) => void }) {
  const formId = useId();
  const [name, setName] = useState('');
  const [owner, setOwner] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | undefined>();
  const people = usePeopleWithoutOrganization();
  const v = useValidation<'name'>({
    name: first(rules.required(name, 'Name'), name.trim().length < 2 ? 'Use at least 2 characters' : undefined, rules.max(name, 80, 'Name')),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!v.check()) return;
    setBusy(true);
    try {
      const data = await api<{ organization: Organization }>(ORGS, { method: 'POST', body: { name: name.trim(), owner_uuid: owner || null } });
      onCreated(data.organization);
    } catch (caught) {
      if (caught instanceof ApiError && (caught.code === 'ORGANIZATION_NAME_TAKEN' || caught.fields.name)) setNameError(caught.fields.name ?? caught.message);
      else setError(errorMessage(caught));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      width={560}
      title="New organization"
      description="It starts on a 14-day free trial. Its owner signs in to the organization portal to add their team."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy}>Create</Button>
      </>}
    >
      <form id={formId} onSubmit={submit} noValidate className="grid gap-5">
        <Field label="Name" required error={v.err('name') ?? nameError}>
          <Input autoComplete="off" value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setNameError(undefined); }} />
        </Field>
        <Field label="Owner" hint="Only people who belong to no organization are listed. You can add the owner later.">
          <Select value={owner} onChange={(e) => setOwner(e.target.value)} disabled={!people.data}>
            <option value="">{people.data ? 'No owner yet' : 'Loading people…'}</option>
            {people.data?.users.filter((u) => u.status !== 'disabled').map((u) => <option key={u.uuid} value={u.uuid}>{u.name} ({u.email})</option>)}
          </Select>
        </Field>
        {error && <ErrorNote error={error} />}
      </form>
    </Dialog>
  );
}
