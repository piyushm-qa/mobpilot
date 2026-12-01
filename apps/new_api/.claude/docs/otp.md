# OTP and reset tokens

The lifecycle of one-time codes and password-reset tokens: what a row holds, purpose scoping,
atomic attempts and consumption, how caps count, the reset-token exchange, and what the
client is told. It builds on `security.md` "Passwords and OTP" (generation, keyed hashing,
constant-time compare, the four limits, the two-lock backdoor rule) and extends it.
Retention windows and purge mechanisms are in `data-retention.md`, session effects of a reset
in `sessions-and-tokens.md`, delivery channels in `design-patterns.md`, and the 429 contract
in `api-limits-and-errors.md`. The second factor and device approvals that use these codes are in
`two-factor-and-devices.md`.

---

## OTP rows and the purge

**OTP rows are secrets at rest: hard-delete them with the job in `data-retention.md`, which
sets the window and the mechanism.** Every cap below counts rows, so that window must stay
longer than the longest cap window; if you add a longer cap, raise the window there. **Verify
still checks `expires_at` itself**, because TTL deletion is eventual. Who asked, from where and
how many wrong guesses belong in an auth-event row that holds no secret (**Audit trail**).

## The row

| Column | Why |
| --- | --- |
| `subject_id` or destination | owner FK cascades, or account deletion removes the rows |
| `purpose` | scopes every query; STRING + CHECK or enum per `database-conventions.md` |
| `flow_id` (nullable) | the login or device-approval request the code was sent for |
| `code_hash` | the keyed hash from `security.md`, never the code |
| `attempt_count` | counts wrong guesses; only works because lookup is by `(subject, purpose)`, never by value |
| `expires_at` | from the single TTL constant |
| `consumed_at` / `is_used` | set only by an atomic consume |
| `created_at` | drives rolling caps and the purge; indexed |

**Never soft-delete a secret table.** A `paranoid` model turns each delete into an UPDATE, and
a count through that model stops seeing the "deleted" rows, so the cap stops counting (**Caps
and counters**). Child secret rows under an expiring or soft-deleted owner: `data-retention.md`
"Soft-deleted owners must not strand child secret rows".

## Hashing: what "keyed" rules out

> **Trap:** the code is stored as a plain SHA-256, beside a comment saying that database read
> access does not reveal live codes. It does. A six-digit code has only 10^6 values, so anyone
> holding the table can hash all of them before the code expires. A fast unkeyed hash only
> protects a secret with high entropy: a 256-bit link token, yes; a six-digit code, no.

**Short codes need the keyed hash in `security.md`: HMAC with a pepper that is not stored in
the database.** A salted slow hash such as bcrypt is weaker, not equivalent. Offline cracking
runs in parallel, so an attacker who can read the table can spread 10^6 candidates across
enough cores or GPUs to finish inside a 10-minute TTL, and every verify costs the server
roughly 250 ms of CPU at cost 12. One backend hashes its admin codes with bcrypt at cost 12;
treat that as a stopgap, not a pattern.

## Purpose decides the outcome

**Every issue, invalidate, count and verify query filters on `(subject, purpose)`.** A login
code must never verify a device, and a busy login day must not use up the device budget. One
backend filters all four kinds of query on purpose for exactly those reasons. **Each verify
endpoint allow-lists its purposes, and the purpose decides what success does.** A generic
verify that issues a session for any purpose turns a reset code into a login. **A reset OTP
never creates a login session.** It can only be exchanged for a reset token.

**A send endpoint must not accept a purpose whose preconditions live on another endpoint.**
If forgot-password checks that the account has a password, a generic send with purpose
`reset_password` skips that check. Its code can then give an OAuth-only account a password.

**Bind the code to the flow instance where one exists.** Store the login or device-approval
request's id on the row and verify against it. If the code is bound only to
`(user, purpose)`, the newest code emailed for request B also satisfies request A. Invalidate
with `WHERE subject = ? AND purpose = ? AND consumed_at IS NULL`. An update keyed on the user
alone rewrites every code the user ever had to "unused, expired now".

## Verify: find, reserve, compare, consume

**Never look up an OTP by its value.** `WHERE code = :submitted` finds no row on a wrong
guess, so nothing counts the failure; none of the by-value flows surveyed has an attempt cap.
Fetch the newest live row by `(subject, purpose[, flow_id])`, then compare. **Reserve an
attempt atomically before comparing, and consume atomically after:**

```sql
-- Illustrative shape, not verbatim source.
-- 1. Reserve, outside the request transaction. Zero rows = expired, used or exhausted.
UPDATE otp_codes SET attempt_count = attempt_count + 1
 WHERE id = :id AND consumed_at IS NULL AND expires_at > now()
   AND attempt_count < :max_attempts
RETURNING code_hash;
-- 2. Constant-time compare in the service (security.md).
-- 3. Consume. Anything other than exactly one affected row is a failure.
UPDATE otp_codes SET consumed_at = now()
 WHERE id = :id AND consumed_at IS NULL RETURNING id;
```

