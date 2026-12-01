# Second factor, devices and new-device sign-in

What happens after the first factor (a password, an emailed code or a provider sign-in): issue a
session, ask for a second factor, or hold the sign-in until someone approves the device. Also how a
device becomes trusted, how that trust ends, and which notices go out. This file does not restate its
neighbours:
- **One-time codes** (storage, hashing, attempts, caps): `otp.md`.
- **Sessions, refresh rotation and the lifecycle matrix:** `sessions-and-tokens.md`.
- **Client headers, and why a device id is an identifier, not a credential:** `multi-client.md`.
- **Provider sign-in:** `sso.md`.
- **Push registrations:** `push-and-sessions.md`.
- **The screens for these flows:** the frontend folder's `auth-and-flows.md`.

The rules come from one backend with a device-approval gate and an emailed second factor, one
multi-client backend with neither, and the audits behind `sessions-and-tokens.md`.

---

## Every first factor ends in one gate

**Password, emailed code and provider sign-in all call one function, and it returns one of three
shapes.** A sign-in method that skips the gate is a way around it. Test that every sign-in route
returns one of these shapes.

```ts
type SignInResult =
  | { kind: "session"; accessToken: string; refreshToken: string; user: PublicUser }
  | { kind: "approval_required"; requestUid: string; deviceLabel: string; expiresAt: string }
  | { kind: "verification_required"; requestUid: string; channel: "email"; expiresIn: number };
```

**Make the decision a pure function of facts, table-test it, and let only the gate service execute
it.** Collecting the facts needs the database; deciding does not. One backend's whole feature hangs
on seven ordered rules, and the first one that matches wins:

```ts
// illustrative
export function decideGate(f: GateFacts): GateDecision {
  if (f.mode === "off") return "ISSUE";
  if (f.deviceRemembered) return "ISSUE";                  // deliberately trusted, in every mode
  if (isFirstDeviceAdoption(f)) return "ISSUE_AND_TRUST";  // rollout only, see below
  if (f.approvedUnconsumedRequest) return "CONSUME_APPROVAL";
  if (f.selfVerifyAllowed) return "SELF_VERIFY";
  if (f.pendingRequest) return "REUSE_PENDING";            // do not raise a second request and alert
  return "CREATE_REQUEST";
}
```

**The order is the policy, so write down why each rule sits where it does:**
- **An approval already granted comes before self-verification.** In one backend it came after. An
  approver approved a device, the person was told "You can now sign in from that device", and the
  next sign-in asked them for a fresh code anyway.
- **Self-verification comes before waiting.** Otherwise an approver's own new device waits on
  another approver, and the people who can approve lock each other out.
- **Reuse a pending request.** Creating a new one on every attempt raised a fresh round of approver
  alerts for every retry.

**Roll out with three modes: `off`, `shadow` and `enforce`.**
- **The cutover forces everyone to sign in again**, which would flood the approval queue on day one.
  Shadow mode solves that by adopting each person's **first device, once, ever**. Their second device
  takes the normal path.
- **Adopt only the first device.** One backend's first shadow mode trusted every device that
  presented a correct password. That made the rollout week a window in which stolen credentials were
  trusted as readily as the owner.
- **Tell people which device gets adopted.** It is whichever one they sign in from first. A phone
  checked before the laptop becomes the trusted device, and the laptop then needs an approval. Show
  adopted devices in the admin console, where an admin can fix them.
- **Decide the default mode on purpose.** One backend defaults to `off`, so every environment that
  forgets the variable runs without the gate. Check each environment's value after a deploy.

---

## Second-factor methods

