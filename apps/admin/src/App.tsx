import { Button, LogoLockup, Spinner, SplitLayout } from '@mobpilot/ui';
import { RefreshCw } from 'lucide-react';
import { can, useMe, useSession } from './lib/session';
import { Redirect, usePath, useTitle } from './lib/router';
import { Shell } from './shell/Shell';
import { SignIn } from './pages/SignIn';
import { Users } from './pages/Users';
import { Updates } from './pages/Updates';
import { PublishUpdate } from './pages/PublishUpdate';
import { Account, ChoosePassword } from './pages/Account';
import { NoAccess, NotFound } from './pages/NotFound';

/** Which screen the session allows: starting, can't reach, sign-in, or the panel itself. */
export function App() {
  const { state, retry } = useSession();
  if (state.status === 'starting') return <Starting />;
  if (state.status === 'unreachable') return <CantReach onRetry={retry} />;
  if (state.status === 'signed_out') return <SignIn notice={state.notice} />;
  if (state.me.must_change_password) return <ChoosePassword />;
  return (
    <Shell>
      <Routes />
    </Shell>
  );
}

function Routes() {
  const path = usePath();
  const me = useMe();
  switch (path) {
    case '/':
      return <Redirect to={can(me, 'user_management.read') ? '/users' : '/account'} />;
    case '/users':
      return can(me, 'user_management.read') ? <Users /> : <NoAccess />;
    case '/updates':
      return can(me, 'releases.read') ? <Updates /> : <NoAccess />;
    case '/updates/new':
      return can(me, 'releases.create') ? <PublishUpdate /> : <NoAccess />;
    case '/account':
      return <Account />;
    default:
      return <NotFound />;
  }
}

function Starting() {
  useTitle('');
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6" role="status">
      <LogoLockup height={30} />
      <Spinner size={20} />
      <span className="sr-only">Opening the admin panel</span>
    </div>
  );
}

function CantReach({ onRetry }: { onRetry: () => void }) {
  useTitle("Can't reach the server");
  return (
    <SplitLayout
      headline="Manage who uses MobPilot"
      lead="Add people, send their sign-in details, and publish new versions of the app for everyone in the office."
    >
      <h2 className="text-h3 font-bold tracking-[-0.01em]">Can't reach the MobPilot server</h2>
      <p className="mt-2 text-body-s text-fg-2">
        The server on this PC is not answering. Check that it is running (the "MobPilot server" task, see docs/OFFICE_SERVER.md), then try again.
      </p>
      <Button variant="primary" size="lg" className="mt-8 w-full" icon={<RefreshCw size={18} />} onClick={onRetry}>Try again</Button>
    </SplitLayout>
  );
}
