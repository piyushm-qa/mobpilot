import { getCurrentUser } from "../server/queries";
import s from "./account.module.css";
import { SignOutButtons } from "./sign-out-buttons";

/**
 * The signed-in user in the account layout's top bar. It reads the user through the same cached
 * loader as the page (`getCurrentUser`), so the layout and the page share one API call per request.
 * Rendered inside <Suspense> in the layout, so the layout never waits for it.
 */
export async function UserMenu() {
  const user = await getCurrentUser();
  return (
    <div className={s.user}>
      <span className={s["user-name"]}>{[user.firstName, user.lastName].filter(Boolean).join(" ")}</span>
      <SignOutButtons />
    </div>
  );
}

export function UserMenuSkeleton() {
  return (
    <div className={s.user} aria-hidden="true">
      <span className={s.skeleton} style={{ width: 96, height: 16 }} />
      <span className={s.skeleton} style={{ width: 92, height: 48 }} />
      <span className={s.skeleton} style={{ width: 196, height: 48 }} />
    </div>
  );
}