On Mongo, reserve with `findOneAndUpdate({ _id, consumedAt: null, expiresAt: { $gt: new Date() },
attempts: { $lt: MAX } }, { $inc: { attempts: 1 } })` and consume with
`updateOne({ _id, consumedAt: null }, { $set: { consumedAt: new Date() } })`, requiring
`modifiedCount === 1`.

> **The failure this prevents:** a read followed by an absolute write
> (`attempts = valueRead + 1`), or an `$inc` after a failed compare, lets parallel wrong
> guesses all pass `attempts < MAX`; a bcrypt compare at cost 12 takes roughly 250 ms, so
> the window is wide. A consume written `WHERE id = ?`, with no unused condition and no
> affected-row check, lets two concurrent correct submissions each mint a session.

**Check expiry and exhaustion before the compare, and return one generic failure** for no
code, expired, wrong and exhausted. Comparing first and answering `OTP_EXPIRED` tells the
caller an expired guess was right, and a `data.reason` sent only for known accounts
enumerates them. Return one stable `meta.code` for all four (`OTP_INVALID`, recorded in the
code table in `api-limits-and-errors.md`), and put the same resend time in the failure body
for known and unknown subjects alike, so the client can offer Resend without learning which
case applied. **Write failure counters outside the request transaction.**

> **The failure this prevents:** the controller owns the transaction; the service writes
> `attempt_count + 1` and throws; the controller's catch rolls back and takes the increment
> with it. The counter persists only on success, the attempt cap never fires, and guessing is
> bounded only by the TTL and the rate limiter. One backend measured this on its dev
> database (five wrong codes, counter still zero) and now writes those counters outside the
> transaction, with a comment saying why. Failure auth-event rows need the same treatment.

## Issue: one live code, one TTL

**On issue, invalidate every earlier unused code for the same `(subject, purpose)`**, or an
older unexpired code stays redeemable once the newest is used. **Use one TTL constant for
`expires_at`, the resend path and the "expires in N minutes" text in the message.**

> **Live bug — do not copy this:** in one backend at the time of writing, first-issue codes
> live five minutes and resent codes live twenty-five, while the email still says the code
> expires in five minutes.

**At rest, the code lives only in the OTP row, hashed.** A mail or SMS job must carry the
code; redact its audit copy, and remove it from Redis on completion and on failure, within the
window `data-retention.md` sets for secret-bearing jobs (redaction: `observability.md`).
Deliver after commit, and check the channel is configured before writing the row
(`design-patterns.md`).

## Caps and counters

**Count over rolling windows (`created_at >= now() - interval '24 hours'`), not calendar
days.** A cap that resets at midnight can be used up twice across midnight, and midnight
moves with the server's time zone. **A cap that counts rows your lifecycle deletes never
fires.**

> **Live bug — do not copy this:** in one backend at the time of writing, an admin "three
> codes per hour" throttle counts code rows created in the last hour. Each issue deletes the
> earlier rows, verify deletes the row on success or exhaustion, and a TTL index removes the
> rest. At most one row exists, so the count is 0 or 1 and the throttle never fires. Another
> backend hit the same problem through a soft-delete model. Its fix counts soft-deleted rows
> too, over a rolling 24 h, and sums `attempt_count` for the wrong-guess cap.

Either keep rows at least as long as the longest counting window, or keep caps in counters
the lifecycle never touches: a Redis counter, or a counters table. A Redis `INCR` followed by
a separate `EXPIRE` is a fixed window, not a rolling one, and it is not atomic: a crash
between the two leaves a key with no TTL that locks the destination out for good. Set the TTL
atomically (`SET key 0 EX <window> NX`, then `INCR`, or one Lua or `MULTI` script), and use a
sorted-set sliding window (`ZADD`, `ZREMRANGEBYSCORE`, `ZCARD`) where the cap must truly roll.
**Count and insert atomically.** Count-then-insert without a lock lets concurrent sends all see four and
all insert the fifth. Redis `INCR` is atomic; a SQL count needs a per-destination lock.

**Key caps on the destination, not on a row the flow recreates.** A resend count kept on a
pending sign-up row resets every time sign-up is posted again. **Budget per purpose, and cap
each destination's total too**: four purposes at five sends each is twenty messages per
window to one inbox. Where callers may be anonymous, limit per destination and per account,
and skip the account axis when there is none, so they do not share one `user_id IS NULL`
bucket. Carrier-NAT keying is in `multi-client.md`.

## Password reset: exchange, never infer

There are two shapes: a **link** carrying a 32-byte CSPRNG token, or a **code, then token**,
where a verified reset OTP is consumed and **exchanged for a separate short-lived,
single-use reset token**, and only that token can set the password. One backend gives the
token its own row type. Either way the reset token is hashed at rest (plain SHA-256 is
enough at 256 bits) and looked up by hash. It is bound to the account with its own TTL, is
consumed by a conditional write with an affected-row check, invalidates earlier live tokens
on reissue, and is purged after expiry (`data-retention.md`). Never write it into the OTP
row's code column. Rate-limit both request and redeem, and make the request endpoint answer
identically whether or not the account exists; the `security.md` decoy hash covers timing
only. What a completed reset does to sessions is in `sessions-and-tokens.md`.

