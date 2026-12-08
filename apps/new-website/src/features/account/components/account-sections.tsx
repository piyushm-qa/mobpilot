import { randomUUID } from "node:crypto";
import { getCurrentUser, listOrganizations } from "../server/queries";
import { BrandLoader } from "@/components/ui/brand-loader";
import s from "./account.module.css";
import { OrganizationsPanel } from "./organizations-panel";
import { VerifyBanner } from "./verify-banner";

const memberSince = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * The account page's content. Both reads start at once (no waterfall). `getCurrentUser()` is the
 * same cached call the layout's user menu makes, so the API is asked for the user once per request.
 */
export async function AccountSections() {
  const [user, organizations] = await Promise.all([getCurrentUser(), listOrganizations()]);
  // One key per render of the create form: a resubmission after a lost reply creates the
  // organization once. A successful create refreshes the page, which renders a new key.
  const idempotencyKey = randomUUID();

  return (
    <>
      <h1 className={s.hello}>Hi {user.firstName}</h1>
      {!user.emailVerified && <VerifyBanner />}
      <div className={s.grid}>
        <section className={s.card} aria-labelledby="orgs-heading">
          <h2 id="orgs-heading">Your organizations</h2>
          <OrganizationsPanel organizations={organizations} canCreate={user.emailVerified} idempotencyKey={idempotencyKey} />
        </section>
        <section className={s.card} aria-labelledby="profile-heading">
          <h2 id="profile-heading">Profile</h2>
          <dl className={s.kv}>
            <dt>Name</dt>
            <dd>{[user.firstName, user.lastName].filter(Boolean).join(" ")}</dd>
            <dt>Email</dt>
            <dd>{user.email}</dd>
            <dt>Member since</dt>
            <dd>{memberSince.format(new Date(user.memberSince))}</dd>
          </dl>
        </section>
      </div>
    </>
  );
}

/** While the account loads: the 3D loader, in the space the content will fill. */
export function AccountLoading() {
  return (
    <div className={s.loading}>
      <BrandLoader size={80} label="Loading your account…" />
    </div>
  );
}
