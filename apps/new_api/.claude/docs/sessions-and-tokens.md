# Sessions and tokens

This file covers where access tokens, refresh tokens and sessions live, and what every account
event must do to them. `security.md` owns the baseline: the 15-minute access token, rotation
families, reuse detection, device binding and the `tokens_valid_after` kill switch. Read it first;
this file builds on it without restating it. Push registrations are in `push-and-sessions.md`,
OTP and reset tokens in `otp.md`, client headers and handoff codes in `multi-client.md`, retention
windows in `data-retention.md`, the error contract in `api-limits-and-errors.md`, cron locks in
`bulk-processing.md`, social sign-in in `sso.md` and the second factor, trusted devices and
pending sign-ins in `two-factor-and-devices.md`. The rules come from auditing six backends,
none of which is the reference service in `security.md`.

---

## Where the state lives

**Store one row per refresh token, grouped by family.** Where a row per session keeps only the
current and previous hash, a token two rotations old matches nothing: it is answered "invalid",
nothing is revoked, and the replay goes unseen in exactly the case detection exists for.

```sql
-- Illustrative shape, not copied from any repo.
CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id uuid NOT NULL,                 -- one per sign-in; the unit of revocation
  parent_id uuid NULL REFERENCES refresh_tokens(id),
  token_hash char(64) NOT NULL UNIQUE,     -- sha256 of the raw value; raw is never stored
  device_id uuid NULL,                     -- copied to the child on every rotation
  used_at timestamptz NULL,                -- set once, by the rotation that consumed it
  revoked_at timestamptz NULL, revoke_reason varchar(40) NULL,  -- logout, block, reset, reuse
  expires_at timestamptz NOT NULL,         -- sliding (idle) window
  family_expires_at timestamptz NOT NULL,  -- absolute; copied from the parent, never extended
  purge_after timestamptz NOT NULL,
  last_used_at timestamptz NULL, ip inet NULL, user_agent text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON refresh_tokens (family_id);
CREATE INDEX ON refresh_tokens (user_id) WHERE revoked_at IS NULL;
CREATE INDEX ON refresh_tokens (purge_after);
-- purge_after: maintained per data-retention.md (earlier of idle/absolute expiry + 7 days;
-- revoke time + 7 days); all rows of a family carry the same value
```

- **Keep `used_at` and `revoked_at` separate.** Rotation sets `used_at`. Logout, block, reset and
  reuse set `revoked_at` with a reason (string vs enum: `database-conventions.md`). If one column
  does both jobs with no reason recorded, a replayed rotated token looks like a logout, and reuse
  is undetectable.
- **Keep "lapsed" distinct from "revoked", and decide the absolute cap on purpose.** One backend
  leaves `revoked_at` NULL on a lapse and has no absolute cap by recorded product decision;
  another revokes with an `idle_timeout` or `absolute_timeout` reason. Either works.
- **Carry the device forward.** If a refresh omits the device id, copy it from the rotated row.
  Otherwise the session is bound to no device from its first refresh on.
- **Throttle last-active writes.** One backend writes last-active on every request, which turns
  reads into writes. Another writes at most every 5 minutes, or sooner if the address changes.

**Index every column the public refresh path queries, and rate-limit it as you would login.**
Refresh is unauthenticated, so anyone can make it run its lookups.

> **Live bug — do not copy this:** in one backend at the time of writing, refresh falls back to an
> unindexed previous-hash column. The table is never pruned and the endpoint has no limiter.

**One constant per lifetime feeds both the JWT `exp` and the row's `expires_at`.** One backend
does this; another has a duration string for the JWT and a separate millisecond count for the row.

**Give every JWT a `jti`.** HMAC is deterministic: a payload of only `{ sub, typ }` plus
`iat`/`exp` is byte-identical for one user within one second. The session id makes a good `jti`;
one backend uses it so that each request finds its own row. Make hash columns unique as well.

> **Live bug — do not copy this:** in one backend at the time of writing, JWTs carry only the user
> id and a type, and stored hashes are not unique, so same-second sign-ins share a row key.

## Stateful or stateless: decide, and write it down

