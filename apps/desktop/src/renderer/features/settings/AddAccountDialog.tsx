import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, ExternalLink, Send } from 'lucide-react';
import { HARNESS_NAME, type AccountView, type AgentHarness, type SignInView, type SignInWay } from '@mobpilot/shared';
import { del, post } from '../../lib/api';
import { keys, useSignIn } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx } from '../../lib/format';
import { Button, Dialog, ErrorNote, Field, Input, Spinner, Tabs, toast } from '../../ui';
import { testAccount } from './accountStatus';

type Way = 'browser' | 'key';

const openPage = (url: string): void => { void window.mobpilot?.openExternal(url); };

/** Each program's words in the dialog. */
const TEXT: Record<AgentHarness, { browser: string; key: string; keyLabel: string; keyHint: string; keyPlaceholder: string }> = {
  codex: {
    browser: 'ChatGPT', key: 'API key', keyLabel: 'OpenAI API key', keyPlaceholder: 'sk-…',
    keyHint: 'Codex keeps the key in Windows Credential Manager. MobPilot shows only its last 4 characters.',
  },
  claude: {
    browser: 'Claude', key: 'Key or token', keyLabel: 'Anthropic API key, or Claude Code token', keyPlaceholder: 'sk-ant-…',
    keyHint: 'An API key from the Anthropic Console, or a token made with claude setup-token (it can be made on another computer and pasted here). MobPilot keeps it encrypted with Windows and shows only its last 4 characters.',
  },
};

/**
 * Settings → Agent → Add account: a sign-in in the browser (ChatGPT with a one-time code shown here, or a link; a
 * Claude plan or an Anthropic Console account, whose page may show a code to paste here), or a key. With `again`,
 * that account signs in again in the browser.
 */