| Method | Use when | Rules |
| --- | --- | --- |
| Emailed code | The default for invited, organisation-managed accounts | The mailbox becomes the key. Say so in the design: a compromised mailbox is a compromised account. Code mechanics: `otp.md` (one purpose per use) |
| SMS code | Only where email is not available | Costs money and is open to SIM swap. Cap sends per number as well as per account (`otp.md`) |
| Authenticator app (TOTP, RFC 6238) | Accounts that hold money or admin rights | Store the shared secret **encrypted**, not hashed: the server must compute codes. Accept one 30-second step either side. Reject a step that was already used (replay). Enable it only after the person enters a first valid code |
| Passkey (WebAuthn) | Admin accounts, and anyone who will use one | Phishing-resistant. Keep a second method for a lost device |
| Approval by an approver | Organisations that want a person to vouch for new devices | Approvers act only on people at or below their own rank (enforced in the service). Each decision is audited with the actor |

**Recovery codes:** 8–10 single-use codes from a CSPRNG, stored hashed, shown once, all replaced when
regenerated. For an email-only second factor, recovery is the mailbox plus an administrator's reset,
which is audited and notifies the person.

> **Live bug — do not copy this:** one backend stores a two-factor method of `PHONE` that sends
> nothing. A person who chose it believes they have a second factor and has none. Never save a method
> the code cannot deliver. Validate it on save, and send a first code before enabling it.

**Changing or resetting a second factor is a security event.**
- Re-authenticate first.
- Email the account's address.
- Revoke the other sessions and cancel pending sign-ins, as the password-change row in
  `sessions-and-tokens.md` does.

---

## Sign-up and enrollment

- **Invitation-only apps.**
  - **The invitation token.** 32 bytes from a CSPRNG, stored only as a hash, single use, 7 days in
    one backend.
  - **Accepting.** It activates the account and issues **no** session. The person then signs in
    through the gate like everyone else.
  - **The page.** It accepts on a click, not on load; the reason is in "Email links" below.
- **First password.** Setting the first password needs an emailed code with its own purpose (`otp.md`).
  That proves the mailbox before a password exists.
- **Self sign-up apps.**
  - Verify the email or phone before any session that can act.
  - Rate-limit sign-up per IP and per identity.
  - Answer an existing address the same way as a new one ("we sent you a link").
- **Required second factor.** Until it is enrolled, the session reaches only the enrollment
  endpoints: a scope claim (`enroll_only`) checked by the auth middleware, not a frontend redirect.

---

## The pending sign-in

**A pending sign-in holds no session.** The client gets a request handle and nothing that can call
the API.

```sql
-- Illustrative shape
CREATE TABLE login_requests (
  id uuid PRIMARY KEY,
  request_uid char(64) NOT NULL UNIQUE,     -- 32 random bytes, hex: the client's handle
  user_id uuid NOT NULL REFERENCES users(id),
  device_id uuid NOT NULL REFERENCES user_devices(id),
  status varchar(16) NOT NULL,              -- PENDING, APPROVED, REJECTED, EXPIRED, CANCELLED
  decided_by uuid NULL, decided_at timestamptz NULL,
  consumed_at timestamptz NULL,             -- an approval opens one session, once
  confirm_token_hash char(64) NULL,         -- the emailed "this was me" link, hashed
  confirm_expires_at timestamptz NULL,
  verify_attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,          -- 12 h in one backend
  cancel_reason varchar(40) NULL,
  ip inet NULL, user_agent text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
```

- **Every transition is one conditional update.** For example:
  `UPDATE login_requests SET status = 'APPROVED', decided_by = ?, decided_at = now() WHERE id = ? AND status = 'PENDING' AND expires_at > now()`.
  Zero rows means someone else decided first. Answer "already handled" with a code, never by
  matching the prose.
- **Expiry.** Check it on read, and sweep expired rows with a cron under a leader lock
  (`bulk-processing.md`).
- **Single use.** An approval opens one session: set `consumed_at` in the same conditional update.
  One backend lets a person's own email confirmation count for 10 minutes, for one new sign-in.
