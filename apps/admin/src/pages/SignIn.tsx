import { useState, type FormEvent } from 'react';
import { Alert, Button, ErrorNote, Field, Input, PasswordInput, SplitLayout, first, rules, useValidation } from '@mobpilot/ui';
import { api, ApiError, errorMessage } from '../lib/http';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/router';

/** Admin sign-in. Opens only on the server PC (http://localhost:8790/admin). */
export function SignIn({ notice }: { notice?: string }) {
  useTitle('Sign in');
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState<string | null>(null);
  const v = useValidation<'email' | 'password'>({
    email: first(rules.required(email, 'Email'), rules.email(email)),
    password: rules.required(password, 'Password'),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!v.check()) return;
    setBusy(true);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'ADMIN_ACCESS_REQUIRED'
        ? 'This account has no admin access. People who use MobPilot sign in in the app, not here.'
        : errorMessage(err));
      setBusy(false);
    }
  };

  /** Emails a reset link (the same as the app's "Forgot password"); the answer never says whether the account exists. */
  const forgot = async () => {
    setError(null);
    if (rules.email(email)) {
      setError('Enter your email above, then choose "Forgot password" again.');
      return;
    }
    try {
      await api('/api/auth/forgot-password', { method: 'POST', body: { email: email.trim() }, noRetry: true });
      setResetSent(email.trim());
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <SplitLayout
      headline="Manage who uses MobPilot"
      lead="Add people, send their sign-in details, and publish new versions of the app for everyone in the office."
    >
      <h2 className="text-h3 font-bold tracking-[-0.01em]">Sign in</h2>
      <p className="mt-1 text-body-s text-fg-2">With your admin email and password</p>
      <form className="mt-8 space-y-5" onSubmit={submit} noValidate>
        {notice && !error && <Alert tone="info" title={notice} />}
        <Field label="Email" required error={v.err('email')}>
          <Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" required error={v.err('password')}>
          <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <ErrorNote error={error} />
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>Sign in</Button>
      </form>
      {resetSent
        ? <Alert tone="success" className="mt-6" title="Check your email">If {resetSent} has an account, a link to choose a new password is on its way. It works for 60 minutes.</Alert>
        : <button type="button" onClick={() => void forgot()} className="mt-6 text-label font-semibold text-accent-text hover:underline">Forgot password</button>}
    </SplitLayout>
  );
}
