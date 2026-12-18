import type { ReactNode } from 'react';
import { Button, IconButton, LogoLockup, cx } from '@mobpilot/ui';
import { Building2, CircleUserRound, Download, LogOut, Users as UsersIcon } from 'lucide-react';
import { can, useMe, useSession } from '../lib/session';
import { Link, usePath } from '../lib/router';

/**
 * The signed-in panel: the menu on the left (logo, pages, who is signed in, Sign out) and the page,
 * edge to edge, on the right. On a phone the menu sits on top and its items wrap.
 */
export function Shell({ children }: { children: ReactNode }) {
  const me = useMe();
  const { signOut } = useSession();
  const path = usePath();
  const items = [
    { to: '/organizations', label: 'Organizations', icon: <Building2 size={18} />, show: can(me, 'organizations.read') },
    { to: '/users', label: 'Users', icon: <UsersIcon size={18} />, show: can(me, 'user_management.read') },
    { to: '/updates', label: 'Updates', icon: <Download size={18} />, show: can(me, 'releases.read') },
    { to: '/account', label: 'My account', icon: <CircleUserRound size={18} />, show: true },
  ].filter((i) => i.show);

  return (
    <div className="min-h-screen bg-surface-1 lg:flex">
      <aside className="flex shrink-0 flex-col border-b border-line bg-surface-2 lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-4 lg:px-6 lg:pt-7 lg:pb-8">
          <Link to="/" aria-label="MobPilot admin home" className="rounded-control">
            <LogoLockup height={26} />
          </Link>
          <IconButton className="lg:hidden" label="Sign out" onClick={() => void signOut()}><LogOut size={18} /></IconButton>
        </div>
        <nav aria-label="Main" className="flex flex-wrap gap-1 px-3 pb-3 lg:flex-col lg:flex-nowrap lg:px-3 lg:pb-0">
          {items.map((i) => {
            const on = path === i.to || path.startsWith(`${i.to}/`);
            return (
              <Link key={i.to} to={i.to} aria-current={on ? 'page' : undefined}
                className={cx('flex h-9 items-center gap-2.5 rounded-control px-3 text-body-s font-semibold whitespace-nowrap transition-colors lg:w-full',
                  on ? 'bg-accent-soft text-accent-text' : 'text-fg-2 hover:bg-surface-3 hover:text-fg')}>
                {i.icon}{i.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto hidden border-t border-line px-6 py-5 lg:block">
          <div className="text-label font-semibold break-words">{me.user.name}</div>
          <div className="mt-0.5 text-caption text-fg-3 break-all">{me.user.email}</div>
          <Button variant="ghost" size="sm" className="mt-3 -ml-3" icon={<LogOut size={16} />} onClick={() => void signOut()}>Sign out</Button>
        </div>
      </aside>
      {/* A column on wide screens, so a page's split layout can fill the height (lg:flex-1). */}
      <main className="min-w-0 flex-1 animate-fade-in lg:flex lg:flex-col">{children}</main>
    </div>
  );
}
