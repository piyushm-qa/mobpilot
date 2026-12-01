# Workflow 01: Sign-up, organization and trial

| | |
|---|---|
| Version | 0.1 (draft) |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Related | [Scope of work](../01-scope-of-work.md) (sections 5.1, 5.2, 5.6, 5.10), [Target architecture](../02-target-architecture.md) (sections 3.5, 3.10), [Data model and permissions](../03-data-model-and-permissions.md), [Team invites and roles](02-team-invites-and-roles.md), [Desktop sign-in and licensing](03-desktop-sign-in-and-licensing.md), [Subscription and billing](06-subscription-and-billing.md), [Super Admin and support](08-super-admin-and-support.md), [Security and compliance](../05-security-and-compliance.md) |

Everything in this workflow is **proposed**. Nothing here exists in the code today. Today MobPilot has no user accounts and the website sign-up form does not send anything ([SOW section 2](../01-scope-of-work.md#2-background-where-mobpilot-is-today)).

## 1. Purpose and scope

This workflow describes how a person becomes a MobPilot user and how an organization and its 14-day trial come to exist.

**In scope**
- Sign-up from the public website with email and password.
- Email verification and resending the verification email.
- Web sign-in, password reset and account lockout.
- Creating an organization, which starts the 14-day trial.
- Trial reminders at 7, 3 and 1 days before the end.
- Trial expiry, which moves the organization to read-only.
- One user in several organizations, and switching between them on the web.
- Deleting a user account.

**Not in scope**
- Inviting team members and changing roles: [workflow 02](02-team-invites-and-roles.md).
- Desktop sign-in, licence and offline grace: [workflow 03](03-desktop-sign-in-and-licensing.md).
- Upgrading, paying, dunning and the `past_due` status: [workflow 06](06-subscription-and-billing.md).
- Super Admin actions such as extending a trial or suspending an organization: [workflow 08](08-super-admin-and-support.md).
- Deleting a whole organization and data export: [Security and compliance](../05-security-and-compliance.md). This workflow only covers the rule that blocks account deletion while the user owns an organization.
- Sign in with Google or Microsoft and two-step verification. These are "Should" items in [SOW 5.1](../01-scope-of-work.md#51-accounts-and-authentication). This workflow leaves room for them but does not specify them.

## 2. Actors

| Actor | Description |
|---|---|
| Visitor | A person on the public website without an account |
| User | A person with a MobPilot account. Can be verified or unverified |
| Organization Owner | The user who created the organization, or who received ownership later |
| Organization Admin | Can view the subscription and receives trial reminders, but cannot pay or change the plan |
| Other members | QA Lead, QA Tester, Viewer / Client. See trial banners, receive the expiry notice in the app |
| Public website | Static site in `apps/website` on Vercel |
| Web portal | React single-page app that calls the cloud API |
| Cloud API | `auth`, `orgs`, `notifications`, `audit` modules |
| Identity provider (IdP) | Managed service that stores passwords and handles verification (Decision D3) |
| Email service | Amazon SES or Resend (Decision D7) |
| Job worker | Runs scheduled jobs: trial reminders, trial expiry, account deletion |
| Super Admin | MobPilot staff. Can extend a trial or resend verification ([workflow 08](08-super-admin-and-support.md)) |

## 3. Preconditions

1. The cloud API, the identity provider and the email service are running in the target environment.
2. The email domain has SPF, DKIM and DMARC records ([SOW section 11](../01-scope-of-work.md#11-dependencies)).
3. The plan catalogue (`plans`) contains a Free Trial plan with its limits (3 users, 1 project, limited AI usage, from [SAAS.md section 3.6](../../SAAS.md#6-proposed-subscription--revenue-model)).
4. Terms of service and privacy policy pages are published, each with a version string.
5. For organization creation: the user is signed in and their email is verified.

## 4. Main flow

### 4.1 Sign-up and verification

1. The visitor opens the website and clicks **Start free trial**.
2. The website shows the sign-up form: full name, work email, password, and a checkbox "I agree to the Terms of Service and Privacy Policy". A bot-protection check runs on the form.
3. The visitor submits. The website calls `POST /cloud/v1/public/signup`.
4. The cloud API validates the input (BR-01, BR-02) and checks rate limits (section 11).
5. The cloud API creates the account in the identity provider and a `users` row with `status = active` and `email_verified_at = null`. It records the accepted terms version.
6. The cloud API queues the verification email. The link is valid for 24 hours (BR-04).
7. The website shows "Check your inbox. We sent a link to p\*\*\*@example.com." with a **Resend** button that is enabled after 60 seconds.
8. The user clicks the link. The portal calls `POST /cloud/v1/public/verify-email` with the token.
9. The cloud API checks the token, sets `email_verified_at`, and writes an audit entry.
10. The portal signs the user in (authorization code flow with PKCE, the same pattern as the desktop in [workflow 03](03-desktop-sign-in-and-licensing.md), with the portal's own redirect URL) and opens **Create your organization**.

### 4.2 Create organization and start the trial

11. The user enters the organization name, an optional logo and the time zone (pre-filled from the browser).
12. The portal calls `POST /cloud/v1/orgs`.
13. The cloud API checks that the email is verified (BR-06) and that the user may start a trial (BR-08).
14. In one database transaction the cloud API:
    - creates the `organizations` row with `status = trial` and `trial_ends_at = now + 14 days`;
    - creates a `memberships` row with `role = owner`, `status = active`;
    - creates a `subscriptions` row on the Free Trial plan with `provider = manual`;
    - writes the audit entries `org.created` and `org.trial_started`.
    - (D15) the transaction records the organization as `provisioning_status = pending`; after commit the API queues a job that creates and migrates the organization's own database schema, and answers 202.
15. The portal shows "Setting up <name>…" and polls the organization until `provisioning_status` is `ready` (usually a few seconds). If setup fails, the Owner or an Admin sees "Try again", which queues it once more. A backstop in the worker also retries lost or failed jobs.
16. The portal opens the organization dashboard with a trial banner: "Trial: 14 days left. Upgrade".
17. The welcome email is sent to the Owner. It links to the desktop download page and to **Invite your team** ([workflow 02](02-team-invites-and-roles.md)).

### 4.3 Trial reminders and expiry

18. Every hour the job worker selects organizations with `status = trial`.
19. When an organization is 7, 3 or 1 days from `trial_ends_at`, the worker sends the matching reminder to the Owner and all Admins (BR-12). Each reminder is sent once per organization.
20. When `trial_ends_at` has passed, the worker sets `status = read_only` and writes the audit entry `org.trial_expired` with actor type `system`.
21. The worker sends the "Trial ended" email to the Owner and Admins, and creates an in-app notification for every active member.
22. The portal and the desktop app show read-only mode (BR-14). The Owner sees **Choose a plan**, which continues in [workflow 06](06-subscription-and-billing.md). Paying moves the organization to `active`.

```mermaid
sequenceDiagram
  autonumber
  actor V as Visitor
  participant W as Website
  participant API as Cloud API
  participant IDP as Identity provider
  participant M as Email service
  participant P as Web portal
  participant J as Job worker

  V->>W: Open sign-up form, submit name, email, password
  W->>API: POST /public/signup
  API->>IDP: Create identity
  IDP-->>API: Subject id
  API->>API: Insert users row, email not verified
  API->>M: Queue verification email, link valid 24 h
  API-->>W: 202 Check your inbox
  V->>P: Click verification link
  P->>API: POST /public/verify-email
  API->>API: Set email_verified_at, audit user.email_verified
  API-->>P: Verified
  P->>API: Sign in, authorization code with PKCE
  API-->>P: Access token 15 min, refresh token 30 days
  V->>P: Enter organization name, logo, time zone
  P->>API: POST /orgs
  API->>API: Create org status trial, owner membership, trial subscription, audit
  API-->>P: Org created, token scoped to new org
  API->>M: Welcome email
  Note over J: Hourly job
  J->>API: Find trials at 7, 3, 1 days left
  API->>M: Trial reminder to Owner and Admins
  J->>API: Find trials past trial_ends_at
  API->>API: Set status read_only, audit org.trial_expired
  API->>M: Trial ended email
```

## 5. Alternative and error flows

### Sign-up and verification

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A1 | Email already has an account | The API returns the same response as a new sign-up. It sends the existing address an email "Someone tried to create an account with this email. Sign in or reset your password." No new account is created | "Check your inbox" (same as success) |
| A2 | Verification link expired (older than 24 hours) | Token rejected. User can request a new one | "This link has expired. Send a new link" with a button |
| A3 | Verification link already used | If the email is already verified, treat as success | "Your email is already verified. Sign in" |
| A4 | User asks to resend verification | New token issued, previous token invalidated. Limits in section 11 | "We sent a new link". Button disabled for 60 seconds |
| A5 | User signs in before verifying | Sign-in succeeds. The portal shows only the "Verify your email" screen and profile. Creating an organization and accepting invitations are blocked | "Verify your email to continue. Resend link" |
| E1 | Password fails the rules (BR-02) | Rejected before submit and again on the server | Inline message naming the failed rule, for example "Use at least 8 characters" |
| E2 | Password found in a breached-password list | Rejected | "This password has appeared in a data breach. Choose a different one" |
| E3 | Bot-protection check fails | Request rejected with 400 | "We could not verify you are human. Try again" |
| E4 | Sign-up rate limit hit | 429 with `Retry-After` | "Too many attempts. Try again in N minutes" |
| E5 | Identity provider unavailable | Nothing is created. The API returns 503. No partial `users` row is left behind | "Sign-up is temporarily unavailable. Try again in a few minutes" |
| E6 | Email service fails | The account is created. The email job retries 5 times with backoff over 30 minutes, then alerts | "Check your inbox". If nothing arrives, the resend button works |

### Sign-in and password reset

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A6 | Forgot password | User enters email. API always answers the same way. If the account exists, a reset link valid for 60 minutes is sent | "If an account exists for this email, we sent a reset link" |
| A7 | Reset link used | Password changed. All sessions of the user are revoked (web and desktop). Audit `user.password_reset`. Confirmation email sent | "Password changed. Sign in with your new password" |
| E7 | Reset link expired or already used | Rejected | "This link has expired or was already used. Request a new one" |
| E8 | Wrong password | Failed attempt counted | "Email or password is incorrect" (same text for unknown email) |
| E9 | 10 failed sign-ins in 15 minutes | Account locked for 15 minutes (BR-03). Email sent to the user | "Too many attempts. Your account is locked for 15 minutes. Reset your password to unlock it now" |
| E10 | Account locked by a Super Admin (`users.status = locked`) | Sign-in refused | "Your account is locked. Contact support" |

### Organization and trial

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A8 | User already belongs to organizations (for example through an invitation) | After sign-in the portal opens the last used organization. **Create organization** is still available in the organization menu | Organization dashboard |
| A9 | User belongs to no organization and has not created one | Portal shows two options | "Create an organization" or "Waiting for an invitation? Ask your admin to invite p\*\*\*@example.com" |
| A10 | User switches organization on the web | Portal calls `POST /cloud/v1/auth/switch-org`. The API checks an active membership, issues a new access token for that organization and stores it as last used. The portal reloads the data | Dashboard of the chosen organization. The organization name is always visible in the header |
| A11 | User is not a member of the requested organization (manual URL, removed member) | 403. Audit `access.denied_cross_org` | "You do not have access to this organization" and the list of organizations they can open |
| A12 | Owner upgrades during the trial | Handled in [workflow 06](06-subscription-and-billing.md). Status becomes `active`. Remaining reminders are cancelled | Trial banner disappears |
| A13 | Super Admin extends the trial | `trial_ends_at` moved. Reminders already sent are not resent for the same threshold unless the new date is at least 7 days later ([workflow 08](08-super-admin-and-support.md)) | Banner shows the new end date |
| A14 | Organization already `read_only` after trial and the Owner pays | `read_only` becomes `active` ([workflow 06](06-subscription-and-billing.md)) | Full access returns. Desktop picks it up at the next licence check (within 15 minutes) |
| E11 | Unverified user calls `POST /orgs` | 403 `email_not_verified` | "Verify your email before creating an organization" |
| E12 | User already used their free trial (BR-08) | The organization is created with `status = read_only` and the Owner is sent to **Choose a plan** | "You have already used your free trial. Choose a plan to start using this organization" |
| E13 | Organization name invalid or logo too large or wrong type | 400 with field errors | Inline error, for example "Logo must be PNG or JPG, up to 1 MB" |
| E14 | Trial expires while a member is working | Next API write returns 403 `org_read_only`. Data already saved is kept | Banner "The trial for Acme QA has ended. The organization is read-only. Ask your Owner to choose a plan" |

### Account deletion

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A15 | User deletes their account | User confirms with their password (signed in within the last 5 minutes) and types DELETE. API sets `users.status = deleted`, revokes all sessions, sets all memberships to `removed`, cancels pending invitations they sent, and queues anonymisation after 30 days (BR-17) | "Your account has been deleted. You can no longer sign in". Confirmation email |
| A16 | User changes their mind within 30 days | Not supported in self-service. Support can restore within 30 days ([workflow 08](08-super-admin-and-support.md)) | The confirmation email says this |
| E15 | User is the Owner of an organization that is not deleted | Deletion blocked (BR-16) | "You own Acme QA. Transfer ownership or delete the organization first", with links |
| E16 | Deletion without a recent sign-in | 401 `reauth_required` | Password prompt |

## 6. Business rules

| Id | Rule |
|---|---|
| BR-01 | Email is required, at most 254 characters, stored lower-case and trimmed. One account per email address. Name is 1 to 100 characters |
| BR-02 | Password: at least 8 characters (changed from 12 on 1 Dec 2026 at the product owner's request; NIST SP 800-63B allows 8 together with a common-password block list) and at most 128 characters (72 bytes where bcrypt is used), checked against a breached-password list, must not contain the email address. No forced composition rules or expiry (follows NIST SP 800-63B). Enforced by the identity provider and checked again by our API |
| BR-03 | 10 failed sign-ins for one account from one client IP in 15 minutes pause sign-in from that IP for 15 minutes; 50 failures across all IPs pause the whole account ([SOW 5.1](../01-scope-of-work.md#51-accounts-and-authentication)). A paused sign-in returns the same 401 as a wrong password, so it does not reveal that the account exists. All values are configuration settings. A successful password reset ends the pause. (Changed on 30 Nov 2026 after the security review: a per-account-only lock let anyone lock a user out.) |
| BR-04 | Verification link: single use, valid 24 hours. A new link invalidates older ones. Password reset link: single use, valid 60 minutes |
| BR-05 | A password reset or password change revokes every session of the user, on web and desktop |
| BR-06 | Only a user with `email_verified_at` set can create an organization or accept an invitation |
| BR-07 | Organization name: 2 to 80 characters. Slug is generated from the name, lower-case letters, digits and hyphens, unique across the platform, and can be changed later by the Owner or an Admin. Logo: PNG or JPG, up to 1 MB, resized to 256 x 256. SVG is not accepted. Time zone: an IANA time zone name |
| BR-08 | Each verified user can start **one** free trial as Owner, across their lifetime on the platform (proposed). Further organizations they create start as `read_only` until a plan is bought. A Super Admin can grant another trial |
| BR-09 | A user can own or belong to any number of organizations. Creating organizations is limited to 3 per user per day |
| BR-10 | Trial length is 14 days from creation: `trial_ends_at = created_at + 14 days`, stored in UTC. No card details are needed |
| BR-11 | Trial limits come from the Free Trial plan: up to 3 seats, 1 project, limited AI usage. Limits are enforced by the cloud API ([workflow 06](06-subscription-and-billing.md), [workflow 07](07-ai-gateway-and-usage.md)) |
| BR-12 | Trial reminders go to the Owner and all Admins when 7, 3 and 1 days are left, sent at 09:00 in the organization's time zone on that day. Each threshold is sent at most once per organization. Members with other roles see an in-app banner only, from 3 days left |
| BR-13 | At `trial_ends_at` the organization moves from `trial` to `read_only`. The job runs hourly, so the change happens within 60 minutes of the end time. The API also treats a `trial` organization past `trial_ends_at` as read-only on every request, so there is no gap |
| BR-14 | Read-only means: members can sign in, view, search and download data, export reports and evidence. Nobody can create, edit or delete project data, start agent sessions or runs, upload evidence, or invite members. The Owner can still choose a plan and pay. The Owner and Admins can still remove members and revoke invitations, so the organization can fit a smaller plan. No data is deleted |
| BR-15 | Data of an organization that stays `read_only` after its trial is kept for 90 days, then handled by the retention policy in [Security and compliance](../05-security-and-compliance.md) (open question Q3) |
| BR-16 | A user who is the Owner of any organization that is not `deleted` cannot delete their account |
| BR-17 | Account deletion: immediate sign-out everywhere and memberships set to `removed`. After 30 days the `users` row is anonymised (name set to "Deleted user", email replaced with a placeholder, avatar removed, `idp_subject` cleared) and the identity provider account is deleted. Project data the user created stays with the organization. `created_by` keeps the user id, which now shows "Deleted user". Audit entries are not changed |
| BR-18 | The email address of a deleted account can be used for a new sign-up after the 30 days have passed. The new account does not get a second free trial if BR-08 applies (the trial history is kept as a hash of the email) |
| BR-19 | The web portal remembers the last used organization per user. If that membership is no longer active, the portal opens the first active organization in alphabetical order |
| BR-20 | Every request to an organization route must use an access token scoped to that organization. A token for organization A used on a route for organization B gets 403 |

## 7. States

### 7.1 User account

```mermaid
stateDiagram-v2
  [*] --> unverified : sign-up
  unverified --> active : email verified
  unverified --> deleted : user deletes account
  active --> temp_locked : 10 failed sign-ins in 15 min
  temp_locked --> active : 15 min passed or password reset
  active --> locked : Super Admin locks
  locked --> active : Super Admin unlocks
  active --> deleted : user deletes account
  deleted --> anonymised : 30 days passed
  anonymised --> [*]
```

`users.status` stores `active`, `locked` and `deleted`. "Unverified" is `active` with `email_verified_at` null. "Temp locked" is held by the identity provider or a counter, not in `users.status`. "Anonymised" is `deleted` with the personal fields cleared.

### 7.2 Organization status

This workflow owns the transitions out of `trial`. The others are shown for context and are owned by the linked workflows.

```mermaid
stateDiagram-v2
  [*] --> trial : created, first trial for this user
  [*] --> read_only : created, trial already used
  trial --> active : plan bought, WF06
  trial --> read_only : trial_ends_at passed
  read_only --> active : plan bought, WF06
  active --> past_due : renewal failed, WF06
  past_due --> active : payment succeeded, WF06
  past_due --> read_only : billing grace ended, WF06
  trial --> suspended : Super Admin, WF08
  active --> suspended : Super Admin, WF08
  read_only --> suspended : Super Admin, WF08
  suspended --> active : Super Admin reactivates, WF08
  active --> deleted : Owner deletes or retention policy
  read_only --> deleted : Owner deletes or retention policy
  deleted --> [*]
```

## 8. API endpoints (proposed)

All paths are under `/cloud/v1`. "Public" routes need no token and are rate-limited. Org routes need an access token scoped to that `org_id` (BR-20). Depending on the identity provider chosen (Decision D3), some steps may run on the provider's hosted pages; these endpoints are our API's view of them.

| Method | Path | Who can call | Purpose |
|---|---|---|---|
| POST | `/cloud/v1/public/signup` | Public | Create an account, send the verification email |
| POST | `/cloud/v1/public/verify-email` | Public (holder of the token) | Mark the email as verified |
| POST | `/cloud/v1/public/verify-email/resend` | Public (by email) or signed-in unverified user | Send a new verification link |
| POST | `/cloud/v1/public/password-reset` | Public | Request a reset link. Same response for every email |
| POST | `/cloud/v1/public/password-reset/confirm` | Public (holder of the token) | Set a new password, revoke all sessions |
| GET | `/cloud/v1/auth/authorize` | Browser | Start sign-in (authorization code with PKCE). Shared with [workflow 03](03-desktop-sign-in-and-licensing.md) |
| POST | `/cloud/v1/auth/token` | Portal, desktop | Exchange the code, or rotate a refresh token |
| POST | `/cloud/v1/auth/switch-org` | Signed-in user with an active membership in the target org | Issue an access token for another organization |
| POST | `/cloud/v1/auth/logout` | Signed-in user | Revoke the current session |
| GET | `/cloud/v1/me` | Signed-in user | Profile, verification state, last used organization |
| PATCH | `/cloud/v1/me` | Signed-in user | Change name, avatar, time zone |
| POST | `/cloud/v1/me/password` | Signed-in user, recent sign-in | Change password, revoke other sessions |
| GET | `/cloud/v1/me/organizations` | Signed-in user | List organizations with role and status, for the switcher |
| DELETE | `/cloud/v1/me` | Signed-in user, recent sign-in | Delete the account (BR-16, BR-17) |
| POST | `/cloud/v1/orgs` | Verified user | Create an organization and start the trial |
| GET | `/cloud/v1/orgs/{org_id}` | Any active member | Organization details, status, `trial_ends_at`, days left |
| PATCH | `/cloud/v1/orgs/{org_id}` | Owner, Admin | Change name, slug, logo, time zone |
| POST | `/cloud/v1/orgs/{org_id}/logo` | Owner, Admin | Get a pre-signed upload URL for the logo (15 minutes) |
| POST | `/cloud/v1/admin/orgs/{org_id}/trial-extension` | Super Admin | Extend a trial with a reason. Defined in [workflow 08](08-super-admin-and-support.md) |

## 9. Data touched

Tables from [03-data-model-and-permissions.md](../03-data-model-and-permissions.md).

| Table | When | Columns that change |
|---|---|---|
| `users` | Sign-up | New row: `id`, `idp_subject`, `email`, `name`, `time_zone`, `status = active`, `created_at`. Proposed new columns: `terms_version`, `terms_accepted_at` |
| `users` | Verification | `email_verified_at` |
| `users` | Profile edit | `name`, `avatar_url`, `time_zone` |
| `users` | Organization switch | Proposed new column `last_org_id` (BR-19) |
| `users` | Account deletion | `status = deleted`. Proposed new column `deleted_at`. After 30 days: `name`, `email`, `avatar_url`, `idp_subject` anonymised |
| `sessions` | Sign-in, sign-out, password reset, deletion | New row on sign-in. `refresh_token_hash`, `last_seen_at` on refresh. `revoked_at` on sign-out, reset and deletion |
| `organizations` | Create | New row: `id`, `name`, `slug`, `logo_url`, `time_zone`, `status = trial` (or `read_only`, BR-08), `trial_ends_at`, `created_by`, `created_at` |
| `organizations` | Edit | `name`, `slug`, `logo_url`, `time_zone` |
| `organizations` | Trial expiry | `status = read_only`. Proposed new column `status_reason = trial_expired` so the UI can tell trial expiry from billing problems |
| `memberships` | Create organization | New row: `org_id`, `user_id`, `role = owner`, `status = active` |
| `memberships` | Account deletion | `status = removed` for every row of the user |
| `subscriptions` | Create organization | New row: `org_id`, `plan_id` = Free Trial, `provider = manual`, `status`, `period_start`, `period_end = trial_ends_at` |
| `invitations` | Account deletion | Pending invitations sent by the user: `revoked_at` |
| `notifications` | Trial reminders, expiry | New rows per member, `kind` = `trial_ending_7d`, `trial_ending_3d`, `trial_ending_1d`, `trial_ended`. Also used to check that a reminder was already sent |
| `audit_log` | Every step below | New rows (insert-only) |

Short-lived secrets (verification tokens, reset tokens, authorization codes) are kept by the identity provider or in a cache with a time limit, never in plain text in Postgres. If we keep them ourselves, only a SHA-256 hash is stored.

## 10. Emails and notifications

| Event | To | Channel | Content |
|---|---|---|---|
| Sign-up | New user | Email | "Verify your email". Link valid 24 hours |
| Sign-up with an existing email | Existing account holder | Email | "Someone tried to sign up with your email". Links to sign in and reset password |
| Verification resent | User | Email | New link. Older links stop working |
| Email verified | User | None | Portal opens **Create your organization** |
| Organization created | Owner | Email | Welcome: trial end date, desktop download link, **Invite your team** link |
| Trial 7, 3, 1 days left | Owner, Admins | Email and in-app | Days left, end date and time in the org time zone, what read-only means. Owner: **Choose a plan**. Admins: "Ask your Owner, [name], to choose a plan" |
| Trial 3 and 1 days left | Other members | In-app banner | "Trial ends on [date]" |
| Trial ended | Owner, Admins | Email | The organization is read-only. No data was deleted. **Choose a plan** |
| Trial ended | All active members | In-app | Read-only banner |
| Password reset requested | User | Email | Link valid 60 minutes. "If you did not ask for this, ignore this email" |
| Password changed | User | Email | Time, device, approximate location. "Not you? Reset your password" |
| Account locked after failed sign-ins | User | Email | Lock length, reset link |
| Account deleted | User | Email | Deletion confirmed, 30-day restore through support |

All emails are sent by the job worker from our own domain, with a plain-text part, and never contain the password or the raw access or refresh token.

## 11. Security and abuse checks

**Rate limits (proposed, configurable)**

| Action | Limit |
|---|---|
| Sign-up | 5 per IP per hour, 3 per email per day |
| Verification resend | 1 per 60 seconds and 5 per hour per account |
| Password reset request | 3 per email per hour, 20 per IP per hour |
| Sign-in failures | 10 per account per 15 minutes (lock, BR-03). 50 per IP per 15 minutes, then a bot-protection challenge on every attempt from that IP |
| Organization creation | 3 per user per day (BR-09) |
| Public routes overall | 60 requests per IP per minute |

**Enumeration**
- Sign-up, resend and password reset return the same response and take about the same time for known and unknown emails.
- Sign-in errors never say whether the email exists.
- The masked email on screens shows the first character and the domain only.

**Tokens**
- Verification and reset tokens: at least 32 random bytes, single use, stored only as a hash if we store them, expire as in BR-04.
- Tokens are never written to logs, analytics or error reports ([SOW 5.1](../01-scope-of-work.md#51-accounts-and-authentication)). Links with tokens use a page that removes the token from the address bar after reading it, and the page sets `Referrer-Policy: no-referrer`.
- Web portal: the access token is kept in memory. The refresh token is kept in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie limited to the `/cloud/v1/auth` path.
- Changing or resetting the password revokes all sessions (BR-05).

**Input handling**
- Organization name and user name are stored as text and escaped on output. They appear in emails, so they are checked for links and control characters. A name that contains a URL is rejected, to stop invitation and reminder emails being used for spam.
- Logo uploads go to storage through a pre-signed URL, are checked by file signature (not only the extension), and are re-encoded. SVG is refused because it can carry scripts.

**Trial abuse**
- One free trial per verified user (BR-08), tracked by a hash of the normalised email (lower-case, plus-addressing removed for the check).
- Disposable email domains are blocked at sign-up using a maintained list (proposed).
- Super Admin can see organizations created by the same user or IP in [workflow 08](08-super-admin-and-support.md).

**Isolation**
- `POST /orgs` returns a token scoped only to the new organization. Every org route checks that the path `org_id` equals the token `org_id` and that the membership is active (BR-20). Postgres row-level security is the second check ([architecture 3.3](../02-target-architecture.md#33-database)).

**Audit log entries**

| Action | Actor | Notes |
|---|---|---|
| `user.signed_up` | user | See open question Q5 on where user-level events are stored |
| `user.email_verified` | user | |
| `user.signed_in`, `user.sign_in_failed`, `user.locked_out` | user, system | Includes IP and client (web or desktop) |
| `user.password_reset`, `user.password_changed` | user | |
| `user.deleted`, `user.anonymised` | user, system | |
| `org.created`, `org.trial_started` | user | |
| `org.updated` | user | Changed fields in `details` |
| `org.trial_reminder_sent` | system | Threshold in `details` |
| `org.trial_expired` | system | Old and new status |
| `access.denied_cross_org` | user | Alert after 5 in 10 minutes for one user |

## 12. Acceptance criteria

| Id | Scenario |
|---|---|
| WF01-AC-01 | **Given** a visitor with a new email, **when** they submit the sign-up form with a valid password, **then** an unverified account is created and a verification email arrives within 2 minutes |
| WF01-AC-02 | **Given** an account already exists for an email, **when** someone signs up with it, **then** the website shows the same "Check your inbox" message as for a new email, no second account is created, and the owner of the email gets the "Someone tried to sign up" email |
| WF01-AC-03 | **Given** a verification link older than 24 hours, **when** the user opens it, **then** the email stays unverified and the page offers to send a new link |
| WF01-AC-04 | **Given** a user resent the verification email, **when** they open the older link, **then** it is rejected and only the newest link works |
| WF01-AC-05 | **Given** an unverified user is signed in, **when** they call `POST /cloud/v1/orgs`, **then** the API returns 403 `email_not_verified` and no organization is created |
| WF01-AC-06 | **Given** a password of 11 characters, or one found in the breached-password list, **when** the user submits it, **then** the server rejects it with a message naming the rule |
| WF01-AC-07 | **Given** a verified user, **when** they create an organization "Acme QA", **then** the organization has status `trial`, `trial_ends_at` is 14 days after creation, the user is its only Owner, a Free Trial subscription exists, and `org.created` and `org.trial_started` are in the audit log |
| WF01-AC-08 | **Given** a user who already started one free trial, **when** they create a second organization, **then** it is created as `read_only` and the Owner is sent to choose a plan |
| WF01-AC-09 | **Given** a trial organization with 7 days left, **when** the reminder job runs twice on that day, **then** the Owner and every Admin get exactly one 7-day reminder, and QA Leads, QA Testers and Viewers get no email |
| WF01-AC-10 | **Given** a trial organization whose `trial_ends_at` has passed, **when** a QA Tester tries to edit a test case on the web, **then** the API returns 403 `org_read_only`, the edit is not saved, and the banner explains the trial ended. This holds even before the hourly job has changed the status |
| WF01-AC-11 | **Given** an organization moved to `read_only` by trial expiry, **when** a member views and downloads a report, **then** it works and all data created during the trial is still there |
| WF01-AC-12 | **Given** an organization in `read_only`, **when** the Owner buys a plan, **then** the status becomes `active` and members can edit again without signing out |
| WF01-AC-13 | **Given** 10 wrong passwords for one account within 15 minutes, **when** the 11th attempt uses the right password, **then** sign-in is refused for 15 minutes and the user gets the lockout email |
| WF01-AC-14 | **Given** a user signed in on the web and on two desktops, **when** they reset their password, **then** the web session ends at once and both desktops are asked to sign in again at their next token refresh, within 15 minutes |
| WF01-AC-15 | **Given** a password reset is requested for an email with no account, **when** the response is compared with one for a real account, **then** the status code, body and timing (within 100 ms on average over 20 requests) are the same |
| WF01-AC-16 | **Given** a user who is a member of organizations A and B, **when** they switch from A to B on the web, **then** the dashboard shows only B's projects, and an API call with the new token to an A route returns 403 |
| WF01-AC-17 | **Given** a user who is a member of A only, **when** they send an access token for A to `GET /cloud/v1/orgs/{B}`, **then** the API returns 403, no data from B is returned, and `access.denied_cross_org` is logged |
| WF01-AC-18 | **Given** a QA Tester in a trial organization, **when** they call `PATCH /cloud/v1/orgs/{org_id}` to rename it, **then** the API returns 403 and the name does not change |
| WF01-AC-19 | **Given** a user who owns an active organization, **when** they try to delete their account, **then** deletion is blocked with a message to transfer ownership or delete the organization |
| WF01-AC-20 | **Given** a QA Tester who belongs to two organizations, **when** they delete their account, **then** both memberships become `removed`, all sessions are revoked, the test cases they created still exist in both organizations and show "Deleted user" after 30 days |
| WF01-AC-21 | **Given** the logs and error reports of a full sign-up, verify, reset and sign-in run, **when** they are searched for the tokens used, **then** no token or password appears |
| WF01-AC-22 | **Given** 6 sign-ups from one IP within an hour, **when** the 6th is sent, **then** it gets 429 with `Retry-After` |
| WF01-AC-23 | **Given** a logo upload that is an SVG, or an executable renamed to `.png`, **when** it is uploaded, **then** it is rejected and nothing is stored as the logo |

## 13. Open questions

| Id | Question | Proposed answer |
|---|---|---|
| Q1 | Should one free trial per user (BR-08) be the rule, or one per company domain? Per domain blocks two teams in a large company from trying separately | One per user for the beta. Review after S4 |
| Q2 | Do we block disposable email domains, and do we require a work email (no gmail.com)? | Block disposable domains. Allow free email providers |
| Q3 | How long is data kept for an organization that never pays after the trial? | 90 days read-only, emails at 60 and 83 days, then deletion as defined in Security and compliance. Needs legal review |
| Q4 | Should an Admin be able to pay, or only the Owner? The permission matrix says only the Owner changes the plan | Keep Owner only. Reminders to Admins say who the Owner is |
| Q5 | `audit_log.org_id` is per organization, but sign-up, sign-in and account deletion happen outside any organization. Where are these stored? | A platform-level audit chain with `org_id` null, readable by Super Admin only. Needs a decision in the data model |
| Q6 | Does self-service account restore within 30 days make sense? | No for MVP. Support can restore |
| Q7 | Which sign-up and sign-in pages are hosted by the identity provider and which by us? Depends on Decision D3 | Decide in S1 week 1 together with D3 |
| Q8 | Should members other than Owner and Admins get trial emails? | No. In-app banner only, to avoid noise |
