# Workflow 08: Super Admin and support

| | |
|---|---|
| Version | 0.1 draft |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Related | [Scope of work](../01-scope-of-work.md) (section 5.8), [Target architecture](../02-target-architecture.md) (section 3.11), [Data model and permissions](../03-data-model-and-permissions.md) (sections 2.3, 4, 5.3), [Workflow 06: Subscription and billing](06-subscription-and-billing.md), [Workflow 07: AI gateway and usage](07-ai-gateway-and-usage.md), [Workflow 09: Release and deployment](09-release-and-deployment.md) |

## 1. Purpose and scope

This workflow defines the Super Admin console: the internal tool our staff use to run the platform, support customers and watch revenue, cost and health. It also defines **support grants**, the only way staff can see a customer's project data.

In scope:
- staff access to the console (separate domain, MFA, IP allow-list);
- organizations: search, view, suspend, reactivate, extend trial, change plan;
- users: search, view, lock, unlock, resend verification;
- usage and revenue dashboards;
- support grants requested by staff and approved by the customer;
- platform health;
- plan catalogue editing;
- desktop app version management;
- incident communication.

Out of scope: customer-facing support chat and help centre tooling (to be chosen separately), billing logic itself ([workflow 06](06-subscription-and-billing.md)), the release pipeline ([workflow 09](09-release-and-deployment.md)).

## 2. Actors

| Actor | Role in this workflow |
|---|---|
| Super Admin | MobPilot staff with full console access. Every action needs a reason and is audited |
| Support agent (proposed staff sub-role) | MobPilot staff who can search and view organizations and users, request support grants and resend verification. Cannot suspend, change plans, refund or edit the catalogue |
| Finance viewer (proposed staff sub-role) | Read-only access to revenue, invoices and AI cost dashboards |
| Organization Owner, Admin | Approve, deny or revoke support grants for their organization |
| Other customer roles | Not involved; they see a notice when a support grant is active on a project they can see |
| Cloud API (admin module) | Serves `/admin/v1` routes, reachable only from the console |
| Job queue | Expires grants, sends notices, builds dashboard roll-ups |
| Status page | Public page for incident communication |

The data model lists only one staff role (Super Admin). The two staff sub-roles above are a proposal (open question 1).

## 3. Preconditions

1. The staff member has a staff account in a staff identity directory that is separate from customer accounts, with MFA enrolled (authenticator app or security key).
2. The staff member connects from an allowed IP range (office network or company VPN).
3. The console is deployed on its own domain, for example `admin.<our-domain>`, not a path on the customer portal.
4. Admin API routes (`/admin/v1`) accept only staff tokens. Customer tokens are rejected on these routes, and staff tokens are rejected on customer routes.

## 4. Main flow

### 4.1 Support grant (main flow)

1. A customer contacts support, for example "a test run is missing in the portal".
2. The support agent signs in to the console (MFA, allowed IP) and searches for the organization by name, slug, Owner email or organization id.
3. The agent opens the organization view. Without a grant it shows only metadata: plan, status, seats, member count, project count and names, storage used, AI usage totals, sync health (last sync per device, backlog size, errors), app versions in use, and billing history. No test cases, bugs, documents, evidence, reports or AI content.
4. The agent clicks **Request support access**, chooses the scope (whole organization or listed projects), the duration (1 to 72 hours, default 24) and enters a reason with the ticket reference.
5. The cloud creates a `support_grants` row in `requested` state and notifies the Owner and Admins by email and in-app notice.
6. The Owner or an Admin opens the request in the portal, sees who asked, why, the scope and the duration, and approves it. They may shorten the duration or reduce the scope.
7. The grant becomes `active` with `expires_at` set. The agent is notified.
8. The agent opens project data in the console in read-only mode. Every page view, search and file download is written to `audit_log` with `actor_type = super_admin`, the grant id and the item viewed. Evidence downloads use the same pre-signed URL rules as customers (15 minutes).
9. Customer members who can see the project see a banner: "MobPilot support has read-only access until <time>."
10. The grant ends automatically at `expires_at`, or earlier if the Owner or an Admin revokes it or the agent closes it. Access stops at once.
11. The Owner and Admins get a summary email: who accessed what, when, and for how long, with a link to the audit log filtered to the grant.

