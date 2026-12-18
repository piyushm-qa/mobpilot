import { useId, useMemo, useState, type FormEvent } from 'react';
import {
  Alert, Button, DataTable, Dialog, EmptyState, ErrorNote, Field, Input, PageHeader, RowMenu, Select, Spinner, StatusDot, Tabs, Textarea,
  confirmDialog, first, formatBytes, invalidate, rules, toast, useQuery, useValidation, type Column, type MenuItem,
} from '@mobpilot/ui';
import { ProjectList, ProjectView, type ViewerApi } from '@mobpilot/project-views';
import { ArrowLeft, CalendarPlus, CheckCircle2, Pause, Pencil, Play, Plus, Trash2, UserMinus, UserPlus, Users as UsersIcon } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/http';
import { can, useMe } from '../lib/session';
import { Link, navigate, useTitle } from '../lib/router';
import { ORG_ROLE, STATUS, formatDate, orgState, timeAgo } from '../lib/format';
import type { AdminUser, Me, Organization, OrgRole, Page } from '../lib/types';
import { ORGS, usePeopleWithoutOrganization } from './Organizations';
import { UserDialog } from './UserDialog';

type Tab = 'people' | 'projects';

const useOrganization = (uuid: string) => useQuery(`organizations/${uuid}`, () => api<{ organization: Organization }>(`${ORGS}/${uuid}`));

/** The shared project views reach this organization's data through the admin API. */
const useViewerApi = (uuid: string): ViewerApi =>
  useMemo(() => ({ base: `${ORGS}/${uuid}`, get: <T,>(path: string) => api<T>(path) }), [uuid]);

const refreshOrganization = (uuid: string) => {
  invalidate(`organizations/${uuid}`);
  invalidate('organizations');
  invalidate('users');
};

function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1.5 text-body-s font-semibold text-fg-2 hover:text-fg">
      <ArrowLeft size={16} />{label}
    </Link>
  );
}

/** Which role changes and removals a person's row offers. The server applies the same rules. */
export const memberActions = (me: Me, u: AdminUser): Array<OrgRole | 'remove'> => {
  if (!can(me, 'organizations.update') || !u.organization) return [];
  // Only a super admin acts on an admin, their own row included (the server's rule).
  if (u.is_admin && !me.is_super_admin) return [];
  const role = u.organization.role;
  // The owner's role changes only by making someone else the owner.
  if (role === 'owner') return [];
  const roles: OrgRole[] = (['owner', 'admin', 'member'] as OrgRole[]).filter((r) => r !== role);
  return [...roles, 'remove'];
};