export function AddAccountDialog({ harness, open, onClose, again }: { harness: AgentHarness; open: boolean; onClose: () => void; again?: AccountView }) {
  const [way, setWay] = useState<Way>('browser');
  const [name, setName] = useState('');
  /** The sign-in under way: what starting it gave, then what following it gives. */
  const [started, setStarted] = useState<SignInView>();
  const follow = useSignIn(started?.id ?? null, started && isOpen(started) ? 1500 : undefined);
  const followed = follow.data?.id === started?.id ? follow.data : undefined;
  // The server no longer knows it (it ended long ago, or MobPilot restarted): it is over.
  const lost = started && isOpen(started) && (follow.error as { status?: number } | undefined)?.status === 404;
  const signIn = lost ? { ...started, status: 'failed' as const, error: follow.error!.message } : followed ?? started;
  const latest = useRef(signIn);
  latest.current = signIn;

  // A fresh dialog each time it opens.
  useEffect(() => {
    if (!open) return;
    setWay('browser');
    setName('');
    setStarted(undefined);
  }, [open]);

  // Signed in: the account is on the list, and is tested at once (its limits show, and what it found is said).
  useEffect(() => {
    if (signIn?.status !== 'done') return;
    invalidate(keys.agentAccounts);
    invalidate(keys.agentModels);
    const added = again ? `${again.name} is signed in again` : `${HARNESS_NAME[harness]} account added`;
    if (signIn.accountId) void testAccount(signIn.accountId, { added });
    else toast('success', added);
    onClose();
  }, [signIn?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  // The same function on every render: Dialog focuses its first field again whenever onClose changes, and this
  // dialog renders again on every check of the sign-in, which pulled the caret back into the first field.
  const close = useCallback((): void => {
    const s = latest.current;
    // Closing gives up a sign-in still under way.
    if (s && isOpen(s)) void del(`/agents/accounts/sign-in/${s.id}`).catch(() => undefined);
    closeNow.current();
  }, []);

  const title = again ? `Sign in to ${again.name} again` : `Add a ${HARNESS_NAME[harness]} account`;
  return (
    <Dialog open={open} onClose={close} title={title} width={600}
      description={again ? undefined : 'Agents use the accounts in the order of the list. When one reaches its limit, they carry on with the next.'}
      footer={<Button variant="outline" onClick={close}>{signIn && isOpen(signIn) ? 'Cancel' : 'Close'}</Button>}>
      <div className="space-y-5">
        {!again && !started && (
          <Tabs value={way} onChange={setWay} variant="segmented"
            items={[{ value: 'browser', label: TEXT[harness].browser }, { value: 'key', label: TEXT[harness].key }]} />
        )}
        {way === 'key' && !again
          ? <KeyForm harness={harness} onAdded={onClose} />
          : harness === 'codex'
            ? <ChatGptSignIn again={again} name={name} setName={setName} signIn={signIn} onStart={setStarted} />
            : <ClaudeSignIn again={again} name={name} setName={setName} signIn={signIn} onStart={setStarted} />}
        <p className="text-caption text-fg-3">
          Add only accounts that are yours to use. OpenAI&rsquo;s and Anthropic&rsquo;s terms don&rsquo;t allow sharing a sign-in with other people,
          and OpenAI&rsquo;s don&rsquo;t allow getting around its usage limits. Each sign-in stays on this PC.
        </p>
      </div>
    </Dialog>
  );
}

const isOpen = (s: SignInView): boolean => s.status === 'starting' || s.status === 'waiting';

/** What is sent to the other device, so the sign-in can happen there. Only the page and, for ChatGPT, its one-time code. */
export function shareMessage(signIn: Pick<SignInView, 'harness' | 'url' | 'code'>): string {
  if (signIn.harness === 'codex') {
    return `To add this ChatGPT account to MobPilot, open ${signIn.url ?? ''} in a browser, sign in to ChatGPT, and enter this code: ${signIn.code ?? ''}\nThe code lasts 15 minutes.`;
  }
  return `To add this Claude account to MobPilot, open this link in a browser and sign in to Claude. The page then shows a code: send it back so it can be pasted into MobPilot.\n${signIn.url ?? ''}`;
}

/** A button that copies text, and says so for a moment. */
function CopyButton({ text, label, variant = 'ghost', icon }: { text: string; label: string; variant?: 'ghost' | 'outline' | 'primary'; icon?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) { toast.error(e, 'Not copied'); }
  };
  return (
    <Button size="sm" variant={variant} icon={copied ? <Check size={13} /> : icon ?? <Copy size={13} />} onClick={() => void copy()}>
      {copied ? 'Copied' : label}
    </Button>
  );
}

interface SignInProps {
  again?: AccountView;
  name: string;
  setName: (v: string) => void;
  signIn?: SignInView;
  onStart: (s: SignInView) => void;
}

/** Starts a sign-in; the server gives up one already under way for the program. */
function useStart(harness: AgentHarness, { again, name, onStart }: SignInProps): { start: (way: SignInWay) => Promise<SignInView | undefined>; starting: boolean; error: unknown } {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<unknown>();
  const start = async (way: SignInWay): Promise<SignInView | undefined> => {
    setStarting(true);
    setError(undefined);
    try {
      const s = await post<SignInView>('/agents/accounts/sign-in', {
        harness, way, ...(again ? { accountId: again.id } : name.trim() ? { name: name.trim() } : {}),
      });
      onStart(s);
      return s;
    } catch (e) {
      setError(e);
      return undefined;
    } finally {
      setStarting(false);
    }
  };
  return { start, starting, error };
}

function NameField({ again, name, setName, placeholder }: Pick<SignInProps, 'again' | 'name' | 'setName'> & { placeholder: string }) {
  if (again) return null;
  return (
    <Field label="Name" hint="How the account shows in the list. Without one, it is named after its plan.">
      <Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={placeholder} />
    </Field>
  );
}

function Waiting({ children = 'Waiting for you to sign in…' }: { children?: string }) {
  return <p role="status" className="flex items-center gap-2 text-label text-fg-2"><Spinner size={14} />{children}</p>;
}

/** A sign-in that ended without an account: why, and a way to start again. */
function Ended({ signIn, onAgain }: { signIn: SignInView; onAgain: () => void }) {
  return (
    <div className="space-y-3">
      {signIn.status === 'failed'
        ? <ErrorNote error={new Error(signIn.error ?? 'The sign-in did not finish.')} />
        : <p className="text-label text-fg-2">The sign-in was canceled.</p>}
      <Button variant="primary" onClick={onAgain}>Start again</Button>
    </div>
  );
}

/** ChatGPT for Codex: a one-time code shown here, entered on ChatGPT's page; or a sign-in link. */
function ChatGptSignIn(props: SignInProps) {
  const { signIn } = props;
  const { start, starting, error } = useStart('codex', props);
  const link = async (): Promise<void> => {
    const s = await start('link');
    if (s?.url) openPage(s.url);
  };

  if (!signIn) {
    return (
      <div className="space-y-4">
        <NameField {...props} placeholder="Work" />
        <p className="text-body-s text-fg-2">
          MobPilot shows a one-time code. You enter it on ChatGPT&rsquo;s sign-in page, in any browser: on this PC, or on
          another computer or phone, where you can send the code.
        </p>
        {error !== undefined && <ErrorNote error={error} />}
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" loading={starting} onClick={() => void start('code')}>Get a sign-in code</Button>
          <Button variant="ghost" disabled={starting} onClick={() => void link()}>Use a sign-in link instead</Button>
        </div>
      </div>
    );
  }
  if (!isOpen(signIn)) return <Ended signIn={signIn} onAgain={() => void (signIn.way === 'link' ? link() : start('code'))} />;
  if (signIn.way === 'link') {
    return (
      <div className="space-y-4">
        <p className="text-body-s text-fg-2">Sign in on ChatGPT&rsquo;s page in your browser. It comes back to MobPilot when you are done.</p>
        {signIn.url && <Button icon={<ExternalLink size={14} />} onClick={() => openPage(signIn.url!)}>Open the page again</Button>}
        <Waiting />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <ol className="space-y-3 text-body-s">
        <li className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="min-w-0 flex-1">1. Open the sign-in page</span>
          {signIn.url && <Button size="sm" icon={<ExternalLink size={13} />} onClick={() => openPage(signIn.url!)}>Open sign-in page</Button>}
        </li>
        <li>2. Sign in to ChatGPT</li>
        <li className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="min-w-0 flex-1">3. Enter this code</span>
          <output aria-label="Sign-in code" className="font-mono text-h4 font-semibold text-fg">{signIn.code}</output>
          {signIn.code && <CopyButton text={signIn.code} label="Copy code" />}
        </li>
      </ol>
      {signIn.url && signIn.code && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3">
          <p className="min-w-0 flex-1 text-body-s text-fg-2">Signing in on another computer or phone? Send it the page and the code.</p>
          <CopyButton text={shareMessage(signIn)} label="Copy message to send" variant="outline" icon={<Send size={13} />} />
        </div>
      )}
      <Waiting />
      <p className="text-caption text-fg-3">
        ChatGPT may ask you to turn on code sign-in in its security settings first. In a company workspace, an admin does that.
        The code lasts 15 minutes.
      </p>
      <Button variant="ghost" size="sm" disabled={starting} onClick={() => void link()}>Use a sign-in link instead</Button>
    </div>
  );
}

/** Claude Code: a Claude plan or an Anthropic Console account, in the browser; its page may show a code to paste here. */
function ClaudeSignIn(props: SignInProps) {
  const { signIn, again } = props;
  const [kind, setKind] = useState<'claudeai' | 'console'>(again?.method === 'console' ? 'console' : 'claudeai');
  const kindLabel = useId();
  const { start, starting, error } = useStart('claude', props);
  /** The sign-in happens on another device: its page is sent there, and the code it shows comes back. */
  const [elsewhere, setElsewhere] = useState(false);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<unknown>();
  const send = async (): Promise<void> => {
    if (!signIn || !code.trim()) return;
    setSending(true);
    setSendError(undefined);
    try { await post(`/agents/accounts/sign-in/${signIn.id}/code`, { code: code.trim() }); } catch (e) { setSendError(e); } finally { setSending(false); }
  };

  if (!signIn) {
    return (
      <div className="space-y-4">
        <NameField {...props} placeholder="Personal" />
        {!again && (
          // Not a Field: its <label> would pass a click on the word "Account" to the first choice.
          <div role="group" aria-labelledby={kindLabel}>
            <span id={kindLabel} className="mb-1.5 block text-label font-semibold text-fg">Account</span>
            <Tabs value={kind} onChange={setKind} variant="segmented"
              items={[{ value: 'claudeai', label: 'Claude plan' }, { value: 'console', label: 'Anthropic Console' }]} />
          </div>
        )}
        <p className="text-body-s text-fg-2">
          {kind === 'console'
            ? 'An Anthropic Console account: agents are billed to its organization by the API.'
            : 'A Claude Pro, Max, Team or Enterprise plan: agents use the plan’s usage limits.'}
          {' '}Claude Code opens its sign-in page in your browser.
        </p>
        {error !== undefined && <ErrorNote error={error} />}
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" loading={starting && !elsewhere} disabled={starting} onClick={() => { setElsewhere(false); void start(kind); }}>Sign in in the browser</Button>
          <Button variant="outline" icon={<Send size={14} />} loading={starting && elsewhere} disabled={starting}
            onClick={() => { setElsewhere(true); void start(kind); }}>Sign in on another device</Button>
        </div>
      </div>
    );
  }
  if (!isOpen(signIn)) return <Ended signIn={signIn} onAgain={() => { setCode(''); void start(signIn.way); }} />;
  return (
    <div className="space-y-4">
      {elsewhere ? (
        <div className="space-y-3">
          <p className="text-body-s text-fg-2">
            Send this link to the other computer or phone and sign in to Claude there. The page then shows a code: paste it below.
          </p>
          {signIn.url && (
            <div className="flex flex-wrap items-center gap-2">
              <CopyButton text={shareMessage(signIn)} label="Copy message to send" variant="primary" icon={<Send size={13} />} />
              <CopyButton text={signIn.url} label="Copy link" variant="outline" />
            </div>
          )}
          <p className="text-caption text-fg-3">Claude Code also opens the page on this PC. You can close it there.</p>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1 text-body-s text-fg-2">Claude&rsquo;s sign-in page opened in your browser. Sign in there.</p>
            {signIn.url && <Button size="sm" icon={<ExternalLink size={13} />} onClick={() => openPage(signIn.url!)}>Open the page again</Button>}
          </div>
          {signIn.url && (
            <Button size="sm" variant="ghost" icon={<Send size={13} />} onClick={() => setElsewhere(true)}>Sign in on another device instead</Button>
          )}
        </div>
      )}
      {signIn.takesCode && (
        <Field label="Code from the page"
          hint={elsewhere ? 'The code Claude’s page shows after the sign-in on the other device.' : 'Only if the page shows a code instead of coming back to MobPilot.'}
          error={sendError instanceof Error ? sendError.message : undefined}>
          <div className={cx('flex gap-2', sendError !== undefined && 'mp-invalid')}>
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste the code" className="min-w-0 flex-1 font-mono"
              autoComplete="off" spellCheck={false} onKeyDown={(e) => { if (e.key === 'Enter') void send(); }} />
            <Button variant="primary" disabled={!code.trim()} loading={sending} onClick={() => void send()}>Sign in</Button>
          </div>
        </Field>
      )}
      <Waiting />
    </div>
  );
}

/** An API key, or a Claude Code token: checked before it is added. */
function KeyForm({ harness, onAdded }: { harness: AgentHarness; onAdded: () => void }) {
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<unknown>();
  const t = TEXT[harness];
  const add = async (): Promise<void> => {
    setAdding(true);
    setError(undefined);
    try {
      const added = await post<AccountView>('/agents/accounts/key', { harness, key: key.trim(), ...(name.trim() ? { name: name.trim() } : {}) });
      invalidate(keys.agentAccounts);
      invalidate(keys.agentModels);
      // Tested at once, as a sign-in is.
      void testAccount(added.id, { added: `${added.name} added` });
      onAdded();
    } catch (e) {
      setError(e);
    } finally {
      setAdding(false);
    }
  };
  return (
    <div className="space-y-4">
      <Field label={t.keyLabel} required hint={t.keyHint} error={error instanceof Error ? error.message : undefined}>
        <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={t.keyPlaceholder} className="font-mono"
          autoComplete="off" spellCheck={false} onKeyDown={(e) => { if (e.key === 'Enter' && key.trim()) void add(); }} />
      </Field>
      <Field label="Name" hint="Without one, it is named after the key's last 4 characters.">
        <Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Team key" />
      </Field>
      <Button variant="primary" disabled={!key.trim()} loading={adding} onClick={() => void add()}>Add key</Button>
    </div>
  );
}