```mermaid
sequenceDiagram
  autonumber
  actor S as Support agent
  participant C as Admin console (separate domain)
  participant API as Cloud API (admin module)
  participant PG as PostgreSQL
  participant Q as Job queue
  actor O as Owner or Admin
  participant P as Web portal

  S->>C: Sign in (MFA, allowed IP)
  S->>C: Search organization, open metadata view
  C->>API: GET /admin/v1/orgs/{id}
  API->>PG: Read metadata only (no project data)
  S->>C: Request support access (scope, 24 h, reason, ticket)
  C->>API: POST /admin/v1/orgs/{id}/support-grants
  API->>PG: Insert support_grants (requested), audit_log
  API->>Q: Notify Owner and Admins
  Q-->>O: Email and in-app request
  O->>P: Approve (may shorten time or narrow scope)
  P->>API: POST /cloud/v1/support-grants/{id}/approve
  API->>PG: Grant active, expires_at set, audit_log
  S->>C: Open project data (read-only)
  C->>API: GET /admin/v1/orgs/{id}/projects/{pid}/...
  API->>PG: Check active grant and scope, read with RLS for that org
  API->>PG: audit_log for every view and download
  Note over API,Q: At expires_at the job queue ends the grant
  Q->>API: Expire grant
  API->>PG: Grant expired, audit_log
  Q-->>O: Access summary email
```

### 4.2 Other console functions (summary)

| Area | What staff can do |
|---|---|
| Organizations | Search; view metadata; suspend and reactivate; extend trial; change plan; add a note; view audit log entries for the organization (metadata, not project content) |
| Users | Search by email or id; view memberships, sign-in history, devices, lock status; lock and unlock; resend verification; revoke all sessions |
| Usage and revenue | MRR, ARR, new and churned MRR, active trials, trial-to-paid conversion, AI units and AI cost per organization, gross margin per organization, storage per organization |
| Platform health | API error rate and latency, sync backlog and failures, gateway error rate and latency, provider errors, queue depth and age, email bounces, webhook failures |
| Plan catalogue | Create and edit plans (limits, prices, features), publish a new catalogue version, retire a plan for new customers |
| App versions | Publish version records, set channel (beta, stable), set `min_supported`, set staged rollout percentage, pull a release |
| Incidents | Open an incident, post updates to the status page, show an in-app banner to all or selected organizations, close with a summary |

