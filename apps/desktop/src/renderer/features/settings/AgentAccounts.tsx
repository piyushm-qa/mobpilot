import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, LogIn, MoreHorizontal, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  ACCOUNT_STRATEGIES, ACCOUNT_STRATEGY_TEXT, DEFAULT_ACCOUNT_STRATEGY, HARNESS_NAME, resetTime,
  type AccountStrategy, type AccountUsage, type AccountView, type AgentAccountsView, type AgentHarness,
} from '@mobpilot/shared';
import { del, patch, post, put } from '../../lib/api';
import { isOlderApi, keys, useAgentAccounts } from '../../lib/data';
import { invalidate, setQueryData } from '../../lib/query';
import { cx } from '../../lib/format';
import { Button, ErrorNote, IconButton, Input, ProgressBar, StatusDot, Tabs, confirmDialog, toast } from '../../ui';
import { AddAccountDialog } from './AddAccountDialog';
import { accountStatus, testAccount } from './accountStatus';

/** As many accounts as the server takes per program. */
const MAX_ACCOUNTS = 10;

/**
 * How often the list is read while shown: running agents and their use change by the minute. Reading it starts no
 * program (the server keeps what the programs said for 5 minutes), so it is light on a small PC.
 */
const LIVE_MS = 5_000;

export { accountStatus } from './accountStatus';

/** What Remove does to the account, for its confirmation. */
function removeText(a: AccountView): { title: string; body: string } {
  const program = HARNESS_NAME[a.harness];
  if (a.kind === 'pc') {
    return {
      title: "Take this PC's sign-in off the list?",
      body: `Agents stop using it. This PC stays signed in to ${program}, and you can put it back with "Use this PC's sign-in".`,
    };
  }
  const what = a.kind === 'key'
    ? (a.harness === 'codex' ? 'Codex deletes the key from this PC.' : 'MobPilot deletes the key.')
    : `MobPilot signs it out of ${program} and deletes its sign-in.`;
  return { title: `Remove ${a.name}?`, body: `${what} Its conversations stay, and carry on with another account.` };
}

/** Saves what the server answered: the list as it is now. */
const show = (view: AgentAccountsView): void => {
  setQueryData<AgentAccountsView>(keys.agentAccounts, () => view);
  // Whether a program can run agents depends on its accounts.
  invalidate(keys.agentModels);
};

/**
 * One program's accounts in Settings → Agent, in the user's fallback order: agents use the first account that is
 * signed in and not at its limit, and carry on with the next when it reaches its limit.
 */
export function AgentAccounts({ harness }: { harness: AgentHarness }) {
  // Live while shown: limits, use and running agents change by themselves.
  const accounts = useAgentAccounts(LIVE_MS);
  const [adding, setAdding] = useState(false);
  const [again, setAgain] = useState<AccountView>();
  const program = HARNESS_NAME[harness];
  if (isOlderApi(accounts.error)) {
    return <p className="border-t border-line pt-3 text-caption text-fg-3">Restart MobPilot to add {program} accounts: after a restart, agents can carry on with another account when one reaches its limit.</p>;
  }
  const list = accounts.data?.[harness];
  const full = (list?.length ?? 0) >= MAX_ACCOUNTS;
  const usePc = async (): Promise<void> => {
    try { show(await post<AgentAccountsView>('/agents/accounts/pc', { harness })); } catch (e) { toast.error(e, "This PC's sign-in not added"); }
  };
  const strategy = accounts.data?.strategy?.[harness] ?? DEFAULT_ACCOUNT_STRATEGY;
  const setStrategy = async (next: AccountStrategy): Promise<void> => {
    try { show(await put<AgentAccountsView>('/agents/accounts/strategy', { harness, strategy: next })); } catch (e) { toast.error(e, 'Not changed'); }
  };
  // An older MobPilot service has no ways to choose from: it uses the accounts in order.
  const ways = !!accounts.data?.strategy && (list?.length ?? 0) > 1;
  return (
    // A container: in a wide card each account fits on one line (name, limits, actions).
    <section aria-label={`${program} accounts`} className="@container/acc space-y-2 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="mr-auto text-label font-semibold">Accounts</h4>
        {ways && (
          <div role="group" aria-label={`How ${program} agents use the accounts`}>
            <Tabs value={strategy} onChange={(v) => void setStrategy(v)} variant="segmented" size="sm"
              items={ACCOUNT_STRATEGIES.map((value) => ({ value, label: ACCOUNT_STRATEGY_TEXT[value].label, title: ACCOUNT_STRATEGY_TEXT[value].summary }))} />
          </div>
        )}
        <Button size="sm" icon={<Plus size={13} />} disabled={!list || full} title={full ? `${program} has ${MAX_ACCOUNTS} accounts already` : undefined}
          onClick={() => setAdding(true)}>Add account</Button>
      </div>
      <p className="text-caption text-fg-3">
        {ways
          ? `${ACCOUNT_STRATEGY_TEXT[strategy].summary} An agent stays on its account until that reaches its limit, then carries on with another.`
          : ACCOUNT_STRATEGY_TEXT['in-order'].summary}
      </p>
      {!list ? (
        accounts.error ? <ErrorNote error={accounts.error} /> : <p className="text-caption text-fg-3">Checking the accounts…</p>
      ) : list.length === 0 ? (
        <p className="text-label text-fg">No {program} account is on the list, so {program} agents can&rsquo;t start. Add an account, or use this PC&rsquo;s sign-in.</p>
      ) : (
        <ol className="divide-y divide-line border-y border-line">
          {list.map((a, i) => <AccountRow key={a.id} account={a} index={i} list={list} onSignIn={() => setAgain(a)} />)}
        </ol>
      )}
      {list && !list.some((a) => a.kind === 'pc') && (
        <Button size="sm" variant="ghost" onClick={() => void usePc()}>Use this PC&rsquo;s sign-in</Button>
      )}
      {/* Mounted only while open: each opening starts fresh, without a frame of the last sign-in's end. */}
      {adding && <AddAccountDialog harness={harness} open onClose={() => setAdding(false)} />}
      {again && <AddAccountDialog harness={harness} open again={again} onClose={() => setAgain(undefined)} />}
    </section>
  );
}

