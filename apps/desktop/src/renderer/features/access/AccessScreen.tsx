import { useState, type FormEvent, type ReactNode } from 'react';
import { LOCK_MESSAGE, SIGNED_OUT_MESSAGE, type AccessAccount, type SignedOutReason } from '@mobpilot/shared';
import { Lock, LogOut, Mail, RefreshCw, ShieldOff } from 'lucide-react';
import type { AccessView, FormResult, UpdateView } from '../../../preload';
import { UpdateNotice } from '../updates/Updates';
import { BrandLoader } from '../../brand/Loader';
import { Alert, Button, Dialog, ErrorNote, Field, Input, PASSWORD_HINT, PasswordInput, SplitHeading, SplitLayout, first, newPasswordProblem, rules, useValidation } from '../../ui';

const bridge = () => window.mobpilot.access;

/**
 * Everything before MobPilot opens: signing in, choosing a password, and the locked screen. The server
 * address is built into each installer and can't be changed here.
 */
export function AccessScreen({ view, updates = null }: { view: AccessView; updates?: UpdateView | null }) {
  const s = view.state;
  if (s.kind === 'starting' || s.kind === 'open' || s.kind === 'signed_in') {
    return <div className="flex h-full items-center justify-center"><BrandLoader size={88} label="Starting MobPilot…" /></div>;
  }
  if (s.kind === 'choose_password') return <ChoosePassword account={s.account} />;
  if (s.kind === 'locked') return <Locked view={view} account={s.account} message={LOCK_MESSAGE[s.reason]} updates={updates} />;
  if (!view.server) return <NoServer />;
  return <SignIn reason={s.reason} memoryOnly={view.memoryOnly} updates={updates} />;
}

/**
 * An admin's action that signed the person out (Admin → Users: Turn access off, Disable, Delete). The app
 * finds out at its next check, within a minute, and says so in a popup the person has to close.
 */
export const ENDED_BY_ADMIN: Partial<Record<SignedOutReason, { title: string; body: string }>> = {
  access_off: {
    title: 'Your access to MobPilot was turned off',
    body: 'Your admin turned off your access to the MobPilot app, so MobPilot signed you out on this computer. Your projects and work here are saved. Ask your admin to turn your access on again, then sign in.',
  },
  suspended: {
    title: 'Your MobPilot account was disabled',
    body: 'Your admin disabled your account, so MobPilot signed you out on this computer. Your projects and work here are saved. Ask your admin to enable your account again, then sign in.',
  },
  deleted: {
    title: 'Your MobPilot account was removed',
    body: 'This account is no longer active, so MobPilot signed you out on this computer. Your projects and work here are saved. Ask your admin if you still need MobPilot.',
  },
};

/** Shows a form's answer: the field's own error, else a note under the form. */
function useAnswer<F extends string>() {
  const [answer, setAnswer] = useState<Extract<FormResult, { ok: false }> | null>(null);
  return {
    answer,
    setAnswer,
    fieldError: (f: F) => (answer?.field === f ? answer.message : undefined),
    note: answer && !answer.field ? answer.message : null,
  };
}

// ─── Sign in ──────────────────────────────────────────────────────────────────

