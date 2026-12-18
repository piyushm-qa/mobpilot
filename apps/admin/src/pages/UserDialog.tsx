import { useId, useState, type FormEvent } from 'react';
import { Alert, Button, Dialog, ErrorNote, Field, Input, Select, first, rules, useQuery, useValidation } from '@mobpilot/ui';
import { api, ApiError, errorMessage } from '../lib/http';
import { can, useMe } from '../lib/session';
import type { AdminUser, OrganizationPage, OrgRole } from '../lib/types';

/** The organization choice when adding: an organization's uuid, or MobPilot's own staff. */
const STAFF = 'staff';

type FieldName = 'first_name' | 'last_name' | 'email' | 'phone' | 'team' | 'job_title';
type Form = Record<FieldName, string>;

const FIELDS: FieldName[] = ['first_name', 'last_name', 'email', 'phone', 'team', 'job_title'];
const PHONE = /^[0-9+()\-.\s]{3,32}$/;

const fromUser = (u?: AdminUser): Form => ({
  first_name: u?.first_name ?? '',
  last_name: u?.last_name ?? '',
  email: u?.email ?? '',
  phone: u?.phone ?? '',
  team: u?.team ?? '',
  job_title: u?.job_title ?? '',
});

/**
 * Add a person, or edit one's details. Only the first name and the email are required, and when
 * adding, their organization (or MobPilot staff). The panel never shows a password: adding
 * someone emails them a temporary one. `organization` adds them straight into that one.
 */
