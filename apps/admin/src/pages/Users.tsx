import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  Button, DataTable, Dialog, EmptyState, ErrorNote, Field, Input, PageHeader, Pagination, RefreshButton, RowMenu, Select, StatusDot, Tabs,
  confirmDialog, first, invalidate, rules, toast, useQuery, useValidation, type Column, type MenuItem, type Tone,
} from '@mobpilot/ui';
import { KeyRound, LogOut, Pencil, Plus, Search, ShieldCheck, ShieldOff, Trash2, UserCheck, UserX, Users as UsersIcon } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/http';
import { can, useMe } from '../lib/session';
import { Link, useTitle } from '../lib/router';
import { ORG_ROLE, STATUS, formatDate, platformName, timeAgo } from '../lib/format';
import type { AdminUser, Me, OrganizationPage, OrgRole, Page, UserStatus } from '../lib/types';
import { UserDialog } from './UserDialog';

const LIMIT = 25;
const USERS = '/api/admin/user-management/users';

const ROLE_NAME: Record<string, string> = { super_admin: 'Super admin', admin: 'Admin' };
const roleName = (key: string) => ROLE_NAME[key] ?? key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

type Action = 'send' | 'access_off' | 'access_on' | 'sign_out' | 'disable' | 'enable' | 'delete';
export type RowAction = 'edit' | 'approve' | Action;

/**
 * Which actions a person's row offers this admin. The server enforces the same rules; the menu
 * only leaves out what it would refuse. Your own row: details only. Another admin's row: only a
 * super admin may act on it.
 */
export const rowActions = (me: Me, u: AdminUser): RowAction[] => {
  const update = can(me, 'user_management.update');
  if (u.uuid === me.user.uuid) return update ? ['edit'] : [];
  if (u.is_admin && !me.is_super_admin) return [];
  const actions: RowAction[] = [];
  if (update) {
    // Someone who signed up on the website and confirmed their email: approving is the next step.
    // It creates their organization, so it needs that permission too.
    if (u.status === 'pending' && can(me, 'organizations.create')) actions.push('approve');
    actions.push('edit');
    if (u.desktop_access && u.status !== 'disabled') actions.push('send');
    if (u.status !== 'pending') actions.push(u.desktop_access ? 'access_off' : 'access_on');
    actions.push('sign_out', u.status === 'disabled' ? 'enable' : 'disable');
  }
  if (can(me, 'user_management.delete')) actions.push('delete');
  return actions;
};

/** What each row action asks, sends and says afterwards. Every question names the person. */
const ACTIONS: Record<Action, (u: AdminUser) => {
  title: string; body: string; confirm: string; danger?: boolean; done: string; failed: string; request: () => Promise<unknown>;
}> = {
  send: (u) => ({
    title: `Send a new password to ${u.name}?`,
    body: `Their current password stops working and they are signed out of the MobPilot app. A new temporary password goes to ${u.email}, and they choose their own when they sign in.`,
    confirm: 'Send new password',
    done: `A new password is on its way to ${u.name}`,
    failed: `Could not send a new password to ${u.name}`,
    request: () => api(`${USERS}/${u.uuid}/send-password`, { method: 'POST' }),
  }),
  access_off: (u) => ({
    title: `Turn off access for ${u.name}?`,
    body: 'Within a minute, the MobPilot app signs them out on every computer and tells them in a popup that you turned off their access. A running agent stops and its work is saved. Their account stays, and you can turn access on again.',
    confirm: 'Turn access off',
    danger: true,
    done: `Access turned off for ${u.name}`,
    failed: `Could not turn off access for ${u.name}`,
    request: () => api(`${USERS}/${u.uuid}/desktop-access`, { method: 'PUT', body: { enabled: false } }),
  }),
  access_on: (u) => ({
    title: `Turn on access for ${u.name}?`,
    body: u.status === 'unconfirmed'
      ? `They have not confirmed their email yet, so a temporary password goes to ${u.email} and the password they chose stops working.`
      : 'They can sign in to the MobPilot app again. If they have not chosen their own password yet, a new temporary password is emailed to them.',
    confirm: 'Turn access on',
    done: `Access turned on for ${u.name}`,
    failed: `Could not turn on access for ${u.name}`,
    request: () => api(`${USERS}/${u.uuid}/desktop-access`, { method: 'PUT', body: { enabled: true } }),
  }),
  sign_out: (u) => ({
    title: `Sign ${u.name} out everywhere?`,
    body: 'The MobPilot app signs out on every computer they use, and a running agent stops with its work saved. They can sign in again with their password.',
    confirm: 'Sign out everywhere',
    done: `${u.name} is signed out everywhere`,
    failed: `Could not sign ${u.name} out`,
    request: () => api(`${USERS}/${u.uuid}/sign-out`, { method: 'POST' }),
  }),
  disable: (u) => ({
    title: `Disable ${u.name}?`,
    body: 'They cannot sign in anywhere. Within a minute, the MobPilot app signs them out on every computer and tells them in a popup that their account was disabled. A running agent stops with its work saved. You can enable them again later.',
    confirm: 'Disable',
    danger: true,
    done: `${u.name} is disabled`,
    failed: `Could not disable ${u.name}`,
    request: () => api(`${USERS}/${u.uuid}/disabled`, { method: 'PUT', body: { disabled: true } }),
  }),
  enable: (u) => ({
    title: `Enable ${u.name}?`,
    body: 'They can sign in again with their password.',
    confirm: 'Enable',
    done: `${u.name} is enabled`,
    failed: `Could not enable ${u.name}`,
    request: () => api(`${USERS}/${u.uuid}/disabled`, { method: 'PUT', body: { disabled: false } }),
  }),
  delete: (u) => ({
    title: `Delete ${u.name}?`,
    body: 'They leave this list, are signed out everywhere and can no longer sign in. Their past activity stays in the audit history.',
    confirm: 'Delete',
    danger: true,
    done: `${u.name} is deleted`,
    failed: `Could not delete ${u.name}`,
    request: () => api(`${USERS}/${u.uuid}`, { method: 'DELETE' }),
  }),
};

