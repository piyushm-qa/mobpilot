import { Button, LogoLockup, Spinner, SplitHeading, SplitLayout } from '@mobpilot/ui';
import { RefreshCw } from 'lucide-react';
import { can, useMe, useSession } from './lib/session';
import { Redirect, usePath, useTitle } from './lib/router';
import { Shell } from './shell/Shell';
import { SignIn } from './pages/SignIn';
import { Users } from './pages/Users';
import { Organizations } from './pages/Organizations';
import { OrganizationDetail, OrganizationProject } from './pages/OrganizationDetail';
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

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ORG_PAGE = new RegExp(`^/organizations/(${UUID})$`);
const ORG_PROJECT = new RegExp(`^/organizations/(${UUID})/projects/(${UUID})$`);

function Routes() {
  const path = usePath();
  const me = useMe();
  const orgPage = ORG_PAGE.exec(path);
  if (orgPage) return can(me, 'organizations.read') ? <OrganizationDetail key={orgPage[1]} uuid={orgPage[1]!} /> : <NoAccess />;
  const orgProject = ORG_PROJECT.exec(path);
  if (orgProject) {
    return can(me, 'projects.read')
      ? <OrganizationProject key={orgProject[2]} uuid={orgProject[1]!} projectUuid={orgProject[2]!} />
      : <NoAccess />;
  }
  switch (path) {
    case '/':
      return <Redirect to={can(me, 'organizations.read') ? '/organizations' : can(me, 'user_management.read') ? '/users' : '/account'} />;
    case '/organizations':
      return can(me, 'organizations.read') ? <Organizations /> : <NoAccess />;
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
      lead="Approve people who sign up, add people yourself, and publish new versions of the app for everyone."
    >
      <SplitHeading title="Can't reach the MobPilot server">
        The server is not answering. Check your internet connection, then try again in a minute.
      </SplitHeading>
      <Button variant="primary" size="lg" className="mt-8 w-full" icon={<RefreshCw size={18} />} onClick={onRetry}>Try again</Button>
    </SplitLayout>
  );
}