function SignIn({ reason, memoryOnly, updates }: { reason?: SignedOutReason; memoryOnly: boolean; updates: UpdateView | null }) {
  const notice = reason ? SIGNED_OUT_MESSAGE[reason] : undefined;
  // Shown once, when this screen appears because an admin ended the session; the note under it stays.
  const [popup, setPopup] = useState(() => (reason ? ENDED_BY_ADMIN[reason] ?? null : null));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetSent, setResetSent] = useState<string | null>(null);
  const { setAnswer, fieldError, note } = useAnswer<'email' | 'password'>();
  const v = useValidation<'email' | 'password'>({
    email: first(rules.required(email, 'Email'), rules.email(email)),
    password: rules.required(password, 'Password'),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setAnswer(null);
    if (!v.check()) return;
    setBusy(true);
    const r = await bridge().signIn(email.trim(), password);
    // Signed in: the main process tells the app, which opens. Only a refusal is shown here.
    if (!r.ok) { setAnswer(r); setBusy(false); }
  };

  /** Emails a link to choose a new password; the answer never says whether the account exists. */
  const forgot = async () => {
    setAnswer(null);
    if (rules.email(email)) { setAnswer({ ok: false, message: 'Enter your email above, then choose "Forgot your password?" again.' }); return; }
    const r = await bridge().forgotPassword(email.trim());
    if (r.ok) setResetSent(email.trim());
    else setAnswer(r);
  };

  return (
    <SplitLayout
      headline="Your whole QA team."
      accent="One workspace."
      lead="Sign in with the email from your invite. Your admin decides who can use the app."
    >
      <SplitHeading title="Sign in">First time? Use the temporary password from your invite.</SplitHeading>
      <form className="mt-6 space-y-4" onSubmit={submit} noValidate>
        {notice && <Alert tone="warning" title={notice} />}
        {memoryOnly &&<Alert tone="info" title="You'll sign in each time you open MobPilot">This computer has no keyring, so MobPilot doesn't keep your sign-in after it closes.</Alert>}
        <ErrorNote error={note} />
        <Field label="Email" required error={v.err('email') ?? fieldError('email')}>
          <Input type="email" autoComplete="username" icon={<Mail />} placeholder="Enter your email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" required error={v.err('password') ?? fieldError('password')}>
          <PasswordInput autoComplete="current-password" icon={<Lock />} placeholder="Enter your password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {!resetSent && (
          <p className="-mt-2 text-right">
            <button type="button" onClick={() => void forgot()} className="text-body-s font-medium text-accent-text underline underline-offset-2 hover:text-accent-hover">Forgot your password?</button>
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>Sign in</Button>
      </form>
      {resetSent && <Alert tone="success" className="mt-6" title="Check your email">If {resetSent} has an account, a link to choose a new password is on its way. It works for 60 minutes.</Alert>}
      <UpdateNotice view={updates} />
      {popup && (
        <Dialog open onClose={() => setPopup(null)} title={popup.title} icon={<ShieldOff size={20} />} width={520}
          footer={<Button variant="primary" onClick={() => setPopup(null)}>OK</Button>}>
          <p className="text-body text-fg-2">{popup.body}</p>
        </Dialog>
      )}
    </SplitLayout>
  );
}

/** Only a build made without a server address (development): installers always have one built in. */
function NoServer() {
  return (
    <SplitLayout headline="MobPilot can't sign in." accent="No server is set." lead="This copy of MobPilot was built without the MobPilot server's address.">
      <SplitHeading title="Install MobPilot again">Download the installer from the MobPilot download page your admin sent you, then install it over this copy. Your projects stay.</SplitHeading>
    </SplitLayout>
  );
}

// ─── Choose your own password ─────────────────────────────────────────────────

type PasswordFields = 'current' | 'next' | 'repeat';

/** Change password: the temporary one at first sign-in, or your own (Settings → Your account). */
export function PasswordForm({ email, temporary, submitLabel, onDone, footer }: { email: string; temporary?: boolean; submitLabel: string; onDone?: () => void; footer?: ReactNode }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const { setAnswer, fieldError, note } = useAnswer<PasswordFields>();
  const v = useValidation<PasswordFields>({
    current: rules.required(current, temporary ? 'Temporary password' : 'Current password'),
    next: newPasswordProblem(next, current),
    repeat: first(rules.required(repeat, 'Repeat the new password'), repeat !== next ? 'The two passwords are not the same' : undefined),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setAnswer(null);
    if (!v.check()) return;
    setBusy(true);
    const r = await bridge().changePassword(current, next);
    setBusy(false);
    if (!r.ok) { setAnswer(r); return; }
    setCurrent(''); setNext(''); setRepeat('');
    v.reset();
    onDone?.();
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {/* Hidden, for password managers: which account the new password belongs to. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <Field label={temporary ? 'Temporary password' : 'Current password'} required error={v.err('current') ?? fieldError('current')}>
        <PasswordInput autoComplete="current-password" value={current} onChange={(e) => { setCurrent(e.target.value); setAnswer(null); }} />
      </Field>
      <Field label="New password" required error={v.err('next') ?? fieldError('next')} hint={PASSWORD_HINT}>
        <PasswordInput autoComplete="new-password" value={next} onChange={(e) => { setNext(e.target.value); setAnswer(null); }} />
      </Field>
      <Field label="Repeat the new password" required error={v.err('repeat')}>
        <PasswordInput autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      </Field>
      <ErrorNote error={note} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" size="lg" className={temporary ? 'w-full' : undefined} loading={busy}>{submitLabel}</Button>
        {footer}
      </div>
    </form>
  );
}

function ChoosePassword({ account }: { account: AccessAccount }) {
  return (
    <SplitLayout headline="One last step." accent="Your own password." lead="The password in your invite works only until you choose your own. Yours signs you in to MobPilot on any computer.">
      <SplitHeading title="Choose your own password">Signed in as <b className="font-semibold break-all text-fg">{account.email}</b></SplitHeading>
      <div className="mt-6"><PasswordForm email={account.email} temporary submitLabel="Save and open MobPilot" /></div>
      <button type="button" onClick={() => void bridge().signOut()} className="mt-6 inline-flex items-center gap-1.5 text-label font-semibold text-fg-2 hover:text-fg">
        <LogOut size={15} />Sign out
      </button>
    </SplitLayout>
  );
}

// ─── Locked ───────────────────────────────────────────────────────────────────

function Locked({ view, account, message, updates }: { view: AccessView; account: AccessAccount; message: string; updates: UpdateView | null }) {
  const [busy, setBusy] = useState(false);
  const [still, setStill] = useState(false);
  const retry = async () => {
    setBusy(true);
    setStill(false);
    const next = await bridge().check();
    setBusy(false);
    // Unlocked: the main process opens the app. Still locked: say so, so the button visibly did something.
    if (next?.state.kind === 'locked') setStill(true);
  };
  return (
    <SplitLayout headline="MobPilot is locked." accent="Your work is saved." lead={message}>
      <SplitHeading title="Connect to carry on">Signed in as <b className="font-semibold break-all text-fg">{account.email}</b></SplitHeading>
      {still && <Alert tone="warning" className="mt-6" title={`Still can't reach the MobPilot server at ${view.server}`}>Check that this computer is connected to the internet, then try again.</Alert>}
      <div className="mt-8 flex flex-wrap gap-3">
        <Button variant="primary" size="lg" icon={<RefreshCw size={16} />} loading={busy} onClick={() => void retry()}>Try again</Button>
        <Button variant="outline" size="lg" icon={<LogOut size={16} />} onClick={() => void bridge().signOut()}>Sign out</Button>
      </div>
      <UpdateNotice view={updates} />
    </SplitLayout>
  );
}
