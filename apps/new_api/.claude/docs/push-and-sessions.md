# Push and sessions

A push must never reach someone who has logged out, or whose session has expired or been
revoked. This file ties each push registration to its session and covers the revocation
helper, the send-time gate, FCM errors, the client contract and the stale-row audit. It
builds on "Push notifications (FCM)" in `backend-conventions.md`, which owns message
building, the web data-only rule, `pushableDevices` and the token-capture trap. Session state
and the account-event matrix are in `sessions-and-tokens.md`, and header names are in
`multi-client.md`. Push at scale is in `bulk-processing.md`, and push-row retention is in
`data-retention.md`.

## The rule, and why only the server can enforce it

**Send a push to a device only while the session that registered it is alive.** When the
app is in the background or not running (the usual case after logout), a message with a
top-level `notification` block is displayed on Android and iOS without the app getting a
say. The same is true on web wherever that block is sent, because the Firebase SDK shows it
before app code runs. The app therefore cannot veto a push that arrives after logout. If
the local token delete never ran, for example because the tab was closed, the device shows
whatever arrives. **Server-side gating is the only control.**

> **The failure this prevents:** selecting devices on the device's own flags and token
> alone. The reference repo's `pushableDevices` has that shape (`backend-conventions.md`).
> Before one backend tied each registration to an expiry and its session, 20 of 22 push
> rows on its dev database were stale and still receiving push, the oldest 97 days old.

## What a push row stores, and when it is pushable

**Store `session_id` and `push_expires_at` on every push row.** `session_id` must survive
rotation, so use the `jti` or the refresh-family id. One backend puts the session uid in
the `jti` and re-signs with it on refresh, and keeps a unique index on the token (one row
per browser).

```sql
-- illustrative shape, not verbatim source: the pushable predicate.
-- Shown for a session-per-row table. With the row-per-token refresh_tokens in
-- sessions-and-tokens.md, the session term reads: the family (session_id) is not
-- revoked and neither its idle (expires_at) nor its absolute (family_expires_at)
-- expiry has passed.
SELECT d.id, d.push_token, d.push_provider, d.platform, d.language_code
FROM user_devices d
JOIN sessions s ON s.id = d.session_id
JOIN users    u ON u.id = d.user_id
WHERE d.user_id = :user_id
  AND d.is_active AND d.blocked_at IS NULL AND d.push_token IS NOT NULL
  AND d.push_expires_at > now()            -- a NULL expiry fails this: fail closed
  AND s.revoked_at IS NULL AND s.expires_at > now() AND s.family_expires_at > now()
  AND u.status = 'ACTIVE' AND u.deleted_at IS NULL;
```

**Treat a NULL expiry as expired. Put the expiry in the partial index.** `now()` cannot
appear in an index predicate, so add the column to the key and `IS NOT NULL` to the
`WHERE`. A push table with no session join can rely on the expiry alone, as one backend
does, but only if every revocation deletes its rows through the helper below. There,
backfill the expiry of older rows in the same migration; rows with a NULL `session_id`
cannot be revoked early and wait out that expiry.

