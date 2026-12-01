# MobPilot SaaS: Data Model and Permissions

| | |
|---|---|
| Version | 0.1 (draft) |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Related | [Scope of work](01-scope-of-work.md), [Target architecture](02-target-architecture.md), [DATABASE_DESIGN](../DATABASE_DESIGN.md) |

## 1. Tenancy model

```
User ──< Membership >── Organization ──< Project ──< (requirements, test cases, runs, bugs, evidence, reports)
                              │                │
                              │                └──< ProjectMember (user, role override)
                              ├── Subscription ── Plan
                              ├──< Invitation
                              ├──< UsageEvent / UsageMonthly
                              ├──< IntegrationConnection (Jira, ClickUp)
                              └──< AuditLog
```

- A **user** can belong to many organizations, with one role in each.
- An **organization** owns everything: projects, data, files, subscription, usage, audit log.
- **Project access**: Owners and Admins see every project. Everyone else sees only projects they are a member of.
- A **Viewer / Client** can be invited to an organization with access to specific projects only, or reach a single report or dashboard through a share link without an account. Viewers use the web portal only, never the desktop app.

## 2. Cloud tables (new)

All ids are text ids in the existing style (`prefix_<base36>_<hex>`, see `packages/store/src/ids.ts`) so desktop and cloud ids are the same. Because the random part is only 4 bytes, the cloud key for synced rows is **(org_id, id)**, and the id generator should be widened to 8 random bytes in S0.

### 2.1 Identity and organizations

| Table | Key columns | Notes |
|---|---|---|
| `users` | id, idp_subject, email, name, avatar_url, time_zone, email_verified_at, status (active, locked, deleted), last_org_id, terms_version, terms_accepted_at, created_at | One row per person. `idp_subject` links to the identity provider. `last_org_id` opens the last used organization |
| `organizations` | id, name, slug, logo_url, time_zone, status (trial, active, past_due, read_only, suspended, deleted), status_reason, status_changed_at, trial_ends_at, created_by, created_at | `status` is the **only** field that controls access. See 2.4 |
| `memberships` | id, org_id, user_id, role (owner, admin, qa_lead, qa_tester, viewer), status (active, removed), created_at, removed_at, removed_by | Unique (org_id, user_id). Exactly one owner per organization |
| `project_members` | id, org_id, project_id, user_id, role_override (null, qa_lead, qa_tester, viewer) | Optional: a QA Tester can be QA Lead on one project |
| `invitations` | id, org_id, email, role, project_ids[], token_hash, expires_at, invited_by, resend_count, accepted_at, accepted_by, revoked_at | Token stored only as a hash |
| `sessions` | id, user_id, family_id, refresh_token_hash, previous_refresh_token_hash, device_name, client (web, desktop), ip, created_at, last_seen_at, expires_at, revoked_at | Powers "sign out of all devices". If an old refresh token is reused, the whole `family_id` is revoked (theft detection) |
| `share_links` | id, org_id, project_id, target_type (report, dashboard), target_id, token_hash, password_hash (optional), max_views (optional), expires_at, created_by, revoked_at, view_count | Viewer access without an account |
| `staff_users` | id, user_id, role (super_admin, support, finance), mfa_required, ip_allowlist, status | MobPilot staff for the Super Admin console. Separate from customer memberships |

### 2.2 Billing and usage