const statusOf = (u: AdminUser): { label: string; tone: Tone; hint: string } =>
  u.status === 'waiting' && u.temp_password_expired
    ? { label: 'Temporary password expired', tone: 'warning', hint: 'Send a new password so they can sign in' }
    : STATUS[u.status];

/** People who may use MobPilot: search, filter by status, add, and act on one person at a time. */
export function Users() {
  useTitle('Users');
  const me = useMe();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  // The "new sign-up" email links to /admin/users?status=pending.
  const [status, setStatus] = useState<UserStatus | ''>(() => {
    const wanted = new URLSearchParams(window.location.search).get('status');
    return wanted && wanted in STATUS ? (wanted as UserStatus) : '';
  });
  const [organization, setOrganization] = useState('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<{ user?: AdminUser } | null>(null);
  const [approving, setApproving] = useState<AdminUser | null>(null);
  const canSeeOrgs = can(me, 'organizations.read');
  const orgs = useQuery(canSeeOrgs ? 'organizations?page=1&limit=100' : 'organizations-not-needed', () =>
    canSeeOrgs ? api<OrganizationPage>('/api/admin/organizations?page=1&limit=100') : Promise.resolve(null));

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
  if (organization) params.set('organization', organization);
  const { data, error, loading, refetch } = useQuery(`users?${params}`, () => api<Page<AdminUser>>(`${USERS}?${params}`));
  const filtered = !!query || !!status || !!organization;

  const run = async (u: AdminUser, action: Action) => {
    const spec = ACTIONS[action](u);
    if (!(await confirmDialog({ title: spec.title, body: spec.body, danger: spec.danger, confirmLabel: spec.confirm }))) return;
    try {
      await spec.request();
      toast('success', spec.done);
    } catch (e) {
      toast('error', spec.failed, errorMessage(e));
    }
    invalidate('users');
  };

  const ITEM: Record<RowAction, (u: AdminUser) => MenuItem> = {
    approve: (u) => ({ label: 'Approve', icon: <UserCheck size={16} />, run: () => setApproving(u) }),
    edit: (u) => ({ label: 'Edit details', icon: <Pencil size={16} />, run: () => setDialog({ user: u }) }),
    send: (u) => ({ label: 'Send new password', icon: <KeyRound size={16} />, run: () => void run(u, 'send') }),
    access_off: (u) => ({ label: 'Turn access off', icon: <ShieldOff size={16} />, run: () => void run(u, 'access_off') }),
    access_on: (u) => ({ label: 'Turn access on', icon: <ShieldCheck size={16} />, run: () => void run(u, 'access_on') }),
    sign_out: (u) => ({ label: 'Sign out everywhere', icon: <LogOut size={16} />, run: () => void run(u, 'sign_out') }),
    enable: (u) => ({ label: 'Enable', icon: <UserCheck size={16} />, run: () => void run(u, 'enable') }),
    disable: (u) => ({ label: 'Disable', icon: <UserX size={16} />, danger: true, run: () => void run(u, 'disable') }),
    delete: (u) => ({ label: 'Delete', icon: <Trash2 size={16} />, danger: true, run: () => void run(u, 'delete') }),
  };
  const menuFor = (u: AdminUser): MenuItem[] => rowActions(me, u).map((a) => ITEM[a](u));

  const columns: Column<AdminUser>[] = [
    {
      key: 'name',
      header: 'Name',
      className: 'min-w-52',
      cell: (u) => {
        // Everyone has the default user role, so naming it says nothing.
        const about = [...u.roles.filter((r) => r !== 'user').map(roleName), u.job_title, u.team].filter(Boolean).join(' · ');
        return (
          <div className="py-2">
            <div className="font-semibold text-fg break-words">
              {u.name}{u.uuid === me.user.uuid && <span className="font-medium text-fg-3"> (you)</span>}
            </div>
            {about && <div className="text-caption text-fg-3 break-words">{about}</div>}
          </div>
        );
      },
    },
    { key: 'email', header: 'Email', className: 'min-w-56', cell: (u) => <span className="break-all text-fg-2">{u.email}</span> },
    {
      key: 'organization',
      header: 'Organization',
      className: 'min-w-44',
      cell: (u) => {
        if (u.organization) {
          return (
            <div className="py-2">
              {canSeeOrgs
                ? <Link to={`/organizations/${u.organization.uuid}`} className="break-words hover:text-accent-text hover:underline">{u.organization.name}</Link>
                : <span className="break-words">{u.organization.name}</span>}
              <div className="text-caption text-fg-3">{ORG_ROLE[u.organization.role]}</div>
            </div>
          );
        }
        if (u.is_admin) return <span className="text-fg-3">MobPilot staff</span>;
        if (u.signup_org_name) return <span className="text-fg-3 break-words" title="The organization they asked a free trial for">Asked for {u.signup_org_name}</span>;
        return <span className="text-fg-3">—</span>;
      },
    },
    {
      key: 'status',
      header: 'Status',
      cell: (u) => {
        const s = statusOf(u);
        return <span className="inline-flex items-center gap-2 whitespace-nowrap" title={s.hint}><StatusDot tone={s.tone} />{s.label}</span>;
      },
    },
    {
      key: 'seen',
      header: 'Last used the app',
      className: 'min-w-44',
      cell: (u) => {
        const when = u.last_seen_at ?? u.last_sign_in_at;
        if (!when) return <span className="text-fg-3">Never</span>;
        const where = [u.device_name, u.client_platform ? platformName(u.client_platform) : null, u.client_version].filter(Boolean).join(' · ');
        return (
          <div className="py-2">
            <div className="whitespace-nowrap">{timeAgo(when)}</div>
            {where && <div className="text-caption text-fg-3 break-words">{where}</div>}
          </div>
        );
      },
    },
    { key: 'added', header: 'Added', cell: (u) => <span className="whitespace-nowrap text-fg-2 tabular-nums">{formatDate(u.created_at)}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      className: 'w-14 whitespace-nowrap',
      cell: (u) => {
        const items = menuFor(u);
        if (!items.length) return null;
        const approvable = rowActions(me, u).includes('approve');
        return (
          <div className="inline-flex items-center gap-2">
            {approvable && <Button size="sm" variant="outline" onClick={() => setApproving(u)}>Approve</Button>}
            <RowMenu name={u.name} items={items} />
          </div>
        );
      },
    },
  ];

  return (
    <>
      <PageHeader
        title="Users"
        subtitle="People who can sign in to the MobPilot app"
        actions={can(me, 'user_management.create') && (
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setDialog({})}>Add user</Button>
        )}
      />
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-8 py-4">
        <div className="relative w-full sm:w-80">
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-fg-3" />
          <Input compact type="search" aria-label="Search by name or email" placeholder="Search name or email" value={search}
            onChange={(e) => setSearch(e.target.value)} className="pl-10" maxLength={100} />
        </div>
        <Select compact aria-label="Status" value={status} className="w-full sm:w-64"
          onChange={(e) => { setStatus(e.target.value as UserStatus | ''); setPage(1); }}>
          <option value="">All statuses</option>
          {(Object.keys(STATUS) as UserStatus[]).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
        </Select>
        {orgs.data && (
          <Select compact aria-label="Organization" value={organization} className="w-full sm:w-64"
            onChange={(e) => { setOrganization(e.target.value); setPage(1); }}>
            <option value="">All organizations</option>
            <option value="none">No organization</option>
            {orgs.data.organizations.map((o) => <option key={o.uuid} value={o.uuid}>{o.name}</option>)}
          </Select>
        )}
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
            caption="Users"
            columns={columns}
            rows={data?.users}
            rowKey={(u) => u.uuid}
            loading={loading}
            empty={filtered ? (
              <EmptyState
                icon={<Search size={22} />}
                title="No one matches"
                body="Try another name or email, or show every status."
                action={<Button variant="outline" onClick={() => { setSearch(''); setQuery(''); setStatus(''); setOrganization(''); setPage(1); }}>Clear search and filters</Button>}
              />
            ) : (
              <EmptyState
                icon={<UsersIcon size={22} />}
                title="No one here yet"
                body="Add someone to email them a temporary password and a link to download MobPilot."
                action={can(me, 'user_management.create') && <Button variant="primary" icon={<Plus size={18} />} onClick={() => setDialog({})}>Add user</Button>}
              />
            )}
          />
          {data && (
            <Pagination page={data.pagination.page} pages={data.pagination.pages} total={data.pagination.total} limit={data.pagination.limit}
              onPage={(p) => { setPage(p); window.scrollTo(0, 0); }} />
          )}
        </>
      )}

      {approving && (
        <ApproveDialog
          user={approving}
          organizations={orgs.data?.organizations.map((o) => ({ uuid: o.uuid, name: o.name })) ?? []}
          onClose={() => setApproving(null)}
          onApproved={(u) => {
            setApproving(null);
            invalidate('users');
            invalidate('organizations');
            toast('success', `${u.name} is approved`, u.organization?.role === 'owner'
              ? `${u.organization.name} is created with a 14-day free trial. An email with the portal link is on its way.`
              : `An email tells ${u.email} they can sign in.`);
          }}
        />
      )}
      {dialog && (
        <UserDialog
          user={dialog.user}
          onClose={() => setDialog(null)}
          onSaved={(u, added) => {
            setDialog(null);
            invalidate('users');
            if (!added) toast('success', `${u.name} is saved`);
            else if (u.status === 'email_not_sent') toast('warning', `${u.name} is added`, 'The invite email could not be sent. Use Send new password to try again.');
            else toast('success', `${u.name} is added`, `An email with a temporary password is on its way to ${u.email}.`);
          }}
        />
      )}
    </>
  );
}

