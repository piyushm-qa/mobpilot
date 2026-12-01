# Workflow 04: Cloud sync and local project migration

| | |
|---|---|
| Version | 0.1 draft |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Related | [Scope of work](../01-scope-of-work.md) (sections 5.3, 5.4), [Target architecture](../02-target-architecture.md) (sections 3.1, 3.3, 3.4, 6), [Data model and permissions](../03-data-model-and-permissions.md) (sections 3, 5, 6), [Database design](../../DATABASE_DESIGN.md) (sections 5, 7, 8), [Desktop sign-in and licensing](03-desktop-sign-in-and-licensing.md), [Team invites and roles](02-team-invites-and-roles.md), [Web portal and client sharing](05-web-portal-and-client-sharing.md), [Subscription and billing](06-subscription-and-billing.md) |

## 1. Purpose and scope

This workflow defines how project data moves between the desktop app and MobPilot Cloud.

The desktop app is local-first. It writes every change to its own SQLite database first. A sync client in the Electron main process then sends the change to the cloud in the background and fetches changes made by other people. A test run never waits for the network.

In scope:
- the outbox of local changes, push in batches, pull with a revision cursor;
- client-generated ids and safe retries;
- insert-only entities, which never conflict;
- conflict rules for each editable entity, with no silent loss;
- deletes as tombstones;
- evidence upload (SHA-256 content addressing, pre-signed URLs, resumable multipart upload, dedupe per organization) and download on demand;
- the server's permission re-check and how rejected changes are shown;
- offline mode and catch-up, the sync status UI;
- role removal, organization read-only and plan limits at sync time;
- the one-time migration of an existing local SQLite project into an organization;
- performance targets and how they are tested.