| Each request checks | Block takes effect | Logout takes effect | The access TTL is |
| --- | --- | --- | --- |
| session row (`jti` lookup or stored access hash) + account | next request | next request | a bound on an unrevoked stolen token |
| account row only | next request | at access expiry | the logout window |
| signature only | at access expiry | at access expiry | the whole revocation window |

**A stateful check fails closed.** A missing row, a revoked row or an unparsable expiry gets a
401. With that in place a longer TTL is tolerable. One backend issues 24-hour access tokens, and
its logout, admin revoke and untrust-with-sign-out still take effect on the next request.

**Stateless access tokens stay at `security.md`'s 15 minutes, because the TTL *is* the revocation
window.** Put the suspended and deleted filters in the strategy's own user query. One extension
backend's development branch does exactly this: logout leaves the access token working for up
to 15 minutes, but suspension and deletion take effect on the next request. A `sid` the strategy
never checks does not make a token stateful.

> **Trap:** the middle row makes a *block* instant, but it revokes nothing. Clear the flag and every
> token issued before the block works again, stolen ones included. Only revoked rows, or a raised
> per-user `token_version`, survive an unblock. No surveyed backend has a per-user kill switch yet.

## The lifecycle matrix

Every backend must be able to fill in this table; a blank cell is a bug. **Revoke** means setting
`revoked_at` with a reason. Deleting the row is the retention job's work. **Bump** means raising
the account's own `token_version` (or a per-user `tokens_valid_after` column on the account row).
Never raise the global `tokens_valid_after` in `security.md` for one account: it logs everyone
out. A bump is needed only where requests skip the session row.

| Event | Refresh rows | Issued access tokens | Pending login approvals | Push rows (`push-and-sessions.md`) | Open sockets | Audit + notice |
| --- | --- | --- | --- | --- | --- | --- |
| Logout, this device | revoke this family | stateful: dead; stateless: live until `exp` | — | delete this session's | disconnect this session's | audit |
| Sign out other sessions | revoke all but the caller's | bump, re-mint the caller's | cancel | delete the revoked sessions' | disconnect all but the caller's | audit + notice |
| Logout, all devices | revoke all | bump | cancel | delete all | disconnect all | audit + notice |
| Admin block / suspend | flag first, then revoke all | bump | cancel | delete all | disconnect all | audit with actor + notice |
| Unsuspend / reactivate | revive nothing; user signs in again | never lower the bump | — | re-enable nothing | — | audit with actor |
| Self-deactivate | revoke all | bump | cancel | delete all | disconnect all | audit + notice |
| Password change | revoke all but the caller's | bump, re-mint the caller's | cancel | delete the revoked sessions' | disconnect all but the caller's | audit + notice + email |
| Password reset | revoke all | bump | cancel pending and approved-unused | delete all | disconnect all | audit + notice + email |
| Account deletion request | revoke all at request time | bump | cancel | delete all | disconnect all | audit + confirmation |
| Admin role change | none if roles reload per request | bump if the role rides in the token | — | send-time gate matches the HTTP gate | disconnect; let it re-authenticate | audit with actor |
| Second factor changed or reset | revoke all but the caller's | bump, re-mint the caller's | cancel | delete the revoked sessions' | disconnect all but the caller's | audit + notice + email |
| Device untrust / deregister | revoke that device's rows | stateful: dead; stateless: live until `exp` | cancel that device's | delete that device's | disconnect that device's | audit |
| Refresh-token reuse detected | revoke the family | stateful: dead; stateless: live until `exp` | — | delete that family's | disconnect that session's | audit with IP and user agent |
| Guest merged into member | revoke the guest's | stateful: dead; stateless: live until `exp` | — | delete the guest's | disconnect the guest's | audit |

**Send every revocation through the one revocation helper in `push-and-sessions.md`.** Admin
revokes check that the actor outranks the target and write an audit row.

**Say what untrust and deregister do.** In one backend a plain "untrust" leaves the session and
its push row alone; in another, deregister switches push off but leaves the refresh tokens
alive. Label push-only controls as push-only. Security notices may use push rows read before the
revoke (`push-and-sessions.md`); the deletion cascade is in `data-retention.md`.

## Logout must reach the server

