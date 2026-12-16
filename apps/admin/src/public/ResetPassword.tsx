import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, ErrorNote, Field, PASSWORD_HINT, PasswordInput, SplitLayout, first, newPasswordProblem, rules, useValidation } from '@mobpilot/ui';
import { api, ApiError, errorMessage } from '../lib/http';

/**
 * Reads the token after "#token=" once and removes it from the address bar, so it is not kept in
 * the history or shown on screen. A fragment is never sent to the server or in a Referer.
 */
const takeToken = (): string | null => {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const token = params.get('token');
  if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  return token && /^[A-Za-z0-9_-]{20,200}$/.test(token) ? token : null;
};

/** Choose a new password from the link in a reset email. Opens on any PC in the office. */
export function ResetPassword() {
  const [token] = useState(takeToken);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const v = useValidation<'password' | 'repeat'>({
    password: newPasswordProblem(password),
    repeat: first(rules.required(repeat, 'Repeat the new password'), repeat !== password ? 'The two passwords are not the same' : undefined),
  });

  useEffect(() => {
    document.title = 'Choose a new password · MobPilot';
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!v.check() || !token) return;
    setBusy(true);
    try {
      await api('/api/auth/reset-password', { method: 'POST', body: { token, password }, noRetry: true });
      setDone(true);
    } catch (caught) {
      const fields = caught instanceof ApiError ? caught.fields : {};
      setError(fields.password ?? errorMessage(caught));
    }
    setBusy(false);
  };

  return (
    <SplitLayout headline="Your MobPilot account" lead="Choose a new password, then sign in to MobPilot with your email and the new password.">
      <h2 className="text-h3 font-bold tracking-[-0.01em]">Choose a new password</h2>
      {!token ? (
        <Alert tone="warning" className="mt-6" title="This link is not complete">
          Open the link from the email again. If it still does not work, choose Forgot password on the MobPilot sign-in screen to get a new one.
        </Alert>
      ) : done ? (
        <Alert tone="success" className="mt-6" title="Your password is changed">
          Sign in to MobPilot with your email and the new password. You are signed out everywhere else.
        </Alert>
      ) : (
        <>
          <p className="mt-1 text-body-s text-fg-2">The link works once, for 60 minutes after it was sent</p>
          <form className="mt-8 space-y-5" onSubmit={submit} noValidate>
            <Field label="New password" required error={v.err('password')} hint={PASSWORD_HINT}>
              <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Field label="Repeat the new password" required error={v.err('repeat')}>
              <PasswordInput autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
            </Field>
            <ErrorNote error={error} />
            <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>Save new password</Button>
          </form>
        </>
      )}
    </SplitLayout>
  );
}