| Table | Key columns | Notes |
|---|---|---|
| `plans` | id, name, catalogue_version, seats, viewers, projects, ai_allowance_units, storage_gb, features (json), active | Catalogue. Editable by Super Admin; edits create a new `catalogue_version`, existing subscriptions keep theirs until renewal |
| `plan_prices` | id, plan_id, catalogue_version, currency (INR, USD), interval (month, year), amount, provider_price_ref | One price per currency and interval |
| `billing_profiles` | org_id, legal_name, billing_email, address, country, state, gstin, tax_exempt | Needed for GST invoices (place of supply decides CGST + SGST or IGST) |
| `subscriptions` | id, org_id, plan_id, catalogue_version, provider (razorpay, stripe, manual), provider_ref, status (trialing, active, past_due, canceled, ended), currency, interval, period_start, period_end, cancel_at_period_end, pending_plan_id, past_due_since, seats_purchased | One active per organization. Mirrors the provider |
| `invoices` | id, org_id, invoice_number, provider_ref, amount, tax_breakdown (json: cgst, sgst, igst), customer_gstin, currency, status, pdf_url, issued_at | Sequential `invoice_number` per financial year |
| `refunds` | id, org_id, invoice_id, amount, reason, approved_by (staff), provider_ref, created_at | Manual, Super Admin only |
| `ai_rate_cards` | version, model, input_per_mtok, output_per_mtok, cache_write_per_mtok, cache_read_per_mtok, units_per_usd, valid_from | Turns tokens into cost and AI units |
| `ai_sessions` | id, org_id, project_id, user_id, agent_session_id, token_hash, expires_at, revoked_at, created_at | Short-lived gateway tokens. The gateway checks revocation at least every 60 s |
| `usage_events` | id, org_id, project_id, user_id, ai_session_id, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, cost_usd, units, rate_card_version, request_id, created_at | Insert-only. Written by the AI gateway |
| `usage_monthly` | org_id, month, units_used, units_allowance, packs_added | Roll-up used for limits |
| `usage_packs` | id, org_id, units, price, purchased_at, expires_at | Extra AI usage |
| `billing_events` | id, provider, event_id, type, payload, processed_at | Provider webhooks, unique (provider, event_id) for idempotency |

### 2.3 Platform

| Table | Key columns | Notes |
|---|---|---|
| `audit_log` | id, scope (org, platform), org_id (null for platform scope), actor_user_id, actor_type (user, agent, system, super_admin), action, target_type, target_id, ip, details (json), created_at, prev_hash, hash | Insert-only. Hash-chained per organization, plus one **platform** chain for account events (sign-up, sign-in, account deletion) and staff actions (catalogue edits, version changes) |
| `integration_connections` | id, org_id, kind (jira, clickup), config (json), secret_ref, created_by | Secrets live in a secrets manager, only a reference is stored |
| `notifications` | id, org_id, user_id, kind, payload, read_at | |
| `support_grants` | id, org_id, granted_by, staff_user_id, scope, reason, ticket_ref, status (requested, active, expired, revoked), expires_at, revoked_at | Temporary, read-only support access |
| `app_versions` | id, version, platform (win, linux, mac), channel (beta, stable), sha256, rollout_percent, released_at, notes_url, withdrawn_at | One row per build |
| `channel_policies` | channel, min_supported_version, updated_by, updated_at | Forced-update floor per channel |

### 2.4 Which status controls access

- `organizations.status` is the single source of truth for access. The desktop app, portal, sync and AI gateway read only this field.
- `subscriptions.status` mirrors the payment provider. The billing module turns subscription changes into organization status changes:

| Subscription event | Organization status |
|---|---|
| Trial running | `trial` |
| Trial ended, no payment | `read_only` |
| Payment succeeded | `active` |
| Renewal payment failed | `past_due` (full use with a warning banner, 7-day grace) |
| Grace ended, still unpaid | `read_only` (nothing is deleted) |
| Staff suspension (abuse, fraud) | `suspended` |
| Owner deleted the organization | `deleted` (data removed after the retention period) |

### 2.5 Collaboration and sync support

| Table | Key columns | Where | Notes |
|---|---|---|---|
| `reports` | id, org_id, project_id, kind (run, release, bug), title, source_execution_ids[], pdf_blob_sha256, created_by, created_at | Cloud (synced) | Built only from stored results |
| `comments` | id, org_id, project_id, target_type (bug, report, test_case), target_id, author_user_id, body, created_at, deleted_at | Cloud | Viewers can comment on shared items (should) |
| `org_revisions` | org_id, last_revision | Cloud | One counter per organization. Every accepted change takes the next number, so pull cursors are strictly ordered per organization |
| `sync_conflicts` | id, org_id, project_id, entity_type, entity_id, field, local_value, remote_value, base_revision, reason (edit, permission, limit), status (open, resolved), resolved_by, created_at | Cloud and local | Nothing is dropped silently |
| `blobs` | org_id, sha256, size, content_type, storage_key, uploaded_at, ref_count | Cloud | Stored once per organization at `org/<org_id>/blobs/<sha256>` |
| `sync_outbox` | seq, entity_type, entity_id, op (upsert, delete), payload, base_revision, attempts, last_error | Local only | Pending changes waiting to be pushed |
| `sync_meta` | org_id, last_pulled_revision, last_push_at, last_pull_at | Local only | Cursor and health |
| `blob_uploads` | sha256, local_path, upload_id, parts_done, status | Local only | Resumable multipart uploads |

