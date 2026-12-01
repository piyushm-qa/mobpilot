# Workflow 02: Team invites and roles

| | |
|---|---|
| Version | 0.1 (draft) |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Related | [Scope of work](../01-scope-of-work.md) (section 5.2), [Target architecture](../02-target-architecture.md), [Data model and permissions](../03-data-model-and-permissions.md) (sections 2.1, 4, 5, 6), [Sign-up, organization and trial](01-signup-organization-trial.md), [Desktop sign-in and licensing](03-desktop-sign-in-and-licensing.md), [Cloud sync and migration](04-cloud-sync-and-migration.md), [Web portal and client sharing](05-web-portal-and-client-sharing.md), [Subscription and billing](06-subscription-and-billing.md) |

Everything in this workflow is **proposed**. Today MobPilot has one anonymous local user and stores actors as the string `user` ([SOW section 2](../01-scope-of-work.md#2-background-where-mobpilot-is-today)).

## 1. Purpose and scope

This workflow describes how an organization adds people, gives them roles and project access, and takes access away.

**In scope**
- Inviting a person by email with a role and a list of projects.
- Accepting an invitation as an existing user or as a new user.
- Resending, revoking and expiry of invitations (7 days).
- Seat limit check when inviting, accepting and changing roles.
- Changing a member's role.
- Removing a member, and a member leaving on their own.
- Transferring ownership.
- Project membership and the per-project role override.
- Viewer / Client invitations.

**Not in scope**
- Creating the organization and the trial: [workflow 01](01-signup-organization-trial.md).
- What a removed member's desktop does with local data and unsynced changes: covered briefly here, details in [workflow 03](03-desktop-sign-in-and-licensing.md) and [workflow 04](04-cloud-sync-and-migration.md).
- Share links for people without an account: [workflow 05](05-web-portal-and-client-sharing.md).
- Buying extra seats and plan changes: [workflow 06](06-subscription-and-billing.md).
- Single Sign-On and SCIM provisioning: out of scope for the SOW ([SOW section 6](../01-scope-of-work.md#6-out-of-scope)).

## 2. Actors

| Actor | Can do in this workflow |
|---|---|
| Owner | Everything, including transfer of ownership. Exactly one per organization |
| Admin | Invite, resend, revoke, change roles and remove members, except anything that touches the Owner |
| QA Lead | Invite Viewers / Clients to projects they are a member of. Add or remove members of those projects |
| QA Tester | Leave the organization. No member management |
| Viewer / Client | Accept an invitation, leave the organization |
| Invitee | The person the invitation email is sent to. May or may not have an account |
| Cloud API | `members`, `orgs`, `projects`, `notifications`, `audit` modules |
| Email service | Sends invitation and membership emails |
| Desktop app | Picks up role and membership changes at the next token refresh |

## 3. Preconditions

1. The organization exists and its status is `trial` or `active`. In `read_only`, `past_due` (see BR-20) and `suspended`, inviting is blocked.
2. The inviting user has an active membership with a role that allows the action ([permission matrix 5.1 and 5.2](../03-data-model-and-permissions.md#5-permission-matrix)).
3. For project-scoped invitations: the projects exist in the same organization and are not archived or deleted.
4. The invitee's email is a valid address.

## 4. Main flow

### 4.1 Invite

1. An Owner or Admin opens **Team** in the web portal and clicks **Invite**.
2. They enter one or more emails (up to 20 per request), choose a role (Admin, QA Lead, QA Tester or Viewer / Client) and, for roles other than Admin, pick one or more projects.
3. The portal shows the seat count: "2 of 3 seats used. This invite uses 1 seat." Viewer / Client invitations show "Does not use a seat".
4. The portal calls `POST /cloud/v1/orgs/{org_id}/invitations`.
5. The cloud API checks, for each email: the caller's permission (BR-03), the organization status, that the email is not already an active member (BR-06), that there is no pending invitation for it (BR-07), and the seat limit (BR-10).
6. For each email that passes, the API creates an `invitations` row with a random token stored only as a hash, `expires_at = now + 7 days`, and queues the invitation email. It writes `member.invited` to the audit log.
7. The API returns a result per email: invited, or the reason it was not.

### 4.2 Accept as an existing user

8. The invitee clicks the link in the email. The portal opens `/invite/<token>` and calls `GET /cloud/v1/public/invitations/{token}`, which returns the organization name, the inviter's name, the role and the masked email. It does not return project names (BR-15).
9. If the invitee is signed in with the invited email, the portal shows **Join Acme QA as QA Tester**. If not signed in, they sign in first. If signed in with a different email, see A3.
10. The invitee clicks **Join**. The portal calls `POST /cloud/v1/invitations/accept`.
11. In one transaction the API checks that the invitation is pending and not expired, that the signed-in user's verified email matches, and the seat limit again (BR-11). It then:
    - creates or reactivates the `memberships` row with the invited role;
    - creates `project_members` rows for the listed projects that still exist;
    - sets `invitations.accepted_at`;
    - writes `member.joined` to the audit log.
12. The API issues an access token for the organization. The portal switches to it and shows only the projects the new member was given.
13. The inviter gets an in-app notification "Priya joined Acme QA".

### 4.3 Accept as a new user

8b. The invitee clicks the link and has no account. The portal shows the sign-up form with the email fixed to the invited address.
9b. The invitee sets a name and password and accepts the terms. Sign-up follows [workflow 01](01-signup-organization-trial.md), section 4.1.
10b. Because the invitee reached the form from a link sent to that address, the email is marked verified when the account is created (BR-13). No separate verification email is sent.
11b. The flow continues at step 11. The new user does **not** see **Create your organization** and does not start a trial.

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant P as Web portal
  participant API as Cloud API
  participant DB as PostgreSQL
  participant M as Email service
  actor I as Invitee

  A->>P: Invite priya@client.com as QA Tester on 2 projects
  P->>API: POST /orgs/{org_id}/invitations
  API->>DB: Check role, org status, existing member, pending invite
  API->>DB: Count seats used plus pending seat invites
  DB-->>API: 2 of 3 used
  API->>DB: Insert invitation, token hash, expires in 7 days
  API->>DB: Audit member.invited
  API->>M: Queue invitation email with link
  API-->>P: Invited
  M-->>I: Invitation email
  I->>P: Open invite link
  P->>API: GET /public/invitations/{token}
  API-->>P: Org name, inviter, role, masked email
  alt Invitee has no account
    I->>P: Sign up with the invited email
    P->>API: POST /public/signup with invitation token
    API->>DB: Create user, email verified by invitation
  else Invitee has an account
    I->>P: Sign in with the invited email
  end
  I->>P: Join
  P->>API: POST /invitations/accept
  API->>DB: Lock invitation, recheck expiry, email and seats
  API->>DB: Insert membership and project_members, set accepted_at
  API->>DB: Audit member.joined
  API-->>P: Token scoped to the organization
  P-->>I: Dashboard with the 2 projects only
```

### 4.4 Change role

1. An Owner or Admin opens a member and chooses a new role.
2. The portal calls `PATCH /cloud/v1/orgs/{org_id}/members/{membership_id}`.
3. The API checks BR-03 and BR-17. If the change moves a Viewer to a seat role, it checks the seat limit.
4. The API updates `memberships.role`, clears `project_members.role_override` values that are no longer allowed (BR-24), writes `member.role_changed` with the old and new role, and notifies the member.
5. The web portal applies the new role on the member's next request, because the cloud API reads the role from the database on every request (BR-19). The desktop applies it at the next token refresh, within 15 minutes.

### 4.5 Remove a member

1. An Owner or Admin clicks **Remove** on a member and confirms.
2. The portal calls `DELETE /cloud/v1/orgs/{org_id}/members/{membership_id}`.
3. The API sets `memberships.status = removed`, deletes the member's `project_members` rows in that organization, revokes pending invitations the member sent in that organization, revokes the member's AI gateway tokens for that organization ([workflow 07](07-ai-gateway-and-usage.md)), and writes `member.removed`.
4. Web access to the organization ends at once: the next request with any token for that organization gets 403 `membership_removed`.
5. The desktop app learns at the next token refresh, within 15 minutes, or sooner if it makes any cloud call. It then stops agent sessions for that organization and locks its local data ([workflow 03](03-desktop-sign-in-and-licensing.md), alternative A9).
6. Content the member created stays with the organization. Their name stays on it.

### 4.6 Transfer ownership

1. The Owner opens **Settings > Ownership**, picks an active member whose role is Admin, and confirms with their password (BR-26).
2. The portal calls `POST /cloud/v1/orgs/{org_id}/ownership-transfer`.
3. In one transaction the API sets the target's role to `owner` and the previous Owner's role to `admin`, writes `org.ownership_transferred`, and emails both people.
4. The new Owner now controls billing. The payment method and subscription stay as they are ([workflow 06](06-subscription-and-billing.md)).

### 4.7 Project membership and role override

1. An Owner, Admin, or a QA Lead who is a member of the project opens **Project > Members**.
2. They add an existing organization member, and optionally set a role override for that project.
3. The portal calls `POST /cloud/v1/orgs/{org_id}/projects/{project_id}/members`.
4. The API checks BR-22 to BR-25, creates or updates `project_members`, and writes `project.member_added` or `project.member_role_changed`.
5. The member sees the project on the web at their next request and on the desktop after the next sync pull.

## 5. Alternative and error flows

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A1 | Admin resends a pending invitation | A new token is generated and the old one stops working. `expires_at` is reset to 7 days from now. Audit `member.invite_resent` | Inviter: "Invitation sent again". Invitee gets a new email. The old link shows E3 |
| A2 | Admin revokes a pending invitation | `revoked_at` set. Audit `member.invite_revoked`. The seat it held is free again | Inviter: invitation disappears from the pending list. Invitee opening the link: E4 |
| A3 | Invitee is signed in with a different email | Accept is refused. Nothing changes | "This invitation was sent to p\*\*\*@client.com. You are signed in as raj@other.com. Sign out and sign in with the invited email" |
| A4 | Invitee already belongs to other organizations | Accepting adds this organization to their list. Current organization in the portal switches to the new one | New organization dashboard. Switcher shows all organizations |
| A5 | Invitee was a member before and was removed | The old `memberships` row is set back to `active` with the new role. Old `project_members` rows are not restored; only the projects in the new invitation are added | Same as a normal join |
| A6 | Invitee declines | `POST /cloud/v1/invitations/decline` sets `revoked_at` and records the reason as declined. The inviter is notified | Invitee: "You declined the invitation". Inviter: "Priya declined" |
| A7 | Member leaves on their own | `POST /cloud/v1/orgs/{org_id}/members/me/leave`. Same effects as removal. The Owner cannot leave (E12) | "You left Acme QA" and the organization disappears from the switcher |
| A8 | Viewer / Client invitation | Role `viewer`, at least one project required, no seat used (BR-27). On accept the Viewer sees only the listed projects in the portal | Viewer lands in the client view of the portal ([workflow 05](05-web-portal-and-client-sharing.md)) |
| A9 | QA Lead invites a Viewer / Client | Allowed only for projects where the QA Lead is a member (effective role QA Lead). Other projects in the list are refused | "You can only invite clients to your own projects: Checkout App" |
| A10 | Invited project was deleted or archived before acceptance | The membership is created. That project is skipped. The inviter is notified | Invitee sees the remaining projects. If none remain for a non-Admin role, the dashboard says "You have not been added to any project yet" |
| A11 | Role changed to Owner or Admin | `project_members` rows stay but are ignored, because Owners and Admins see all projects | Member sees every project |
| A12 | Role changed from Admin to QA Tester | The member now sees only projects in `project_members`. If there are none, the dashboard is empty | "You have not been added to any project yet. Ask your admin" |
| A13 | Invitation accepted during `trial` and the trial then ends | Membership stays. The organization becomes read-only for everyone ([workflow 01](01-signup-organization-trial.md)) | Read-only banner |
| E1 | Seat limit reached when inviting | Invite refused for that email. Nothing is created | "All 3 seats on the Free Trial are in use (2 members, 1 pending invitation). Revoke an invitation, remove a member, or upgrade". Owner also sees **Upgrade**. Admin sees "Ask your Owner to upgrade" |
| E2 | Seat limit reached when accepting (for example after a downgrade) | Accept refused. Invitation stays pending until it expires. The Owner and Admins are notified | Invitee: "Acme QA has no free seats right now. We told the admins". Admins: "Priya could not join: no free seats" |
| E3 | Invitation expired (older than 7 days) | Accept refused | "This invitation has expired. Ask [inviter name] to send a new one" |
| E4 | Invitation revoked or already accepted | Accept refused | Revoked: "This invitation is no longer valid". Accepted: "You already joined Acme QA. Open it" |
| E5 | Token not found or tampered | 404. No details | "This invitation link is not valid" |
| E6 | Email is already an active member | Not invited | Per-email result "Already a member" |
| E7 | A pending invitation already exists for the email | Not created again | Per-email result "Already invited on 24 Nov. Resend?" |
| E8 | Caller has no permission (for example a QA Tester calls the invite route) | 403. Audit `access.denied` | "You do not have permission to invite members" |
| E9 | Admin tries to change the Owner's role or remove the Owner | 403 | "Only the Owner can change their own role, by transferring ownership" |
| E10 | Anyone tries to give the `owner` role through invite or role change | 400. Owner is only reachable through transfer (BR-04) | "Use Transfer ownership" |
| E11 | Organization is `read_only` or `suspended` | Invites, resends and role changes that add seats are refused. Removing members and revoking invitations still work | "Acme QA is read-only. Choose a plan to invite members" |
| E12 | Owner tries to leave | Refused | "Transfer ownership before you leave" |
| E13 | Transfer target is not an active Admin | 400 | "Make this person an Admin first" |
| E14 | Transfer without a recent password check | 401 `reauth_required` | Password prompt |
| E15 | Invitee's account is unverified and they did not come from the invite link (signed up earlier) | Accept refused until verified (workflow 01 BR-06) | "Verify your email to join Acme QA" |
| E16 | Project role override not allowed (for example `qa_tester` for a Viewer) | 400 | "Viewers can only have the Viewer role on a project. Change their organization role first" |
| E17 | Invite or project route used with a token for another organization | 403. Audit `access.denied_cross_org` | "You do not have access to this organization" |

## 6. Business rules

| Id | Rule |
|---|---|
| BR-01 | Roles: `owner`, `admin`, `qa_lead`, `qa_tester`, `viewer` ([data model section 4](../03-data-model-and-permissions.md#4-roles)). Each member has one role per organization |
| BR-02 | Exactly one Owner per organization at all times. Every change that touches the Owner runs in one transaction and is checked by a database constraint |
| BR-03 | Owner and Admin can invite any role except `owner`. QA Lead can invite only `viewer`, and only to projects where their effective role is QA Lead. QA Tester and Viewer cannot invite |
| BR-04 | The `owner` role can only be given through ownership transfer |
| BR-05 | Invitations expire 7 days after they are created or last resent. Expiry is checked on every accept, not only by a job |
| BR-06 | An email that already has an active membership in the organization cannot be invited. Emails are compared lower-case and trimmed |
| BR-07 | At most one pending invitation per (organization, email). A second invite offers a resend instead |
| BR-08 | An invitation can be resent at most 5 times. Resends are at least 10 minutes apart. Each resend issues a new token and resets `expires_at` |
| BR-09 | Seats used = active memberships with role `owner`, `admin`, `qa_lead` or `qa_tester`, plus pending, unexpired invitations for those roles. Viewers / Clients do not use a seat (proposed in the [SOW glossary](../01-scope-of-work.md#17-glossary)) |
| BR-10 | Seat limit = `subscriptions.seats_purchased` for paid plans, or `plans.seats` for the Free Trial (3). An invite that would make seats used greater than the limit is refused. The check runs in a transaction that locks the organization's subscription row, so two parallel invites cannot both take the last seat |
| BR-11 | The seat check runs again at accept time. If seats are now full (downgrade, parallel accept), the accept is refused (E2) |
| BR-12 | The invitee must accept while signed in with the exact invited email. Accepting under another email is not possible |
| BR-13 | A new user who signs up from an invitation link has their email marked verified, because the link proves they received mail at that address. The sign-up must use the invited email |
| BR-14 | An accepted invitation does not start a trial and does not use the user's one free trial ([workflow 01](01-signup-organization-trial.md) BR-08) |
| BR-15 | The public invitation preview shows only the organization name and logo, the inviter's name, the role and the masked invitee email. Project names are shown only after accept |
| BR-16 | Invitation project list (`project_ids`) is required for `qa_lead`, `qa_tester` and `viewer` (at least 1 project) and ignored for `admin` |
| BR-17 | An Admin cannot change the role of, or remove, the Owner. An Admin can change and remove other Admins (proposed, see Q1). Nobody can change their own role |
| BR-18 | Removing a member: web access to that organization ends at once; desktop access ends at the next token refresh, within 15 minutes ([SOW 5.2](../01-scope-of-work.md#52-organizations-and-teams)). The user's other organizations are not affected |
| BR-19 | To make BR-18 and role changes take effect at once on the web, the cloud API checks the membership status and role in the database on every request (cached for at most 10 seconds), and does not trust the role claim in the access token alone |
| BR-20 | When the organization is `past_due`, members can work, but inviting new members is blocked until payment succeeds (proposed) |
| BR-21 | Owners and Admins see all projects. Other roles see only projects where they have a `project_members` row ([data model section 1](../03-data-model-and-permissions.md#1-tenancy-model)) |
| BR-22 | Owner and Admin can add or remove any member on any project. A QA Lead can add or remove members only on projects where their effective role is QA Lead, and cannot remove themselves from a project if they are its only QA Lead |
| BR-23 | Effective project role = `project_members.role_override` if set, otherwise the organization role |
| BR-24 | Allowed overrides: a `qa_tester` can be `qa_lead` or `viewer` on a project; a `qa_lead` can be `qa_tester` or `viewer`; a `viewer` can only be `viewer` (an override cannot make a Viewer use a seat). Owners and Admins have no overrides |
| BR-25 | Only an Owner or Admin can set the override `qa_lead`. A QA Lead can set `qa_tester` or `viewer` |
| BR-26 | Ownership transfer needs the Owner to have entered their password in the last 5 minutes. The target must be an active Admin. The previous Owner becomes Admin |
| BR-27 | Viewer / Client: read-only access to shared projects, dashboards and reports in the web portal. Cannot use the desktop app for that organization ([workflow 03](03-desktop-sign-in-and-licensing.md), E7). Number of Viewers per organization is limited to 50 on the Free Trial and Team plans (proposed, see Q4) |
| BR-28 | Removing a member does not delete or reassign their work. `created_by` and `updated_by` keep their user id |
| BR-29 | A desktop change made by a member after they lost access is rejected when it syncs and is not applied ([data model section 6](../03-data-model-and-permissions.md#6-how-permissions-are-enforced), point 5) |

## 7. States

### 7.1 Invitation

```mermaid
stateDiagram-v2
  [*] --> pending : invited
  pending --> pending : resent, new token, new 7 days
  pending --> accepted : invitee joins
  pending --> revoked : Owner or Admin revokes
  pending --> declined : invitee declines
  pending --> expired : 7 days passed
  expired --> pending : resent
  accepted --> [*]
  revoked --> [*]
  declined --> [*]
```

The state is worked out from the columns: `accepted_at` set means accepted, `revoked_at` set means revoked or declined, `expires_at` in the past means expired, otherwise pending. Resending an expired invitation is allowed while the resend limit (BR-08) is not reached.

### 7.2 Membership

```mermaid
stateDiagram-v2
  [*] --> active : invitation accepted or org created
  active --> active : role changed
  active --> removed : removed by Owner or Admin
  active --> removed : member leaves
  active --> removed : account deleted
  removed --> active : invited again and accepted
  removed --> [*]
```

## 8. API endpoints (proposed)

All paths are under `/cloud/v1`. Organization routes need a token scoped to `{org_id}`, and the API checks the role from the database (BR-19).

| Method | Path | Who can call | Purpose |
|---|---|---|---|
| GET | `/cloud/v1/orgs/{org_id}/members` | Owner, Admin. QA Lead and QA Tester see names and roles only | List members with role, status, projects, last active |
| PATCH | `/cloud/v1/orgs/{org_id}/members/{membership_id}` | Owner, Admin (not on the Owner) | Change role |
| DELETE | `/cloud/v1/orgs/{org_id}/members/{membership_id}` | Owner, Admin (not on the Owner) | Remove a member |
| POST | `/cloud/v1/orgs/{org_id}/members/me/leave` | Any member except the Owner | Leave the organization |
| GET | `/cloud/v1/orgs/{org_id}/seats` | Owner, Admin | Seats used, pending, limit, Viewers count |
| POST | `/cloud/v1/orgs/{org_id}/invitations` | Owner, Admin. QA Lead for `viewer` on own projects | Invite up to 20 emails with a role and projects |
| GET | `/cloud/v1/orgs/{org_id}/invitations` | Owner, Admin. QA Lead sees invitations they sent | List pending and recent invitations |
| POST | `/cloud/v1/orgs/{org_id}/invitations/{invitation_id}/resend` | Owner, Admin, the QA Lead who sent it | New token and new expiry |
| POST | `/cloud/v1/orgs/{org_id}/invitations/{invitation_id}/revoke` | Owner, Admin, the QA Lead who sent it | Revoke |
| GET | `/cloud/v1/public/invitations/{token}` | Public, rate-limited | Preview: organization, inviter, role, masked email, state |
| POST | `/cloud/v1/invitations/accept` | Signed-in user with the invited, verified email | Accept. Body: token |
| POST | `/cloud/v1/invitations/decline` | Signed-in user with the invited email | Decline. Body: token |
| POST | `/cloud/v1/public/signup` | Public | Sign-up. With an optional invitation token for BR-13 ([workflow 01](01-signup-organization-trial.md)) |
| POST | `/cloud/v1/orgs/{org_id}/ownership-transfer` | Owner, recent password check | Transfer ownership to an Admin |
| GET | `/cloud/v1/orgs/{org_id}/projects/{project_id}/members` | Owner, Admin, project members | List project members and effective roles |
| POST | `/cloud/v1/orgs/{org_id}/projects/{project_id}/members` | Owner, Admin, QA Lead on that project | Add a member with an optional override |
| PATCH | `/cloud/v1/orgs/{org_id}/projects/{project_id}/members/{user_id}` | Owner, Admin, QA Lead on that project (BR-25) | Change the override |
| DELETE | `/cloud/v1/orgs/{org_id}/projects/{project_id}/members/{user_id}` | Owner, Admin, QA Lead on that project | Remove from the project |

## 9. Data touched

| Table | When | Columns that change |
|---|---|---|
| `invitations` | Invite | New row: `id`, `org_id`, `email`, `role`, `project_ids`, `token_hash`, `expires_at`, `invited_by`. Proposed new columns: `send_count`, `last_sent_at`, `accepted_by_user_id`, `revoke_reason` (revoked, declined) |
| `invitations` | Resend | `token_hash`, `expires_at`, `send_count`, `last_sent_at` |
| `invitations` | Revoke, decline | `revoked_at`, `revoke_reason` |
| `invitations` | Accept | `accepted_at`, `accepted_by_user_id` |
| `invitations` | Member removed | Pending invitations they sent: `revoked_at` |
| `memberships` | Accept | New row, or existing `removed` row set to `status = active` with the new `role`. Proposed new columns: `updated_at`, `removed_at`, `removed_by` |
| `memberships` | Role change | `role`, `updated_at` |
| `memberships` | Remove, leave | `status = removed`, `removed_at`, `removed_by` |
| `memberships` | Ownership transfer | Two rows: target `role = owner`, previous Owner `role = admin` |
| `project_members` | Accept, add to project | New rows: `org_id`, `project_id`, `user_id`, `role_override` |
| `project_members` | Override change | `role_override` |
| `project_members` | Role change | `role_override` cleared where BR-24 no longer allows it |
| `project_members` | Remove member, remove from project | Rows deleted |
| `users` | New user from an invitation | New row with `email_verified_at` set (BR-13) |
| `subscriptions` | Seat check | Read only: `seats_purchased`. Row locked during the check |
| `plans` | Seat check | Read only: `seats` |
| `notifications` | Join, decline, role change, removal, seat full | New rows |
| `audit_log` | Every change | New rows (insert-only) |

## 10. Emails and notifications

| Event | To | Channel | Content |
|---|---|---|---|
| Invited | Invitee | Email | "[Inviter] invited you to join [Organization] on MobPilot as [Role]". Button **Accept invitation**. Expires on [date]. "If you were not expecting this, ignore this email". No project names |
| Invitation resent | Invitee | Email | Same as above with the new link. Older links stop working |
| Invitation expires in 1 day | Inviter | In-app | "Your invitation to priya@client.com expires tomorrow. Resend?" |
| Invitation accepted | Inviter, Owner, Admins | In-app | "[Name] joined as [Role]" |
| Invitation declined | Inviter | In-app | "[Email] declined" |
| Accept blocked by seats | Owner, Admins | Email and in-app | "[Email] could not join: no free seats" with a link to **Seats** |
| Role changed | Member | Email and in-app | Old role, new role, who changed it |
| Added to a project | Member | In-app (email optional per user) | Project name, effective role |
| Removed from organization | Member | Email | "You no longer have access to [Organization]". No reason text from the remover is required |
| Ownership transferred | New Owner and previous Owner | Email | Who is Owner now, that billing moved, the date |
| Seat limit at 100% | Owner | In-app | "All seats are in use". **Upgrade** link |

## 11. Security and abuse checks

**Rate limits (proposed, configurable)**

| Action | Limit |
|---|---|
| Invitations | 20 emails per request. 50 per organization per day on paid plans, 10 per day on the Free Trial |
| Resend | 5 per invitation in total, at least 10 minutes apart (BR-08) |
| Public invitation preview | 20 per IP per minute. 404 for unknown tokens with the same timing as known ones |
| Accept and decline | 10 per user per minute |
| Member and role changes | 60 per organization per minute |

**Enumeration**
- The invite result "Already a member" is shown only to Owners and Admins of that organization, who can see the member list anyway.
- The invite form never says whether an email has a MobPilot account somewhere else.
- The public preview shows a masked email and no project names (BR-15).

**Token handling**
- Invitation tokens are at least 32 random bytes, sent only in the email link, stored only as a SHA-256 hash (`token_hash`).
- Tokens are single use. Resend replaces the hash, so older links stop working.
- The invite page reads the token, then removes it from the address bar, and sets `Referrer-Policy: no-referrer`.
- Tokens never appear in logs or error reports.

**Privilege checks**
- Role and membership are read from the database on every request (BR-19), so a demoted or removed member cannot keep using an older access token on the web.
- Role escalation is refused: nobody can give a role higher than allowed by BR-03, BR-04 and BR-25, and nobody can change their own role.
- The accept call compares the verified email of the signed-in user with the invitation email, so a forwarded email link does not work for someone else.
- The seat check and the "one Owner" rule run inside a transaction with row locks, so parallel requests cannot break them.

**Spam through invitations**
- Organization names that contain URLs are rejected ([workflow 01](01-signup-organization-trial.md) BR-07) so invitation emails cannot carry spam links.
- If more than 30% of an organization's invitations in a day bounce or are reported as spam, inviting is paused and Super Admin is alerted.

**Isolation**
- `project_ids` in an invitation must all belong to the same `org_id`. A project id from another organization is refused with 400, and `access.denied_cross_org` is logged.
- Accepting an invitation of organization A never gives access to anything in organization B, even for a user who is a member of both.

**Audit log entries**

| Action | Details stored |
|---|---|
| `member.invited` | Email, role, project ids, inviter |
| `member.invite_resent`, `member.invite_revoked`, `member.invite_declined`, `member.invite_expired` | Invitation id |
| `member.invite_blocked_seats` | Seats used and limit |
| `member.joined` | Membership id, role, project ids added |
| `member.role_changed` | Old role, new role |
| `member.removed`, `member.left` | Membership id, who removed |
| `org.ownership_transferred` | From user, to user |
| `project.member_added`, `project.member_removed`, `project.member_role_changed` | Project id, user id, override |
| `access.denied`, `access.denied_cross_org` | Route, caller. Alerts after 5 in 10 minutes for one user |

## 12. Acceptance criteria

| Id | Scenario |
|---|---|
| WF02-AC-01 | **Given** an Admin in a trial organization with 2 of 3 seats used, **when** they invite one QA Tester to project "Checkout App", **then** an invitation is created that expires in 7 days, the email arrives, and `member.invited` is in the audit log |
| WF02-AC-02 | **Given** a trial organization with 2 members and 1 pending QA Tester invitation, **when** an Admin invites another QA Tester, **then** the invite is refused with the seat message and no invitation is created |
| WF02-AC-03 | **Given** a trial organization with all 3 seats used, **when** an Admin invites a Viewer / Client to one project, **then** the invitation is created and the seat count does not change |
| WF02-AC-04 | **Given** an invitee with an existing account signed in with the invited email, **when** they accept, **then** they become a QA Tester, see only "Checkout App" in the portal, and `member.joined` is logged |
| WF02-AC-05 | **Given** an invitee with no account, **when** they open the link and sign up with the invited email, **then** the account is created as verified, they join the organization, no trial starts, and no "Create your organization" screen appears |
| WF02-AC-06 | **Given** an invitee signed in as a different email, **when** they try to accept, **then** the accept is refused and they are told which email the invitation was for (masked) |
| WF02-AC-07 | **Given** an invitation created 7 days and 1 minute ago, **when** the invitee accepts, **then** the accept is refused with "expired", even if no job has run |
| WF02-AC-08 | **Given** an invitation that was resent, **when** the invitee opens the first link, **then** it is refused and the second link works |
| WF02-AC-09 | **Given** a revoked invitation, **when** the invitee opens the link, **then** they see "no longer valid" and no membership is created |
| WF02-AC-10 | **Given** two pending invitations and 1 free seat, **when** both invitees accept within the same second, **then** exactly one joins and the other gets the "no free seats" message |
| WF02-AC-11 | **Given** a QA Tester, **when** they call `POST /cloud/v1/orgs/{org_id}/invitations`, **then** the API returns 403 and `access.denied` is logged |
| WF02-AC-12 | **Given** a QA Lead who is a member of project P1 but not P2, **when** they invite a Viewer to P1 and P2, **then** the invite to P1 is created and P2 is refused |
| WF02-AC-13 | **Given** an Admin, **when** they try to change the Owner's role, remove the Owner, or invite someone as `owner`, **then** each request is refused and the Owner is unchanged |
| WF02-AC-14 | **Given** a member signed in on the web and on the desktop, **when** an Admin removes them, **then** their next web request to the organization returns 403 within 10 seconds, and the desktop loses access to that organization within 15 minutes |
| WF02-AC-15 | **Given** a member of organizations A and B, **when** they are removed from A, **then** their access to B is unchanged on web and desktop |
| WF02-AC-16 | **Given** a removed member whose desktop was offline, **when** it reconnects and tries to sync a test case edit made after removal, **then** the server rejects the change and the organization's data is unchanged |
| WF02-AC-17 | **Given** an Admin demotes another member from Admin to QA Tester with no project rows, **when** that member reloads the portal, **then** they see no projects and cannot open the Team page |
| WF02-AC-18 | **Given** the Owner with a password check in the last 5 minutes, **when** they transfer ownership to an Admin, **then** the Admin becomes Owner, the previous Owner becomes Admin, there is still exactly one Owner, and both get an email |
| WF02-AC-19 | **Given** the Owner, **when** they try to transfer ownership to a QA Tester, or without a recent password check, **then** the transfer is refused |
| WF02-AC-20 | **Given** a QA Tester with override `qa_lead` on project P1, **when** they approve a test case in P1 and try to approve one in P2, **then** the P1 approval works and the P2 approval is refused |
| WF02-AC-21 | **Given** a Viewer, **when** an Admin tries to set override `qa_tester` for them on a project, **then** the request is refused with the Viewer message |
| WF02-AC-22 | **Given** an Admin of organization A, **when** they create an invitation whose `project_ids` contains a project of organization B, **then** the request is refused, no invitation is created, and `access.denied_cross_org` is logged |
| WF02-AC-23 | **Given** an Admin of organization A, **when** they call `DELETE /cloud/v1/orgs/{B}/members/{id}` with their A token, **then** the API returns 403 and B's membership is unchanged |
| WF02-AC-24 | **Given** the public preview route, **when** it is called with an unknown token and with a valid token, **then** the unknown token returns 404, the valid one returns no project names, and neither response includes the full email |
| WF02-AC-25 | **Given** a read-only organization, **when** an Admin removes a member and revokes an invitation, **then** both work, and a new invitation is refused |
| WF02-AC-26 | **Given** any membership change in this workflow, **when** the audit log is read, **then** there is one entry per change with actor, target, old and new values, and the hash chain verifies |

## 13. Open questions

| Id | Question | Proposed answer |
|---|---|---|
| Q1 | Can an Admin remove or demote another Admin? The permission matrix only excludes the Owner | Yes, but the affected Admin and the Owner are emailed |
| Q2 | Should ownership transfer need the new Owner to accept, because they take on billing? | Not for MVP. One-step transfer to an Admin with a password check. Add acceptance if a customer asks |
| Q3 | Do pending invitations count as seats? Counting them stops over-inviting; not counting them is friendlier | Count them (BR-09). The seat message explains how to free a seat |
| Q4 | Viewers do not use a seat. Do we cap the number of Viewers per plan to stop abuse (a team using Viewer accounts to read everything)? | Cap at 50 on Free Trial and Team, 500 on Business, custom on Enterprise. Confirm with pricing in S4 |
| Q5 | Should a QA Lead be able to invite QA Testers to their own projects, not only Viewers? | No for MVP. Keep seat decisions with Owner and Admin |
| Q6 | On removal, should the desktop delete its local copy of the organization's data, or only lock it? | Lock at once, delete at the next start of the app after the removal is confirmed online. Decide with workflow 03 and 04 |
| Q7 | Should the remover be able to reassign the removed member's open bugs and test cases? | Not in MVP. Assignees stay; Admins can reassign by hand |
| Q8 | Do we allow a domain allow-list ("only @acme.com can be invited") for Business and Enterprise? | Should, after launch |