/** One organization: its trial or status, its people, and the projects they synced. */
export function OrganizationDetail({ uuid }: { uuid: string }) {
  const me = useMe();
  const { data, error, refetch } = useOrganization(uuid);
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).get('tab') === 'projects' ? 'projects' : 'people'));
  const [dialog, setDialog] = useState<'rename' | 'trial' | 'suspend' | 'add_new' | 'add_existing' | null>(null);
  const org = data?.organization;
  useTitle(org?.name ?? 'Organization');

  if (!org) {
    return (
      <div className="px-8 py-6">
        <BackLink to="/organizations" label="Organizations" />
        <div className="mt-6">
          {error ? (
            <>
              <ErrorNote error={errorMessage(error)} />
              <Button variant="outline" className="mt-4" onClick={() => void refetch()}>Try again</Button>
            </>
          ) : <Spinner size={20} />}
        </div>
      </div>
    );
  }

  const state = orgState(org);
  const canUpdate = can(me, 'organizations.update');

  const setStatus = async (status: 'active', done: string) => {
    try {
      await api(`${ORGS}/${uuid}/status`, { method: 'PUT', body: { status } });
      toast('success', done);
    } catch (e) {
      toast('error', `Could not change ${org.name}`, errorMessage(e));
    }
    refreshOrganization(uuid);
  };

  const menu: MenuItem[] = [];
  if (canUpdate) {
    menu.push({ label: 'Rename', icon: <Pencil size={16} />, run: () => setDialog('rename') });
    if (org.status !== 'active') {
      menu.push({
        label: org.status === 'suspended' ? 'Reactivate as active' : 'Mark active',
        icon: <CheckCircle2 size={16} />,
        run: () => void (async () => {
          const ok = await confirmDialog({
            title: `Mark ${org.name} active?`,
            body: org.status === 'suspended'
              ? 'Its people can sign in to the MobPilot app and the organization portal again.'
              : 'The free trial ends and the organization stays on MobPilot. Its people notice no change.',
            confirmLabel: 'Mark active',
          });
          if (ok) await setStatus('active', `${org.name} is active`);
        })(),
      });
    }
    menu.push({ label: org.status === 'trial' ? 'Extend the trial' : 'Start a free trial', icon: <CalendarPlus size={16} />, run: () => setDialog('trial') });
    if (org.status !== 'suspended') menu.push({ label: 'Suspend', icon: <Pause size={16} />, danger: true, run: () => setDialog('suspend') });
  }
  if (can(me, 'organizations.delete') && org.users === 0 && org.projects === 0) {
    menu.push({
      label: 'Delete',
      icon: <Trash2 size={16} />,
      danger: true,
      run: () => void (async () => {
        if (!(await confirmDialog({ title: `Delete ${org.name}?`, body: 'It has no people and no projects. It leaves the list; its history stays in the audit log.', danger: true, confirmLabel: 'Delete' }))) return;
        try {
          await api(`${ORGS}/${uuid}`, { method: 'DELETE' });
          toast('success', `${org.name} is deleted`);
          invalidate('organizations');
          navigate('/organizations');
        } catch (e) {
          toast('error', `Could not delete ${org.name}`, errorMessage(e));
        }
      })(),
    });
  }

  const ended = org.status === 'trial' && org.trial_days_left !== null && org.trial_days_left <= 0;

  return (
    <>
      <div className="px-8 pt-6"><BackLink to="/organizations" label="Organizations" /></div>
      <PageHeader
        title={org.name}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-2"><StatusDot tone={state.tone} />{state.label}</span>
            <span aria-hidden="true">·</span>
            <span>{org.owner ? `Owner ${org.owner.name}` : 'No owner yet'}</span>
            <span aria-hidden="true">·</span>
            <span>Since {formatDate(org.created_at)}</span>
            {org.file_bytes > 0 && <><span aria-hidden="true">·</span><span>{formatBytes(org.file_bytes)} of files</span></>}
          </span>
        }
        actions={menu.length > 0 && <RowMenu name={org.name} items={menu} />}
      />
      {org.status === 'suspended' && (
        <Alert tone="danger" title="Suspended" className="mx-8 mt-5">
          Its people can't use the MobPilot app or the organization portal{org.status_reason ? `. Reason: ${org.status_reason}` : '.'} Their projects stay here.
        </Alert>
      )}
      {ended && (
        <Alert tone="warning" title={`The free trial ended on ${formatDate(org.trial_ends_at)}`} className="mx-8 mt-5">
          Nothing is blocked. Extend the trial, mark the organization active, or suspend it.
        </Alert>
      )}
      <div className="mt-2 overflow-x-auto border-b border-line px-6">
        <Tabs value={tab} onChange={setTab} items={[
          { value: 'people', label: 'People', count: org.users },
          { value: 'projects', label: 'Projects', count: org.projects },
        ]} />
      </div>
      {tab === 'people'
        ? <People org={org} onAddNew={() => setDialog('add_new')} onAddExisting={() => setDialog('add_existing')} />
        : <OrgProjects org={org} />}

      {dialog === 'rename' && <RenameDialog org={org} onClose={() => setDialog(null)} />}
      {(dialog === 'trial' || dialog === 'suspend') && <StatusDialog org={org} mode={dialog} onClose={() => setDialog(null)} />}
      {dialog === 'add_existing' && <AddExistingDialog org={org} onClose={() => setDialog(null)} />}
      {dialog === 'add_new' && (
        <UserDialog
          organization={{ uuid: org.uuid, name: org.name }}
          onClose={() => setDialog(null)}
          onSaved={(u) => {
            setDialog(null);
            refreshOrganization(uuid);
            if (u.status === 'email_not_sent') toast('warning', `${u.name} is added`, 'The invite email could not be sent. Use Send new password in Users to try again.');
            else toast('success', `${u.name} is added to ${org.name}`, `An email with a temporary password is on its way to ${u.email}.`);
          }}
        />
      )}
    </>
  );
}

