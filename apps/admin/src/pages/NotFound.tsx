import { Button, EmptyState } from '@mobpilot/ui';
import { Compass, Lock } from 'lucide-react';
import { navigate, useTitle } from '../lib/router';

export function NotFound() {
  useTitle('Page not found');
  return (
    <EmptyState
      className="min-h-[70vh]"
      icon={<Compass size={22} />}
      title="Page not found"
      body="This address is not a page of the admin panel."
      action={<Button variant="primary" onClick={() => navigate('/')}>Go to the panel</Button>}
    />
  );
}

/** A page the admin's role does not include. The server refuses it too; this only explains. */
export function NoAccess() {
  useTitle('No access');
  return (
    <EmptyState
      className="min-h-[70vh]"
      icon={<Lock size={22} />}
      title="Your role does not include this page"
      body="Ask a super admin to add the permission to your role."
      action={<Button variant="outline" onClick={() => navigate('/account')}>Go to My account</Button>}
    />
  );
}
