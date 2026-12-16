import { useState, type FormEvent, type ReactNode } from 'react';
import { Button, ErrorNote, Field, PASSWORD_HINT, PageHeader, PasswordInput, SplitLayout, first, newPasswordProblem, rules, toast, useValidation } from '@mobpilot/ui';
import { LogOut } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/http';
import { useMe, useSession } from '../lib/session';
import { useTitle } from '../lib/router';

type Fields = 'current' | 'next' | 'repeat';

/** Change your own password. The server signs out your other sessions; this one stays. */
function PasswordForm({ temporary, onDone }: { temporary?: boolean; onDone: () => Promise<void> | void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverFields, setServerFields] = useState<Partial<Record<Fields, string>>>({});
  const email = useMe().user.email;
  const v = useValidation<Fields>({
    current: rules.required(current, temporary ? 'Temporary password' : 'Current password'),
    next: newPasswordProblem(next, current),
    repeat: first(rules.required(repeat, 'Repeat the new password'), repeat !== next ? 'The two passwords are not the same' : undefined),
  });
  const err = (k: Fields) => v.err(k) ?? serverFields[k];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setServerFields({});
    if (!v.check()) return;
    setBusy(true);
    try {
      await api('/api/admin/me/password', { method: 'POST', body: { current_password: current, new_password: next } });
      setCurrent('');
      setNext('');
      setRepeat('');
      v.reset();
      await onDone();
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'INVALID_CURRENT_PASSWORD') {
        setServerFields({ current: caught.message });
      } else if (caught instanceof ApiError && Object.keys(caught.fields).length) {
        const f = caught.fields;
        const nextMessage = f.new_password ?? f.password;
        if (nextMessage || f.current_password) setServerFields({ next: nextMessage, current: f.current_password });
        else setError(caught.message);
      } else {
        setError(errorMessage(caught));
      }
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {/* Hidden, for password managers: it tells them which account the new password belongs to. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <Field label={temporary ? 'Temporary password' : 'Current password'} required error={err('current')}>
        <PasswordInput autoComplete="current-password" value={current} onChange={(e) => { setCurrent(e.target.value); setServerFields((s) => ({ ...s, current: undefined })); }} />
      </Field>
      <Field label="New password" required error={err('next')} hint={PASSWORD_HINT}>
        <PasswordInput autoComplete="new-password" value={next} onChange={(e) => { setNext(e.target.value); setServerFields((s) => ({ ...s, next: undefined })); }} />
      </Field>
      <Field label="Repeat the new password" required error={err('repeat')}>
        <PasswordInput autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      </Field>
      <ErrorNote error={error} />
      <Button type="submit" variant="primary" size="lg" className={temporary ? 'w-full' : undefined} loading={busy}>
        {temporary ? 'Save and continue' : 'Change password'}
      </Button>
    </form>
  );
}

/** My account: who you are on the left, change password on the right. */
export function Account() {
  useTitle('My account');
  const me = useMe();
  const { reload } = useSession();
  const u = me.user;
  const roles = u.roles.filter((r) => r !== 'user' || u.roles.length === 1).map((r) => (r === 'super_admin' ? 'Super admin' : r === 'admin' ? 'Admin' : r.replace(/_/g, ' ')));
  return (
    <>
      <PageHeader title="My account" />
      <div className="grid lg:flex-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <aside aria-label="Your details" className="border-b border-line bg-surface-2 px-8 py-6 lg:border-r lg:border-b-0">
          <dl className="space-y-4">
            <Row term="Name">{u.name}</Row>
            <Row term="Email"><span className="break-all">{u.email}</span></Row>
            <Row term="Role">{roles.join(', ') || 'None'}</Row>
            {u.job_title && <Row term="Job title">{u.job_title}</Row>}
            {u.team && <Row term="Team">{u.team}</Row>}
            {u.phone && <Row term="Phone">{u.phone}</Row>}
          </dl>
          <p className="mt-6 text-caption text-fg-3">To change your name or email, use Edit details on your row in Users</p>
        </aside>
        <section aria-labelledby="change-password" className="px-8 py-6">
          <div className="max-w-md">
            <h2 id="change-password" className="text-title font-bold">Change password</h2>
            <p className="mt-1 mb-6 text-body-s text-fg-2">
              Your other sessions end, including the MobPilot app if you use it. You stay signed in here.
            </p>
            <PasswordForm onDone={async () => {
              toast('success', 'Your password is changed');
              await reload();
            }} />
          </div>
        </section>
      </div>
    </>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-caption text-fg-3">{term}</dt>
      <dd className="mt-0.5 text-body-s font-semibold break-words">{children}</dd>
    </div>
  );
}

/** First sign-in with a temporary password: choose your own before the panel opens. */
export function ChoosePassword() {
  useTitle('Choose your password');
  const { reload, signOut } = useSession();
  return (
    <SplitLayout
      headline="Manage who uses MobPilot"
      lead="Add people, send their sign-in details, and publish new versions of the app for everyone in the office."
    >
      <h2 className="text-h3 font-bold tracking-[-0.01em]">Choose your own password</h2>
      <p className="mt-1 mb-8 text-body-s text-fg-2">You signed in with a temporary password. Choose your own to open the admin panel.</p>
      <PasswordForm temporary onDone={reload} />
      <Button variant="ghost" className="mt-6 -ml-4" icon={<LogOut size={16} />} onClick={() => void signOut()}>Sign out</Button>
    </SplitLayout>
  );
}