**Logout must revoke even when the access token has expired**, as it is after a tab left open
overnight. Two shapes work:

1. **Authenticate logout by the refresh token.** `POST /auth/logout { refreshToken }`, with no
   access-token middleware, revokes by hash and always answers 200. One extension backend's
   development branch does this, and keeps logout-all authenticated.
2. **Refresh, then log out.** Before an authenticated logout the client refreshes explicitly;
   its 401 interceptor skips `/auth/*` by design (the frontend folder's `client-contract.md`).
   Another backend's client reaches the same result by replaying logout after a 401 refresh.

> **Live bug — do not copy this:** in one backend at the time of writing, logout sits behind the
> access-token middleware, and the client neither sends the refresh token nor refreshes before
> calling logout. An idle-tab logout gets a 401 and the client clears storage anyway; the row
> stays refreshable up to 30 days.

**Revoke on the server when the account state changes.** A strict middleware rejects suspended
and deleted accounts, so a blocked client can never log itself out. Block, deletion and reset
must therefore revoke server-side.

## Block, suspend, reactivate

**Set the flag first, with a guarded write (`WHERE suspended_at IS NULL`), then revoke every
session.** After commit, disconnect the sockets and send the notice.

> **The failure this prevents:** if you revoke first and set the flag second, a client can
> refresh in the gap. It gets a fresh token for an account about to be blocked, and the revoke
> has already run.

**Refresh re-checks the owner.** On one extension backend's development branch, a refresh that
finds the owner deleted or suspended after rotating revokes the whole principal, including the
token it just minted.

**Unsuspend and reactivate never bring sessions back; the user signs in again.** One extension
backend's development branch does this deliberately. Where the flag is the only brake, the
result depends on timing: in one backend a session that refreshed while deactivated was rotated
but never delivered, so it now counts as reuse, while an idle session, or a stolen token, works
again.

**Admin sign-out without suspension** revokes everything under its own reason, `admin_revoked`.
**A deletion request is a block**: a middleware that ignores that flag leaves the old token usable.

## Password change must do what reset does

In one backend, reset revokes every session and cancels pending (and approved but unconsumed)
login approvals. It reads the push rows before revoking, writes an audit row, and after commit
sends an in-app notice, a push and an essential email.

**A signed-in password change must do the same, but keep the caller's session**, because the
caller has just proved the password. One backend revokes the current session too, which is safe
but costs a sign-in. Where access tokens are stateless, both change and reset must also bump, or
every access token already issued stays valid. Reset tokens themselves are in `otp.md`.

> **The failure this prevents:** a user suspects compromise and changes their password, on a
> backend where a change only re-hashes it. The attacker's session stays refreshable on its
> sliding window, and keeps receiving push for as long as it keeps refreshing.

## Rotation, reuse and grace: the concrete rules

`security.md` names the mechanism; these details decide whether it holds. **Claim the token with
a conditional update, and act on the affected-row count.**

```sql
-- Illustrative. One statement claims the row; the affected-row count is the verdict.
UPDATE refresh_tokens SET used_at = now(), last_used_at = now()
 WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL
   AND expires_at > now() AND family_expires_at > now();
-- 1 row  -> won: insert the successor in the same commit.
-- 0 rows -> re-read the row. used_at set: grace check, else reuse (revoke the family).
--           Otherwise expired or revoked: the same 401, no revocation.
```

> **Trap:** `findOne(revoked_at IS NULL)` followed by an unconditional update is not rotation.
> Two concurrent refreshes both pass the read and both get a successor, so the session forks into
> two live chains. A later replay just gets "invalid", and nothing is revoked.

> **Live bug — do not copy this:** in one backend at the time of writing, rotation retires the
> predecessor before inserting the successor. A replay landing in between finds no successor, is
> treated as reuse, revokes no live rows, and the successor is then inserted live. **Create the
> successor in the same commit as the claim.**

**Keep retired tokens recognisable while their family is alive (not revoked and not past its
idle or absolute expiry), and check for retirement before expiry.** One extension backend's
development branch checks in that order, so an expired replay still burns the family.

**Allow grace only while the successor is unused.** One extension backend's development branch
allows 20 seconds. In this file's schema, grant it only when three things hold: the presented
token has `used_at` set and `revoked_at` NULL; its successor (the row whose `parent_id` is it)
exists and is not revoked; and the successor's `used_at` is NULL. The server then rotates
*forward from the successor*, because the raw successor was never stored. Anything else revokes
the family. With no grace at all, two tabs that read the same stored token before either writes
revoke a healthy session; single-flight refresh is in the frontend folder's `client-contract.md`.

**Answer invalid, expired and reused tokens identically.** Every audience gets the same 401, the
same body and one machine-readable code (`api-limits-and-errors.md`). The real reason goes into
the audit row. One backend also records the replaying client's IP and user agent there.

> **Live bug — do not copy this:** in one backend at the time of writing, the member and admin
> refresh endpoints return `data.reason` = `invalid | expired | reuse_detected`. The comment
> beside that code says the replayer is not told.

**If requests check a stored access-token hash, rotation keeps the old hash valid briefly.** In
the same atomic update, park the outgoing hash with 60 seconds of validity or less. On Mongo
that takes a pipeline update, the only form that can read the pre-update value. The session
check, the last-active touch and logout all accept the parked hash.

> **The failure this prevents:** in one backend, an extension's contexts, and at the time also the
> website, shared one session, and each rotation overwrote the stored access hash. One holder's
> refresh killed the others' live access tokens, and clients wiped a live session mid-task.

> **Trap:** without reuse detection, whoever refreshes first wins. A thief who is first keeps a
> sliding session; the victim signs in again to a new row, and the thief's row stays active.

## Signing keys, audiences and admin tokens

**Give each audience its own secret, or distinct `aud` values plus a `kid`.** If one secret signs
every audience's tokens, told apart only by a `scope` claim, rotating it logs out admins too.

```ts
// Illustrative shape. One keyring per audience; retire `previous` once the longest-lived
// token it signed has expired (deploy sequence: `deployment.md`).
jwt.sign(payload, ring.keys[ring.current], { algorithm: "HS256", keyid: ring.current,
  audience: "member", issuer: ISSUER, expiresIn: ACCESS_TTL_SECONDS });
const kid = jwt.decode(token, { complete: true })?.header.kid ?? "";
const key = Object.hasOwn(ring.keys, kid) ? ring.keys[kid] : undefined; // unknown -> 401
jwt.verify(token, key, { algorithms: ["HS256"], audience: "member", issuer: ISSUER });
```

**Check the principal claim in both directions.** One extension backend's member strategy
rejects admin principals and non-access tokens (though it accepts tokens with no type claim);
another shares one secret between admin and member tokens and checks no type on the member side.
**Rotating a secret logs everyone out only where the refresh token is a JWT under that secret.**
With opaque refresh tokens it kills only access tokens, and clients silently refresh.

**Check admin tokens against server state on every request.** A middleware that trusts
`role === "admin"` in the payload keeps a removed admin working until the token expires. Reload
the admin and require them to be active (one backend does), or check an admin session row; an
admin token with no refresh and no server-side logout cannot otherwise be ended early. One
backend reloads the user and active roles per request, so a role change is immediate; if the
role rides in the token, bump.

## Migrating off long-lived tokens

> **Trap:** an exchange endpoint that accepts any validly signed legacy token, and mints a new
> family on every call with no type, session or age check, never retires the legacy token. A
> leaked one survives logout-all and admin sign-out: it simply exchanges again.

Make the exchange **one-shot per legacy token** (record its `jti` or hash as consumed), or set a
**cutoff date** after which tokens without `sid`/`typ` are refused; one backend cut over by
refusing every access token without a `jti`. Until then the legacy path applies the new path's
suspended/deleted filters. Rotating the secret also ends legacy JWTs, with the whole audience.

## Never a token in a URL

**No access or refresh token may appear in a query string, path, deep link, redirect or email
link.** Access logs record the query string; nginx's default combined format does. Same-origin
asset requests also carry the page URL in their `Referer` header. For a native-to-web handoff, use
a one-time, short-lived, single-use code that is exchanged server-side (`multi-client.md`).

> **Trap:** a handoff that opens `/app-redirect?token=<access token>` puts a bearer credential in
> browser history and the web server's access log, and leaks it through every same-origin asset's
> `Referer`. If the token never expires, the logged copy works for ever; with no refresh token
> alongside, the web session's logout revokes nothing.

Socket clients send the token in the handshake `auth` payload or an `Authorization` header, never
the query string (`realtime.md`). The `handshake.query.token` fallback in
`backend-conventions.md`'s socket example has the same exposure.

## Revocation closes sockets

**Every revocation disconnects the affected sockets after commit.** The handshake runs once, so a
socket opened before a revocation outlives it, forever if tokens never expire. Account-wide:
`getIo()?.in(personalRoom(scope, id)).disconnectSockets(true)`. One session: tag each socket with
its session id at the handshake and disconnect only those carrying the revoked id. The handshake
must load the account and apply the HTTP checks, and until the socket.io adapter is in place a
disconnect reaches only this process's sockets; both are in `realtime.md`.

## Cleanup

Retention windows are in `data-retention.md`; these constraints are here because auth needs them.

- **Retired rows must outlive reuse detection.** Keep every retired row while its family is
  alive. The purge keys on the indexed `purge_after`; the window is in `data-retention.md`.
- **Auth never depends on cleanup.** The refresh path checks expiry itself. One backend has both
  a TTL index and a scheduled sweep, and its auth relies on neither.
- **Revoking marks a row; retention deletes it.** One backend hard-deletes on logout-all but only
  marks on logout and block. That breaks the audit log's link to the session.
- **A deleting cron runs once across replicas** (`bulk-processing.md`); unscheduled purge
  functions are covered in `data-retention.md`.

## Proving the access token still expires

> **Trap:** expiry is one option on one call, and a commit about something else can delete it.
> Nothing fails: sign-in works, a sign-in-only test passes, the response may still advertise an
> `expires_in`, and a native client that schedules refresh from the docs' example refreshes on a
> timer the server ignores. From then on, no logout, password reset or refresh revocation can end
> an access token.

| ✅ Do | ⛔ Don't |
| --- | --- |
| `expiresIn` on every `jwt.sign`, from the one lifetime constant | a `jwt.sign(...)` whose options are only `issuer`/`audience` |
| a test that signs in, decodes the token and asserts `exp - iat === ACCESS_TTL_SECONDS` | a test that only asserts sign-in returns 200 |
| a response `expires_in` from that constant, matching the docs example | a hard-coded `expires_in`, or a docs example nobody checks |

**Gate:** recommended check. For each audience, admin included, CI decodes a freshly issued
access token and asserts that `exp - iat` equals the configured TTL. A grep lists every
`jwt.sign(` call in `src/`, and a reviewer confirms each one passes `expiresIn`.

---

## Checklist

- [ ] One row per refresh token, by family, hash only; `used_at` apart from `revoked_at`
- [ ] Every column the refresh path queries is indexed, and refresh is rate-limited
- [ ] One constant per lifetime feeds JWT `exp` and row expiry; last-active writes throttled
- [ ] Every JWT has a random `jti` (or the session id); hash columns are unique
- [ ] Stateful or stateless is written down; stateful fails closed; stateless stays at 15 min
- [ ] Every lifecycle-matrix row is filled in, and one function does all revocation
- [ ] Logout revokes even with an expired access token; refresh-token logout always answers 200
- [ ] Block: flag, then revoke; refresh re-checks the owner; unsuspend revives nothing
- [ ] Password change does what reset does, keeping only the caller's session
- [ ] Rotation claims with a conditional update and creates the successor in the same commit
- [ ] Retired tokens recognisable while their family lives; grace only while the successor is unused
- [ ] A stored access-hash check parks the previous hash for 60 seconds or less on rotation
- [ ] Invalid, expired and reused tokens get one identical 401; the reason goes to audit
- [ ] Per-audience secrets or `aud` + `kid`; principal checked both ways; admin checked live
- [ ] Legacy long-lived tokens: one-shot exchange or a cutoff date
- [ ] No token in any URL; every revocation disconnects the affected sockets
- [ ] Cleanup is scheduled, keeps retired rows while their family is alive, and auth never needs it
- [ ] CI asserts `exp - iat` equals the configured TTL for every audience's access token