- **Polling.** The client polls a status endpoint by `request_uid`; rate-limit it. When the status is
  approved, the client calls `complete`. That re-checks the account, checks that the caller presents
  the request's device, and issues the session through the one session issuer.
- **Cancel.** The person can cancel their own pending sign-in.

---

## Devices: identify, trust, remember

```sql
-- Illustrative shape
CREATE TABLE user_devices (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  device_uid varchar(64) NOT NULL,          -- the client's identifier (multi-client.md)
  device_label varchar(120) NULL,           -- for display; never for authorization
  remember_secret_hash char(64) NULL,       -- see "Remember by a secret" below
  first_ip inet NULL, last_ip inet NULL, last_login_at timestamptz NULL,
  trusted_at timestamptz NULL, trusted_by uuid NULL,
  remembered_at timestamptz NULL, remembered_by uuid NULL, remember_expires_at timestamptz NULL,
  untrusted_at timestamptz NULL, untrusted_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, device_uid)
);
```

**Keep two states apart:**
- **Trusted.** The device may hold a session.
- **Remembered.** The device also skips the challenge.

A device that is trusted but not remembered is asked at every sign-in. Say who can grant each:
- **An approver's "Approve and trust".** Use a permission separate from plain approval.
- **First-device adoption during rollout.**
- **Self-verification.** It grants trust but not remember in one backend.

**Give remembered trust an end.**
- One backend's trust lasts until someone removes it.
- Expire remembered trust after a fixed period (30–90 days).
- End it at once on a password change and on a second-factor reset.

> **Trap:** remembering a device by the id the client sends. In one backend, the remembered check
> matches the device id stored in the browser, and any string up to 64 characters is accepted. A
> stolen password plus a copied id skips the gate. **Remember by a secret.** When a device is
> remembered, the server issues a random secret and stores its hash on the device row:
> - **Web:** a signed, `httpOnly`, `Secure`, `SameSite=Strict` cookie scoped to the auth path.
> - **Apps:** a value kept in the Keystore or Keychain, sent in a header.
>
> "Remembered" means the presented secret matches. The device id stays an identifier.

**Validate the id's format, and create the device row after the gate decides, or cap rows per
person.** One backend creates the row first, so a run of random ids fills the table and the approvers'
inboxes, bounded only by the sign-in limiter.

**Give people their own device and session controls:**
- **List** their devices and sessions.
- **Sign out one session.**
- **Sign out everywhere else**, returning the count.
- **"Not my device"**: untrust, revoke that device's sessions, cancel its pending sign-ins, and alert
  the approvers urgently. Hide it on the current device.

---

## Ending access cancels waiting sign-ins

**Every action that ends access also cancels the person's pending sign-ins and revokes the affected
device's sessions:**
- untrust;
- "not my device";
- the email's "this wasn't me";
- deactivation;
- password change or reset;
- a second-factor reset.

The rows are in the lifecycle matrix in `sessions-and-tokens.md`. If you skip this, an approver can
still approve a request that the owner has already denied.

**In enforce mode, refuse a refresh when the session's device is no longer trusted.** The gate runs
only at sign-in, so without this check an untrusted device keeps its session for the refresh window.

---

## Email links that confirm a sign-in

- **The link opens; a button acts.** A GET shows the request (`Cache-Control: no-store`); a POST
  confirms or denies. Mail scanners and link previews fetch every link in a message, so a link that
  acts on GET is approved by a robot.
- **The token.** 256 bits, stored as a hash, valid for 5 minutes.
- **Attempts.** Count them with one conditional update, never by reading the count and writing it
  plus one.
- **Resend.** It rotates the token and resets the counter.
- **Where the secret travels.** In the POST body, never the query string. It must not reach access
  logs or `Referer`.

> **Live bug — do not copy this:** one backend still routes the old GET endpoint that carries the
> secret in the query, weeks after the POST replaced it. Its plaintext-token fallback is still active
> past the removal date written in its own comment. Put a removal date on every compatibility path, and
> a test that fails after it.