function People({ org, onAddNew, onAddExisting }: { org: Organization; onAddNew: () => void; onAddExisting: () => void }) {
  const me = useMe();
  const path = `${ORGS}/${org.uuid}/members?limit=100`;
  const { data, error, loading, refetch } = useQuery(`users?organization=${org.uuid}`, () => api<Page<AdminUser>>(path));

  const changeRole = async (u: AdminUser, role: OrgRole) => {
    const body = role === 'owner'
      ? `${org.owner ? `${org.owner.name} becomes an admin. ` : ''}${u.name} can sign in to the organization portal and manage its people.`
      : role === 'admin'
        ? `${u.name} can sign in to the organization portal and manage its people.`
        : `${u.name} keeps using the MobPilot app but can no longer sign in to the organization portal.`;
    if (!(await confirmDialog({ title: `Make ${u.name} ${role === 'owner' ? 'the owner' : `${role === 'admin' ? 'an admin' : 'a member'}`}?`, body, confirmLabel: 'Change role' }))) return;
    try {
      await api(`${ORGS}/${org.uuid}/members/${u.uuid}`, { method: 'PATCH', body: { role } });
      toast('success', `${u.name} is now ${ORG_ROLE[role].toLowerCase()}`);
    } catch (e) {
      toast('error', `Could not change ${u.name}'s role`, errorMessage(e));
    }
    refreshOrganization(org.uuid);
  };

  const remove = async (u: AdminUser) => {
    const ok = await confirmDialog({
      title: `Remove ${u.name} from ${org.name}?`,
      body: u.is_admin
        ? 'They are signed out of the MobPilot app and leave the organization. As a MobPilot admin they keep the app. Their projects stay with the organization.'
        : 'Within a minute the MobPilot app signs them out and tells them their access was turned off. Their projects stay with the organization.',
      danger: true,
      confirmLabel: 'Remove',
    });
    if (!ok) return;
    try {
      await api(`${ORGS}/${org.uuid}/members/${u.uuid}`, { method: 'DELETE' });
      toast('success', `${u.name} is removed from ${org.name}`);
    } catch (e) {
      toast('error', `Could not remove ${u.name}`, errorMessage(e));
    }
    refreshOrganization(org.uuid);
  };

  const columns: Column<AdminUser>[] = [
    {
      key: 'name',
      header: 'Name',
      className: 'min-w-52',
      cell: (u) => (
        <div className="py-2">
          <div className="font-semibold break-words">{u.name}{u.uuid === me.user.uuid && <span className="font-medium text-fg-3"> (you)</span>}</div>
          <div className="text-caption text-fg-3 break-all">{u.email}</div>
        </div>
      ),
    },
    { key: 'role', header: 'Role', cell: (u) => (u.organization ? ORG_ROLE[u.organization.role] : '—') },
    {
      key: 'status',
      header: 'Status',
      cell: (u) => <span className="inline-flex items-center gap-2 whitespace-nowrap" title={STATUS[u.status].hint}><StatusDot tone={STATUS[u.status].tone} />{STATUS[u.status].label}</span>,
    },
    {
      key: 'seen',
      header: 'Last used the app',
      className: 'whitespace-nowrap',
      cell: (u) => <span className="text-fg-2">{timeAgo(u.last_seen_at ?? u.last_sign_in_at)}</span>,
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      className: 'w-14',
      cell: (u) => {
        const items: MenuItem[] = memberActions(me, u).map((a) => a === 'remove'
          ? { label: 'Remove from the organization', icon: <UserMinus size={16} />, danger: true, run: () => void remove(u) }
          : { label: a === 'owner' ? 'Make owner' : a === 'admin' ? 'Make admin' : 'Make member', icon: <UsersIcon size={16} />, run: () => void changeRole(u, a) });
        return items.length ? <RowMenu name={u.name} items={items} /> : null;
      },
    },
  ];

  const canAdd = can(me, 'organizations.update');
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-8 py-4">
        <p className="text-body-s text-fg-2">Owners and admins manage people in the organization portal; members use the MobPilot app.</p>
        {canAdd && (
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            {can(me, 'user_management.create') && <Button variant="primary" size="sm" icon={<Plus size={16} />} onClick={onAddNew}>Add someone new</Button>}
            <Button variant="outline" size="sm" icon={<UserPlus size={16} />} onClick={onAddExisting}>Add someone already on MobPilot</Button>
          </div>
        )}
      </div>
      {error && !data ? (
        <div className="px-8 py-6">
          <ErrorNote error={errorMessage(error)} />
          <Button variant="outline" className="mt-4" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : (
        <DataTable caption={`People in ${org.name}`} columns={columns} rows={data?.users} rowKey={(u) => u.uuid} loading={loading}
          empty={<EmptyState icon={<UsersIcon size={22} />} title="No one here yet" body="Add the organization's owner first: they add the rest of their team in the organization portal." />} />
      )}
    </>
  );
}