Out of scope:
- The JSON-file store to SQLite import. That is Roadmap 1.2 ([DATABASE_DESIGN section 7](../../DATABASE_DESIGN.md#7-migration-from-json)). This workflow starts from a project that is already in SQLite. Sync on top of the JSON store is not planned (SOW assumption 3).
- Sign-in, tokens and the offline licence. See [workflow 03](03-desktop-sign-in-and-licensing.md).
- Agent event streams (`sessions/<sid>.events.ndjson`). They are not synced in this version (see open question Q4).
- Local secrets (`secrets` table, Electron `safeStorage`). They never leave the machine.
- Device, lock and local-only tables (`devices`, `resource_locks`, `agent_tasks`).

What syncs (the project tables listed in [data model section 3](../03-data-model-and-permissions.md#3-synced-project-data)):

| Group | Tables | Sync type |
|---|---|---|
| Project and settings | projects, environments (non-secret fields), modules, module_categories, suites, suite_test_cases, schedules | Editable |
| Scope | documents (metadata + file), requirements, requirement_test_cases, scenarios | Editable (documents: metadata editable, file immutable) |
| Test design | test_cases, scripts, script_test_cases | Editable |
| Script code | script_versions | Insert-only (a new version is a new row) |
| Execution | executions, execution_attempts, test_results, healing_records | Insert-only (executions have a single writer, see BR-12) |
| Evidence | evidence, bug_evidence | Insert-only metadata + immutable file |
| Bugs | bugs | Editable |
| Approvals | approvals | Insert, then one decision (see BR-15) |
| Reports | reports (proposed table, see workflow 05) | Snapshot is insert-only; `published_at` and `deleted_at` merge field by field |
| Comments (should) | comments (proposed table, see workflow 05) | Insert-only, single-author edit within 15 minutes, so no conflicts |
| Audit | audit_log (project rows) | Insert-only |
| Build audits | build_audits | Insert-only |

## 2. Actors

| Actor | Role in this workflow |
|---|---|
| QA Tester, QA Lead | Edit project data on the desktop, run tests, see sync status and resolve conflicts on projects they are members of |
| Owner, Admin | Same as QA Lead on every project. Run migrations. Restore deleted items. See sync health for the organization |
| Viewer / Client | Does not use the desktop app for the organization ([workflow 02](02-team-invites-and-roles.md) BR-27). Sees synced data only in the web portal. Never pushes or pulls |
| Desktop sync client | Part of the desktop app. Reads the outbox, pushes, pulls, uploads and downloads evidence |
| Cloud sync API | The `sync` and `files` modules of the cloud API. Checks permissions and limits, assigns revisions, detects conflicts |
| Object storage (S3) | Stores evidence and document files. Only reachable through pre-signed URLs |
| Verification worker | Background job that recomputes SHA-256 of uploaded multipart files and builds migration verification reports |
| Super Admin | Sees sync health counts per organization (queue length, error rates). No access to content without a support grant |

## 3. Preconditions

1. Roadmap 1.2 is done on the machine: the project lives in `mobpilot.db`, `schema_migrations` is at the version that adds the sync columns, and document paths are relative.
2. The user is signed in ([workflow 03](03-desktop-sign-in-and-licensing.md)) and has picked an organization. The desktop holds a valid access token or, when offline, a cached signed licence (7 days, configurable).
3. Every synced row has the columns `org_id`, `created_by`, `updated_by`, `revision`, `base_revision` (local only), `deleted_at` and `sync_state` (local only).
4. Ids use the existing format `prefix_<base36>_<hex>` and are created on the client (see open question Q2 on suffix length).
5. The cloud API, Postgres row-level security by `org_id`, and the S3 bucket with per-organization keys are live (S1 deliverables D2 and D4).
6. For migration only: the project is a local project not yet linked to any organization.

## 4. Main flow

### 4.1 Local write and push

1. The user or the agent changes data through the local API (for example edits test case TC_LOGIN_004).
2. In the same SQLite transaction the repository:
   - writes the row with `updated_by` = the signed-in user id (or `agent:<session_id>`), `sync_state = pending`, and keeps `base_revision` = the revision the edit started from;
   - appends one outbox entry: `change_id`, entity type and id, operation (`insert`, `update`, `delete`, `link_add`, `link_remove`), the list of changed fields with their new values, and `base_revision`;
   - appends the local `audit_log` row (DATABASE_DESIGN section 9).
3. The sync client wakes up 2 s after the last local commit (debounce), or at once when 500 entries are waiting.
4. It reads up to 500 outbox entries in commit order, capped at 4 MB of JSON, and sends them as one batch with a `batch_id`. Order matters: a parent (project, module, test case) is always committed and pushed before its children.
5. The cloud API, for each change in order:
   - resolves `user_id`, `org_id` and role from the token and sets `app.org_id` for row-level security;
   - checks that the project belongs to that organization and the user can do this action now (`can(actor, action, resource)`, data model section 6);
   - checks organization status and plan limits (BR-25 to BR-28);
   - skips the change if `change_id` was already applied and returns the stored result (idempotency);
   - applies the conflict rules (section 6, BR-07 to BR-19);
   - on success, takes the next organization revision, writes the row and the cloud `audit_log` entry in one transaction.
6. The API returns one result per change: `applied` (new revision), `merged` (applied with fields from others merged in, full row returned), `conflict` (conflict id), `rejected` (reason code) or `deferred` (parent not there yet, retry later).
7. The client updates each row: `applied` and `merged` set `revision` and `sync_state = synced` and remove the outbox entry; `conflict` and `rejected` set `sync_state = conflict` and keep the local edit in the conflict record (section 4.4); `deferred` stays in the outbox.
8. The API publishes a revision hint on the organization's sync stream so other clients pull at once.

```mermaid
sequenceDiagram
  autonumber
  participant U as User or agent
  participant L as Local API and SQLite
  participant S as Sync client
  participant C as Cloud sync API
  participant P as Postgres
  U->>L: Edit test case TC_LOGIN_004
  L->>L: One transaction: row pending, outbox entry, local audit row
  L-->>U: Saved locally
  Note over S: 2 s debounce
  S->>L: Read up to 500 outbox entries
  S->>C: POST /sync/push batch_id, changes with change_id and base_revision
  C->>C: Token to user, org, role. Set app.org_id
  loop Each change in order
    C->>P: Already applied change_id?
    C->>C: Permission, org status, plan limits
    C->>P: Compare base_revision with field revisions
    C->>P: Write row, next org revision, audit entry
  end
  C-->>S: Results: applied, merged, conflict, rejected, deferred
  S->>L: Set revision and sync_state, clear applied entries
  C-->>C: Publish revision hint on the org stream
```

### 4.2 Pull with a revision cursor

1. Each desktop keeps one cursor per organization: the highest `revision` it has received.
2. The client listens on the sync stream (server-sent events). The stream carries only revision numbers, never data. If the stream is down, the client polls every 15 s.
3. On a hint, or on the poll, the client calls pull with `since = cursor`. The server returns up to 1,000 changed rows with `revision > since`, ordered by revision, only from projects the caller can see now, plus tombstones and access changes ("you were added to project X", "you were removed from project Y").
4. For each row the client:
   - inserts it if new, or overwrites it if the local row is `synced`;
   - if the local row is `pending`, writes the remote values only into fields the user has not changed locally, keeps the local changes and the old `base_revision`, so the server can still detect a same-field conflict on the next push;
   - creates an evidence placeholder for new evidence rows (file not downloaded, see 4.3).
5. The client saves the new cursor in the same transaction as the rows, then repeats until `has_more = false`.
6. When the user is added to a project, the client fetches a snapshot of that project, then continues with the normal cursor.
7. When a cursor is older than the oldest kept tombstone (180 days, BR-20), the server answers `resync_required` and the client fetches a full snapshot for each project.

```mermaid
sequenceDiagram
  autonumber
  participant A as Desktop A
  participant C as Cloud sync API
  participant B as Desktop B
  participant LB as SQLite on B
  A->>C: Push change, accepted as revision 1042
  C-->>B: Sync stream hint: org revision 1042
  B->>C: GET /sync/pull since=1038
  C->>C: Filter to projects B can see now
  C-->>B: Rows 1039 to 1042, tombstones, has_more=false
  B->>LB: One transaction: apply rows, keep local pending fields, save cursor 1042
  Note over A,B: Target: visible on B within 30 s of the save on A
```

### 4.3 Evidence upload and download

1. A screenshot, video, log, trace, HAR, report PDF or document is saved on disk under the project folder. The local API computes its SHA-256 while writing it and stores a relative path, size, mime and `sha256` in the `evidence` (or `documents`) row.
2. The row is pushed like any insert. The cloud stores it with `blob_state = pending_upload`. Other users see the row at once, with "Not uploaded yet".
3. The uploader asks the cloud which hashes it needs to send (`POST /files/check`). The server answers "already stored" only for blobs that are in projects the caller can see (BR-30). Anything else must be uploaded.
4. For each missing file the client asks for an upload. The server checks permission and storage limit, reserves the bytes, and returns:
   - files up to 16 MB: one pre-signed PUT URL with the exact size and SHA-256 checksum bound to it;
   - larger files (mostly videos): a multipart upload id and pre-signed URLs for 8 MB parts, 20 parts at a time.
5. The client uploads straight to S3. It records each finished part locally, so after a crash or network loss it continues from the last finished part.
6. The client calls complete. The server checks size, then marks the blob `uploaded`. Single PUT uploads are already checksum-checked by S3. For multipart uploads the verification worker reads the object, recomputes SHA-256 and marks it `verified`, normally within 2 minutes. Only `verified` blobs are offered for download.
7. On another machine, evidence rows arrive by pull as placeholders. The file is downloaded only when someone opens it (or when the project is set to "Keep evidence offline"). The client asks for a pre-signed GET URL, downloads, checks SHA-256 and stores the file under the same relative path.

```mermaid
sequenceDiagram
  autonumber
  participant D as Desktop uploader
  participant C as Cloud files API
  participant S3 as Object storage
  participant W as Verification worker
  D->>C: POST /files/check sha256 list
  C-->>D: Needed: video 412 MB, screenshot 0.8 MB
  D->>C: POST /files/uploads screenshot
  C->>C: Permission, storage limit, reserve bytes
  C-->>D: Pre-signed PUT, 15 min, size and checksum bound
  D->>S3: PUT screenshot
  D->>C: Complete screenshot
  C-->>D: verified
  D->>C: POST /files/uploads video, multipart
  C-->>D: upload_id, URLs for parts 1 to 20
  loop 8 MB parts
    D->>S3: PUT part n
    D->>D: Record part n done
  end
  Note over D,S3: Network lost at part 31. On reconnect D asks for URLs for parts 31 to 52 only
  D->>C: Complete video with part list
  C->>S3: Complete multipart upload
  C->>W: Verify SHA-256
  W->>S3: Read object
  W->>C: Hash matches, mark verified
```

### 4.4 Conflict on an editable record

1. Tester A and Tester B both start from TC_LOGIN_004 at revision 900.
2. A changes `expected`. B, offline, changes `expected` and `priority`.
3. A pushes first. The server applies it as revision 950 and records that `expected` changed at 950.
4. B pushes with `base_revision = 900`. The server compares field by field:
   - `priority` was not changed since 900, so B's `priority` is applied;
   - `expected` was changed since 900 by someone else, so the server keeps A's value and creates a conflict record with the base value, A's value (name, time) and B's value.
5. B's desktop shows the case with a conflict badge and an entry in "Sync issues". The row shows the server value. B's value is kept in the conflict record, never thrown away.
6. B (or a QA Lead, Admin or Owner of the project) opens the conflict and picks "Keep mine", "Keep theirs" or "Edit and save". The choice is pushed as a normal change on the current revision and the conflict is marked resolved for everyone.

```mermaid
sequenceDiagram
  autonumber
  participant A as Tester A
  participant C as Cloud sync API
  participant B as Tester B
  A->>C: Update expected, base 900
  C-->>A: applied, revision 950
  B->>C: Update expected and priority, base 900
  C->>C: priority unchanged since 900, apply
  C->>C: expected changed at 950 by A, keep A, create conflict
  C-->>B: merged for priority, conflict cf_1 for expected
  B->>B: Show conflict badge and Sync issues entry
  B->>C: POST /sync/conflicts/cf_1/resolve keep mine
  C-->>B: applied, revision 958
  C-->>A: Pull shows new expected and conflict resolved by B
```

### 4.5 One-time migration of a local project into an organization

1. The user opens a local project that is not linked to any organization and picks "Move to organization".
2. The app runs the pre-checks (BR-39). Each check shows pass, warning or fail. A fail blocks the move and says what to do.
3. The user picks the organization (only organizations where they are Owner, Admin or QA Lead are listed) and sees a summary: counts per entity, evidence size after dedupe, estimated time at the measured upload speed.
4. The app takes a local backup with `VACUUM INTO` plus a manifest of every file and its SHA-256 (DATABASE_DESIGN section 8).
5. The app calls `POST /migrations` with the manifest (counts per table, list of evidence and document ids with SHA-256 and size). The server creates the project in state `migrating`. It is hidden from everyone except the migrating user.
6. In a copy of each row (not yet in the live local project) the app sets `org_id`, maps the legacy actor `user` to the migrating user's id, keeps `agent:<session_id>` actors with the migrating user as the starter, and converts any remaining absolute document paths to relative paths (BR-41).
7. The app pushes all rows through the normal push endpoint with the `migration_id`, in dependency order, then uploads every file through the normal upload flow.
8. The app calls verify. The server compares its counts and hashes with the manifest. The verification worker confirms every blob is `verified`.
9. If everything matches, the server sets the project to `active`. The app links the local project to the organization (sets `org_id`, `revision`, `sync_state = synced` on every row) and shows the migration report. Other members now see the project.
10. If anything does not match, the server keeps the project hidden and returns the differences. The local project is not changed. The user can retry (only missing items are sent again) or cancel (the server deletes the hidden project).
11. The local backup is kept for 30 days, then the app asks before deleting it.

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant D as Desktop migration tool
  participant C as Cloud API
  participant S3 as Object storage
  participant W as Verification worker
  U->>D: Move project to organization
  D->>D: Pre-checks: integrity, files and hashes, paths, limits, role
  U->>D: Pick organization, confirm summary
  D->>D: VACUUM INTO backup and file manifest
  D->>C: POST /migrations manifest
  C-->>D: migration_id, project state migrating, hidden
  D->>C: POST /sync/push batches with migration_id
  D->>S3: Upload missing files with pre-signed URLs
  D->>C: POST /migrations/id/verify
  C->>W: Compare counts and hashes, confirm blobs verified
  W-->>C: All match
  C-->>D: verified, project active
  D->>D: Link local project, sync_state synced
  D-->>U: Migration report: counts and hashes match
```

## 5. Alternative and error flows

| Id | Situation | What the system does | What the user sees |
|---|---|---|---|
| A1 | Offline when saving | The change is written locally and added to the outbox. The client retries when the network is back | Status bar: "Offline. 37 changes waiting". Work continues |
| A2 | Back online after days offline | Push the outbox in batches, then pull from the cursor. Evidence uploads start after metadata | "Catching up: 1,240 of 3,050 changes sent" with a progress bar |
| A3 | Different fields changed on two machines | Server merges field by field and returns `merged` with the full row | Nothing to do. The row shows both changes |
| A4 | Same blob already stored in a project the user can see | Server answers "already stored". No upload | Nothing to do |
| A5 | User opens evidence that is not on this machine | Download on demand with a pre-signed GET URL, SHA-256 checked | Spinner on the thumbnail, then the file. "Downloading 412 MB video" for large files |
| A6 | Evidence not uploaded yet by its author | Row exists, `blob_state = pending_upload` | "Stored on Priya's machine. Not uploaded yet (last seen 2 h ago)" |
| A7 | User added to a project | Client fetches the project snapshot, then follows the cursor | Project appears in the list with "Downloading project data" |
| A8 | Cursor older than 180 days | Server returns `resync_required`. Client fetches full snapshots. Pending local changes are kept and pushed first | "Refreshing project data from the cloud" |
| A9 | Local evidence cache over its limit (default 10 GB) | Least recently opened downloaded files are removed. Files created on this machine that are not yet `verified` in the cloud are never removed | Settings shows "Evidence cache: 9.8 of 10 GB" |
| A10 | Migration resumed after the app was closed | The app reads the migration state and sends only what the server does not have | "Resume move to Acme QA: 3.1 of 5.0 GB uploaded" |
| E1 | Network error or 5xx on push | Retry with backoff 2, 4, 8 … up to 300 s, with jitter. Same `change_id`s, so no duplicates | "Sync retrying in 32 s" after 3 failures in a row |
| E2 | 429 Too Many Requests | Wait for `Retry-After`, then retry the same batch | Same as E1 |
| E3 | Response lost after the server applied the batch | Client resends the same batch. Server finds the `change_id`s already applied and returns the stored results | Nothing. No duplicate rows |
| E4 | Same field changed on two machines | Conflict record, server value kept as active, local value kept in the record | Conflict badge on the row, entry in "Sync issues": "TC_LOGIN_004: you and Rahul both changed Expected result" with Keep mine, Keep theirs, Edit and save |
| E5 | Edit on a record that was deleted elsewhere | Tombstone stays. Conflict record holds the edit | "TC_LOGIN_004 was deleted by Rahul on 26 Nov. Your edit is saved here." Restore (if allowed) or Discard |
| E6 | Delete on a record that someone else changed since | Delete not applied. Conflict record | "Not deleted: Rahul changed this case after you opened it." Delete anyway or Cancel |
| E7 | Change rejected by permission re-check (role lowered, removed from project) | Change not applied. Local row set back to the server value. Local value kept in the conflict record with reason `permission` | "Your change was not saved: QA Testers cannot delete test cases. Ask a QA Lead." Copy my version, Dismiss |
| E8 | Test case code collision (two machines created TC_LOGIN_043 offline) | Server accepts the later one with the next free code and returns it | Notice: "TC_LOGIN_043 was renumbered to TC_LOGIN_051 because another tester created TC_LOGIN_043 offline" |
| E9 | Two new script versions from the same base | Both kept. Server gives the second the next version number. `current_version` conflict | "Two new versions of Login flow: v6 (yours) and v5 (Rahul). Pick the current version" |
| E10 | Storage limit reached | Upload URL request rejected with `storage_limit`. Metadata still syncs. Files stay local and are retried when space is added | "Cloud storage is full (50 GB). Evidence is saved on this machine and will upload when space is available." (same text as workflow 06, E12) |
| E11 | Project limit reached for a project created offline | Project push rejected with `project_limit`. Child changes are `deferred`. Nothing is lost | Project shows "Local only: your plan allows 10 projects. Archive a project or upgrade." |
| E12 | Organization becomes `read_only` | All pushes and uploads rejected with `org_read_only`. Outbox kept. Pull still works | Banner: "This organization is read-only. 48 changes are saved on this machine and will upload when it is active again." Local editing is also blocked from then on (workflow 03) |
| E13 | Organization `suspended` | Push, pull and downloads stop. Local data kept, read-only | "This organization is suspended. Contact your Owner." |
| E14 | Member removed from the organization | On the next token refresh (within 15 minutes) the client gets `membership_removed`. Sync stops. The app deletes that organization's local data | "You were removed from Acme QA. 12 changes on this machine were not saved to the cloud and have been deleted." The count (not the content) goes to the cloud audit log |
| E15 | Member removed from one project only | Pull returns an access change. Pending changes for that project are rejected. The project's local data is deleted after the notice | "You no longer have access to Checkout app. 3 changes were not saved." |
| E16 | Multipart upload interrupted | Client resumes with new part URLs for the remaining parts. Incomplete uploads are aborted by an S3 lifecycle rule after 7 days | "Uploading video: paused, resumes when online" |
| E17 | Uploaded file hash does not match | Blob marked `failed`, object deleted, client uploads again once. After 3 failures the file is marked `corrupt` locally | "This file could not be uploaded because it changed on disk. Re-capture or remove it." |
| E18 | Downloaded file hash does not match | File discarded, download retried once with a new URL | "Download failed. Try again." and a sync error log entry |
| E19 | Push payload over 4 MB (large script version) | Script files over 1 MB are uploaded as a blob first and the change references the blob's SHA-256 | Nothing |
| E20 | Desktop app below the minimum sync version | Server returns `client_too_old`. Outbox kept | "Update MobPilot to keep syncing. Your changes are saved on this machine." |
| E21 | Migration pre-check fails | Migration does not start | List of failed checks with a fix for each, for example "2 evidence files are missing on disk" |
| E22 | Migration verification mismatch | Project stays hidden on the server. Local project unchanged | "Verification found 2 differences: 1 screenshot hash, 1 missing bug. Retry or Cancel." |
| E23 | Migration cancelled | Server deletes the hidden project and its uploaded blobs (not referenced elsewhere). Local project unchanged | "Move cancelled. Your project is still on this machine." |
| E24 | Payload from another organization (forged `org_id` or a project id of another org) | Server ignores the client `org_id`, uses the token's. A project id not in the token's organization returns `not_found`, the same answer as for an id that does not exist | Nothing for a normal user. Repeated attempts alert (section 11, item 11) |

## 6. Business rules

**Identity and ordering**

| Id | Rule |
|---|---|
| BR-01 | Every id is created on the client in the format `prefix_<base36>_<hex>`. In the cloud the primary key is (`org_id`, `id`), so an id that exists in another organization neither blocks nor reveals anything |
| BR-02 | Every outbox entry has a `change_id` (`chg_<base36>_<hex>`) and every push a `batch_id`. The server stores applied `change_id`s and their results for 30 days. A repeated `change_id` returns the stored result and changes nothing |
| BR-03 | `revision` is a per-organization counter assigned in the transaction that accepts the change. The counter row is locked in that transaction, so revisions commit in order and a pull cursor never skips a row. A row's `revision` is the counter value of its last accepted change |
| BR-04 | The server sets `org_id`, `updated_by`, and on insert `created_by`, from the token. Client values are ignored. An `agent:<session_id>` actor is accepted only if that agent session was started by the same user |
| BR-05 | Client clocks are informative only. Ordering and conflict decisions use revisions, never client timestamps |
| BR-06 | Push batch: at most 500 changes and 4 MB of JSON. Pull page: at most 1,000 rows. Each change is applied in its own transaction, in batch order, so one bad change does not block the others. A change whose parent is missing is `deferred`, not rejected |

**Conflict rules per entity**

| Id | Rule |
|---|---|
| BR-07 | For editable tables the cloud keeps the revision of the last change of each field (`field_revisions`, cloud only). A pushed field conflicts only if another accepted change modified that field after the change's `base_revision`. Otherwise it is applied. Different fields from different people always merge |
| BR-08 | Fields are compared whole. Lists (`steps`, `acceptance`), JSON objects (`region`, `variables`) and long texts (`description`, `agent_instructions`) are one field each. MobPilot does not merge inside a text or a list in this version |
| BR-09 | A conflict never loses data. The server value stays active, the other value is kept in a `sync_conflicts` record with the base value, both values, both authors and both revisions. The record syncs to the author and to the project's QA Leads, Admins and Owner |
| BR-10 | Requirements: field-level merge (BR-07). `status` changes merge like any field. Links to test cases (`requirement_test_cases`) are set operations: two adds of the same link are one link; an add and a remove of the same link apply in revision order, and the removed link is a tombstone that a QA Lead can restore |
| BR-11 | Test cases: field-level merge over the content fields (`title`, `module`, `submodule`, `role`, `platform`, `phase`, `release`, `sow_ref`, `basis`, `type`, `priority`, `preconditions`, `test_data`, `steps`, `expected`, `notes`). Execution status is never stored on the case (DATABASE_DESIGN 5.2), so it never conflicts. `design_status` merges like a field; an edit to a result field on an `approved` case is applied and the case returns to `ready` for re-approval (proposed, see Q6) |
| BR-12 | Executions and attempts are written only by the machine that ran them. The server accepts state changes only from the same device and only forward (`queued` → `running` → `completed`, `cancelled`, `interrupted` or `error`). Results, attempts, evidence, healing records, build audits and audit rows are insert-only: never updated, never conflict |
| BR-13 | Scripts: the `scripts` row (`name`, `entry`) merges field by field. `script_versions` are insert-only. If two machines create a new version from the same base, both are kept, the later one gets the next free number, and `current_version` becomes a conflict for a person to pick. Code is never merged automatically. Executions point to the exact version they ran (see Q3) |
| BR-14 | Bugs: field-level merge. `status` (`open`, `filed`, `closed`) changed to two different values is a conflict. External filing (`external_system`, `external_id`, `external_url`) is set once: the first accepted filing wins; a second filing of the same bug creates a conflict that lists both tickets, so the duplicate ticket can be closed in Jira or ClickUp. Bug evidence links are a union |
| BR-15 | Approvals: the request is an insert. The decision can be made once. If two decisions arrive, the first accepted wins and the second becomes a conflict record shown to the second decider |
| BR-16 | Project settings (projects, environments, modules, suites, schedules): field-level merge. A module code that already has test cases cannot be changed by sync; the change is rejected with `module_code_in_use`. Secret values are never part of a synced row |
| BR-17 | Human codes (`TC_<MOD>_<NNN>`, `REQ_<MOD>_<NNN>`, `BUG_<MOD>_<NNN>`) stay unique per project. On a collision the server gives the later insert the next free number, returns it, and writes an audit entry. Links use ids, so they are not affected (see Q5 for codes already copied into Jira) |

**Deletes**

| Id | Rule |
|---|---|
| BR-18 | Sync never hard-deletes. A delete sets `deleted_at` and syncs as a tombstone. Deleted items are hidden in the desktop and the portal |
| BR-19 | A delete applies only if its `base_revision` is the row's current revision. A stale delete becomes a conflict (E6). An edit to a deleted row becomes a conflict (E5) |
| BR-20 | Owners and Admins can restore deleted items for 30 days from "Recently deleted" in the portal. Tombstones are kept 180 days, then purged. Clients with an older cursor do a full resync |
| BR-21 | A batch that deletes more than 100 rows of one project is applied, written to the audit log as a bulk delete and shown to the project's Owner and Admins in-app |

**Permissions, organization status and limits**

| Id | Rule |
|---|---|
| BR-22 | The server checks every change with the user's role and project membership at the moment it is applied, not when it was made offline. The desktop's cached role is only for the UI |
| BR-23 | A rejected change is never dropped silently. The local row goes back to the server value, `sync_state = conflict` with reason `permission`, and the user's value stays in the conflict record until the user dismisses it |
| BR-24 | Viewers / Clients never push or pull. The sync API refuses their tokens with `permission` (workflow 02 BR-27, workflow 03). They read synced data only through the portal |
| BR-25 | Organization `read_only`: pushes and uploads are rejected with `org_read_only`, the outbox is kept, pull and downloads keep working (workflow 06, BR-10). `suspended`: push, pull and download stop; local data stays, read-only. `deleted`: the desktop deletes local data of that organization after showing a notice |
| BR-26 | Membership removed: the desktop learns it on the next token refresh, within 15 minutes online. It stops sync, shows the count of unsent changes, deletes the organization's local projects and evidence, and reports only the count to the cloud audit log. Removal from one project does the same for that project |
| BR-27 | Plan limits are checked by the cloud at sync time: project count on project insert (Free Trial 1, Team 10, Business fair use; values from workflow 06), storage on every upload URL request (Free Trial 2 GB, Team 50 GB, Business 250 GB). Storage counts each blob once per organization. Warnings at 80% and 100% |
| BR-28 | Over the storage limit, metadata still syncs and files stay local and queued. Over the project limit, the new project stays local and its changes are deferred. Data is never deleted to enforce a limit |

**Evidence files**

| Id | Rule |
|---|---|
| BR-29 | Files are content-addressed by SHA-256 and stored once per organization (`evidence_blobs`, one row per `org_id` + `sha256`). The object key is `org/<org_id>/blobs/<sha256>` (see Q1: this differs from the key in architecture section 3.4) |
| BR-30 | Knowing a hash never gives access. "Already stored" and download URLs are given only if the caller can see a project that has an evidence or document row with that hash. Otherwise the caller uploads the file; the server checks the hash and keeps one copy |
| BR-31 | Pre-signed URLs expire in 15 minutes, are issued after a permission check, and are bound to one object key. Upload URLs are also bound to the declared size and, for single PUTs, the SHA-256 checksum |
| BR-32 | Files up to 16 MB use one PUT. Larger files use multipart upload with 8 MB parts (S3 allows up to 10,000 parts). Maximum file size 2 GB (proposed). Documents keep the existing 40 MB limit (`LIMITS.docBytes`) |
| BR-33 | A blob is downloadable only after it is `verified`. A multipart blob is verified by recomputing the full SHA-256 on the server |
| BR-34 | Other machines download files on demand. Default local evidence cache 10 GB, least recently opened first out. A file created on this machine is never evicted until it is `verified` in the cloud |
| BR-35 | Blobs are deleted from storage only when no row in the organization references them and their last referencing row was purged (BR-20), or on organization deletion |

**Offline and timing**

| Id | Rule |
|---|---|
| BR-36 | Sync delay target: a change saved on one machine is visible on another online machine within 30 s (p95), measured from local commit to pulled row. Push debounce 2 s, stream hint at once, poll fallback every 15 s |
| BR-37 | Offline work is limited only by the licence grace period (7 days, workflow 03). The outbox has no size limit. The app warns when more than 10,000 changes are waiting or the oldest is more than 3 days old |
| BR-38 | Catch-up order after reconnecting: push metadata, then pull, then upload files, then download files the user opens. Results and evidence metadata from an offline run are pushed before files, so the portal shows results quickly |

**Migration**

| Id | Rule |
|---|---|
| BR-39 | Migration pre-checks (all must pass, warnings can be accepted): (1) app version at least the minimum sync version; (2) signed in, organization `trial` or `active`; (3) user is Owner, Admin or QA Lead in that organization; (4) project limit allows one more project; (5) organization storage left is at least the project's evidence size after dedupe; (6) SQLite `PRAGMA integrity_check` returns ok and `schema_migrations` is current; (7) no execution or agent session of the project is running; (8) every evidence and document file exists and matches its stored SHA-256 (missing files are a warning that must be accepted, and are listed in the report); (9) every path is relative and stays inside the project folder; (10) free disk space is at least the database size plus 10% for the backup |
| BR-40 | Actor mapping on migration: `created_by`, `recorded_by`, `decided_by` value `user` becomes the migrating user's id. `agent:<session_id>` stays, with the migrating user as the user who started the session. `runner` stays. Legacy status from the JSON import (`legacy_status`) stays labelled "legacy, unverified" |
| BR-41 | Absolute paths left from before Roadmap 1.2 are converted: a path inside the project folder becomes relative; a path outside it is copied into `docs/files/` and the row points to the copy. The original file is not touched |
| BR-42 | Verification passes only when, for every synced table, the server row count for the project equals the manifest count, and every evidence and document id has the same SHA-256 and size on both sides with the blob `verified` |
| BR-43 | Nothing changes in the local project until verification passes. The `VACUUM INTO` backup and file manifest are kept for 30 days. A project can be moved into one organization only once; after that it is a normal synced project |
| BR-44 | A migration is resumable and idempotent: it uses the same ids and `change_id`s, so a retry sends only what is missing. A hidden migrating project with no activity for 7 days is deleted by the server after an email to the migrating user |

**Performance targets** (S2 exit; confirm targets in S2 week 1)

| Id | Rule |
|---|---|
| BR-45 | Push of 1,000 new test cases with steps: under 60 s on a 10 Mbps link. Initial pull or snapshot of a project with 1,000 test cases, 5,000 results and 2,000 evidence rows: under 90 s on 10 Mbps, files excluded |
| BR-46 | 5 GB of evidence (for example 4,000 screenshots and 40 videos): uploaded with at least 80% of the measured upload bandwidth, with no failed file at the end. Migration of a project with 1,000 test cases and 5 GB of evidence on a 50 Mbps upload: under 30 minutes, verification included |
| BR-47 | During sync the local API keeps p95 latency under 200 ms for UI requests and the sync client uses less than 300 MB of extra memory. A network cut during a multipart upload re-sends at most one 8 MB part per file |

**How the targets are tested**

1. A seeded workspace generator creates projects of fixed size (1,000 test cases, 5,000 results, 2,000 screenshots, 40 videos, 5 GB total) with fixed ids, so runs are comparable.
2. Two or three desktop clients (Electron in headless CI runners) sync the same project against staging. Network shaping (toxiproxy or `tc netem`) sets 10 Mbps and 50 Mbps links, 200 ms latency, 2% packet loss, and full cuts.
3. Fault cases: kill the app mid-batch, drop responses after the server commits, cut the network at 50% of a video, restart the API during a push, return 429 and 503 from a proxy.
4. After each run a checker compares row counts, field values and blob hashes between both desktops and Postgres. Any lost, duplicated or different row fails the run.
5. The 30 s delay is measured from the local commit timestamp to the row being applied on the other client, across 500 edits, reporting p50, p95 and max.
6. The suite runs nightly on staging in S2 and before every release that touches sync. A 24-hour soak run with random edits on 3 clients runs before the S2 exit.

## 7. States

### 7.1 Sync state of a local record

`sync_state` has the three values from the data model. A rejected change is stored as a conflict with reason `permission` (see Q7).

```mermaid
stateDiagram-v2
  [*] --> pending: Local insert or edit
  pending --> pending: Further local edit (outbox entry merged or added)
  pending --> synced: Push applied or merged
  pending --> conflict: Same field changed elsewhere, stale delete, edit on deleted row
  pending --> conflict: Rejected by permission re-check
  synced --> pending: Local edit
  synced --> synced: Pull applies a remote change
  conflict --> pending: User picks Keep mine or Edit and save
  conflict --> synced: User picks Keep theirs or Dismiss
  synced --> [*]: Tombstone purged after 180 days
```

### 7.2 Evidence blob

```mermaid
stateDiagram-v2
  [*] --> local_only: File captured, row saved
  local_only --> pending_upload: Row pushed
  pending_upload --> blocked_limit: Storage limit reached
  blocked_limit --> pending_upload: Space added or freed
  pending_upload --> uploading: Upload URL issued
  uploading --> uploading: Part done or resumed after a cut
  uploading --> uploaded: Complete called
  uploaded --> verified: SHA-256 matches
  uploaded --> failed: SHA-256 does not match
  failed --> pending_upload: Retry, up to 3 times
  failed --> corrupt: Third failure
  pending_upload --> verified: Same blob already stored and visible to the caller
  verified --> [*]: No references left, purged
```

### 7.3 Migration

```mermaid
stateDiagram-v2
  [*] --> prechecks
  prechecks --> blocked: A check fails
  blocked --> prechecks: User fixes and re-runs
  prechecks --> ready: All checks pass or warnings accepted
  ready --> uploading: Backup taken, migration created
  uploading --> uploading: App closed and resumed
  uploading --> verifying: All rows and files sent
  verifying --> completed: Counts and hashes match
  verifying --> mismatch: Differences found
  mismatch --> uploading: Retry missing items
  mismatch --> cancelled: User cancels
  uploading --> cancelled: User cancels
  uploading --> expired: No activity for 7 days
  completed --> [*]
  cancelled --> [*]
  expired --> [*]
```

## 8. API endpoints (proposed)

All paths are under `/cloud/v1`. Every call needs a valid access token. The organization comes from the token, never from the body. "Project member" means a member of that project, or Owner or Admin.

| Method | Path | Who can call | Purpose |
|---|---|---|---|
| POST | /sync/push | Owner, Admin, QA Lead, QA Tester (project member) | Send a batch of up to 500 changes. Returns one result per change |
| GET | /sync/pull?since=&limit= | Owner, Admin, QA Lead, QA Tester with project access | Changed rows, tombstones and access changes after the cursor, for projects the caller can see |
| GET | /sync/projects/{project_id}/snapshot | Owner, Admin, QA Lead, QA Tester (project member) | Full current state of one project (paged) for a new project or a resync |
| GET | /sync/stream | Owner, Admin, QA Lead, QA Tester | Server-sent events with revision hints only. Heartbeat every 25 s |
| GET | /sync/conflicts?project_id=&state=open | Project member | Open conflict records the caller can act on |
| POST | /sync/conflicts/{conflict_id}/resolve | The author of the losing change, or QA Lead, Admin, Owner of the project | Keep mine, keep theirs, or a new value. Applied as a normal change |
| GET | /sync/status | Any member | Server view of the caller's organization: last revision, pending blob count and bytes for the caller, open conflicts |
| POST | /sync/deleted/{entity_type}/{id}/restore | Owner, Admin | Restore a tombstoned item within 30 days |
| POST | /files/check | Project member | Which of these SHA-256 values must be uploaded (BR-30) |
| POST | /files/uploads | Project member with write access | Start an upload: checks permission and storage, returns one PUT URL or a multipart upload id |
| POST | /files/uploads/{upload_id}/parts | Starter of the upload | Pre-signed URLs for up to 20 more parts |
| POST | /files/uploads/{upload_id}/complete | Starter of the upload | Finish the upload, start verification |
| DELETE | /files/uploads/{upload_id} | Starter of the upload | Abort and release the reserved bytes |
| POST | /files/download-url | Project member; Viewer with access to the item (portal only, see workflow 05) | Pre-signed GET URL for one evidence or document id (15 minutes) |
| POST | /migrations | Owner, Admin, QA Lead | Start a migration with the manifest. Creates the hidden project |
| GET | /migrations/{migration_id} | Migrating user, Owner, Admin | State, counts received, bytes uploaded |
| POST | /migrations/{migration_id}/verify | Migrating user | Compare server data with the manifest. Returns differences or makes the project active |
| POST | /migrations/{migration_id}/cancel | Migrating user, Owner, Admin | Delete the hidden project and unreferenced blobs |
| GET | /admin/sync-health | Super Admin | Per organization: outbox lag reported by clients, error rates, blob backlog. No content |

Error codes returned per change or per call: `org_read_only`, `org_suspended`, `membership_removed`, `permission`, `project_limit`, `storage_limit`, `module_code_in_use`, `client_too_old`, `resync_required`, `not_found`, `validation`, `rate_limited`.

## 9. Data touched

From [data model section 3](../03-data-model-and-permissions.md#3-synced-project-data) and DATABASE_DESIGN section 5:

| Table | Columns used | How |
|---|---|---|
| All synced project tables (section 1 list) | `org_id`, `created_by`, `updated_by`, `revision`, `deleted_at` (both sides); `base_revision`, `sync_state` (local) | Written on every change |
| evidence, documents | `rel_path`, `size`, `mime`, `sha256`, `kind` | Upload and download; migration hash check |
| test_cases, requirements, bugs | `code` | Collision renumbering (BR-17) |
| scripts, script_versions | `current_version`, `version`, `files`, `sha256` | Version rules (BR-13) |
| executions, execution_attempts | `state` | Forward-only single writer (BR-12) |
| projects | all settings fields | Field merge; project limit check |
| organizations | `status` | Read-only, suspended checks |
| memberships, project_members | `role`, `role_override`, `status` | Permission re-check |
| plans, subscriptions | `projects`, `storage_gb` | Limits |
| audit_log | `actor_user_id`, `actor_type`, `action`, `target_type`, `target_id`, `details` | Bulk delete, conflict resolve, permission rejection, migration events, removed-member discard count |
| schema_migrations (local) | `version` | Pre-check |

Proposed new tables and columns (not yet in the data model; see open questions):

| Table | Side | Key columns |
|---|---|---|
| `sync_outbox` | Local | change_id, org_id, project_id, entity_type, entity_id, op, base_revision, fields (json), created_at, attempts, last_error, status (pending, sending, deferred) |
| `sync_cursors` | Local | org_id, last_revision, last_pulled_at |
| `sync_conflicts` | Both | id, org_id, project_id, entity_type, entity_id, field, base_value, server_value, client_value, server_revision, server_updated_by, client_change_id, client_user_id, reason (same_field, stale_delete, edit_on_deleted, permission, code_collision, version_fork, double_decision), state (open, resolved, dismissed), resolution, resolved_by, resolved_at |
| `sync_applied_changes` | Cloud | org_id, change_id, batch_id, result (json), applied_at (kept 30 days) |
| `org_revision_counters` | Cloud | org_id, last_revision |
| `field_revisions` | Cloud (column) | json map field → revision, on each editable table |
| `evidence_blobs` | Cloud | org_id, sha256, size, mime, storage_key, state, verified_at, created_by, ref_count |
| `upload_sessions` | Both | id, org_id, sha256, size, multipart_upload_id, parts_done (json), reserved_bytes, expires_at |
| `migrations` | Cloud | id, org_id, project_id, user_id, manifest (json), state, counts_received (json), differences (json), started_at, verified_at |
| `evidence.blob_state`, `documents.blob_state` | Cloud (column) | pending_upload, uploading, uploaded, verified, failed, blocked_limit (local adds local_only and corrupt) |
| `projects.cloud_state` | Cloud (column) | migrating, active. A `migrating` project is visible only to the migrating user |
| `projects.keep_evidence_offline` | Local (column) | Download all evidence of the project, not only on demand |

## 10. Emails and notifications

| Event | Who | Channel | Text (short) |
|---|---|---|---|
| Conflict created | Author of the losing change | In-app (desktop and portal) | "You and Rahul both changed Expected result on TC_LOGIN_004" |
| Conflict open for 3 days | Project QA Leads | In-app, email (optional per user) | "2 sync conflicts in Checkout app are waiting for a decision" |
| Change rejected by permission | The author | In-app | "Your change was not saved: QA Testers cannot delete test cases" |
| Code renumbered | The author | In-app | "TC_LOGIN_043 was renumbered to TC_LOGIN_051" |
| Bulk delete over 100 rows | Owner, Admins | In-app | "Rahul deleted 240 test cases in Checkout app. Restore within 30 days" |
| Storage at 80% and 100% | Owner, Admins | Email and in-app (sent by workflow 06) | See workflow 06 |
| Changes waiting more than 3 days or over 10,000 | The desktop user | Desktop banner | "37 changes have not reached the cloud for 3 days. Connect to the internet to sync." |
| Migration completed | Migrating user, Owner | Email and in-app | "Checkout app moved to Acme QA. 1,000 test cases, 5,000 results and 4,040 files verified" |
| Migration verification failed | Migrating user | In-app | "Move needs attention: 2 differences found" |
| Hidden migration expiring | Migrating user | Email, 2 days before the 7-day limit | "Your unfinished move of Checkout app will be removed on 4 Dec" |
| Removed from organization or project | Removed user | Desktop notice at next refresh (the email is sent by workflow 02) | See E14, E15 |

## 11. Security and abuse checks

1. **Organization isolation.** The organization comes only from the token. Every query runs with `app.org_id` set, so Postgres row-level security blocks other organizations' rows even if a filter is missing. Cloud keys are (`org_id`, `id`). A project, evidence or conflict id from another organization returns `not_found`, the same as a missing id.
2. **Storage isolation.** Object keys start with `org/<org_id>/`. Pre-signed URLs are created only by the API after a permission check, for one key.
3. **Pre-signed URLs** expire in 15 minutes. Upload URLs are bound to size and checksum. The bucket is private, has no public listing and rejects requests without a valid signature.
4. **Hash probing.** A hash alone never answers "exists" or gives a download (BR-30). Download URL requests are by evidence or document id, after a project access check.
5. **Server-set actors.** `org_id`, `created_by`, `updated_by` and revisions are set by the server (BR-04). Forged actor values are ignored and logged.
6. **Input validation.** Every pushed row is validated with the shared zod schemas and the existing text limits (`LIMITS`). Relative paths are checked with the existing safe-segment rule: no `..`, no absolute paths, no drive letters. Document mime types are taken from magic bytes, not from the client (DATABASE_DESIGN 5.1).
7. **Secrets.** The `secrets` table and integration tokens never sync. Environment `variables` hold non-secret values only. Documents of kind `credentials` sync like other documents but are never shown to Viewers or through share links (see Q8 on whether they should sync at all).
8. **Rate limits** (per user unless stated): push 60 batches per minute per device; pull 120 per minute; upload and download URL requests 600 per minute; migrations 3 started per user per day. Responses over the limit return 429 with `Retry-After`.
9. **Storage abuse.** Bytes are reserved when the upload URL is issued and released on abort or expiry. Actual size is checked on complete. Incomplete multipart uploads are aborted after 7 days.
10. **Audit entries** (cloud `audit_log`): `sync.permission_rejected`, `sync.bulk_delete`, `sync.conflict_resolved`, `sync.code_renumbered`, `sync.restore`, `sync.discarded_on_removal` (count only), `files.hash_mismatch`, `migration.started`, `migration.verified`, `migration.failed`, `migration.cancelled`. Ordinary applied changes are recorded through the row's `updated_by` and `revision`, not one audit row each.
11. **Alerts.** More than 20 `not_found` or `permission` results for one user within 5 minutes on ids of other organizations alerts the on-call engineer (data model section 6, rule 6).
12. **Removed users.** Desktop data of an organization is deleted when the membership is removed, and the token refresh fails within 15 minutes, so a removed user cannot pull new data.
13. **Logs.** Sync logs hold ids, counts, revisions and error codes. They never hold field values, file contents, tokens or pre-signed URLs.

## 12. Acceptance criteria

| Id | Given | When | Then |
|---|---|---|---|
| WF04-AC-01 | Two testers online on the same project on two machines | Tester A saves a test case edit | Tester B sees the change within 30 s, p95 over 500 edits |
| WF04-AC-02 | A tester is offline | They record a run with 50 results and 60 screenshots, then reconnect | All executions, attempts, results and evidence rows appear in the cloud exactly once, and all 60 files are `verified` with matching SHA-256 |
| WF04-AC-03 | A push batch was applied on the server | The response is dropped and the client resends the same batch 3 times | The server has one copy of each row and returns the same results each time |
| WF04-AC-04 | The app is killed during a push of 500 changes | The app restarts | The remaining changes are pushed; the cloud has no missing and no duplicate rows |
| WF04-AC-05 | Two testers change different fields of the same test case from the same revision | Both push | The cloud row has both changes, no conflict is created |
| WF04-AC-06 | Two testers change the same field of the same test case from the same revision | Both push | The first is applied, the second creates a conflict record holding the base value and both values; the second tester sees it in Sync issues; neither value is lost |
| WF04-AC-07 | A conflict is open | The author picks "Keep mine" | The value becomes active on all machines within 30 s and the conflict shows as resolved for both testers |
| WF04-AC-08 | Tester A deleted a bug, Tester B edited it offline | B pushes | The bug stays deleted, B's edit is kept in a conflict record, and B can restore (if allowed) or discard |
| WF04-AC-09 | Tester B opened a test case at revision 900, Tester A edited it at 950 | B deletes it and pushes | The delete is not applied and B sees "Not deleted: Rahul changed this case after you opened it" |
| WF04-AC-10 | Two machines create TC_LOGIN_043 offline | Both push | Both cases exist; the later one is renumbered to the next free code and its author is notified |
| WF04-AC-11 | Two machines each save a new version of the same script from version 5 | Both push | Versions 6 and 7 both exist with their code unchanged and a person is asked to pick the current version |
| WF04-AC-12 | A QA Lead was changed to QA Tester while offline and deleted 3 test cases | The deletes are pushed | The cloud rejects them, the test cases come back on the desktop, and the user sees the reason and their change in Sync issues |
| WF04-AC-13 | A member is removed from the organization while their desktop has 12 unsent changes | The desktop refreshes its token | Sync stops within 15 minutes, the user sees "12 changes were not saved", local data of that organization is deleted, and the audit log has the count |
| WF04-AC-14 | The organization becomes `read_only` | A tester has 48 changes made before that, still in the outbox, and reconnects | Pushes are rejected with `org_read_only`, the outbox is kept, pull works; after reactivation the outbox uploads with no loss |
| WF04-AC-15 | A Team organization at 49.9 of 50 GB | A tester uploads a 300 MB video | The upload URL is refused with `storage_limit`, the evidence row syncs, the file stays local and uploads after a storage pack is added |
| WF04-AC-16 | A Free Trial organization with 1 project | A tester creates a second project offline and syncs | The project stays local-only with the project limit message; no child data is lost |
| WF04-AC-17 | A 1.2 GB video upload | The network is cut at 50% and restored 10 minutes later | The upload resumes from the last finished part, re-sends at most one 8 MB part, and the blob is `verified` |
| WF04-AC-18 | Organization A and organization B, each with a project | A user of A pushes a change with B's project id, B's `org_id` in the body, or requests a download URL for B's evidence id | The API returns `not_found`, no row or file of B is read or changed, and repeated attempts alert |
| WF04-AC-19 | A user of A knows the SHA-256 of a file stored by organization B | They call `/files/check` with it | The answer is "must upload", with no hint that B has the file |
| WF04-AC-20 | A QA Tester of project X only | They ask for a download URL for a file in project Y of the same organization | The request is refused |
| WF04-AC-21 | A pre-signed URL issued at 10:00 | It is used at 10:16 | S3 refuses it |
| WF04-AC-22 | Evidence uploaded from machine A | A user on machine B opens it | B downloads it on demand, the SHA-256 matches, and later opens it offline from the cache |
| WF04-AC-23 | A local project with 1,000 test cases, 5,000 results, 300 bugs and 5 GB of evidence | The Owner moves it to an organization on a 50 Mbps upload | Migration finishes in under 30 minutes, the report shows equal counts per table and equal hashes for every file, and other members see the project only after verification |
| WF04-AC-24 | A migration at 60% | The app is closed and reopened | The migration resumes and sends only missing items |
| WF04-AC-25 | Verification finds one hash difference | The user picks Cancel | The hidden cloud project is deleted and the local project is unchanged and still works offline |
| WF04-AC-26 | A local project with one document stored by absolute path inside the project folder and one outside it | It is migrated | Both documents are in the cloud with relative paths, the outside file is copied into `docs/files/`, and the original files are untouched |
| WF04-AC-27 | A seeded project with 1,000 test cases | A new member pulls it | The snapshot finishes in under 90 s on 10 Mbps, files excluded, and the local API stays under 200 ms p95 during the pull |
| WF04-AC-28 | A Viewer / Client account | A push or pull is sent to the sync API with its token | Both are refused with `permission` and no project data is returned |

## 13. Open questions

| Id | Question | Proposed answer |
|---|---|---|
| Q1 | Architecture section 3.4 uses the key `org/<org_id>/project/<project_id>/<kind>/<sha256>.<ext>`, which dedupes per project, while data model section 3 says files are stored once per organization | Use `org/<org_id>/blobs/<sha256>` with an `evidence_blobs` table and reference counting. Update section 3.4 |
| Q2 | Ids have a 4-byte random suffix (`randomBytes(4)` in `packages/store/src/ids.ts`). Is that enough across many machines? | Cloud key is (`org_id`, `id`), so collisions only matter inside one organization. Consider 8 bytes for new ids; old ids stay valid |
| Q3 | `script_versions` has no id of its own (primary key `script_id`, `version`), so renumbering a forked version breaks the executions that ran it | Add a client-generated `id` to `script_versions` and store `script_version_id` on executions; keep `version` as the display number |
| Q4 | Should agent sessions and their NDJSON event logs sync? | Not in S2. Approvals and results already sync as rows. Revisit for the portal "session replay" idea |
| Q5 | Human codes copied into Jira or ClickUp before a renumber no longer match | Show "previously TC_LOGIN_043" on the case for 90 days; or reserve code blocks per device. Decide in S2 |
| Q6 | Should an edit to an approved test case send it back for re-approval? | Yes for result fields (`TESTCASE_RESULT_FIELDS`), no for notes. Needs QA Lead sign-off |
| Q7 | `sync_state` has only `synced`, `pending`, `conflict`. Is a separate `rejected` value needed? | No. Use `conflict` with reason `permission`. Confirm with the desktop team |
| Q8 | Should documents of kind `credentials` sync to the cloud? | Sync them only when the project setting "Share credential documents with the team" is on (off by default). Never shown to Viewers or links |
| Q9 | What happens to local projects a user never migrates once the app shows only organization projects? | Keep a "Local projects (not synced)" section, read-only after the trial ends. Needs product decision |
| Q10 | If storage is short at migration, should the user be able to move metadata and screenshots and keep videos local? | Not in S2. Block with a clear message and the size needed |
| Q11 | Local `audit_log` rows use an integer `seq` and a local hash chain. How do they map to the cloud chain per organization? | Insert them as cloud audit rows with a new cloud hash; keep the local hash in `details` for tamper checks |
| Q12 | Join tables (requirement_test_cases, script_test_cases, suite_test_cases, bug_evidence) have no id, `org_id` or tombstone today | Add `org_id`, `revision`, `deleted_at` and sync them as `link_add` and `link_remove` operations keyed by both ids |
| Q13 | Today's entities `insights`, `insight-report` and `regenerations` are not in the synced table list | Decide in S2 whether Product insights reviews sync; regenerations stay local |
| Q14 | Performance targets are proposals | Confirm in S2 week 1 with the first measured results |
