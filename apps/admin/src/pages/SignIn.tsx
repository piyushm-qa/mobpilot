import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, ErrorNote, Field, Input, PasswordInput, SplitLayout, first, rules, useValidation } from '@mobpilot/ui';
import { api, ApiError, errorMessage } from '../lib/http';
import { useSession, type CodeChallenge } from '../lib/session';
import { useTitle } from '../lib/router';

const HEADLINE = 'Manage who uses MobPilot';
const LEAD = 'Approve people who sign up, add people yourself, and publish new versions of the app for everyone.';

/** Admin sign-in: email and password, then the 6-digit code the server emails when it asks for one. */
export function SignIn({ notice }: { notice?: string }) {
  const [challenge, setChallenge] = useState<(CodeChallenge & { email: string }) | null>(null);
  return challenge
    ? <EnterCode challenge={challenge} onRestart={() => setChallenge(null)} />
    : <Credentials notice={notice} onCode={setChallenge} />;
}

function Credentials({ notice, onCode }: { notice?: string; onCode: (c: CodeChallenge & { email: string }) => void }) {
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
      const code = await signIn(email.trim(), password);
      if (code) onCode({ ...code, email: email.trim() });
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
    <SplitLayout headline={HEADLINE} lead={LEAD}>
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

const RESEND_WAIT_SEC = 60;

function EnterCode({ challenge, onRestart }: { challenge: CodeChallenge & { email: string }; onRestart: () => void }) {
  useTitle('Enter the code');
  const { verifyCode, resendCode } = useSession();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(RESEND_WAIT_SEC);
  const v = useValidation<'code'>({
    code: /^\d{6}$/.test(code) ? undefined : 'Enter the 6 digits from the email',
  });

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!v.check()) return;
    setBusy(true);
    try {
      await verifyCode(challenge.challenge, code);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CODE_EXPIRED') setExpired(true);
      setError(errorMessage(err));
      setCode('');
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(null);
    setSent(false);
    try {
      await resendCode(challenge.challenge);
      setSent(true);
      setCode('');
      setWait(RESEND_WAIT_SEC);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CODE_EXPIRED') setExpired(true);
      const retryAfter = err instanceof ApiError ? (err.data as { retry_after?: number } | null)?.retry_after : undefined;
      if (retryAfter) setWait(retryAfter);
      setError(errorMessage(err));
    }
  };

  return (
    <SplitLayout headline={HEADLINE} lead={LEAD}>
      <h2 className="text-h3 font-bold tracking-[-0.01em]">Enter the code</h2>
      <p className="mt-1 text-body-s text-fg-2">
        We emailed a 6-digit code to {challenge.email_hint || challenge.email}. It works for {Math.round(challenge.expires_in / 60)} minutes.
      </p>
      <form className="mt-8 space-y-5" onSubmit={submit} noValidate>
        {sent && !error && <Alert tone="success" title="A new code is on its way" />}
        <Field label="Code" required error={v.err('code')}>
          <Input
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            autoFocus
            disabled={expired}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        </Field>
        <ErrorNote error={error} />
        {expired
          ? <Button type="button" variant="primary" size="lg" className="w-full" onClick={onRestart}>Sign in again</Button>
          : <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>Sign in</Button>}
      </form>
      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
        {!expired && (
          <button
            type="button"
            onClick={() => void resend()}
            disabled={wait > 0}
            className="text-label font-semibold text-accent-text hover:underline disabled:cursor-default disabled:text-fg-3 disabled:no-underline"
          >
            {wait > 0 ? `Send a new code in ${wait} s` : 'Send a new code'}
          </button>
        )}
        <button type="button" onClick={onRestart} className="text-label font-semibold text-fg-2 hover:underline">Use another account</button>
      </div>
    </SplitLayout>
  );
}