function OrgProjects({ org }: { org: Organization }) {
  const viewer = useViewerApi(org.uuid);
  const members = useQuery(`users?organization=${org.uuid}`, () => api<Page<AdminUser>>(`${ORGS}/${org.uuid}/members?limit=100`));
  return (
    <ProjectList
      api={viewer}
      owners={members.data?.users.map((u) => ({ uuid: u.uuid, name: u.name }))}
      href={(p) => `/admin/organizations/${org.uuid}/projects/${p}`}
      onOpen={(p) => navigate(`/organizations/${org.uuid}/projects/${p}`)}
      errorText={errorMessage}
    />
  );
}

/** A synced project of the organization, read-only. */
export function OrganizationProject({ uuid, projectUuid }: { uuid: string; projectUuid: string }) {
  const { data } = useOrganization(uuid);
  const viewer = useViewerApi(uuid);
  useTitle(data?.organization.name ? `Project · ${data.organization.name}` : 'Project');
  return (
    <ProjectView
      api={viewer}
      projectUuid={projectUuid}
      errorText={errorMessage}
      back={<BackLink to={`/organizations/${uuid}?tab=projects`} label={data?.organization.name ?? 'Organization'} />}
    />
  );
}

function RenameDialog({ org, onClose }: { org: Organization; onClose: () => void }) {
  const formId = useId();
  const [name, setName] = useState(org.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const v = useValidation<'name'>({
    name: first(rules.required(name, 'Name'), name.trim().length < 2 ? 'Use at least 2 characters' : undefined, rules.max(name, 80, 'Name')),
  });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!v.check()) return;
    setBusy(true);
    try {
      await api(`${ORGS}/${org.uuid}`, { method: 'PATCH', body: { name: name.trim() } });
      toast('success', 'Saved');
      refreshOrganization(org.uuid);
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.fields.name ?? caught.message : errorMessage(caught));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} width={520} title={`Rename ${org.name}`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" form={formId} variant="primary" loading={busy}>Save</Button></>}>
      <form id={formId} onSubmit={submit} noValidate>
        <Field label="Name" required error={v.err('name') ?? error}>
          <Input autoComplete="off" value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setError(undefined); }} />
        </Field>
      </form>
    </Dialog>
  );
}

const TRIAL_CHOICES = [7, 14, 30, 60, 90];

