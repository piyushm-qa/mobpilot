import { useState } from 'react';
import { KeyRound, LogOut, Server } from 'lucide-react';
import { useAccessView } from '../../lib/access';
import { useOrchestrator } from '../../lib/data';
import { plural } from '../../lib/format';
import { Button, Card, Dialog, StatusDot, confirmDialog, toast } from '../../ui';
import { PasswordForm, ServerDialog } from '../access/AccessScreen';

const dateTime = (ms: number): string => new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Settings → Your account: who is signed in on this computer, the office server, and signing out. */
export function AccountSection() {
  const view = useAccessView();
  const working = useOrchestrator('attention', 30_000).data?.counts.working ?? 0;
  const [changing, setChanging] = useState<'password' | 'server' | null>(null);
  if (!view || view.state.kind !== 'signed_in') return null;
  const { account, online, offlineUntil } = view.state;

  const signOut = async () => {
    // Agents running stop when MobPilot signs out: say so first.
    if (working > 0 && !(await confirmDialog({
      title: 'Sign out of MobPilot?', danger: true, confirmLabel: 'Sign out',
      body: `${plural(working, 'agent')} ${working === 1 ? 'is' : 'are'} working. Signing out stops ${working === 1 ? 'it' : 'them'}; the work is saved, and a message carries each one on after you sign in again.`,
    }))) return;
    await window.mobpilot.access.signOut();
  };

  return (
    <div>
      <div className="mb-4">
        <h2 className="text-title font-semibold">Your account</h2>
        <p className="mt-0.5 text-label text-fg-3">MobPilot checks with the office server every minute, and works for 7 days when it can't reach it</p>
      </div>
      <Card className="p-6">
        <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
          <Item label="Name">{account.name || '—'}</Item>
          <Item label="Email"><span className="break-all">{account.email}</span></Item>
          {view.computer && <Item label="This computer">{view.computer}</Item>}
          <Item label="Office server">
            <span className="font-mono break-all">{view.server}</span>
            <span className="mt-1 flex items-center gap-2 text-caption text-fg-2"><StatusDot tone={online ? 'success' : 'warning'} />{online ? 'Connected' : 'Not reached lately'}</span>
          </Item>
          <Item label="Works without the server until">{dateTime(offlineUntil)}</Item>
        </dl>
        <div className="mt-6 flex flex-wrap gap-3 border-t border-line pt-5">
          <Button variant="outline" icon={<KeyRound size={16} />} onClick={() => setChanging('password')}>Change password</Button>
          <Button variant="outline" icon={<Server size={16} />} onClick={() => setChanging('server')}>Change server address</Button>
          <Button variant="outline" icon={<LogOut size={16} />} onClick={() => void signOut()}>Sign out</Button>
        </div>
      </Card>
      <Dialog open={changing === 'password'} onClose={() => setChanging(null)} title="Change your password" description="Other computers you use MobPilot on sign in again; this one stays signed in" width={520}>
        <PasswordForm email={account.email} submitLabel="Change password"
          onDone={() => { setChanging(null); toast('success', 'Password changed'); }} />
      </Dialog>
      <ServerDialog open={changing === 'server'} current={view.server} onClose={() => setChanging(null)} />
    </div>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption font-semibold text-fg-3">{label}</dt>
      <dd className="mt-1 flex flex-col text-body-s text-fg">{children}</dd>
    </div>
  );
}