---

## Notices

**Send notices after the commit, from the same service that changed the state, and idempotently.**

| Event | Who | How |
| --- | --- | --- |
| A sign-in waits for approval | Approvers | In-app + push + email. A volume switch may mute push and email, but always writes the in-app row |
| A device gains access (approved, self-verified, adopted) | The owner | Email + in-app, with device label, IP and time, and a "this wasn't me" action |
| The owner denies ("this wasn't me") | Approvers | Urgent |
| Access removed, password changed | The owner | In-app + push + email |

A notice never contains a code (except the code's own message) or a token.

---

## Rate limits, enumeration and logs

- **Key every sign-in limiter on both the identity under attack and the caller's IP.**
  - Identity-only keys let anyone lock a person out. In one backend ten wrong codes for someone's
    email block their code entry for 15 minutes.
  - IP-only keys miss guessing spread across many addresses.
  - Use a shared store once there is more than one replica (`security.md`).
- **Limit every auth endpoint**: sign-in, code send and verify, provider sign-in, refresh,
  accept-invitation, reset, status polling and link confirmation. Each of these was left unlimited
  somewhere.
- **No endpoint may say whether an account exists, or what state it is in, before authentication.**
  One backend's sign-in page calls an unauthenticated, unlimited check that answers "No account found"
  or names the invited and deactivated states, with the address in the query string. Give every
  account state the same answer and similar work (the decoy hash in `security.md`).
- **Audit failures, not only successes.** Wrong password, wrong code and 429s get audit rows with a
  reason code, written outside the request transaction (`otp.md`). One backend audits only success,
  so guessing leaves no trace.

> **Live bug — do not copy this:** a leftover `console.log` in one backend's sign-in service printed
> every login code in plaintext to stdout, in every environment, for a month. The code was hashed at
> rest; the logs undid that. Keep `console.*` out of auth code. Use the structured logger with
> redaction, and a guard test that fails on `console.` in the auth services.

**Validation failures log the failing paths and types, never the input.** A validation error object
carries the request body, passwords and codes included.

---

## Tests that prove it

- **The decision function:** a table test with one case per rule and per ordering reason above.
- **HTTP tests against a real database** (`testing.md`), for:
  - a wrong code's counter still being raised after the request fails;
  - a second approver getting "already handled";
  - a GET on the confirmation link changing nothing;
  - "not my device" cancelling pending sign-ins and, in enforce mode, blocking refresh;
  - every sign-in route returning one of the three shapes.

One backend pins these rules with mocks and regular expressions over its source. That catches a
deleted line, not broken behaviour.

---

## Checklist

- [ ] Every first factor calls one gate, which returns exactly one of three shapes.
- [ ] The gate's decision is a pure, table-tested function; its rule order is written down.
- [ ] Rollout adopts only each person's first device; every environment's mode is known.
- [ ] Every offered second-factor method can actually deliver; TOTP secrets are encrypted.
- [ ] Recovery codes are hashed and single-use; a second-factor reset revokes the other sessions.
- [ ] Accepting an invitation issues no session; the first password needs an emailed code.
- [ ] A pending sign-in holds no session; transitions are conditional updates; approvals are single-use.
- [ ] "Remembered" is proved by a server-issued secret, not the client's device id, and it expires.
- [ ] Device rows are created after the decision, or capped per person.
- [ ] Ending access cancels pending sign-ins; enforce mode refuses refresh on untrusted devices.
- [ ] Email links act only on POST, with the secret in the body; compatibility routes have a removal date.
- [ ] Notices go out after the commit and never carry a code or token.
- [ ] Limiters key on identity and IP, use a shared store, and cover every auth endpoint.
- [ ] No endpoint reveals whether an account exists; failures are audited.
- [ ] No `console.*` in auth code; validation logs omit input.
- [ ] HTTP tests against a real database cover the rules above.