## 3. Synced project data

The project tables from DATABASE_DESIGN (projects, documents, modules, requirements, scenarios, test_cases, scripts, script_versions, executions, attempts, test_results, evidence, bugs, approvals, healing_records, suites, schedules, build_audits) exist **both locally and in the cloud**, with these extra columns:

| Column | Purpose |
|---|---|
| `org_id` | Owning organization. Required on every row |
| `created_by`, `updated_by` | Real user ids instead of the literal `user` used today. Agent actions are stored as `agent:<session_id>` plus the user who started the session |
| `revision` | Server-assigned, increases on every accepted change. Used for pull cursors and conflict detection |
| `base_revision` (local only) | The revision the local edit started from |
| `deleted_at` | Tombstone instead of hard delete, so deletes sync |
| `sync_state` (local only) | `synced`, `pending`, `conflict`, `rejected` (the server refused the change, for example no permission or over a plan limit) |

Rules:
- **Insert-only data** (executions, attempts, test_results, evidence, usage, audit) never conflicts. Retries are safe because ids are created on the client and the server ignores duplicates.
- **Editable data** (requirements, test cases, scripts, bugs, project settings) uses the conflict rules in [workflows/04-cloud-sync-and-migration.md](workflows/04-cloud-sync-and-migration.md).
- **Files** are referenced by SHA-256 and stored once per organization.
- **Paths** are always relative to the project folder (Roadmap 1.2 item "relative document paths").
- **Join tables** (for example project_members, suite membership, requirement links) carry the same sync columns.
- **`script_versions`** gets its own id, so two machines creating a version offline never collide. Version numbers are assigned by the server on push.
- **Human codes** (TC-, REQ-, BUG- numbers) can clash when two people create items offline. The server keeps the first one it receives and gives the later one the next free number; the desktop shows the change.
- **Revisions** come from `org_revisions`, one increasing counter per organization.

What syncs and what stays local:

| Data | Syncs | Reason |
|---|---|---|
| Projects, documents, requirements, test cases, scripts, runs and results, bugs, evidence, reports, insights, regenerations | Yes | Team data |
| Agent conversation event logs (`sessions/<id>.events.ndjson`) | No, only a summary (who, when, cost, outcome) | May contain app content and personal data; large |
| Test credentials and secrets | No | Stay in the machine's `safeStorage`. Shared integration secrets live in the cloud secrets manager instead |
| Local audit log | Yes, into the organization's cloud audit chain | One audit trail per organization |

## 4. Roles

| Role | Seat | Summary |
|---|---|---|
| Super Admin | Not a customer role | MobPilot staff. Manages the platform from the admin console. No access to customer project data unless a support grant is active |
| Owner | Yes | Full control of the organization, including billing, deleting the organization and transferring ownership. Exactly one per organization |
| Admin | Yes | Manages members, roles, projects and integrations. No billing changes, cannot delete the organization |
| QA Lead | Yes | Plans testing, approves coverage and test cases, runs and reviews executions, approves releases, shares reports |
| QA Tester | Yes | Runs tests, writes and edits test cases and scripts, reports bugs, creates reports |
| Viewer / Client | No (proposed) | Read-only access to shared projects, dashboards and reports. Can comment (should) |

## 5. Permission matrix

✅ allowed · ⚪ only on projects they are a member of · ❌ not allowed

### 5.1 Organization

| Action | Owner | Admin | QA Lead | QA Tester | Viewer / Client |
|---|---|---|---|---|---|
| View organization settings | ✅ | ✅ | ✅ | ✅ | ❌ |
| Edit organization name, logo, time zone | ✅ | ✅ | ❌ | ❌ | ❌ |
| Invite members | ✅ | ✅ | ❌ | ❌ | ❌ |
| Invite Viewer / Client to a project | ✅ | ✅ | ⚪ | ❌ | ❌ |
| Change roles, remove members | ✅ | ✅ (not the Owner) | ❌ | ❌ | ❌ |
| Transfer ownership | ✅ | ❌ | ❌ | ❌ | ❌ |
| Manage Jira / ClickUp connections | ✅ | ✅ | ❌ | ❌ | ❌ |
| View subscription and invoices | ✅ | ✅ | ❌ | ❌ | ❌ |
| Change plan, payment method, cancel | ✅ | ❌ | ❌ | ❌ | ❌ |
| Buy AI usage packs | ✅ | ✅ | ❌ | ❌ | ❌ |
| View AI usage | ✅ | ✅ | ⚪ (own projects) | Own usage | ❌ |
| View audit log | ✅ | ✅ | ❌ | ❌ | ❌ |
| Export all organization data | ✅ | ❌ | ❌ | ❌ | ❌ |
| Delete organization | ✅ | ❌ | ❌ | ❌ | ❌ |
| Grant support access to MobPilot | ✅ | ✅ | ❌ | ❌ | ❌ |

