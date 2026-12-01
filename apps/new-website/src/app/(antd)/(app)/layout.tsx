import { Suspense } from "react";
import { Brand } from "@/components/layout/brand";
import auth from "@/components/layout/auth.module.css";
import account from "@/features/account/components/account.module.css";
import { SignOutListener } from "@/features/account/components/sign-out-buttons";
import { UserMenu, UserMenuSkeleton } from "@/features/account/components/user-menu";
import { cn } from "@/lib/utils";

/**
 * The signed-in shell. The chrome renders immediately; the user menu reads the signed-in user on the
 * server inside <Suspense> through `getCurrentUser()`, the same cached loader the page uses, so
 * layout and page share one API call per request. The layout awaits nothing around `children`
 * (waterfalls-and-rendering.md:96-120). The session is checked by every read, not by this layout
 * (auth-and-security.md:32-34).
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={auth.page}>
      <main className={cn(auth.shell, auth.single)}>
        <section className={auth.panel}>
          <div className={account.account}>
            <header className={account.topbar}>
              <Brand gradientId="mp-logo-account" />
              <Suspense fallback={<UserMenuSkeleton />}>
                <UserMenu />
              </Suspense>
            </header>
            <SignOutListener />
            {children}
          </div>
        </section>
      </main>
    </div>
  );
}