> **Trap:** shipping the inner `JOIN sessions` above while older rows have a NULL
> `session_id`. The join drops every one of them at once, so push stops for the whole
> installed base until each client re-registers, and a native app that registers only on
> login or on a new token may not re-register for a long time. Backfill `session_id`
> where it can be derived (for example, from the device's latest live refresh family).
> Until clients re-register, use a `LEFT JOIN` that also admits
> `(d.session_id IS NULL AND d.push_expires_at > now())`, and have every client
> re-register on its next app open.

## Choosing the lifetime

**Choose the lifetime deliberately, and write it down next to the code.**

| `push_expires_at` follows | Push stops | Suits | Requires |
| --- | --- | --- | --- |
| the access token's `exp` | one access lifetime after the last open | a web app opened most days, only with a long access TTL | a stateful access check with a long access TTL (one backend: 24 h), and re-registering on every load and refresh |
| the refresh window or family expiry | when the login ends | a mobile app that uses push to bring people back, and any client on the default TTL | moving the expiry forward on refresh |

One backend chose the access `exp` (24 h there). Its web app re-registers on every load and
refresh, so a dormant browser goes quiet within a day with no cron, but a native app idle
longer would silently lose push. **Under `security.md`'s 15-minute access TTL, the first
row stops web push about 15 minutes after the tab closes,** which defeats background push.
On the default TTL, web and native both follow the refresh window or family expiry and move
it forward on refresh. **Read the expiry from the verified token or the session row, never
`now() + TTL`,** or a reload can extend a session that is already dead.

## One revocation helper

**One function revokes sessions and, in the same transaction, deletes the push rows of
exactly the sessions it revoked.** Every path that ends a session or retires an identity
calls it. Nothing else writes `revoked_at`.

```ts
// illustrative shape, names neutral, not verbatim source
export const revokeSessions = async (where: WhereOptions, reason: string, t: Transaction) => {
  const ids = (await findAllSession({ where: { ...where, revoked_at: null },
    attributes: ["id"], lock: t.LOCK.UPDATE, transaction: t })).map((s) => s.id);
  if (!ids.length) return ids;
  await updateSession({ revoked_at: new Date(), revoke_reason: reason },
    { where: { id: ids }, transaction: t });
  await clearPushForSessions(ids, t); // delete rows; on a device row, null token + session_id
  return ids;
};
```

Key the delete on the revoked session ids, not on the user. A row that a newer session
re-registered then survives, and "sign out everywhere else" keeps the current device.
**Use the caller's transaction, or open one.** One backend's helper uses one only when
given it, so its logout runs the revoke and the delete as separate statements.

**Which sessions each event revokes is `sessions-and-tokens.md`'s decision.** Every event
whose "Push rows" cell in its lifecycle matrix says delete goes through the helper, guest
merge included. One backend sends ten such callers through a single helper. In another, a
guest merge and an admin hard delete clean up devices, but deletion, suspension and
password flows do not.

> **Trap:** a password reset or change that revokes the refresh rows without going
> through the helper. The device tokens stay pushable, so the attacker's device keeps
> receiving push. Why a change must do what reset does, and why the server must revoke
> when the account state changes, is in `sessions-and-tokens.md` ("Password change must
> do what reset does", "Logout must reach the server").

| ✅ Do | ⛔ Don't |
| --- | --- |
| password change calls `revokeSessions({ user_id, id: { [Op.ne]: current } }, "password_change", t)` (reason names: `sessions-and-tokens.md`) | `updateSession({ revoked_at: new Date() }, ...)` inline in a service or controller |
| a "sign out everywhere" route calls the helper and nothing else | `updateUserDevice({ is_active: false }, ...)` as a "logout" that leaves the session refreshable |

**Gate:** recommended check: `grep` `src/` for assignments to `revoked_at`. The only
match should be the helper.

**Registration refuses a revoked session.** Put the register route behind the auth
middleware that checks revocation, as one backend does. Take `session_id` and the expiry
from the verified token, never from the body.

> **Trap:** an access token with no `exp` and no revocation check. A signed-out bearer can
> then re-register and switch push back on. Proving that the token still expires is in
> `sessions-and-tokens.md` ("Proving the access token still expires").

## The send-time account gate

**Look the devices up when the job runs, and re-check the account there as the HTTP gate
does: status, `deleted_at` and, for staff, role status. Skip an account that fails.**
The gate does not replace the revoke. Block, suspend and self-deactivate delete push rows
through the helper, and reactivation re-enables nothing (`sessions-and-tokens.md`). The
gate covers only the race between the flag write and the revoke, and any sender that
bypasses the helper.

- **Check at run time.** In one backend, a push queued before a logout finds no token when
  it runs, and neither does a retry.
- **Send everything through the one gate.** One backend deletes nothing on deactivation.
  That is safe only while its gated function is the sole FCM sender: a second sender that
  queries the push table directly would reach deactivated accounts. Do not copy it.
- **Filter `deleted_at` by hand where the ORM does not.** Sequelize 6 ignores `deletedAt`
  without `paranoid: true` (see `database-conventions.md`).
- **Never lose the inbox row.** One backend writes it first, then pushes through a wrapper
  that cannot throw.

> **Live bug — do not copy this:** in one backend at the time of writing, the HTTP gate
> rejects a deactivated role but the push gate checks only user status and `deleted_at`,
> so holders of that role get 403s yet still receive push until their registration expires.

## The one exception: security notices

**A security notice may reach devices whose session was just revoked. No other push may.**
"Password changed" and "Signed out by an administrator" are aimed at exactly those
devices. One backend reads the token rows *before* the revoke and pushes *after* commit,
still through the expiry and account gates. **Keep the notice minimal.** The device may be
the attacker's or on a shared lock screen, so say what happened and where to act.

## Unregistering with an expired token

**Only the push-unregister route accepts an expired, correctly signed access token.**
Logout clean-up usually runs after expiry, so the normal middleware would 401 it and the
row would stay. The route checks neither account status nor revocation, since all it can
do is delete the caller's own row. One backend does this, with a test.

```ts
// illustrative shape: the single route allowed to ignore expiry
const payload = jwt.verify(token, accessSecret, {
  algorithms: ["HS256"], issuer, audience, ignoreExpiration: true, // the only relaxation
});
// then delete only WHERE user_id = payload.sub AND push_token = <the exact token sent>
```

**Bound how old a token it accepts:** reject one whose `exp` is further in the past than
the refresh or family window, so the route cannot be driven by a token of any age.

## FCM errors: permanent versus transient

**Delete a token only when the error says the token itself is dead.** One backend used to
delete on any failure and permanently unregistered healthy devices. A unit test now pins
the list of deleting codes.

| Code (firebase-admin, v1 send) | Means | Action |
| --- | --- | --- |
| `messaging/registration-token-not-registered` | app uninstalled or token deleted | delete |
| `messaging/invalid-argument` | a malformed token, or a malformed message | delete only when the token is the cause |
| `messaging/mismatched-credential` | token and server credential belong to different Firebase projects | delete only when other tokens in the same batch succeed |
| `messaging/invalid-registration-token` | legacy API and topic management only | harmless to match; cleans nothing alone |
| anything else | not a dead-token signal | keep the token; alert when one code fails a whole batch |

This mapping comes from the firebase-admin 13.7.0 source, not FCM's documentation, so
verify it before relying on it. `INVALID_ARGUMENT` can also come from the payload. If every
token in a batch fails with it, suspect the message and keep the tokens. If every token
fails with `mismatched-credential`, suspect the server credential (a wrong service account
or project id after a deploy, or a staging credential against production rows), keep the
tokens and alert.

| ✅ Do | ⛔ Don't |
| --- | --- |
| delete a `mismatched-credential` token when the rest of its batch was delivered | delete every token that returns `mismatched-credential`, so one misconfigured deploy empties the device table |
| keep the tokens and alert when a whole batch fails with `invalid-argument` or `mismatched-credential` | treat an unknown code as a dead token |

**Gate:** recommended check: the unit test that pins the deleting codes also asserts that a
batch where every token fails with `invalid-argument` or `mismatched-credential` deletes
nothing.

> **Live bug — do not copy this:** in one backend at the time of writing, clean-up matches
> only `invalid-registration-token` and `registration-token-not-registered`. The send path
> never returns the first, so malformed and wrong-project tokens are retried on every push.

**A prune DELETE re-checks its predicate:** `... WHERE token IN (:expired) AND
(push_expires_at IS NULL OR push_expires_at <= now())`. One backend's pre-send prune
deletes by token only, so a browser that re-registers between the read and the delete
loses its fresh registration. That was inferred from the code, not reproduced.

**Sweep what nothing else removes.** A leader-locked sweep deletes rows whose push expiry
has passed or whose session is revoked, expired or missing, and re-checks that predicate
inside the `DELETE`. Its schedule is in `data-retention.md`, and the lock is in
`bulk-processing.md`.

## Re-registration and refresh

- **When a known token is re-registered, reset `session_id` and the expiry as well as
  `user_id`,** extending the unclaim rule in `backend-conventions.md`.
- **Refresh never nulls a stored token because a header is missing,** and never re-enables
  a device the user switched off with a push-only deregister (labelled push-only per
  `sessions-and-tokens.md`; a full deregister revokes that device's refresh rows).
  Deregistering nulls the token, not just the flags.
- **Keep `last_push_at` separate from activity.** A send that bumps `last_active_at` makes
  that column useless for finding stale devices.

> **Live bug — do not copy this:** in one backend at the time of writing, refresh writes
> `push_token = header || null`, so a refresh without the header stops push until login.

## Client contracts

**Android and other native apps:** send the device id on login, refresh and logout, plus
the push token whenever there is one. Register a token from `onNewToken` only while
signed in. Call the logout API **before** clearing the bearer token. Before logout,
refresh explicitly, or send the refresh token to a refresh-token logout
(`sessions-and-tokens.md`, "Logout must reach the server"); a 401 on `/auth/*` is never
refreshed (`api-limits-and-errors.md`). If logout still fails, call the push-unregister
route (it accepts an expired token), then delete the token locally (`FirebaseMessaging`
`deleteToken`) before clearing auth state. The server, not the client, is responsible for
revoking on account-state changes.

**Web:** on logout, deactivation or deletion, call the backend logout first, then Firebase
`deleteToken()`, then clear auth state and the cached token. On a forced 401, call the
push-unregister route (it accepts an expired token; see "Unregistering with an expired
token") in place of, or as well as, logout. The frontend folder's `client-contract.md`
wires this into its single logout action.

- **Put the server call and the local delete in separate `try` blocks.** Once the server
  call has failed, only the local delete stops the browser receiving; it is the only
  client-side control, so a 401 must not skip it.
- **Latch logout, and mark the clean-up call so its own 401 cannot re-enter it.** Without
  the latch, one client fired 81 to 118 clean-up calls within 250 ms, reproduced in a test.
- **Every sign-out surface calls the backend. Register one service worker per scope.**
  A scope holds one registration, so a second script registered at `/` replaces the first
  once it activates, and its push handler, not Firebase's, then handles pushes (plausible,
  not confirmed at runtime).

> **Trap:** a "Sign out" that only clears local state. The session and device row stay
> live, and only a `deleteToken()` with a swallowed error stops push. Even after a server
> logout, a guest bootstrap that sends the cached token and the stable device id moves the
> live registration to the guest, and the browser keeps receiving push as someone else.
> Run `deleteToken()` and clear the cached token before any post-logout bootstrap.

## Lock-screen payload privacy

**Put as little in a push as possible.** The title and body appear on the lock screen,
and the `data` block is delivered to the device even though it is not shown. In one
backend, chat pushes carry the message text and an image, and `data` carries the sender's
email and attachment URLs. Send "You have a new message" instead, and fetch the content
after the app opens.

## Auditing for stale rows

**Run this before shipping the gate and again after.**

```sql
-- illustrative shape, not verbatim source
SELECT count(*) AS candidates,              -- active rows with a token
  count(*) FILTER (WHERE s.id IS NULL       -- no session_id, or its session was purged
    OR s.revoked_at IS NOT NULL
    OR s.expires_at <= now() OR s.family_expires_at <= now()
    OR d.push_expires_at IS NULL OR d.push_expires_at <= now()
    OR u.deleted_at IS NOT NULL OR u.status <> 'ACTIVE') AS stale,
  count(*) FILTER (WHERE s.revoked_at IS NOT NULL) AS revoked_but_present
FROM user_devices d
JOIN users u         ON u.id = d.user_id
LEFT JOIN sessions s ON s.id = d.session_id
WHERE d.is_active AND d.push_token IS NOT NULL;
```

Once the gate ships, expired rows can remain until the sweep removes them. A non-zero
`revoked_but_present`, however, means some path revoked a session without the helper.
Once the retention job purges revoked session rows (`data-retention.md`), such a row
shows up only under `stale`.

## Checklist

- [ ] Push rows store `session_id` and `push_expires_at`; a NULL expiry counts as expired
- [ ] Rows with a NULL `session_id` are backfilled or admitted during the transition, and
      clients re-register on their next open
- [ ] Pushable = active row with token + active account + live unrevoked session +
      unexpired registration; the expiry is in the partial index
- [ ] The lifetime choice is written down and fits the access TTL; the expiry comes from
      the verified token
- [ ] One helper deletes push rows for exactly the sessions it revokes, in the caller's
      transaction; every event whose matrix cell says delete uses it
- [ ] Registration refuses revoked sessions; the worker gates the account and skips; the
      gate never replaces the revoke
- [ ] Only security notices bypass the session gate, with minimal content
- [ ] Only the unregister route accepts an expired token, only for the caller's token and
      only within the refresh window
- [ ] Tokens are deleted only on permanent FCM errors, never batch-wide on
      `invalid-argument` or `mismatched-credential`; prunes and the sweep re-check their
      predicate
- [ ] Re-registration resets session and expiry; refresh never nulls a stored token;
      `last_push_at` is kept separate from activity
- [ ] Clients follow the contract; payloads carry the minimum; the audit ran twice
