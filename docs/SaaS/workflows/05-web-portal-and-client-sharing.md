# Workflow 05: Web portal and client sharing

| | |
|---|---|
| Version | 0.1 draft |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Related | [Scope of work](../01-scope-of-work.md) (section 5.5), [Target architecture](../02-target-architecture.md) (sections 1, 3.4, 3.6), [Data model and permissions](../03-data-model-and-permissions.md) (sections 2.1, 4, 5.2), [Database design](../../DATABASE_DESIGN.md) (sections 5.4, 6), [Team invites and roles](02-team-invites-and-roles.md), [Desktop sign-in and licensing](03-desktop-sign-in-and-licensing.md), [Cloud sync and migration](04-cloud-sync-and-migration.md), [Subscription and billing](06-subscription-and-billing.md), [AI gateway and usage](07-ai-gateway-and-usage.md) |

## 1. Purpose and scope

The web portal is the browser view of an organization's MobPilot data. Managers, leads, testers and clients use it to see quality status without installing the desktop app.

The portal shows data that the desktop apps have synced ([workflow 04](04-cloud-sync-and-migration.md)). It does not test anything. Test execution, devices, emulators, browsers under test and the AI agent stay on the desktop (architecture principle 1).

In scope:
- organization dashboard;
- project view: requirements and coverage, test cases, runs and results, bugs with evidence;
- reports: create from stored results, view, download PDF;
- client sharing: invite a Viewer / Client to projects, and share links with expiry, revocation and view count (share links and their optional password are a **proposal**);
- comments on bugs and reports (**should**);
- settings pages, each shown only to the roles allowed by the [permission matrix](../03-data-model-and-permissions.md#5-permission-matrix);
- a page and route map.

Out of scope:
- Sign-up and organization creation ([workflow 01](01-signup-organization-trial.md)).
- The invitation flow itself ([workflow 02](02-team-invites-and-roles.md)). This workflow covers when a Viewer is invited and what they see after accepting.
- Billing pages in detail ([workflow 06](06-subscription-and-billing.md)) and AI usage pages in detail ([workflow 07](07-ai-gateway-and-usage.md)).
- The Super Admin console ([workflow 08](08-super-admin-and-support.md)).

**What the portal cannot do.** These stay on the desktop and the portal shows a short note with a link to download the app where a user might look for them:

| Not in the portal | Why |
|---|---|
| Run tests, scripts or suites; start, pause or stop executions | Testing stays on the customer's machine and devices |
| Start agent sessions (kickoff, explore, generate, heal, chat, security, insights) | The agent runs on the desktop through the AI gateway |
| Connect or control Android devices, emulators or browsers | The cloud never connects to customer devices |
| Capture screenshots, videos, logs or traces | Evidence is captured by the desktop runners |
| Write or edit scripts, heal locators, change visual baselines | These need a device and a run to verify |
| Generate test cases or reports with AI | No AI call is made from the portal |
| Run the build audit on an APK | Runs on the desktop |
| Approve risky agent actions | Approvals belong to a running desktop session |

In the MVP the portal is read-only for testing data. The only writes from the portal are: reports, share links, Viewer invitations, project client access, comments, and organization and account settings. Editing bugs, approving test cases and filing bugs to Jira or ClickUp from the portal are **should** items for later (see Q1); when added they use the same revision and conflict rules as the desktop (workflow 04).

## 2. Actors

| Actor | What they do in the portal |
|---|---|
| Owner | Everything an Admin does, plus billing changes, data export, organization deletion, ownership transfer |
| Admin | All projects. Members, project access, integrations, audit log, share links, Viewer invitations, restore deleted items, AI usage, view billing |
| QA Lead | Projects they are a member of: dashboards, data, reports, share links, Viewer invitations, project client access settings. AI usage for their projects |
| QA Tester | Projects they are a member of: dashboards, data, create reports, comments. Own AI usage |
| Viewer / Client (invited) | Signs in. Sees only the projects they were invited to, and in those only what the project's client access settings allow. Can comment on shared bugs and reports (should) |
| Share link visitor (no account) | Opens one report or one project dashboard through a share link. Nothing else |
| Report worker | Background job that builds the report data snapshot and renders the PDF |
| Cloud API | Checks role, project membership, organization status and plan limits on every request |

## 3. Preconditions

1. The organization exists and its status is `trial`, `active`, `past_due` or `read_only`. A `suspended` or `deleted` organization shows only a notice.
2. The user has a verified account and an `active` membership, or holds a valid share link.
3. Project data has been synced from at least one desktop. Numbers in the portal are as of the last sync; unsynced local work is not visible.
4. Coverage and pass rate use the same definitions as the desktop (DATABASE_DESIGN section 6, `@mobpilot/coverage`), computed by the cloud from stored rows.
5. Evidence files are visible only after the uploading desktop has sent them and the blob is `verified` (workflow 04, BR-33).

## 4. Main flow

### 4.1 Page and route map

The portal is a single-page app. Routes are proposed; the domain is not decided yet (Q9). `:org` is the organization slug.

| Route | Page | Who can open it |
|---|---|---|
| `/sign-in`, `/sign-up`, `/forgot-password` | Account entry (workflow 01) | Anyone |
| `/invite/:token` | Accept invitation (workflow 02) | Invitee |
| `/orgs` | Organization switcher (when the user has more than one) | Any signed-in user |
| `/o/:org` | Organization dashboard | Owner, Admin, QA Lead, QA Tester (Viewers are sent to `/o/:org/client`) |
| `/o/:org/projects` | Project list | Owner, Admin (all), QA Lead, QA Tester (member projects) |
| `/o/:org/p/:project` | Project overview | Owner, Admin, project members |
| `/o/:org/p/:project/coverage` | Requirements and coverage by module | Owner, Admin, project members |
| `/o/:org/p/:project/test-cases` | Test case list (Mobile / Web filter) | Owner, Admin, project members |
| `/o/:org/p/:project/test-cases/:id` | Test case detail with result history | Owner, Admin, project members |
| `/o/:org/p/:project/runs` | Executions list | Owner, Admin, project members |
| `/o/:org/p/:project/runs/:id` | Execution detail: attempts, results, evidence | Owner, Admin, project members |
| `/o/:org/p/:project/bugs` | Bug list | Owner, Admin, project members |
| `/o/:org/p/:project/bugs/:id` | Bug detail with evidence and comments | Owner, Admin, project members |
| `/o/:org/p/:project/reports` | Report list | Owner, Admin, project members |
| `/o/:org/p/:project/reports/new` | Create report | Owner, Admin, QA Lead, QA Tester (member) |
| `/o/:org/p/:project/reports/:id` | Report view, PDF download, share | Owner, Admin, project members |
| `/o/:org/p/:project/documents` | Scope documents (metadata, download) | Owner, Admin, project members |
| `/o/:org/p/:project/settings` | Project members, client access, share links | Owner, Admin, QA Lead (member). QA Tester sees members read-only |
| `/o/:org/client` | Client home: projects shared with this Viewer | Viewer / Client |
| `/o/:org/client/p/:project` | Client project dashboard | Viewer with access to the project |
| `/o/:org/client/p/:project/reports/:id` | Shared report | Viewer with access, report published |
| `/o/:org/client/p/:project/bugs/:id` | Shared bug (only if client access allows bugs) | Viewer with access |
| `/s/:linkId#k=<secret>` | Share link view (report or dashboard) | Anyone with a valid link (proposal) |
| `/o/:org/settings/general` | Organization name, logo, time zone | View: Owner, Admin, QA Lead, QA Tester. Edit: Owner, Admin |
| `/o/:org/settings/members` | Members, roles, invitations (workflow 02) | Owner, Admin |
| `/o/:org/settings/integrations` | Jira and ClickUp connections | Owner, Admin |
| `/o/:org/settings/billing` | Plan, payment method, invoices (workflow 06) | Owner (edit), Admin (view) |
| `/o/:org/settings/usage` | AI usage (workflow 07) and storage use | Owner, Admin (all), QA Lead (own projects), QA Tester (own usage) |
| `/o/:org/settings/share-links` | All share links in the organization | Owner, Admin. QA Lead sees links of their projects |
| `/o/:org/settings/audit-log` | Audit log with filters and CSV export | Owner, Admin |
| `/o/:org/settings/deleted` | Recently deleted items, restore within 30 days (workflow 04, BR-20) | Owner, Admin |
| `/o/:org/settings/support-access` | Grant or revoke MobPilot support access (workflow 08) | Owner, Admin |
| `/o/:org/settings/data` | Export all data, delete organization | Owner |
| `/account/profile` | Name, avatar, time zone | Any signed-in user |
| `/account/notifications` | Email preferences per event | Any signed-in user |
| `/account/security` | Password, sessions, sign out of all devices | Any signed-in user |

A route the user cannot open returns the same "Page not found" as a route that does not exist. The portal never reveals that a project or organization exists to someone who has no access.

### 4.2 Organization dashboard

1. The user signs in and lands on the last organization they used (or picks one at `/orgs`).
2. The portal calls the dashboard endpoint. The API returns figures only for projects the user can see.
3. The dashboard shows, per project: pass rate, test cases executed of total, requirement coverage, open bugs by severity (Critical, High, Medium, Low), last execution time, and "Last synced" time with the name of the desktop user who synced last.
4. Below the projects it shows the 10 most recent executions across those projects with status and counts.
5. Owners and Admins also see seats used, storage used and AI usage this month, with links to the settings pages.
6. Each figure links to the page it comes from (for example, the open Critical bug count opens the bug list filtered to Critical and open).

### 4.3 Project view

1. **Overview**: the same figures as the dashboard card, a pass rate trend for the last 30 days (one point per day, from stored results), and the latest 5 executions.
2. **Coverage**: requirements grouped by module, each with linked cases, executed, passed, failed, blocked or error, using the coverage query in DATABASE_DESIGN section 6. A requirement is "verified" only when every linked case's latest result is PASS. Ambiguous requirements show their open question.
3. **Test cases**: list with code, title, module, type, priority, platform (Mobile, Web, Mobile + web), basis, latest result and date. Filters for module, priority, latest result and platform. Opening a case shows its fields, linked requirements, linked bugs, the scripts that cover it (names only), and every result in time order with the execution and evidence.
4. **Runs and results**: executions with script, version, target, trigger, state, start and duration. Opening one shows each attempt and each result with its required comment, failure class and evidence.
5. **Bugs**: list with code, title, severity, priority, status, module, surface (App or Web), linked test case and external ticket. Opening a bug shows steps, expected, actual, environment, the annotated screenshot first, then the other evidence, highlighted regions, and the Jira or ClickUp link.
6. **Evidence**: when the user opens a screenshot, video, log or trace, the portal asks for a pre-signed download URL (15 minutes). Images and videos play in the page; logs show the first 1 MB as text with a download button for the full file. Evidence that is not uploaded yet shows "Stored on Priya's machine. Not uploaded yet".

### 4.4 Reports

1. A QA Tester, QA Lead, Admin or Owner opens "Create report" and picks the type and scope:
   - **Test execution report**: one execution, a suite cycle, or a date range;
   - **Coverage report**: all requirements of the project or of chosen modules;
   - **Bug report**: bugs filtered by status, severity, module, date.
2. The API checks permission and queues the report worker. The report row is created with state `generating`.
3. The worker reads only stored rows (results, requirements, links, bugs, evidence metadata), computes every figure with the shared coverage module, and saves a data snapshot: the figures plus the ids of every row used. The snapshot is never changed afterwards.
4. The worker renders the PDF from the snapshot, stores it as a blob (workflow 04, BR-29), and sets the report to `ready`. Target: under 60 s for a project with 1,000 test cases.
5. The user views the report in the page (from the snapshot) and downloads the PDF through a pre-signed URL.
6. A QA Lead, Admin or Owner can **publish** the report to the project's Viewers, create a share link for it, or both.
7. Reports made on the desktop (for example a bug report PDF export) sync as report rows with their PDF (workflow 04) and appear in the same list, marked "Made on desktop".

```mermaid
sequenceDiagram
  autonumber
  participant U as QA Tester
  participant P as Web portal
  participant A as Cloud API
  participant Q as Job queue
  participant W as Report worker
  participant DB as Postgres
  participant S3 as Object storage
  U->>P: Create test execution report, last 7 days
  P->>A: POST /projects/{project_id}/reports
  A->>A: Role, project membership, org status
  A->>DB: Insert report, state generating
  A->>Q: Queue render job
  A-->>P: 202 report id
  Q->>W: Job
  W->>DB: Read stored results, cases, bugs with app.org_id set
  W->>W: Compute figures with the coverage module
  W->>DB: Save data snapshot and row ids
  W->>S3: Store PDF blob by SHA-256
  W->>DB: State ready
  P->>A: GET /reports/{report_id}
  A-->>P: Snapshot, state ready
  U->>P: Download PDF
  P->>A: GET /reports/{report_id}/pdf
  A-->>P: Pre-signed URL, 15 min
  P->>S3: GET PDF
```

### 4.5 Invite a Viewer / Client to projects

1. An Owner or Admin (any project), or a QA Lead (own projects), opens project settings and picks "Invite client".
2. They enter emails and pick projects. The invitation flow and its checks (Viewer cap, 7-day expiry) are in workflow 02.
3. Before sending, they review the project's **client access** settings (proposal): which sections a Viewer may see. Defaults:

   | Section | Default for Viewers |
   |---|---|
   | Project dashboard (figures, trend, coverage summary) | On |
   | Published reports | On |
   | Requirements and coverage detail | Off |
   | Test cases and results | Off |
   | Bugs (title, severity, status, steps) | Off |
   | Evidence on shared bugs and reports | Off |
   | Scope documents | Off, cannot be turned on for documents of kind `credentials` |
   | Comments marked "Client" | On (should) |

4. The Viewer accepts the invitation and lands on `/o/:org/client`. They see only the projects they were invited to and, in each, only the sections that are on.
5. A change to client access takes effect on the Viewer's next request (no cache longer than 60 s).

### 4.6 Share link (proposal)

1. A QA Lead (own project), Admin or Owner opens a report or the project dashboard and picks "Share link".
2. They set the expiry (default 14 days, from 1 hour to 90 days), optionally a password and optionally a view limit, and whether evidence is included.
3. The API creates the `share_links` row. The secret is 32 random bytes. Only its SHA-256 hash is stored. The link has the form `/s/<link_id>#k=<secret>`, so the secret is in the URL fragment and is never sent to servers in the request line or in a Referer header.
4. The portal shows the link once, with a copy button. It cannot be shown again; the creator can make a new link.
5. A visitor opens the link. The page reads the secret from the fragment and sends it in the body of `POST /public/share/{link_id}/open`, with the password if there is one.
6. The API checks: hash matches (constant-time compare), not revoked, not expired, view limit not reached, organization not `suspended` or `deleted`, target not deleted, password correct. It increases `view_count` (once per visitor per 30 minutes) and returns a share session token valid for 60 minutes and only for this link's content.
7. The visitor sees a read-only page: for a report, the frozen snapshot and the PDF download; for a dashboard, the live project figures. If evidence is included, images and videos load through 15-minute pre-signed URLs. There is no navigation to anything else.
8. Every later request with the share session token checks the link again, so a revocation works on the next request.
9. The creator, a QA Lead of the project, an Admin or the Owner can see view count and last view time, extend the expiry (still at most 90 days from creation), or revoke.

```mermaid
sequenceDiagram
  autonumber
  participant L as QA Lead
  participant P as Web portal
  participant A as Cloud API
  participant V as Visitor browser
  L->>P: Share report, expiry 14 days, password on
  P->>A: POST /share-links
  A->>A: Role, project membership, org not read_only
  A->>A: Make secret, store hash and password hash
  A-->>P: link_id and secret, shown once
  L-->>V: Sends link to client
  V->>A: POST /public/share/{link_id}/open with secret and password
  A->>A: Hash, revoked, expiry, view limit, org status, password
  A-->>V: Share session token, 60 min, this link only
  V->>A: GET /public/share/{link_id}/content
  A-->>V: Report snapshot
  L->>P: Revoke link
  P->>A: DELETE /share-links/{link_id}
  V->>A: GET /public/share/{link_id}/content
  A-->>V: 410 This link is no longer available
```

### 4.7 Comments (should)

1. On a bug or a report, a project member writes a comment (plain text, up to 4,000 characters) and can mention project members with `@`.
2. Each comment is **Team** (default for members) or **Client**. Viewers see only Client comments, and their own comments are always Client.
3. Mentioned users get an in-app notification and, if they chose it, an email.
4. Authors can edit their comment for 15 minutes and delete it at any time. Owners and Admins can delete any comment. A deleted comment shows "Comment deleted" and is kept as a tombstone in the audit trail.
5. Comments sync to the desktop (workflow 04) as insert-only rows with a single-author edit, so they do not conflict.
6. Share link visitors cannot comment.

## 5. Alternative and error flows

| Id | Situation | What the system does | What the user sees |
|---|---|---|---|
| A1 | User belongs to several organizations | Org switcher; each organization's data is loaded only after the switch, with a new token for that organization | Organization name and logo in the header, switcher menu |
| A2 | Viewer signs in | Sent to `/o/:org/client`. Member routes return "Page not found" | Client home with the shared projects only |
| A3 | Project has no synced data yet | Empty states | "No results yet. Results appear here after a tester runs tests in the MobPilot desktop app." with a download link |
| A4 | Evidence not uploaded yet | Placeholder | "Stored on Priya's machine. Not uploaded yet (last seen 2 h ago)" |
| A5 | Desktop has unsynced work | Portal shows the last sync time per project | "Last synced 3 h ago from Priya's desktop" |
| A6 | Report published to Viewers | Viewers of the project get an in-app notice and, if chosen, an email | "New report: Sprint 14 test execution" |
| A7 | Share link extended | `expires_at` moved, at most 90 days after creation | "Link now expires on 20 Dec 2026" |
| A8 | Organization `read_only` | Viewing, downloads, existing share links and Viewer access keep working. New reports, share links, invitations and comments are refused | Banner: "This organization is read-only." Buttons disabled with the reason |
| A9 | Shared report regenerated | A new report is a new snapshot. Existing links keep showing the old snapshot | "This link shows the report as of 18 Nov 2026" |
| E1 | User opens a project they are not a member of | 404 | "Page not found" |
| E2 | Viewer opens a section that client access has off | 404 | "Page not found" |
| E3 | Share link expired | 410 | "This link has expired. Ask the person who shared it for a new one." No project or organization name shown |
| E4 | Share link revoked | 410 | "This link is no longer available." |
| E5 | Wrong share link password 5 times in 15 minutes from one IP | Link locked for that IP for 15 minutes. Creator notified after 20 failures in a day | "Too many attempts. Try again in 15 minutes." |
| E6 | View limit reached | 410 | "This link has reached its view limit." |
| E7 | Organization `suspended` or `deleted` | All links and Viewer access stop | "This link is not available." |
| E8 | Target report or project deleted or archived | Link stops | "This link is no longer available." |
| E9 | Report worker fails | State `failed`, retried twice, then the creator is notified | "Report could not be created. Try again or contact support." with a reference id |
| E10 | Pre-signed URL expired while the page was open | Portal asks for a new URL and retries once | Nothing, or "Reload to view this file" |
| E11 | Session expired | Refresh token used; if that fails, sign-in page with return path | "Please sign in again" |
| E12 | Member removed or role changed while the page is open | Next API call returns 403 or 404 | "You no longer have access to this project" |
| E13 | Plan does not include a feature (for example a future Enterprise-only report) | 403 with `plan_feature` | "Available on the Business plan" for Owner; "Ask your Owner" for others |
| E14 | User tries to start a test from a link in a notification | Portal has no run action | "Tests run in the MobPilot desktop app" with a link to open the app or download it |
| E15 | Storage full when a report PDF is stored | Report data snapshot is kept, PDF not stored, state `ready_no_pdf` | "Report saved. PDF not stored because cloud storage is full." |

## 6. Business rules

**Numbers and sources**

| Id | Rule |
|---|---|
| BR-01 | Every figure in the portal and in a report comes from stored rows (test_results, requirements, links, bugs, executions) through the shared coverage module. No figure is ever taken from AI-written text (SOW 5.5, ARCHITECTURE_V2 section 11) |
| BR-02 | Pass rate = PASS ÷ (PASS + FAIL + BLOCKED + ERROR) over the latest result of each test case in the selected scope. SKIPPED and not executed cases are shown as separate counts, not in the rate. Default scope: the last 30 days |
| BR-03 | "Not executed" is never stored; it is a case without a result in the scope (DATABASE_DESIGN 5.4). Legacy statuses from the JSON import are shown as "legacy, unverified" and never counted as executed |
| BR-04 | Results recorded manually by the agent are labelled "manual (agent)" in every list and report |
| BR-05 | AI-written text (for example a bug's root cause hypothesis or an insights narrative) is shown only in a block labelled "Written by the AI agent. Not used for any figure". Report templates have no field where AI text can supply a number |
| BR-06 | Portal figures for a project must equal the desktop figures for the same scope once both are synced (S2 exit criterion). A nightly check compares them for test projects |
| BR-07 | Dates are shown in the user's time zone, or the organization's if the user has none. Reports state the time zone used |

**Pages and performance**

| Id | Rule |
|---|---|
| BR-08 | Lists load 50 rows per page; the test case list handles 1,000 cases with virtual scrolling. Dashboard and list API calls: p95 under 300 ms (architecture section 6) |
| BR-09 | Dashboard figures may be up to 60 s older than the latest synced row |
| BR-10 | Logs display at most the first 1 MB in the page; the full file is a download |

**Reports**

| Id | Rule |
|---|---|
| BR-11 | A report is a frozen snapshot: figures and the ids of the rows used. Later results do not change it. To update, create a new report |
| BR-12 | Report rendering target: under 60 s for 1,000 test cases and 5,000 results. Maximum PDF size 50 MB; above that, evidence images are linked instead of embedded |
| BR-13 | Create report: Owner, Admin, QA Lead, QA Tester on member projects. Publish to Viewers and create share links: Owner, Admin, QA Lead on member projects (data model 5.2). Delete report: the creator, QA Lead of the project, Admin, Owner |
| BR-14 | Shared and published PDFs carry a footer: organization name, report id, generation time, and "Shared with clients" when published or linked |

**Client access**

| Id | Rule |
|---|---|
| BR-15 | A Viewer sees only projects they are invited to, and in each only the sections that client access allows (section 4.5 defaults). The filter is applied by the API, never only by hiding UI |
| BR-16 | Documents of kind `credentials`, environment settings, scripts, agent instructions, AI usage, audit log and member lists are never visible to Viewers or share link visitors |
| BR-17 | The number of Viewers per organization follows the plan's Viewer cap: 50 on Free Trial and Team, 500 on Business, custom on Enterprise (workflow 06 plan table, workflow 02 Q4). Viewers do not use a seat |

**Share links (proposal)**

| Id | Rule |
|---|---|
| BR-18 | Targets: one report or one project dashboard (`share_links.target_type` = `report` or `dashboard`) |
| BR-19 | Expiry: default 14 days, minimum 1 hour, maximum 90 days after creation. No link without an expiry |
| BR-20 | Secret: 32 random bytes, base64url, in the URL fragment. Stored only as SHA-256 hash. Shown once |
| BR-21 | Optional password: at least 10 characters, stored as an Argon2id hash, never shown again. 5 wrong attempts per IP in 15 minutes lock that IP out of the link for 15 minutes |
| BR-22 | Optional view limit: 1 to 1,000 views. `view_count` counts a visitor once per 30 minutes |
| BR-23 | Share session token: 60 minutes, valid only for that link's content. Every request re-checks revocation, expiry and organization status |
| BR-24 | Revocation takes effect on the next request. Share pages are sent with `Cache-Control: no-store` so no CDN or browser cache keeps them |
| BR-25 | Report links show the frozen snapshot. Dashboard links show live figures and, unless evidence is included, no evidence, no bug steps and no names of testers |
| BR-26 | At most 100 active share links per project (proposed). The organization's share link page lists all of them with creator, target, expiry, views and state |
| BR-27 | In `read_only`, existing links work and no new links can be created. In `suspended` or `deleted`, no link works |

**Comments (should)**

| Id | Rule |
|---|---|
| BR-28 | Plain text only, up to 4,000 characters, shown escaped (no HTML, no Markdown rendering in the MVP) |
| BR-29 | Visibility `team` or `client`. Viewers see and write only `client` comments |
| BR-30 | Edit by the author within 15 minutes; delete by the author any time, by Owner or Admin for any comment. Deleted comments become tombstones |
| BR-31 | Up to 30 comments per user per minute |

## 7. States

### 7.1 Share link

```mermaid
stateDiagram-v2
  [*] --> active: Created by QA Lead, Admin or Owner
  active --> active: Viewed, view_count increases
  active --> active: Expiry extended, at most 90 days from creation
  active --> locked_for_ip: 5 wrong passwords in 15 min from one IP
  locked_for_ip --> active: 15 min passed
  active --> expired: expires_at reached
  active --> exhausted: View limit reached
  active --> revoked: Revoked by creator, QA Lead, Admin or Owner
  active --> unavailable: Org suspended or deleted, or target deleted
  unavailable --> active: Org reactivated and target exists, before expiry
  expired --> [*]
  exhausted --> [*]
  revoked --> [*]
```

`locked_for_ip` applies per IP address, not to the link as a whole.

### 7.2 Report

```mermaid
stateDiagram-v2
  [*] --> generating: Created in portal or synced from desktop
  generating --> ready: Snapshot and PDF stored
  generating --> ready_no_pdf: Snapshot stored, storage full
  generating --> failed: Worker failed after 2 retries
  failed --> generating: User retries
  ready_no_pdf --> ready: PDF stored after space added
  ready --> published: Published to project Viewers
  published --> ready: Unpublished
  ready --> deleted: Deleted
  published --> deleted: Deleted, links stop
  deleted --> ready: Restored within 30 days by Owner or Admin
```

## 8. API endpoints (proposed)

All paths are under `/cloud/v1`. Every call except `/public/...` needs a valid access token. The organization comes from the token. "Member" means a member of that project, or Owner or Admin.

| Method | Path | Who can call | Purpose |
|---|---|---|---|
| GET | /orgs/{org_id}/dashboard | Owner, Admin, QA Lead, QA Tester | Per-project figures and recent executions for projects the caller can see |
| GET | /orgs/{org_id}/projects | Owner, Admin, QA Lead, QA Tester, Viewer (shared only) | Project list for the caller |
| GET | /projects/{project_id}/overview | Member; Viewer if dashboard is on | Figures, 30-day trend, latest executions |
| GET | /projects/{project_id}/coverage | Member; Viewer if coverage detail is on | Requirement coverage by module |
| GET | /projects/{project_id}/test-cases | Member; Viewer if test cases are on | Paged list with latest result |
| GET | /projects/{project_id}/test-cases/{id} | Same as above | Case detail and result history |
| GET | /projects/{project_id}/executions | Member; Viewer if test cases are on | Paged executions |
| GET | /projects/{project_id}/executions/{id} | Same as above | Attempts, results, evidence metadata |
| GET | /projects/{project_id}/bugs | Member; Viewer if bugs are on | Paged bug list |
| GET | /projects/{project_id}/bugs/{id} | Same as above | Bug detail with evidence metadata |
| GET | /projects/{project_id}/documents | Member | Document metadata (no credentials documents for anyone without project write access) |
| POST | /files/download-url | Member; Viewer if evidence is on for that item | Pre-signed GET URL, 15 minutes (workflow 04) |
| GET | /projects/{project_id}/reports | Member; Viewer (published only) | Report list |
| POST | /projects/{project_id}/reports | Owner, Admin, QA Lead, QA Tester (member) | Create a report; returns 202 and the report id |
| GET | /reports/{report_id} | Member; Viewer if published | Snapshot and state |
| GET | /reports/{report_id}/pdf | Same as above | Pre-signed URL for the PDF |
| POST | /reports/{report_id}/publish | Owner, Admin, QA Lead (member) | Publish or unpublish to Viewers |
| DELETE | /reports/{report_id} | Creator, QA Lead (member), Admin, Owner | Delete (tombstone) |
| GET | /projects/{project_id}/client-access | Owner, Admin, QA Lead (member) | Read client access settings |
| PUT | /projects/{project_id}/client-access | Owner, Admin, QA Lead (member) | Change client access settings |
| POST | /orgs/{org_id}/invitations | Owner, Admin; QA Lead for `viewer` on own projects | Invite Viewers (defined in workflow 02) |
| POST | /share-links | Owner, Admin, QA Lead (member) | Create a link for a report or dashboard |
| GET | /share-links?project_id= | Owner, Admin, QA Lead (member) | List links with views and state |
| PATCH | /share-links/{link_id} | Creator, QA Lead (member), Admin, Owner | Extend expiry, change view limit |
| DELETE | /share-links/{link_id} | Creator, QA Lead (member), Admin, Owner | Revoke |
| POST | /public/share/{link_id}/open | Public, rate-limited | Check secret and password, return a share session token |
| GET | /public/share/{link_id}/content | Share session token | Report snapshot or live dashboard figures |
| POST | /public/share/{link_id}/download-url | Share session token | Pre-signed URL for the PDF or included evidence |
| GET | /comments?target_type=&target_id= | Member; Viewer (client comments on shared items) | List comments (should) |
| POST | /comments | Owner, Admin, QA Lead, QA Tester (member); Viewer on shared items | Add a comment (should) |
| PATCH | /comments/{comment_id} | Author, within 15 minutes | Edit (should) |
| DELETE | /comments/{comment_id} | Author, Admin, Owner | Delete (should) |
| GET | /notifications | Any signed-in user | In-app notifications |
| POST | /notifications/{id}/read | Any signed-in user | Mark as read |

## 9. Data touched

From [data model section 2 and 3](../03-data-model-and-permissions.md#2-cloud-tables-new):

| Table | Columns | How |
|---|---|---|
| organizations | `name`, `slug`, `logo_url`, `time_zone`, `status` | Header, switcher, status banners |
| memberships, project_members | `role`, `role_override`, `status` | Access to every page |
| invitations | `role`, `project_ids` | Viewer invitations (workflow 02) |
| share_links | `id`, `org_id`, `project_id`, `target_type`, `target_id`, `token_hash`, `expires_at`, `created_by`, `revoked_at`, `view_count` | Share links |
| projects, requirements, requirement_test_cases, modules, test_cases | display fields | Coverage and test case pages |
| executions, execution_attempts, test_results | status, comment, failure_class, timings | Runs, pass rate, reports |
| evidence, bug_evidence, bugs | metadata, `sha256`, `blob_state` | Bug and evidence pages |
| documents | name, kind, size, sha256 | Documents page |
| notifications | `kind`, `payload`, `read_at` | In-app notices |
| audit_log | `actor_user_id`, `action`, `target_type`, `target_id`, `details` | Audit entries in section 11 |
| plans, subscriptions, usage_monthly | limits and usage | Dashboard tiles for Owner and Admin |

Proposed new tables and columns (not in the data model yet):

| Table or column | Key columns | Purpose |
|---|---|---|
| `reports` | id, org_id, project_id, type, scope (json), state, snapshot (json), row_ids (json), pdf_sha256, published_at, source (portal, desktop), created_by, created_at, revision, deleted_at | Report snapshots |
| `comments` | id, org_id, project_id, target_type (bug, report), target_id, body, visibility (team, client), mentions (json), created_by, created_at, edited_at, deleted_at, revision | Comments (should) |
| `projects.client_access` | json: dashboard, reports, coverage, test_cases, bugs, evidence, documents, client_comments | What Viewers see |
| `share_links` extra columns | password_hash, max_views, include_evidence, last_viewed_at | Share link options |
| `share_link_attempts` | link_id, ip_hash, failed_at | Password lockout (kept 24 h) |

## 10. Emails and notifications

| Event | Who | Channel | Text (short) |
|---|---|---|---|
| Viewer invited | Invitee | Email (workflow 02 template) | "Acme QA invited you to view Checkout app" |
| Report ready | Creator | In-app | "Sprint 14 test execution report is ready" |
| Report failed | Creator | In-app | "Report could not be created" with a reference id |
| Report published | Project Viewers | In-app; email if chosen | "New report shared with you: Sprint 14 test execution" |
| Share link created | Creator | In-app | "Link created. Expires on 11 Dec 2026" |
| Share link expires in 3 days | Creator | Email and in-app | "Your link to Sprint 14 report expires on 11 Dec. Extend or let it expire" |
| Share link first opened | Creator | In-app | "Your link to Sprint 14 report was opened" |
| 20 wrong passwords on a link in a day | Creator, Admins | In-app, email | "Many wrong password attempts on a share link. Consider revoking it" |
| Mention in a comment | Mentioned user | In-app; email if chosen | "Rahul mentioned you on BUG_LOGIN_012" |
| New comment on a bug you reported | Bug author | In-app; email if chosen | "New comment on BUG_LOGIN_012" |
| Run finished, new bug | Project members | In-app; email optional per user (SOW 5.10) | "Checkout smoke run finished: 42 passed, 3 failed" |

Emails never contain share link secrets created by someone else, evidence images, or bug details. They link to the portal, where access is checked.

## 11. Security and abuse checks

1. **Organization isolation.** Every portal request uses the token's organization and Postgres row-level security. Ids from another organization return 404, the same as missing ids. Automated tests call every portal route with a token of organization A and ids of organization B (S1 exit criterion).
2. **Project and Viewer filters on the server.** Project membership and client access are checked by the API for every route and every id, including evidence and report ids inside a page (no insecure direct object references).
3. **Pre-signed URLs** expire in 15 minutes, are issued per file after the same check, and are never stored in the page longer than needed.
4. **Share link secrets** are 256-bit, sent in the URL fragment, stored only as hashes and compared in constant time. Share pages send `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Robots-Tag: noindex`, and a content security policy with `frame-ancestors 'none'`.
5. **Share link scope.** A share session token can read only its link's target. It cannot call member routes, list projects or reach other reports.
6. **Passwords on links** are hashed with Argon2id and rate-limited (BR-21).
7. **Untrusted text.** Bug fields, test results, comments and logs can contain text from the app under test or from the agent. The portal renders all of it as escaped text. Approval bodies and any Markdown are sanitised before display.
8. **Sensitive content.** Credentials documents, environment settings, scripts and agent instructions are never shown to Viewers or link visitors (BR-16). Evidence in shared items is off by default. Logs and HAR files are shown as uploaded (see Q6 on redaction).
9. **Rate limits**: `/public/share/*` 60 requests per minute per IP; `open` 10 per minute per IP per link; report creation 20 per hour per user; download URL requests 600 per minute per user; comments 30 per minute per user.
10. **Audit entries**: `report.created`, `report.published`, `report.unpublished`, `report.deleted`, `share_link.created`, `share_link.extended`, `share_link.revoked`, `share_link.opened` (first open per visitor per day, with a hashed IP), `share_link.password_locked`, `client_access.changed`, `viewer.invited` (workflow 02), `comment.deleted_by_admin`, `evidence.downloaded_via_link`.
11. **Super Admin** has no portal access to customer data without an active support grant (workflow 08), and then only read-only.
12. **Session security.** Portal tokens follow architecture section 3.5 (15-minute access token, rotating refresh token). Cookies, if used, are `HttpOnly`, `Secure` and `SameSite=Lax`, with CSRF protection on writes.

## 12. Acceptance criteria

| Id | Given | When | Then |
|---|---|---|---|
| WF05-AC-01 | A QA Lead who is a member of 2 of 5 projects | They open the organization dashboard | Only those 2 projects appear, with pass rate, executed of total, coverage, open bugs by severity and last sync time |
| WF05-AC-02 | A project synced from the desktop | The same scope is shown on the desktop and in the portal | Pass rate, executed, passed, failed, blocked, coverage and open bug counts are equal |
| WF05-AC-03 | A project with 1,000 test cases | A tester opens the test case list and filters by Web | The first page loads in under 1 s and the filter shows only Web and Mobile + web cases |
| WF05-AC-04 | A bug with an annotated screenshot and a video, both `verified` | A member opens the bug | The screenshot shows first, the video plays, and both load through pre-signed URLs that expire in 15 minutes |
| WF05-AC-05 | Evidence not uploaded yet | A member opens the bug | The page shows "Not uploaded yet" with the uploader's name and no broken image |
| WF05-AC-06 | A QA Tester on a project | They create a test execution report for the last 7 days | The report is ready in under 60 s, its figures match the stored results for that scope, and the PDF downloads |
| WF05-AC-07 | A report that includes an AI-written root cause hypothesis | The report is rendered | The hypothesis is in a block labelled as AI-written and no figure in the report comes from it |
| WF05-AC-08 | A ready report | 20 new results are recorded later | The report and its share links still show the original figures |
| WF05-AC-09 | A QA Tester | They try to create a share link or publish a report through the API | The API refuses with 403 |
| WF05-AC-10 | A Viewer invited to project X with default client access | They sign in | They see only project X, its dashboard and published reports; the test case, bug and documents routes return "Page not found" |
| WF05-AC-11 | A Viewer of project X | They call the API for a bug id of project Y of the same organization, or of another organization | The API returns 404 |
| WF05-AC-12 | A QA Lead turns on bugs in client access | The Viewer reloads within 60 s | Bugs are visible; evidence is still hidden until evidence is turned on |
| WF05-AC-13 | A share link with a 1-hour expiry | It is opened after 61 minutes | The page shows "This link has expired" and no report data is returned |
| WF05-AC-14 | An open share link page | The link is revoked | The next request from that page returns 410 and no more data |
| WF05-AC-15 | A share link with a password | 5 wrong passwords are sent from one IP within 15 minutes | That IP is locked out for 15 minutes; another IP with the right password still opens the link |
| WF05-AC-16 | A share link with a view limit of 3 | It is opened by 4 different visitors | The 4th visitor sees "This link has reached its view limit" and `view_count` is 3 |
| WF05-AC-17 | A share link session token for report R | It is used to call `/projects/{id}/bugs` or another report's content | The API refuses the request |
| WF05-AC-18 | A dashboard share link without evidence | A visitor opens it | They see figures only: no evidence, no bug steps, no tester names |
| WF05-AC-19 | An organization in `read_only` | A visitor opens an existing link and a QA Lead tries to create a new one | The link works; the new link is refused with the read-only message |
| WF05-AC-20 | An organization is suspended | A visitor opens a share link | "This link is not available" and no organization or project name is shown |
| WF05-AC-21 | A comment containing `<script>` and HTML tags | It is shown in the portal | It is displayed as plain text and nothing runs |
| WF05-AC-22 | A Team comment and a Client comment on a shared bug | A Viewer opens the bug | Only the Client comment is visible |
| WF05-AC-23 | Any portal page | A user looks for a way to run a test | There is no run action; pages point to the desktop app |
| WF05-AC-24 | Every share link action | Creating, extending, revoking, first open, password lock | Each has an audit entry with actor (or hashed IP for visitors) and time |
| WF05-AC-25 | A user of organization A | They call every portal route with ids from organization B | Every call returns 404 and the isolation test suite passes in CI |

## 13. Open questions

| Id | Question | Proposed answer |
|---|---|---|
| Q1 | Should the portal allow edits (bug status, test case approval, coverage approval, filing to Jira or ClickUp from the cloud)? | Not in the S2 MVP. Add bug status and test case approval first, using workflow 04 revision rules |
| Q2 | Are share links and their password part of the MVP? | Share links with expiry and revocation: yes (SOW 5.5). Password and view limit: proposal, decide in S2 planning |
| Q3 | Data model section 1 says a link reaches "a single report", while `share_links.target_type` allows `dashboard` and SOW 5.5 mentions dashboards | Allow both, as in this workflow. Update data model section 1 |
| Q4 | What happens to links created by a member who is later removed? | Keep them active, flag "Creator removed" on the share links page for Admins. Alternative: revoke automatically |
| Q5 | Client access defaults (section 4.5) | Confirm with the first beta clients |
| Q6 | Are logs, HAR files and traces redacted before upload? The desktop has a redaction module (`packages/shared/src/redact.ts`), but its use on evidence is not confirmed here | Check in S2. If not, keep logs and HAR out of share links and Viewer access |
| Q7 | Should share link opens record IP addresses? | Store only a salted hash of the IP and the user agent family, kept 90 days. Confirm with the privacy review (DPDP Act, GDPR) |
| Q9 | Portal domain and whether the portal and API share it | Decide with DevOps in S1 (affects cookies and CSP) |
| Q10 | Should reports carry the customer's logo (white label)? | Organization logo on the PDF cover in the MVP. Full white label is Enterprise customization |
| Q11 | The data model has no `reports` or `comments` table, and no column for client access | Add the tables and columns proposed in section 9 |