/**
 * Approving a free-trial request: by default it creates the organization they asked for (the name
 * can be corrected) with them as owner; or they join an existing organization.
 */
function ApproveDialog({ user, organizations, onClose, onApproved }: {
  user: AdminUser;
  organizations: { uuid: string; name: string }[];
  onClose: () => void;
  onApproved: (u: AdminUser) => void;
}) {
  const formId = useId();
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [name, setName] = useState(user.signup_org_name ?? '');
  const [orgUuid, setOrgUuid] = useState('');
  const [role, setRole] = useState<OrgRole>('member');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | undefined>();
  const v = useValidation<'name' | 'org'>({
    name: mode === 'new' ? first(rules.required(name, 'Organization name'), name.trim().length < 2 ? 'Use at least 2 characters' : undefined, rules.max(name, 80, 'Organization name')) : undefined,
    org: mode === 'existing' && !orgUuid ? 'Choose an organization' : undefined,
  });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!v.check()) return;
    setBusy(true);
    try {
      const body = mode === 'new' ? { organization_name: name.trim() } : { organization_uuid: orgUuid, organization_role: role };
      const data = await api<{ user: AdminUser }>(`${USERS}/${user.uuid}/approve`, { method: 'POST', body });
      onApproved(data.user);
    } catch (caught) {
      if (caught instanceof ApiError && (caught.code === 'ORGANIZATION_NAME_TAKEN' || caught.fields.organization_name)) {
        setNameError(caught.fields.organization_name ?? `${caught.message} Choose "Existing organization" to add them to it.`);
      } else {
        setError(errorMessage(caught));
      }
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      width={580}
      title={`Approve ${user.name}?`}
      description={mode === 'new'
        ? `They become the owner of a new organization on a 14-day free trial, and can sign in to the MobPilot app and the organization portal. An email tells ${user.email}, with the portal link.`
        : `They join the organization and can sign in to the MobPilot app with the password they chose. An email tells ${user.email}.`}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy}>Approve</Button>
      </>}
    >
      <form id={formId} onSubmit={submit} noValidate className="grid gap-5">
        {organizations.length > 0 && (
          <Tabs variant="segmented" value={mode} onChange={setMode} items={[
            { value: 'new', label: 'New organization' },
            { value: 'existing', label: 'Existing organization' },
          ]} />
        )}
        {mode === 'new' ? (
          <Field label="Organization name" required error={v.err('name') ?? nameError}
            hint={user.signup_org_name ? 'As they typed it when they asked for the trial. Correct it if needed.' : undefined}>
            <Input autoComplete="off" value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setNameError(undefined); }} />
          </Field>
        ) : (
          <>
            <Field label="Organization" required error={v.err('org')}>
              <Select value={orgUuid} onChange={(e) => setOrgUuid(e.target.value)}>
                <option value="">Choose</option>
                {organizations.map((o) => <option key={o.uuid} value={o.uuid}>{o.name}</option>)}
              </Select>
            </Field>
            <Field label="Role" hint="Owners and admins use the organization portal; members use the app.">
              <Select value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </Select>
            </Field>
          </>
        )}
        {error && <ErrorNote error={error} />}
      </form>
    </Dialog>
  );
}