function AccountRow({ account: a, index, list, onSignIn }: { account: AccountView; index: number; list: AccountView[]; onSignIn: () => void }) {
  const [renaming, setRenaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const status = accountStatus(a);
  const run = async (what: string, work: () => Promise<AgentAccountsView>, done?: string): Promise<void> => {
    setBusy(true);
    try {
      show(await work());
      if (done) toast('success', done);
    } catch (e) { toast.error(e, what); } finally { setBusy(false); }
  };
  const move = (by: -1 | 1): void => {
    const ids = list.map((x) => x.id);
    [ids[index], ids[index + by]] = [ids[index + by]!, ids[index]!];
    void run('Order not changed', () => put<AgentAccountsView>('/agents/accounts/order', { harness: a.harness, ids }));
  };
  const test = async (): Promise<void> => {
    setBusy(true);
    try { await testAccount(a.id); } finally { setBusy(false); }
  };
  const remove = async (): Promise<void> => {
    const { title, body } = removeText(a);
    if (!(await confirmDialog({ title, body, danger: a.kind !== 'pc', confirmLabel: a.kind === 'pc' ? 'Take off the list' : 'Remove' }))) return;
    await run(`${a.name} not removed`, () => del<AgentAccountsView>(`/agents/accounts/${a.id}`), a.kind === 'pc' ? "This PC's sign-in is off the list" : `${a.name} removed`);
  };
  const now = Date.now();
  // Old numbers say when they were seen; fresh ones need no time.
  const seen = a.usage?.length && a.usageAt && now - Date.parse(a.usageAt) >= 10 * 60_000 ? resetTime(a.usageAt, now) : undefined;
  const fine = status.tone === 'success' || status.tone === 'neutral';
  return (
    // Narrow: the number, the name and the actions on top, the limits under the name. Wide: one line, the limits
    // between the name and the actions. The DOM order stays the same, so the keyboard order does too.
    <li className="grid grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-x-3 py-2.5 @4xl/acc:grid-cols-[1rem_minmax(15rem,1fr)_minmax(0,2fr)_auto] @4xl/acc:items-center @4xl/acc:gap-x-5">
      <span className="col-start-1 row-start-1 pt-0.5 text-right text-label text-fg-3 tabular-nums @4xl/acc:pt-0">{index + 1}</span>
      <div className="col-start-2 row-start-1 min-w-0">
        {renaming
          ? <RenameInput account={a} onDone={() => setRenaming(false)} />
          : (
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-body-s font-medium break-words">{a.name}</span>
              {a.email && <span className="min-w-0 text-caption break-all text-fg-3">{a.email}</span>}
            </div>
          )}
        {renaming && a.email && <div className="mt-0.5 text-caption break-all text-fg-3">{a.email}</div>}
        <div className="mt-0.5 flex flex-wrap items-start gap-x-3 gap-y-0.5 text-caption">
          <span className={cx('flex min-w-0 gap-1.5', fine ? 'items-center text-fg-2' : 'basis-full items-start text-fg')}>
            <span className={cx('flex', !fine && 'mt-1')}><StatusDot tone={status.tone} /></span>
            <span className="min-w-0 break-words">{status.text}</span>
          </span>
          {!!a.running && (
            <span className="flex items-center gap-1.5 text-fg-2">
              <StatusDot tone="info" pulse />
              {a.running === 1 ? '1 agent working on it now' : `${a.running} agents working on it now`}
            </span>
          )}
          {seen && <span className="text-fg-3" title="It updates when an agent works on this account, or when you test it.">As of {seen}</span>}
        </div>
      </div>
      <div className="col-start-3 row-start-1 flex shrink-0 items-center gap-0.5 @4xl/acc:col-start-4">
        {a.state === 'limited' && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run('Not tried', () => patch<AgentAccountsView>(`/agents/accounts/${a.id}`, { clearLimit: true }), `Agents use ${a.name} again`)}>Try now</Button>
        )}
        {a.state === 'signed-out' && a.kind === 'browser' && <Button size="sm" variant="ghost" onClick={onSignIn}>Sign in again</Button>}
        <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} loading={busy} disabled={busy} title="Checks the sign-in and reads its limits again. Uses no quota."
          onClick={() => void test()}>Test</Button>
        <IconButton label={`Move ${a.name} up`} size="sm" disabled={busy || index === 0} onClick={() => move(-1)}><ArrowUp size={15} /></IconButton>
        <IconButton label={`Move ${a.name} down`} size="sm" disabled={busy || index === list.length - 1} onClick={() => move(1)}><ArrowDown size={15} /></IconButton>
        <RowMenu name={a.name} items={[
          { label: 'Rename', icon: <Pencil size={15} />, run: () => setRenaming(true) },
          ...(a.kind === 'browser' ? [{ label: 'Sign in again', icon: <LogIn size={15} />, run: onSignIn }] : []),
          { label: a.kind === 'pc' ? 'Take off the list' : 'Remove', icon: <Trash2 size={15} />, run: () => void remove(), danger: true },
        ]} />
      </div>
      {/* The limits side by side: under the name, or between the name and the actions. */}
      {a.usage?.length ? (
        <UsageMeters name={a.name} usage={a.usage} now={now}
          className="col-span-2 col-start-2 row-start-2 mt-2 @4xl/acc:col-span-1 @4xl/acc:col-start-3 @4xl/acc:row-start-1 @4xl/acc:mt-0" />
      ) : null}
      {a.usageNote && <p className="col-span-2 col-start-2 row-start-3 mt-1 text-caption text-fg-3 @4xl/acc:col-span-3 @4xl/acc:row-start-2">{a.usageNote}</p>}
    </li>
  );
}

