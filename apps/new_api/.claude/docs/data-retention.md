# Data retention

This file lists what grows forever in these backends and how each kind of row gets purged. It
holds the one retention table, which gives every purge-able table with its window, mechanism and
index, and the account-deletion cascade the app stores require. Other files should point here
rather than set retention windows of their own. Neighbouring topics: OTP and reset storage,
hashing, caps and the auth-event row → `otp.md`; session state and reuse detection →
`sessions-and-tokens.md`; the push lifecycle → `push-and-sessions.md`; upload flows →
`storage-and-uploads.md`; the leader-lock recipe and DLQ policy → `bulk-processing.md`; what a
queue audit row may store → `observability.md`; deletion as a store requirement →
`multi-client.md`; store billing → `payments.md`; OAuth revocation → `sso.md`; releasing
purchased resources → `external-apis.md`.

---

## The retention table

Every window below is **RECOMMENDED**. It is house policy for new work and describes no backend.
The "Today" column says what the audited backends actually do.

| Table / kind | Why it grows | RECOMMENDED window | Today | Mechanism | Index |
| --- | --- | --- | --- | --- | --- |
| OTP codes | one row per send; consumed, burned, replaced and expired rows all stay | hard-delete once `created_at` is older than **48 h** (twice a 24 h rolling cap) | only one backend purges any OTP rows, and only its admin codes, with a Mongo TTL; no other backend purges OTP rows on a schedule, and their rows go only when an account is deleted; one soft-deletes consumed rows instead of deleting them | hourly leader-locked cron, batched hard `DELETE`; Mongo: TTL on `purge_at` | `created_at`, or the `purge_at` TTL |
| Password-reset tokens, handoff codes | one row per request; used and expired rows stay | delete **24 h** after use or expiry, or later if a cap counts them; a reset column on the user row is nulled at expiry | one backend has a purge function nothing schedules; others keep used reset rows forever; one extension backend TTLs its handoff codes | the same hourly job; Mongo TTL | `expires_at` |
| Refresh-token and session rows | one row per login, plus one per rotation in row-per-token designs | keep **every** retired row while its family is alive; delete **7 days** after the family was revoked or passed its idle or absolute expiry, whichever came first | no relational backend purges them on a schedule, and one has a cleanup nothing calls; one Mongo backend TTLs rows at absolute expiry + 1 h; another TTLs at refresh expiry and sweeps inactive rows | hourly cron on `purge_after`; Mongo TTL on a family `purge_at` | `purge_after` on the family or session row (below) |
| Pending login approvals | one row per sign-in from an unknown device | delete **7 days** after the row is approved, denied, consumed or expired | one backend flips lapsed rows to `EXPIRED` daily and deletes nothing; each row keeps a confirm-token hash | hourly cron | `(status, expires_at)` |
| Push registrations | one row per browser or handset; nothing removes it when a session ends quietly | no longer than the session that registered it (lifetime choice: `push-and-sessions.md`) | one backend deletes rows by session id on revoke and prunes expired rows before every send; another keeps them pushable until an explicit logout or deregistration, an uninstall error or an admin hard delete | revocation helper + send-time prune (`push-and-sessions.md`), plus an hourly sweep that deletes rows whose push expiry has passed or whose session is revoked, expired or missing (predicate: `push-and-sessions.md`) | `session_id`; expiry in the pushable partial index |
| Guest users, with their refresh, device and push rows | minted on demand; one client mints a new guest after every logout | delete a guest with no live refresh row and no activity for **30 days**, children first; delete a migrated guest once its migration has committed | one backend never deletes guests; its migration only soft-deletes the guest row | daily cron, in foreign-key order | partial index on guests by last activity |
| `queue_logs` | one row per enqueued job, holding the payload | **SUCCESS 30 days, FAILED 90 days**; what the row may hold is in `observability.md` | one backend keeps every row forever, raw payload included, in a paranoid model; one serverless backend expires rows after 7 days | hourly cron with `force: true`; Mongo TTL | `(status, created_at)` |
| Queue job data in Redis | the completed and failed sets keep each job's payload, shown on the queue dashboard | completed about **24 h**, failed about **7 days**; a job type that carries a secret is removed on completion and fails out no later than the code's TTL (`removeOnFail`); what may carry one: `observability.md` | one backend's default job options keep completed jobs 24 h (at most 1000) and failed jobs 7 days, OTP payloads included | BullMQ `removeOnComplete` / `removeOnFail` (`backend-conventions.md`) | none |
| `bulk_jobs`, `bulk_job_recipients` | one recipient row per address per bulk job, holding the address (schema: `bulk-processing.md`) | delete a job's recipient rows **30 days** after the job reaches `COMPLETED`, `FAILED` or `CANCELLED`; keep the `bulk_jobs` row, which holds only counters, **1 year** | no audited backend has these tables; the example cron registry in `backend-conventions.md` lists a `scheduleBulkJobCleanup()` | hourly leader-locked cron, batched hard `DELETE` of recipients, then the job row; stamp an end time when the job reaches a terminal status | the recipients' primary key leads on `bulk_job_id`; `(status, <end time>)` on `bulk_jobs` |
| Dead-letter queues and persisted dead letters | one message, or one row, per job that exhausted its retries | queue retention long enough to investigate and replay, with a consumer or alarm (`bulk-processing.md`); persisted dead-letter rows **90 days** | one serverless backend's email DLQ has no consumer and no alarm, so messages drop after 14 days unseen; another persists dead letters and TTLs them at 90 days | queue retention setting, in IaC; Mongo TTL | `created_at`, or the TTL |
| Undelivered job results | a completed job waiting for the client to fetch and acknowledge it (`multi-client.md`) | keep until acknowledged, at most **48 h**; strip the payload on acknowledge | one extension backend TTLs results at 48 h, strips the data on mark-delivered and then deletes the row almost at once | Mongo TTL; hourly cron | `created_at` |
| Idempotency and sent-email ledgers, provider-event dedupe | one row per claimed side effect or received event | longer than the longest redelivery window: queue retention for send claims, the provider's retry window for webhook events, about **24 h** for inbound `Idempotency-Key` | one backend never prunes its sent-email ledger, which keeps recipient and subject; one extension backend TTLs provider events at 14 days | hourly cron; Mongo TTL | `created_at` |
| Upload orphans | uploads never attached; replaced files never deleted | delete unattached uploads **24 h** after upload | no audited backend sweeps them, except one chat flow that aborts abandoned uploads; its completed-but-unlinked attachments stay forever | uploads table swept on `attached_at IS NULL`, or a `tmp/` prefix with a lifecycle expiry | partial on `attached_at IS NULL` |
| Incomplete multipart uploads | parts of an upload that was never completed or aborted | abort after **7 days** | no audited backend keeps a lifecycle rule in IaC | S3 `AbortIncompleteMultipartUpload` rule, in IaC | none |
| Auth-event and audit logs | append-only by design | auth events **90 days** (row contents: `otp.md`, "Audit trail, separate from the secret"); the business audit trail gets an explicit period from whoever owns legal and accounting duties, never "forever" by default | one extension backend keeps login audit rows, with raw email and IP, forever by stated choice; one backend's code says audit rows "inherit the retention and access rules of audit_logs", and no such rules exist | daily cron; Mongo TTL | `created_at` |
| Notification delivery rows, in-app notifications | one row per recipient, and one per attempt | delivery attempts **30 days**; in-app rows **90 days** after they are read | none of the backends with in-app notification rows purges them; none records delivery attempts | hourly cron | `created_at`; `read_at` |
| Public-form submissions | one row per submission, with names and contact details (`databases.md`) | an explicit written period set with whoever owns legal duties; a submitter's rows go in the account-deletion cascade | one backend keeps them in its content store (`databases.md`) | daily cron; Mongo TTL | `created_at` |
| Log groups | every log line | **30 days** unless a reason is written down | one serverless backend caps log retention at 30 days; before that it was unset, which means forever | log-group retention setting, in IaC | none |