### 5.2 Projects and testing

| Action | Owner | Admin | QA Lead | QA Tester | Viewer / Client |
|---|---|---|---|---|---|
| Create project | ✅ | ✅ | ✅ | ❌ | ❌ |
| Add or remove project members | ✅ | ✅ | ⚪ | ❌ | ❌ |
| Archive or delete project | ✅ | ✅ | ❌ | ❌ | ❌ |
| Upload requirements documents | ✅ | ✅ | ⚪ | ⚪ | ❌ |
| Approve coverage plan | ✅ | ✅ | ⚪ | ❌ | ❌ |
| Create and edit test cases | ✅ | ✅ | ⚪ | ⚪ | ❌ |
| Approve test cases | ✅ | ✅ | ⚪ | ❌ | ❌ |
| Delete test cases | ✅ | ✅ | ⚪ | ❌ | ❌ |
| Run tests and agent sessions (desktop) | ✅ | ✅ | ⚪ | ⚪ | ❌ |
| Approve risky agent actions | ✅ | ✅ | ⚪ | ⚪ (own session) | ❌ |
| Report and edit bugs | ✅ | ✅ | ⚪ | ⚪ | ❌ |
| Confirm bug or mark "Not a bug" | ✅ | ✅ | ⚪ | ⚪ | ❌ |
| File bugs to Jira / ClickUp | ✅ | ✅ | ⚪ | ⚪ | ❌ |
| Create reports | ✅ | ✅ | ⚪ | ⚪ | ❌ |
| Approve release (sign-off) | ✅ | ✅ | ⚪ | ❌ | ❌ |
| Create share links | ✅ | ✅ | ⚪ | ❌ | ❌ |
| View dashboards, test cases, bugs, reports | ✅ | ✅ | ⚪ | ⚪ | Shared items only |
| Download evidence | ✅ | ✅ | ⚪ | ⚪ | Shared items only |
| Comment on bugs and reports (should) | ✅ | ✅ | ⚪ | ⚪ | Shared items only |

### 5.3 Super Admin

| Action | Allowed |
|---|---|
| View organizations, users, plans, usage, revenue, health | ✅ |
| Suspend or reactivate an organization, extend a trial, change plan | ✅ with a reason, audited |
| Lock a user, resend verification | ✅ audited |
| Read customer project data | Only with an active support grant from the Owner or an Admin, read-only, time-limited, audited |
| Change customer project data | ❌ |

## 6. How permissions are enforced

1. The access token carries `user_id`, `org_id` and `role` for routing, but the server re-checks membership and role on every request (cached for at most 60 s). So a removed member loses web access within a minute, desktop sync at the next request, and AI gateway access within 60 s. Project membership is checked on the server for every project route.
2. One permission function (`can(actor, action, resource)`) is shared by the cloud API and the local API, so desktop and cloud follow the same rules.
3. Each organization's data lives in its own Postgres schema, reached only through a membership check, and the API's database role cannot change table structure (D15, [05 §7.3](05-security-and-compliance.md)). Organization roles and this permission matrix are seeded into each organization's schema (two-tier RBAC); MobPilot staff roles stay in `public`.
4. File downloads need a pre-signed URL issued after the same permission check.
5. The desktop app caches the user's role for offline work. An offline user who has been removed can keep working locally until the offline licence runs out (up to 7 days), but nothing they do will sync. The server checks again when the change syncs and rejects changes the user was not allowed to make. The rejected change is shown to the user, not dropped silently.
6. Every denied request on an admin, billing or cross-organization route is logged and alerts on repeated attempts.