> **Trap:** the password-set step checks only that *some* consumed reset OTP row exists: an
> account takeover. Picture a public change-password endpoint taking `{ email, new_password }`
> that accepts any `purpose = reset_password, is_used = true` row, with no recency bound, no
> token, and no second consume. After one legitimate reset, anyone who knows the email can set
> the password for as long as that row exists, which without a purge job is forever. Proof of
> a verified reset is a token the caller presents, never a fact inferred from old rows.

## The static-OTP trap

`security.md` requires two locks on a deliberate dev backdoor. The dangerous one has none.

> **Trap:** the generator call is commented out and a literal takes its place —
> `const code = '123456' // generateOtp();` — inside an unrelated feature commit, with no
> environment check at all. The code is still sent, so every manual test passes, and anyone
> can verify any destination with six known digits. A fail-open variant: the static code
> applies to whitelisted addresses whenever `NODE_ENV !== 'production'`, and `NODE_ENV`
> defaults to `development`. A production boot without `NODE_ENV` opens it for every
> whitelisted address (`security.md`'s allow-list rule).

| Case | ✅ Correct | ⛔ Never |
| --- | --- | --- |
| Issuing | `const code = generateOtp();` | `const code = '123456' // generateOtp();` |
| Dev shortcut | both `security.md` locks, no default code | `code = STATIC ?? '123456'` behind one check |
| Tests | assert the generator ran and the stored hash matches its output | verify with a fixed code only |

**Gate:** recommended check to add to CI: the six-digit-literal grep in
`security-audit-playbook.md` (`src/services src/helpers src/utils`), widened to unquoted and
template literals and to config loaders. The real guard is the generator-called test in
`testing.md` "OTP generator"; a grep misses too many spellings. Neither runs in CI yet; this
is a proposal, not a guarantee already enforced.

## Audit trail, separate from the secret

**Write an auth-event row for every outcome:** issued, resent, throttled, failed, exhausted
and verified, with the subject, purpose, hashed destination, IP, user agent and outcome.
**Never record the code or its hash.** OTP rows can then be hard-deleted without erasing the
abuse record. The window is in `data-retention.md`.

## Client contract: send and verify

**The send response states when the code expires and when the next resend is allowed, and
the server enforces the cooldown.** Illustrative shape of the `data` block:

```json
{
  "purpose": "login",
  "flow_id": "<opaque id, when the code is bound to a request>",
  "expires_in": 300,
  "resend_available_at": "<ISO-8601 UTC timestamp>"
}
```

- **`expires_in` (seconds) comes from the same TTL constant as the row.** A client-only
  timer is not a cooldown: an early resend gets a 429 with the retry time
  (`api-limits-and-errors.md`).
- **An endpoint that has already issued a code says so, with the purpose it issued** (a
  password login to an unverified account, say), so the client goes to the code screen
  instead of sending a second one.
- **Verify accepts only the purpose and `flow_id` the server returned.**
- **Keep a returned reset token in memory only, never in storage.**

> **Live bug — do not copy this:** in one web client at the time of writing, a password login
> to an unverified account already issues a code server-side, and the client then sends a
> second one. The user gets two emails and only the second code works. Each attempt spends two
> of that purpose's send budget, so after a few retries the login itself is rate-limited and a
> correct password cannot sign in for the rest of the window. A sibling client removed the
> extra send but kept the wrong purpose, so the correct emailed code fails verify until the
> user presses Resend.

Client handling is the frontend folder's `client-contract.md`, "OTP". Device headers are in
`multi-client.md`.

---

## Checklist

- [ ] A registered job hard-deletes OTP and reset-token rows, per `data-retention.md`.
- [ ] The purge window exceeds the longest rolling cap window (`data-retention.md`).
- [ ] Verify checks `expires_at`; no secret table is soft-deleted; child rows die with parent.
- [ ] Short codes use HMAC with an environment pepper (`security.md`); never an unkeyed hash.
- [ ] Issue, invalidate, count and verify filter on `(subject, purpose[, flow_id])`.
- [ ] Each verify endpoint allow-lists its purposes; a reset OTP never creates a session.
- [ ] No lookup by value; an attempt is reserved before the compare; consume needs one row.
- [ ] Every verify failure returns one stable `meta.code` and the same body for any subject.
- [ ] Failure counters and auth-event rows are written outside the request transaction.
- [ ] A new code invalidates earlier unused ones; one TTL feeds row, resend and message text.
- [ ] The code never reaches a queue audit row, a log line or a dashboard.
- [ ] Caps use rolling windows, count only rows the lifecycle keeps, and are atomic.
- [ ] A verified reset OTP becomes a hashed, single-use, short-lived reset token.
- [ ] Reset endpoints are rate-limited and answer unknown accounts identically.
- [ ] No literal six-digit code in service code; a test proves the generator runs.
- [ ] Send returns `expires_in` and `resend_available_at`; the server enforces the cooldown,
      says when a code was already issued, and verifies only the purpose it returned.
- [ ] The client sends no second code after a login that issued one, and keeps a reset token
      in memory only.