### "Every 24 hours, or keep 7 days?" and "Do old tokens need clearing?"

**The schedule and the window are separate settings.** The window is how old a row must be
before it goes; the schedule is how often you check. Run the OTP purge **hourly** with a
**48 h** window. A daily run deletes a whole day's rows in one burst, and a missed run costs a
day. A 7-day window keeps secrets at rest five days longer for nothing. The one wrong choice is a
window shorter than the caps that count those rows (below).

**Refresh and session rows need purging; access tokens usually have no row.** A stateless access
JWT is never stored and dies at `exp` (`sessions-and-tokens.md`); a stored access-token hash sits
on the session row and goes with it. Purge refresh rows only once their family is dead: while it
lives, a retired token must stay recognisable, or a replay reads as merely "invalid" and revokes
nothing. Key the purge on whichever ended the family first. A composite index cannot serve an
OR across three columns, so keep one indexed `purge_after` on the family or session row: move it
to the earlier of idle and absolute expiry + 7 days on every refresh, set it to revoke time + 7
days on revoke, and delete a row-per-token family's rows together. One Mongo backend's TTL keys
on absolute expiry, so families that went idle at 90 days sit until day 365.

---

## Rules for every purge job

**A cleanup function that nothing schedules is not cleanup.** Register every purge job in the
one job registry that every deploy target runs (`bulk-processing.md`, "Cron claims and the
leader lock").

> **Live bug — do not copy this:** in one backend at the time of writing, a cleanup service would
> hard-delete expired sessions and password-reset rows, but nothing calls it: no cron, no
> scheduler, no cron dependency. Both tables grow forever. It keys only on expiry, so even if it
> ran, revoked sessions that have not yet expired would stay.

| ✅ Do | ⛔ Don't |
| --- | --- |
| a `schedulePurgeX()` registered in the cron registry or the serverless schedule | a `runCleanup()` that is exported and never called |
| a batched `DELETE ... LIMIT n`, repeated until a batch comes back short | one unbounded `DELETE` over months of rows |
| `destroy({ where, force: true })` on a paranoid model | `destroy({ where })` on a paranoid model, which only soft-deletes |

**Gate:** recommended check. A CI grep lists every exported `purge*` and `cleanup*` function and
fails when one is not referenced from the cron registry or the serverless schedule. A second grep
flags `destroy(` without `force: true` inside purge jobs.

**Hard-delete, in batches.** Soft-deleting is not purging: one backend "consumes" OTPs by
soft-deleting them, so a hash of every code it ever sent is still there (unkeyed, so trivially
reversed for 6 digits), and another's `queue_logs` model is paranoid, so even its unused delete
helper would only stamp `deleted_at`. A purge on a paranoid model needs `force: true`; the rest
of soft-delete behaviour is in `database-conventions.md` ("Column conventions"). Delete in
batches so no statement holds row locks or writes WAL in one long burst:

```ts
// Illustrative shape, not verbatim source. Scheduled hourly ("15 * * * *") inside the leader
// lock from bulk-processing.md. Codes live minutes, so the age test alone is enough.
const BATCH = 5000;
const RUN_BUDGET_MS = 45_000; // below the pool's idle-in-transaction timeout
export async function purgeOtpRows(): Promise<void> {
  const deadline = Date.now() + RUN_BUDGET_MS;
  while (Date.now() < deadline) {                      // wall-clock time-box
    const deleted = Number(await sequelize.query(
      `DELETE FROM user_otps WHERE id IN (SELECT id FROM user_otps
         WHERE created_at < now() - interval '48 hours' ORDER BY created_at LIMIT :batch)`,
      { replacements: { batch: BATCH }, type: QueryTypes.BULKDELETE },
    ));
    if (deleted < BATCH) return;                       // short batch: nothing left
  }                                                    // out of time: the next tick continues
}
```

**Run behind a leader lock, or prove there is one instance.** A purge is idempotent, so a double
run wastes work without doing harm, but replicas contend for the same rows. Use the recipe and
read its limits in `bulk-processing.md`. The lock's transaction idles while the purge runs, so a
run must finish under the idle-in-transaction timeout (`bulk-processing.md`): time-box it on the
wall clock and let the next tick continue. Short batches keep row locks and WAL bursts small.

**No window may be shorter than the longest rolling window a cap counts over** (48 h for a 24 h
cap, per the table); the failures and the counter alternative are in `otp.md`, "Caps and
counters". On Mongo, when a cap counts the rows, put the TTL on a dedicated field; when nothing
counts them, `expires_at` with `expireAfterSeconds: 0` is fine. Verify still checks expiry
itself (`otp.md`).

```ts
// Illustrative: purge_at = created_at + 48 h, set on insert, independent of expires_at.
otpSchema.index({ purge_at: 1 }, { expireAfterSeconds: 0 });
```

**Soft-deleted owners must not strand child secret rows.** `ON DELETE CASCADE` never fires on a
soft delete. Give every child secret table its own window. The job that retires an owner deletes
the owner's children explicitly.

> **The failure this prevents:** a backend soft-deletes accounts, and the OTP rows holding the
> email or phone outlive the account. Another keeps address rows, because a soft delete never
> fires their cascade. The OTP instance of the rule is in `otp.md`, "The row".

**What a queue audit row may store:** `observability.md`, "Job payloads, queue audit rows and
queue dashboards"; this file sets only how long it lives (table).

**Every purge predicate has an index.** One backend's OTP tables have no `created_at` index to
drive a retention delete, and the same backend has an `(expires_at, revoked_at)` index on its
refresh tables that no job uses, which is a smell. Growth hurts unindexed lookups too: another
backend's public refresh path reads an unindexed previous-hash column on a table that never
shrinks.

**Deleting a session must not orphan its audit trail.** One extension backend hard-deletes every
session row on logout-all while its login audit rows reference the session id. An audit row
copies the fields it needs, or tolerates a dangling id.

---

## Account deletion

Store rules: `multi-client.md`, "Store requirements". Of the audited backends, one extension
backend has the most complete cascade, two soft-delete and keep the PII, one only deactivates,
and two have no self-service deletion.

### Three phases

1. **Request.** Authenticated, confirmed by re-authentication, after a read-only preview of what
   will be lost. On confirm, set `deletion_requested_at` first, stop every subscription renewing
   (cancel at period end, or turn off auto-renew) and record it, then revoke every session,
   refresh family and push registration and close sockets (ordering and sockets:
   `sessions-and-tokens.md`). The account stops working at once. In one backend a partner's
   access token keeps working after the request, because its middleware checks only
   `deleted_at` and suspension.
2. **Grace period.** It has a fixed length (**30 days**, RECOMMENDED) and the user sees the date.
   A "cancel deletion" path is fine only if the UI says it exists. A sign-in during the grace
   period lands only on a cancel-deletion screen (or use an emailed cancel link); nothing else
   works until it is confirmed.
3. **Job.** Runs the cascade below for each account past its date: leader-locked, idempotent and
   safe to re-run from the top (one extension backend re-runs it when a deleted shell signs up).

For Play, also serve an unauthenticated web request page. The requester must prove control of the
account, for example with an emailed one-time code, before phase 1 starts.

### The cascade, in order

1. **Finish cancelling subscriptions.** Renewal already stopped in phase 1; now cancel outright.
   If a cancel fails, keep the pointer, flag it (`cancel_pending`) and report it. Never drop the
   only reference to something that is still billing. Store-billed subscriptions may not be
   cancellable from the server; tell the user to cancel them in the store, and check the current
   store docs (store billing: `payments.md`, "Native store billing").
2. **Anonymise the payment customer, only after an ownership check.** The ownership marker is
   something this app wrote onto the customer when it created it, such as a metadata field.
   Verify it first and skip the step if you cannot; a stored customer id alone is not proof of
   ownership.
3. **Revoke OAuth grants.** Revoke every third-party token you hold (one extension backend revokes
   Google's here). With Sign in with Apple, revoke the user's Apple tokens with the stored refresh
   token through Apple's revoke endpoint; the App Store's deletion rules require it (verify
   against Apple's current docs). Mechanics: `sso.md`.
4. **Delete sessions, refresh rows, push registrations and device rows; close live sockets.** One
   backend's delete leaves device rows and push tokens active, so pushes still reach the account.
5. **Delete storage objects and release purchased resources.** Delete uploads with their derived
   variants; a missing object counts as success so a re-run passes (`storage-and-uploads.md`).
   Release provisioned numbers and similar resources as `external-apis.md` describes.
6. **Hard-delete operational rows in foreign-key order**, children first, or through
   `ON DELETE CASCADE`, including the OTP, reset, guest, notification, message and form-submission
   rows with PII, and the `user_identities` rows (`sso.md`), or the `(provider, subject)` lookup
   keeps finding the deleted user.

   > **Trap:** one `Promise.all` of `destroy()` calls over tables whose foreign keys are
   > `NO ACTION`, with parents queued before their dependants, fails whenever a child row still
   > points at a parent it deletes. Order the deletes. Do not race them.
7. **Anonymise what must be kept.** Purchase, invoice and ledger rows keep amounts and dates, drop
   name, email and address, and point at the tombstone. Every retained table gets a written reason
   and period that the privacy policy names. One backend keeps financial records permanently and
   the others have no rule; whether that meets legal duties was left open. Decide it with whoever
   owns legal duties before the first deletion ships.

   > **Trap:** a comment saying a table is "already anonymised" is not anonymisation. One
   > extension backend's delete path claims its request log is anonymised by an email hash; the
   > model has no such field, and the log keeps URL, IP, UA and user id forever, undisclosed.
8. **Write a minimal tombstone:** the account id, `deleted_at`, and only what an anti-abuse rule
   needs, such as a keyed hash of the email with its own expiry. One extension backend's deleted
   shell keeps the raw email, a trial-used marker and the payment customer id, with no expiry.
9. **Report what is still live** to the caller (one backend returns uncancelled subscriptions).

**Backups keep a deleted account until they expire, so bound them.** An account deleted from the
live database survives in every backup and snapshot until that backup expires. Keep automated
backups no longer than **30 days** (RECOMMENDED) unless a written reason sets another period, and
name that period in the privacy policy. After a restore, re-run the cascade for every tombstone
written since the backup was taken, so a restore does not bring a deleted account back. Backup and
restore practice: `deployment.md`.

### Deactivation is not deletion

**Deactivation is reversible and keeps the data. Deletion becomes irreversible at the grace date
and removes the data. The UI copy must name the one the backend actually does.**

> **Live bug — do not copy this:** in one backend at the time of writing, "delete account" sets
> `deleted_at`, `deletion_requested_at` and `is_active=false` and revokes refresh tokens; it
> scrubs nothing and removes no devices. A public reactivate endpoint restores it from email and
> password, device rows keep receiving push, and no job ever purges. The modal is titled
> "Deactivate your account?" yet says all data will be permanently removed; the partner app's
> "permanently delete" calls a deactivate endpoint; a help answer promises a purge no job runs.

> **Trap:** a delete the auth lookup ignores. One backend's admin delete stamped `deleted_at`, but
> its auth strategy never filtered on it, so the deleted user kept working on an existing token.

**Confirm with re-authentication, not an email-match field.** Whoever holds a stolen session sees
the email on screen, so typing it proves nothing. Ask for the password (one backend re-verifies
it before deleting), or a fresh OTP or SSO sign-in for a passwordless account. Validate the body
with a schema: one extension backend answers a missing confirm field with a raw-message 500.

**A soft-deleted identity must be able to re-register;** use the partial unique index in
`database-conventions.md` or anonymise the email at deletion.

---

## Checklist

- [ ] Every purge-able table has a row in the retention table, and its predicate has an index
- [ ] Every purge job is registered where each deploy target runs it, and a test or grep proves it
- [ ] Purges hard-delete in batches, time-boxed on the wall clock under the idle-in-transaction
      timeout, behind a leader lock or a proven single instance; paranoid models use `force: true`
- [ ] No window is shorter than the longest window any rate cap counts over, or caps use separate
      counters (`otp.md`); on Mongo that TTL sits on a dedicated `purge_at`
- [ ] Retired refresh rows stay while their family lives; an indexed `purge_after` keys the purge
      on whichever of revoke, idle or absolute expiry came first
- [ ] Child secret rows have their own window and are deleted explicitly when the owner is retired
- [ ] Auth-event rows, queue audit rows, Redis job data and dead letters each have the table's
      window (contents: `otp.md`, `observability.md`)
- [ ] Unattached uploads are swept; multipart-abort and prefix lifecycle rules, DLQ retention and
      log retention are in IaC
- [ ] Deletion is in-app, re-auth confirmed, schema-validated and previewed, plus an
      unauthenticated web request page that proves account control
- [ ] The request stops subscription renewal and revokes sessions, push and sockets at once; the
      grace date is shown, and a grace-period sign-in reaches only the cancel-deletion screen
- [ ] The cascade runs in order: subscriptions, payment customer (ownership checked), OAuth grants,
      sessions/push/devices/sockets, storage and purchased resources, rows in foreign-key order,
      anonymised retained rows, tombstone, report
- [ ] Every retained table has a written reason and period, and the privacy policy names it
- [ ] Backup retention has a stated bound the privacy policy names, and a restore re-runs the
      cascade for tombstones written since the backup
- [ ] UI copy matches the backend: deactivation says reversible, deletion says when it is final
- [ ] A soft-deleted identity can register again
