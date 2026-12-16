import { useId, useState, type FormEvent } from 'react';
import { Alert, Button, Dialog, ErrorNote, Field, Input, first, rules, useValidation } from '@mobpilot/ui';
import { api, ApiError, errorMessage } from '../lib/http';
import { useMe } from '../lib/session';
import type { AdminUser } from '../lib/types';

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
 * Add a person, or edit one's details. Only the first name and the email are required. The panel
 * never shows a password: adding someone emails them a temporary one.
 */
export function UserDialog({ user, onClose, onSaved }: {
  user?: AdminUser;
  onClose: () => void;
  onSaved: (user: AdminUser, added: boolean) => void;
}) {
  const me = useMe();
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
    if (!v.check()) return;
    const values = Object.fromEntries(FIELDS.map((k) => [k, form[k].trim()])) as Form;
    const body = editing
      ? Object.fromEntries(FIELDS.filter((k) => values[k] !== (fromUser(user)[k] ?? '').trim()).map((k) => [k, values[k]]))
      : values;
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
      description={editing ? undefined : 'They get an email with a temporary password and a link to download MobPilot. They choose their own password when they first sign in.'}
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
        {error && <ErrorNote error={error} className="sm:col-span-2" />}
      </form>
    </Dialog>
  );
}