## 5. Alternative and error flows

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A1 | Owner denies the grant | Grant goes to `denied`. Agent is notified | Agent: "Access denied by the customer." |
| A2 | No answer within 72 hours | Request expires | Agent: "Request expired." |
| A3 | Owner revokes an active grant | Access ends at once; open console pages fail on the next request | Agent: "Access revoked by the customer." Owner gets the access summary |
| A4 | Customer asks support to look (pre-approved) | The Owner or Admin can create a grant from the portal (**Settings > Support access**) without a staff request | Same as main flow from step 7 |
| A5 | Suspend an organization | Super Admin selects a reason (abuse, fraud, legal request, non-payment for Enterprise, security incident) and a free-text note. Organization becomes `suspended`: sign-in works for the Owner to see the reason and contact support; all other access, sync and AI are blocked. No data is deleted | Owner: "This organization is suspended. Reason: <category>. Contact support@<domain>." Other members: "This organization is unavailable." |
| A6 | Reactivate | Super Admin reactivates with a reason. Status returns to `active` (paid) or `read_only` (unpaid) | Owner gets an email |
| A7 | Extend trial | Up to 14 days per extension, at most 2 extensions, reason required ([workflow 06](06-subscription-and-billing.md), A2) | Owner gets an email with the new end date |
| A8 | Change plan by hand | Used for corrections and Enterprise. If the organization pays through a provider, the change is applied through the billing module so the provider and our records stay the same | Owner gets a plan change email |
| A9 | Lock a user | User status `locked`, all refresh tokens revoked, active web sessions end at once, desktop at the next token refresh (within 15 minutes) | User: "Your account is locked. Contact support." |
| A10 | Edit plan catalogue | Changes are saved as a draft, previewed, then published as a new version. Existing subscriptions keep their terms until renewal after 30 days' notice ([workflow 06](06-subscription-and-billing.md), BR-20) | Pricing page updates after publish |
| A11 | Raise `min_supported` | Desktop apps below it must update before syncing or starting agent sessions ([workflow 09](09-release-and-deployment.md)). The console shows how many active devices are below the new value before saving | Desktop: "Update required to keep using MobPilot." |
| A12 | Incident | Super Admin opens an incident with severity, affected components and a first message. The status page updates within 15 minutes of detection for Sev1 and Sev2. An in-app banner can be shown | Customers see the status page and the banner |
| E1 | Staff sign-in from an IP outside the allow-list | Request blocked at the edge; logged and alerted | "Access denied." |
| E2 | Staff without MFA | Sign-in refused until MFA is enrolled | "Set up two-step verification to continue." |
| E3 | Customer token used on `/admin/v1` | 401, logged, alert on repeated attempts | Nothing useful returned |
| E4 | Staff tries to open project data without an active grant | 403 with "No active support grant", attempt logged | Console: "Request support access to view project data." |
| E5 | Staff tries to change customer project data | Not possible: admin routes have no write endpoints for project data. Any attempt at a customer write route with a staff token is 401 | Nothing |
| E6 | Action without a reason | API returns 400 | Console: "Enter a reason." |
| E7 | Grant expires while a page is open | Next request returns 403 | Console: "Support access ended at <time>." |
| E8 | Staff account offboarded | Staff identity disabled; all staff sessions revoked within 5 minutes | Nothing |

## 6. Business rules

| Id | Rule |
|---|---|
| BR-01 | The console is on a separate domain. It is not reachable from the customer portal domain, and admin cookies are scoped to the admin domain only |
| BR-02 | MFA is required for every staff sign-in. Staff sessions last at most 8 hours and end after 30 minutes without activity. Destructive actions (suspend, plan change, refund, catalogue publish, `min_supported` change) ask for MFA again if the last MFA check is older than 15 minutes |
| BR-03 | Staff access is allowed only from the IP allow-list (office and VPN ranges), enforced at the WAF and again in the API |
| BR-04 | Staff accounts live in a separate identity directory from customers. A staff member who is also a customer uses two different accounts |
| BR-05 | Every Super Admin action needs a reason (at least 10 characters) and is written to `audit_log` with `actor_type = super_admin`, staff id, IP, organization, target, reason and before and after values |
| BR-06 | Without an active support grant, staff see metadata only (section 4.1 step 3). Project names are visible; project content is not |
| BR-07 | Support grants: requested by staff or created by the Owner or an Admin; approved only by the Owner or an Admin of that organization; read-only; scoped to the whole organization or listed projects; 1 to 72 hours, default 24; at most one active grant per staff member per organization; ends automatically; revocable at any time by the Owner or an Admin |
| BR-08 | During a grant, every view, search and download is audited and listed in the access summary sent when the grant ends |
| BR-09 | Super Admins can never change customer project data (data model 5.3). Account-level actions (lock user, suspend organization, change plan) are allowed with a reason |
| BR-10 | Suspension never deletes data. Deletion of an organization by staff happens only on a verified legal request or the Owner's written request, needs two Super Admins, and follows the deletion process in [05-security-and-compliance.md](../05-security-and-compliance.md) |
| BR-11 | Trial extension: up to 14 days each, at most 2 per organization without management approval |
| BR-12 | Dashboards: MRR counts active paid subscriptions normalized to one month (yearly / 12), in INR and USD separately and in a combined INR view at a monthly fixed rate. Trial conversion = organizations that paid within 30 days of trial end / organizations whose trial ended in the period. Margin per organization = revenue - AI provider cost - storage cost estimate, per month |
| BR-13 | Dashboard figures come from stored records (`subscriptions`, `invoices`, `usage_events`, `usage_monthly`), never from estimates typed in by staff |
| BR-14 | Plan catalogue changes are versioned. A published version cannot be edited, only replaced by a new version |
| BR-15 | `min_supported` can be raised only to a version that has been on the stable channel for at least 7 days, except for a security fix, which needs a second Super Admin |
| BR-16 | Incident severity: Sev1 (service down or data exposure), Sev2 (major feature broken for many organizations), Sev3 (minor or single organization). Status page update within 15 minutes for Sev1 and Sev2, updates at least every 60 minutes until resolved, post-incident summary within 5 working days for Sev1 |
| BR-17 | A suspected cross-organization data exposure is always Sev1 and follows the breach process in [05-security-and-compliance.md](../05-security-and-compliance.md), including notice duties under the DPDP Act and GDPR |
| BR-18 | Staff access is reviewed every quarter. Unused staff accounts are disabled after 30 days without sign-in |