/** Extend (or restart) the free trial, or suspend the organization with a reason. */
function StatusDialog({ org, mode, onClose }: { org: Organization; mode: 'trial' | 'suspend'; onClose: () => void }) {
  const formId = useId();
  const [days, setDays] = useState(14);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = useValidation<'reason'>({
    reason: mode === 'suspend' ? first(rules.required(reason, 'Reason'), rules.max(reason, 200, 'Reason')) : rules.max(reason, 200, 'Reason'),
  });
  const extending = org.status === 'trial' && (org.trial_days_left ?? 0) > 0;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!v.check()) return;
    setBusy(true);
    try {
      const body = mode === 'trial' ? { status: 'trial', trial_days: days, reason: reason.trim() || null } : { status: 'suspended', reason: reason.trim() };
      await api(`${ORGS}/${org.uuid}/status`, { method: 'PUT', body });
      toast('success', mode === 'trial' ? `${org.name}'s free trial is extended` : `${org.name} is suspended`);
      refreshOrganization(org.uuid);
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      width={540}
      title={mode === 'trial' ? (extending ? `Extend ${org.name}'s free trial` : `Start a free trial for ${org.name}`) : `Suspend ${org.name}?`}
      description={mode === 'trial'
        ? (extending ? `The trial ends on ${formatDate(org.trial_ends_at)}; the days are added from then.` : 'The days count from today.')
        : 'Within a minute its people are signed out of the MobPilot app and the organization portal, and told their access was turned off. Their projects stay. You can reactivate it later.'}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" form={formId} variant={mode === 'suspend' ? 'danger' : 'primary'} loading={busy} icon={mode === 'trial' ? <Play size={16} /> : <Pause size={16} />}>
          {mode === 'trial' ? 'Save' : 'Suspend'}
        </Button>
      </>}
    >
      <form id={formId} onSubmit={submit} noValidate className="grid gap-5">
        {mode === 'trial' && (
          <Field label="Days to add">
            <Select value={String(days)} onChange={(e) => setDays(Number(e.target.value))}>
              {TRIAL_CHOICES.map((d) => <option key={d} value={d}>{d} days</option>)}
            </Select>
          </Field>
        )}
        <Field label={mode === 'trial' ? 'Note' : 'Reason'} required={mode === 'suspend'} error={v.err('reason')}
          hint={mode === 'suspend' ? 'Shown to MobPilot admins, kept in the audit log.' : 'Optional, kept in the audit log.'}>
          <Textarea rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {error && <ErrorNote error={error} />}
      </form>
    </Dialog>
  );
}

/** Adds someone who already has a MobPilot account and belongs to no organization. */
function AddExistingDialog({ org, onClose }: { org: Organization; onClose: () => void }) {
  const formId = useId();
  const people = usePeopleWithoutOrganization();
  const [person, setPerson] = useState('');
  const [role, setRole] = useState<OrgRole>('member');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [personError, setPersonError] = useState<string | undefined>();
  const choices = (people.data?.users ?? []).filter((u) => u.status !== 'disabled');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!person) {
      setPersonError('Choose a person');
      return;
    }
    setBusy(true);
    try {
      await api(`${ORGS}/${org.uuid}/members`, { method: 'POST', body: { user_uuid: person, role } });
      const name = choices.find((u) => u.uuid === person)?.name ?? 'They';
      toast('success', `${name} is added to ${org.name}`);
      refreshOrganization(org.uuid);
      invalidate('users?organization=none');
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} width={560} title={`Add someone to ${org.name}`}
      description="Only people who belong to no organization are listed. To move someone from another organization, remove them there first."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" form={formId} variant="primary" loading={busy}>Add</Button></>}>
      <form id={formId} onSubmit={submit} noValidate className="grid gap-5">
        <Field label="Person" required error={personError}>
          <Select value={person} disabled={!people.data} onChange={(e) => { setPerson(e.target.value); setPersonError(undefined); }}>
            <option value="">{people.data ? (choices.length ? 'Choose a person' : 'Everyone already belongs to an organization') : 'Loading people…'}</option>
            {choices.map((u) => <option key={u.uuid} value={u.uuid}>{u.name} ({u.email})</option>)}
          </Select>
        </Field>
        <Field label="Role" hint="Owners and admins use the organization portal; members use the MobPilot app.">
          <Select value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
            <option value="member">Member</option>
            <option value="admin">Admin</option>
            {!org.owner && <option value="owner">Owner</option>}
          </Select>
        </Field>
        {error && <ErrorNote error={error} />}
      </form>
    </Dialog>
  );
}