/** How much of each of its limits an account has used, and when each starts again: one small meter per limit, side by side. */
function UsageMeters({ name, usage, now, className }: { name: string; usage: AccountUsage[]; now: number; className?: string }) {
  return (
    <div className={cx('grid gap-x-5 gap-y-2 [grid-template-columns:repeat(auto-fit,minmax(10rem,1fr))]', className)}>
      {usage.map((u) => {
        const pct = Math.round(u.usedPercent);
        return (
          <div key={u.what} className="min-w-0">
            <div className="flex items-baseline gap-2 text-caption">
              <span className="min-w-0 flex-1 break-words text-fg-2">{u.what}</span>
              <span className={cx('shrink-0 tabular-nums', pct >= 100 ? 'font-semibold text-danger' : 'text-fg-2')}>{pct}% used</span>
            </div>
            <ProgressBar value={pct} label={`${name}: ${u.what}, ${pct}% used`} className="mt-1 h-1.5" />
            {u.resetsAt && <div className="mt-0.5 text-caption tabular-nums text-fg-3">Resets {resetTime(u.resetsAt, now)}</div>}
          </div>
        );
      })}
    </div>
  );
}

function RenameInput({ account: a, onDone }: { account: AccountView; onDone: () => void }) {
  const [name, setName] = useState(a.name);
  const [saving, setSaving] = useState(false);
  const save = async (): Promise<void> => {
    const next = name.trim();
    if (!next || next === a.name) { onDone(); return; }
    setSaving(true);
    try {
      show(await patch<AgentAccountsView>(`/agents/accounts/${a.id}`, { name: next }));
      onDone();
    } catch (e) { toast.error(e, 'Name not saved'); } finally { setSaving(false); }
  };
  return (
    <div className="flex gap-2">
      <Input compact autoFocus aria-label={`New name for ${a.name}`} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1"
        onKeyDown={(e) => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') onDone(); }} />
      <Button variant="primary" disabled={!name.trim()} loading={saving} onClick={() => void save()}>Save</Button>
      <Button variant="ghost" onClick={onDone}>Cancel</Button>
    </div>
  );
}

interface MenuItem { label: string; icon: ReactNode; run: () => void; danger?: boolean }

/** The ⋯ menu of a row: closes on a click elsewhere and on Escape. */
function RowMenu({ name, items }: { name: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent): void => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <IconButton label={`${name}: more`} size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><MoreHorizontal size={16} /></IconButton>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-48 rounded-tile border border-line bg-surface-1 p-1.5 shadow-pop animate-pop-in">
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" onClick={() => { setOpen(false); it.run(); }}
              className={cx('flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-body-s font-semibold hover:bg-surface-3', it.danger ? 'text-danger' : 'text-fg')}>
              {it.icon}{it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