## 7. States

Support grant:

```mermaid
stateDiagram-v2
  [*] --> requested: Staff requests access
  [*] --> active: Owner or Admin creates a grant
  requested --> active: Owner or Admin approves
  requested --> denied: Owner or Admin denies
  requested --> expired: No answer in 72 hours
  active --> ended: expires_at reached
  active --> revoked: Owner or Admin revokes
  active --> ended: Staff closes the grant
  denied --> [*]
  expired --> [*]
  ended --> [*]
  revoked --> [*]
```

Organization status changes made from the console follow the state diagram in [workflow 06, section 7](06-subscription-and-billing.md#7-states) (`suspended` and reactivation).

## 8. API endpoints (proposed)

All routes are under `/admin/v1`, need a staff token with MFA, and are reachable only from the allow-listed IPs. The exception is the customer side of support grants, under `/cloud/v1`.

| Method | Path | Who can call | Purpose |
|---|---|---|---|
| GET | /admin/v1/orgs?query= | Super Admin, Support agent | Search organizations |
| GET | /admin/v1/orgs/{id} | Super Admin, Support agent | Organization metadata, plan, usage totals, sync health |
| POST | /admin/v1/orgs/{id}/suspend | Super Admin | Suspend with reason |
| POST | /admin/v1/orgs/{id}/reactivate | Super Admin | Reactivate with reason |
| POST | /admin/v1/orgs/{id}/trial-extension | Super Admin | Extend trial with reason |
| POST | /admin/v1/orgs/{id}/plan | Super Admin | Change plan with reason |
| POST | /admin/v1/orgs/{id}/notes | Super Admin, Support agent | Add an internal note |
| GET | /admin/v1/users?query= | Super Admin, Support agent | Search users |
| GET | /admin/v1/users/{id} | Super Admin, Support agent | User metadata, memberships, sessions |
| POST | /admin/v1/users/{id}/lock | Super Admin | Lock with reason; revokes sessions |
| POST | /admin/v1/users/{id}/unlock | Super Admin | Unlock with reason |
| POST | /admin/v1/users/{id}/resend-verification | Super Admin, Support agent | Resend the verification email |
| POST | /admin/v1/orgs/{id}/support-grants | Super Admin, Support agent | Request a support grant |
| POST | /admin/v1/support-grants/{id}/close | The staff member holding the grant | End a grant early |
| GET | /admin/v1/orgs/{id}/projects/{pid}/{resource} | Staff member with an active grant covering the project | Read-only project data |
| GET | /cloud/v1/support-grants | Owner, Admin | List requests and grants for the organization |
| POST | /cloud/v1/support-grants | Owner, Admin | Create a grant without a staff request |
| POST | /cloud/v1/support-grants/{id}/approve | Owner, Admin | Approve (may narrow scope or time) |
| POST | /cloud/v1/support-grants/{id}/deny | Owner, Admin | Deny |
| POST | /cloud/v1/support-grants/{id}/revoke | Owner, Admin | Revoke an active grant |
| GET | /admin/v1/metrics/revenue | Super Admin, Finance viewer | MRR, trials, conversion, churn |
| GET | /admin/v1/metrics/ai-cost | Super Admin, Finance viewer | AI cost and margin per organization |
| GET | /admin/v1/health | Super Admin, Support agent | API, sync, gateway, queue health summary |
| GET, POST | /admin/v1/plans | Super Admin | List plans, create a draft version |
| POST | /admin/v1/plans/versions/{v}/publish | Super Admin | Publish a catalogue version |
| GET, POST | /admin/v1/app-versions | Super Admin | List and publish app version records |
| PATCH | /admin/v1/app-versions/{version} | Super Admin | Change channel, rollout percentage, pull a release |
| PUT | /admin/v1/app-versions/min-supported | Super Admin | Set `min_supported` per channel |
| POST | /admin/v1/incidents | Super Admin | Open an incident |
| POST | /admin/v1/incidents/{id}/updates | Super Admin | Post an update to the status page and banner |
| GET | /admin/v1/audit?org_id= | Super Admin | Search the audit log |

## 9. Data touched

| Table | How |
|---|---|
| `organizations` | Read; `status` and `trial_ends_at` updated |
| `users`, `memberships`, `sessions` | Read; `users.status` updated on lock; `sessions.revoked_at` set |
| `subscriptions`, `invoices`, `plans` | Read for dashboards; `plans` written on catalogue publish; `subscriptions` through the billing module on plan change |
| `usage_events`, `usage_monthly`, `usage_packs` | Read for AI cost and margin |
| `support_grants` | Inserted on request; updated on approve, deny, revoke, expiry |
| `app_versions` | Inserted and updated from the console |
| `audit_log` | Every staff action and every view under a grant |
| `notifications` | Grant requests, banners, incident notices |
| Synced project tables (test_cases, bugs, executions, evidence and others) | Read only, only under an active grant, under row-level security for that organization |

Gaps against [03-data-model-and-permissions.md](../03-data-model-and-permissions.md), proposed: a `staff_users` table (or a staff directory) with role and MFA state; `support_grants` needs `status`, `reason`, `ticket_ref`, `requested_by`, `approved_at`, `project_ids`; `incidents` and `org_notes` tables; `audit_log` needs a rule for platform actions that have no organization (for example catalogue publish), such as a separate platform hash chain.

## 10. Emails and notifications

| Trigger | To | Channel |
|---|---|---|
| Support access requested | Owner, Admins | Email + in-app |
| Support access approved, denied, revoked | Requesting staff member | Console notice |
| Support access started | Members who can see the covered projects | In-app banner |
| Support access ended, with access summary | Owner, Admins | Email |
| Organization suspended or reactivated | Owner | Email |
| Trial extended, plan changed by staff | Owner | Email |
| User locked or unlocked | The user | Email |
| Incident opened, updated, resolved | Affected organizations | Status page; in-app banner; email for Sev1 to Owners |
| Staff sign-in from a new device, failed MFA 5 times, blocked IP attempts | Security owner | Alert |
| Health thresholds (section 11) | On-call | Alert |

## 11. Security and abuse checks

- Separate domain, MFA on every sign-in, IP allow-list at the WAF and in the API, short staff sessions (BR-01 to BR-03).
- Staff and customer tokens are signed with different keys and have different audiences, so neither works on the other's routes.
- Admin routes are deployed behind a separate load balancer listener and are not published in the public OpenAPI document.
- No write routes for customer project data exist under `/admin/v1`. This is checked by an automated test that lists every admin route.
- Project data reads under a grant run with the database session set to that organization, so row-level security still applies. A grant for organization A cannot read organization B.
- Every view under a grant is audited. The audit log is insert-only and hash-chained, so staff cannot remove their own entries.
- Search results show emails and names only to staff roles that need them; exports of user lists are not offered.
- Health dashboard thresholds that alert on-call: API 5xx above 1% for 5 minutes; API p95 above 800 ms for 10 minutes; sync backlog older than 15 minutes for any organization or above 10,000 items in total; gateway errors above 2% for 5 minutes; queue age above 5 minutes; webhook processing failures above 10 in an hour.
- Quarterly staff access review and 30-day dormant account disable (BR-18).

## 12. Acceptance criteria

| Id | Given | When | Then |
|---|---|---|---|
| WF08-AC-01 | A staff member on an allowed IP without MFA | They try to sign in | Sign-in is refused until MFA is set up |
| WF08-AC-02 | A staff member with MFA on a non-allowed IP | They open the console | The request is blocked at the edge and an alert is raised |
| WF08-AC-03 | A customer Owner's access token | It is used on any `/admin/v1` route | 401 on every route (checked by an automated test over all admin routes) |
| WF08-AC-04 | A staff token | It is used on a customer `/cloud/v1` project route | 401 |
| WF08-AC-05 | A staff member with no active grant | They open an organization | They see metadata only; any project content route returns 403 and is logged |
| WF08-AC-06 | A support grant request for 24 hours | The Owner approves it with 4 hours | The grant is active for 4 hours, read-only, and ends automatically at the 4-hour mark without any staff action |
| WF08-AC-07 | An active grant | The staff member views 3 test cases and downloads 1 evidence file | 4 `audit_log` entries exist with the grant id, and all 4 appear in the access summary email |
| WF08-AC-08 | An active grant | An Admin revokes it | The next staff request returns 403 within 5 seconds |
| WF08-AC-09 | An active grant for organization A | The staff member requests a project id of organization B with A's grant | 404, and row-level security returns no rows |
| WF08-AC-10 | An active grant | The staff member tries any change to project data | No route exists; customer write routes return 401 for staff tokens |
| WF08-AC-11 | A Super Admin | They suspend an organization without a reason | 400; with a reason, the organization becomes `suspended`, the Owner is emailed, and the audit log has the reason, before and after values |
| WF08-AC-12 | A suspended organization | A QA Tester opens the desktop app | The app shows "This organization is unavailable"; no sync or agent session starts; no data is deleted |
| WF08-AC-13 | A Support agent (sub-role) | They call suspend, plan change, refund or catalogue publish | 403 for each |
| WF08-AC-14 | A Super Admin locks a user | The user has a web session and a desktop session | Web access ends at once; desktop access ends within 15 minutes |
| WF08-AC-15 | Subscriptions and invoices in staging | The revenue dashboard is opened | MRR equals the sum of active subscriptions normalized to monthly, and matches a SQL check to the paisa or cent |
| WF08-AC-16 | Usage events for an organization | The AI cost dashboard is opened | Cost per organization equals the sum of `usage_events.cost_usd` for the period |
| WF08-AC-17 | A new plan catalogue version | It is published | New checkouts use it; existing subscriptions keep their terms; the published version cannot be edited |
| WF08-AC-18 | `min_supported` raised to a version 3 days on stable | A Super Admin saves it without a security-fix flag | The change is refused (BR-15) |
| WF08-AC-19 | A Sev1 incident | It is opened in the console | The status page shows it and the in-app banner appears for affected organizations within 15 minutes |

## 13. Open questions

1. Do we need staff sub-roles (Support agent, Finance viewer) at launch, or is one Super Admin role enough? The data model has only Super Admin; least privilege suggests sub-roles.
2. Staff identity: the same managed identity provider as customers with a separate tenant or pool, or the company directory (for example Google Workspace or Microsoft Entra) with SSO?
3. Should the console be its own app or a protected area of the portal on a separate domain (architecture 3.11 allows both)? This document assumes its own app.
4. Can a Support agent see project names without a grant? Names may contain client names. Proposed yes; confirm with legal.
5. Should a QA Lead be able to approve a grant limited to their own project? The permission matrix allows only Owner and Admin.
6. Which status page tool (hosted or self-hosted)?
7. Is a fixed monthly INR/USD rate acceptable for the combined MRR view, or should Finance supply rates?
8. Should support grants allow the staff member to see AI prompts and responses? Today the gateway does not store them (workflow 07, BR-13), so there is nothing to show unless debug capture was on.