export function UserDialog({ user, organization, onClose, onSaved }: {
  user?: AdminUser;
  organization?: { uuid: string; name: string };
  onClose: () => void;
  onSaved: (user: AdminUser, added: boolean) => void;
}) {
  const me = useMe();
  const choosesOrganization = !user && !organization;
  const [orgChoice, setOrgChoice] = useState(organization?.uuid ?? '');
  const [role, setRole] = useState<OrgRole>('member');
  const [orgError, setOrgError] = useState<string | undefined>();
  const canSeeOrgs = can(me, 'organizations.read');
  const listOrgs = choosesOrganization && canSeeOrgs;
  const orgs = useQuery(listOrgs ? 'organizations?page=1&limit=100' : 'organizations-not-needed', () =>
    listOrgs ? api<OrganizationPage>('/api/admin/organizations?page=1&limit=100') : Promise.resolve(null));
  const formId = useId();
  const editing = !!user;
  const self = user?.uuid === me.user.uuid;
  const [form, setForm] = useState<Form>(() => fromUser(user));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverFields, setServerFields] = useState<Partial<Record<FieldName, string>>>({});

  const set = (k: FieldName) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setServerFields((s) => ({ ...s, [k]: undefined }));
  };

  const v = useValidation<FieldName>({
    first_name: first(rules.required(form.first_name, 'First name'), rules.max(form.first_name, 100, 'First name')),
    last_name: rules.max(form.last_name, 100, 'Last name'),
    email: first(rules.required(form.email, 'Email'), rules.email(form.email), rules.max(form.email, 254, 'Email')),
    phone: form.phone.trim() && !PHONE.test(form.phone.trim()) ? 'Use digits, spaces and + ( ) - only' : undefined,
    team: rules.max(form.team, 80, 'Team'),
    job_title: rules.max(form.job_title, 80, 'Job title'),
  });
  const err = (k: FieldName) => v.err(k) ?? serverFields[k];

  const emailChanged = editing && form.email.trim().toLowerCase() !== user.email.toLowerCase();
  const canSignIn = !!user && user.desktop_access && user.status !== 'disabled';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const missingOrg = !editing && !orgChoice;
    if (missingOrg) setOrgError('Choose an organization, or MobPilot staff');
    if (!v.check() || missingOrg) return;
    const values = Object.fromEntries(FIELDS.map((k) => [k, form[k].trim()])) as Form;
    const body: Record<string, unknown> = editing
      ? Object.fromEntries(FIELDS.filter((k) => values[k] !== (fromUser(user)[k] ?? '').trim()).map((k) => [k, values[k]]))
      : { ...values, organization_uuid: orgChoice === STAFF ? null : orgChoice, ...(orgChoice === STAFF ? {} : { organization_role: role }) };
    if (editing && Object.keys(body).length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      const data = editing
        ? await api<{ user: AdminUser }>(`/api/admin/user-management/users/${user.uuid}`, { method: 'PATCH', body })
        : await api<{ user: AdminUser }>('/api/admin/user-management/users', { method: 'POST', body });
      onSaved(data.user, !editing);
    } catch (caught) {
      if (caught instanceof ApiError) {
        const fields = caught.fields as Partial<Record<FieldName, string>>;
        if (caught.code === 'EMAIL_TAKEN') fields.email = caught.message;
        setServerFields(fields);
        setError(FIELDS.some((k) => fields[k]) ? null : caught.message);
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
      width={600}
      title={editing ? (self ? 'Edit your details' : `Edit ${user.name}`) : 'Add a user'}
      description={editing ? undefined : `They get an email with a temporary password and a link to download MobPilot${organization ? `, and join ${organization.name}` : ''}. They choose their own password when they first sign in.`}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy}>{editing ? 'Save' : 'Add user'}</Button>
      </>}
    >
      <form id={formId} onSubmit={submit} noValidate className="grid gap-5 sm:grid-cols-2">
        <Field label="First name" required error={err('first_name')}>
          <Input autoComplete="off" value={form.first_name} onChange={set('first_name')} maxLength={100} />
        </Field>
        <Field label="Last name" error={err('last_name')}>
          <Input autoComplete="off" value={form.last_name} onChange={set('last_name')} maxLength={100} />
        </Field>
        <Field label="Email" required error={err('email')} className="sm:col-span-2"
          hint={editing ? undefined : 'Their sign-in name for the MobPilot app.'}>
          <Input type="email" autoComplete="off" spellCheck={false} value={form.email} onChange={set('email')} maxLength={254} />
        </Field>
        {emailChanged && (
          <Alert tone="warning" className="sm:col-span-2"
            title={self ? 'Changing your email signs you out everywhere' : `Changing the email signs ${user.first_name} out everywhere`}>
            {canSignIn
              ? `A new temporary password goes to the new address${self ? '. Sign in with it' : ''}.`
              : 'They sign in with the new email from then on.'}
          </Alert>
        )}
        <Field label="Phone" error={err('phone')}>
          <Input type="tel" autoComplete="off" value={form.phone} onChange={set('phone')} maxLength={32} />
        </Field>
        <Field label="Team" error={err('team')}>
          <Input autoComplete="off" value={form.team} onChange={set('team')} maxLength={80} />
        </Field>
        <Field label="Job title" error={err('job_title')} className="sm:col-span-2">
          <Input autoComplete="off" value={form.job_title} onChange={set('job_title')} maxLength={80} />
        </Field>
        {choosesOrganization && (
          <Field label="Organization" required error={orgError} hint="Everything they do in the app is visible to their organization.">
            <Select value={orgChoice} disabled={canSeeOrgs && !orgs.data} onChange={(e) => { setOrgChoice(e.target.value); setOrgError(undefined); }}>
              <option value="">{canSeeOrgs && !orgs.data ? 'Loading organizations…' : 'Choose'}</option>
              {orgs.data?.organizations.map((o) => <option key={o.uuid} value={o.uuid}>{o.name}</option>)}
              <option value={STAFF}>MobPilot staff (no organization)</option>
            </Select>
          </Field>
        )}
        {!editing && orgChoice && orgChoice !== STAFF && (
          <Field label="Role" hint="Owners and admins use the organization portal; members use the app.">
            <Select value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
              <option value="member">Member</option>
              <option value="admin">Admin</option>
              <option value="owner">Owner</option>
            </Select>
          </Field>
        )}
        {error && <ErrorNote error={error} className="sm:col-span-2" />}
      </form>
    </Dialog>
  );
}
