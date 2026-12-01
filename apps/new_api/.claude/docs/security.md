# Security

Applied to **every** change, while writing — not as a review afterwards. Phase 7 of
`development-process.md` requires you to state the outcome; silence is not an outcome.

These rules come from auditing the repos. Where a "pattern to follow" is named, that code
exists and is correct — copy it rather than inventing your own.

Before a production deploy, run `security-audit-playbook.md` instead of this file alone —
it walks every category below plus the ones a per-change checklist doesn't cover (admin
routes as their own pass, dependencies, production configuration) and produces a
structured, severity-tagged report.

---

## The checklist

For any change that touches a route:

- [ ] **Authenticated?** Is the route behind `authMiddleware`?
- [ ] **Gated?** Right audience (`requireMember`/`requirePartner`/`requireAdmin`) and, for
      admin routes, the right `checkPermissions(module, [action])`?
- [ ] **Ownership?** Can caller A reach caller B's rows? An id in the URL that is loaded
      without scoping to `req.user` is the single most common hole here.
- [ ] **Validated?** Joi schema on body, query **and** params, with `sort`/`order`
      allow-listed.
- [ ] **Injection?** Does any request value reach raw SQL, an `ORDER BY`, a column or
      table name, or a file path?
- [ ] **Exposure?** Does the response or the log leak hashes, tokens, PII or internal ids?
- [ ] **Limited?** Is a sensitive endpoint (every endpoint on the must-limit list under
      Rate limiting) rate-limited?

For a data-layer change: does a new column hold anything sensitive, and is it excluded
from the default attribute list?

---

## Authorisation and ownership

**Gate at the router, once, for the whole file:**

```ts
router.use(authMiddleware, requireMember, memberLimiter);
```

Then per-route permission on top. This is the pattern to follow because **no route can
silently miss a gate** — adding a handler to the file inherits the chain. The inverse
(repeating `authMiddleware` on 40+ individual routes) guarantees that one eventually
gets forgotten, and one repo demonstrates exactly that.

**Ownership is enforced in the service, not the middleware.** `requireMember` proves the
caller is a member, not that they own the row in the URL. The pattern:

```ts
// service loads the row scoped to the caller, and 404s on miss
const site = await ownedSite(member_id, reference);
```

On an **end-user** route return **404, not 403**, on a row the caller does not own — a 403
confirms the row exists. On an **admin/staff** route, where the caller may legitimately
know the row exists, **403 is the correct answer**.

**Expose opaque identifiers.** URLs carry `:uuid` or `:reference`, never a numeric primary
key. Sequential ids invite enumeration and make an IDOR trivially exploitable.

> **The failure this prevents:** an authenticated `GET /:id` that reads `req.params.id`
> verbatim, never compares it to `req.user.id`, and never checks a permission. Any logged-in
> user can then read any other user's record. This exists in one of these repos today.

---

## Authentication

The reference token service is the thing to copy. What it gets right:

- Access token: HS256 JWT, **15 minutes**, with `issuer` and `audience` both **signed and
  verified**.
- Refresh token: 32 bytes of CSPRNG, 30 days, and **only the sha256 is stored** — a
  database leak does not yield usable refresh tokens.
- **Rotation families** with a parent row locked `FOR UPDATE` and a conditional
  `used_at IS NULL` double-check.
- **Reuse detection** → revoke the whole family, not just the presented token.
- A replay grace window scoped to the same device fingerprint.
- **Device-fingerprint binding** and an `ip_binding_mode` of strict/advisory/none.
- **Audience pinning**, so a token minted for one app cannot refresh on another's endpoint.
- A `tokens_valid_after` global kill-switch that also invalidates in-flight access tokens.

**Always pass `algorithms: ["HS256"]` to `jwt.verify`**, plus `issuer` and `audience` where
the token carries them. Verifying without pinning the algorithm is how `alg` confusion
becomes an authentication bypass.

Long-lived tokens (1 day or more) with no refresh, rotation or revocation are a weakness,
not a simplification. Do not add new ones.

Where session state lives, what each account event (logout, suspend, password change or
reset, deletion) must do to tokens, the concrete rotation rules, per-audience signing keys
with a `kid`, the never-a-token-in-a-URL rule and the CI check that access tokens still
expire: `sessions-and-tokens.md`. Provider ID-token sign-in (Google, Apple, Microsoft):
`sso.md`.
Second factor, trusted devices and new-device approval: `two-factor-and-devices.md`. AI
connectors (MCP) calling the API: `ai-connectors.md`.

---

## Passwords and OTP

- **bcrypt cost 12.** Do not lower it.
- **OTP must use a CSPRNG.** `crypto.randomInt`, never `Math.random()` — `Math.random` is
  seeded predictably and an OTP generated from it is guessable. Preserve leading zeros.
  The same goes for every other secret-bearing random value — refresh and reset tokens,
  invite or share codes, handoff codes: `crypto.randomBytes(32).toString("base64url")`,
  never a `Math.random` string helper.
- **Store a keyed hash, not the code.** HMAC-SHA256 with a pepper from the environment,
  and **refuse to start if the pepper is unset** rather than silently degrading.
- **Compare in constant time.**
- Enforce all four: TTL, max attempts, per-destination daily cap, **and resend cooldown**.
  The daily cap alone does not stop an attacker burning the whole quota — and your SMS
  bill — in one second.
- **Dev backdoors need two locks.** A static OTP must require *both* the variable to be
  set *and* `NODE_ENV` to be in an explicit local list. A single-lock backdoor is one
  misconfigured environment away from production.
- The same two-lock shape applies to every control a `NODE_ENV` check relaxes (API docs,
  unsigned webhooks, permissive CORS, auth-code logging), and an unset `NODE_ENV` means
  production: `deployment.md` 'Environment-gated controls'.
- Use a **constant-time decoy hash** on the no-such-user path, so response timing does not
  enumerate accounts.
- **Proof of a completed reset is a separate hashed, single-use reset token**, never an
  inference from an old used-OTP row (`otp.md`).

What "keyed" rules out, storage, purpose scoping, atomic attempt and consume writes
(counters outside the request transaction), rolling caps and the reset exchange in full:
`otp.md`.

---

## Injection

**Every dynamic `ORDER BY` goes through a static allow-list map**, and the direction is a
ternary — never interpolated:

```ts
const SORTABLE: Record<string, string> = {
  created_at: "member_profiles.created_at",
  member_name: "users.first_name",
};
const column = SORTABLE[query.sort] ?? SORTABLE.created_at;
const direction = query.order === "asc" ? "ASC" : "DESC";
```

The Joi schema allow-lists the same keys. Two layers, deliberately.

**Values use `replacements` or `bind`.** `LIMIT`/`OFFSET` are always bound.

**Never interpolate a secret into SQL text.** A key placed inside `literal()` lands in
every query log, every `EXPLAIN`, and every Sequelize error string — which defeats the
encryption it was implementing. Pass it as a bind parameter.

Even an internally-sourced integer in a `literal()` is a template for a future bug — write
`literal("col + :n")` with a replacement, or use `sequelize.fn`.

---

## Input validation

Use the validation middleware that sets **`stripUnknown: true`** *and* **writes the
coerced value back** via `Object.defineProperty`.

Both halves matter:

- `stripUnknown` is the mass-assignment defence — without it, an attacker adds
  `"role_id": 1` to a profile-update body. It is also forward compatibility: Joi rejects
  unknown keys by default, so without it a newer client build that adds one field or query
  parameter gets a 400 from every server not yet upgraded. Old servers should ignore new
  client fields.
- Writing the value back is what makes `.default()`, `.trim()` and coercion actually
  apply. A middleware that `await`s `validateAsync` and discards the result silently
  drops every default, and on Express 5 plain assignment to `req.query` does nothing at
  all.

Never pass `req.body` straight to `Model.create` or `Model.update`.

---

## Transport, headers, CORS

**Do not reflect the request Origin while also sending credentials.** This combination —
a hand-rolled middleware echoing `req.headers.origin` together with
`Access-Control-Allow-Credentials: true` — means **any website can make authenticated
cross-origin calls** on behalf of a logged-in user. The middleware is present in more than
one of these repos, where only the `cors()` line below keeps it latent.

In the repos checked, a later `cors({ origin: "*" })` overwrites the reflected origin with
`*`, and browsers refuse `*` with credentials, so the hole is latent there. **Removing that
"redundant" `cors()` line makes it live.** Replace both with one mechanism, an explicit
origin allow-list and an explicit `allowedHeaders` array. The chain mechanics are in
`backend-conventions.md` 'CORS'.

The correct form is an explicit allow-list. `cors({ origin: true, credentials: true })` is
**not** an alternative: `origin: true` reflects *every* Origin together with
`Allow-Credentials: true`, which is exactly the combination above. Check the socket.io CORS
block too; it is easy to miss.

CORS is not access control — a native client sends no Origin and bypasses it entirely.
Client headers, the preflight allow-list and token delivery per client type:
`multi-client.md`.

**`trust proxy` must be a hop count**, not `true`. Trusting every proxy means trusting a
client-supplied `X-Forwarded-For`, which lets a caller mint a fresh rate-limit bucket per
request. Setting nothing is also wrong behind a load balancer — every IP-keyed limiter
then buckets the entire fleet under one address.

**Add `helmet`** where it is absent.

**Cookies:** `httpOnly: true`, `secure` in production, `sameSite: "strict"`.

---

## Rate limiting

Limiters should be **Redis-backed** so they are shared across processes, keyed by user
where the caller is authenticated, and IPv6-subnet-collapsed so a /64 cannot rotate
addresses.

Sensitive endpoints that **must** be limited: login, OTP send and resend, password reset,
registration, **token refresh**, **guest or anonymous session minting**, **SSO sign-in**
(keyed on the verified identity after the provider token checks out — `sso.md`), **upload
and presign routes** (`storage-and-uploads.md`), and **ops or secret-guarded endpoints** such as a maintenance toggle or ops commands, where a
shared secret is otherwise the only defence. A commented-out limiter on a registration
route is an open door — if you disable one temporarily, leave a `TODO` with the reason and
restore it.

> **Trap:** a limiter raised 100× "for performance" while its comment still states the old
> value. It is as open as a commented-out one and harder to spot. Check that each limiter's
> `max` and window match its comment — better, read them from typed config and assert them
> in a test.

Keying pre-auth limits under carrier NAT: `multi-client.md`. Cost and abuse limits on
per-call-billed third-party APIs: `external-apis.md`.

---

## Webhooks

**Verify the signature, and fail closed** when the secret is unset. The correct pattern
uses the partner's own validator (`twilio.validateRequest`) and rejects rather than skips
when unconfigured.

A static shared-secret header compared with `!==` is weaker than an HMAC over the body
and is not constant-time. Prefer an HMAC; at minimum use a constant-time compare.

---

## File upload

`fileFilter` trusts the **client-declared** type in most upload pipelines across these
repos — `file.mimetype`, in some with `extname(originalname)` as well. Both are
client-controlled, so a renamed `.exe` declaring `image/png` passes. A pipeline that
**decodes** the bytes with `sharp` and rejects on a decode failure does refuse a non-image.
Size caps are enforced on the multer routes; a pre-signed upload URL enforces no size
unless one is signed into it.

`extname()` only strips directory parts; it does not make a key safe, and not every key
uses it.

If you touch upload handling: sniff **magic bytes** and reject on them rather than trusting
the declared type, and never build a storage key from unsanitised user input. The worked
`.zip`-renamed-`.png` example for each pipeline (accepted? stored as what?), the stored
`Content-Type`, the SVG policy, key construction, and the delete and private-serving rules:
`storage-and-uploads.md`. URL fields that stand in for uploads: `storage-and-uploads.md`.
Any server-side fetch of a user-supplied URL: the SSRF rule in `external-apis.md`.

---

## Secrets

### Reading them is blocked, and that is deliberate

An AI session must never read the contents of a secret-bearing file. This is enforced,
not merely asked for:

- `permissions.deny` blocks the Read and Edit tools against `.env*`, `ecosystem.config.js`,
  `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `.npmrc` and `serviceAccount*.json`
- a `PreToolUse` hook on Bash blocks content-reading commands aimed at the same files —
  `cat`, `head`, `grep`, `sed`, `base64`, `source`, `cp`, and exfiltration shapes like
  `curl -F file=@...`

Add `*.p8` (Apple sign-in and APNs private keys) to both where it is missing — it is a
private key like `*.pem` and `*.p12`.

Metadata operations still work: `ls`, `stat`, `test -f`, `find`, `wc`, `git ls-files`.
So does searching **source** for a variable name (`grep -rn JWT_SECRET src/`).

**To learn what configuration exists, read `.env.example` or the typed env config
(`src/utils/envConfig.ts`) — the names, never the values.** If you genuinely need a value
to proceed, ask; do not work around the block.

### Where secrets actually live


No `.env` is tracked in any of these repos, and there are no hardcoded keys in source.

> **But that is not the whole picture.** `ecosystem.config.js` **is tracked in git** in
> every repo that has one, and its `env` blocks carry live `JWT_SECRET`, `DATABASE_URL`,
> `DATA_SECRET` and `MAIL_PASSWORD` values. Secrets are therefore in git history, and
> deleting the file now does not remove them. Remediation is to **rotate every credential
> in those files**, then move them to untracked env files or a secrets manager. Treat any
> value found there as compromised.

> **Trap:** `serverless.yml` is a second tracked file where live secrets hide. A literal
> `JWT_SECRET`, database URI or Stripe key in its `provider.environment` block is a secret
> in git history, and the remediation above applies. Put a store reference in the file,
> never the value. What makes a rotated value live, why an inline key can override the
> store, and quoting large numbers: `deployment.md`.

Never write a secret value into a memory note, a runbook or AI-tool config. An allow-rule in
`.claude/settings.local.json` with a key inline in its command string is a leak even when
the file is untracked.

Ensure `.gitignore` covers **`.env.*`**, not just `.env`; a pattern matching only `.env`
leaves `.env.uat` and `.env.staging` committable.

Never log a token, a secret, or an `Authorization` header. A `console.log` of the bearer
token on every authenticated request puts credentials in stdout, log aggregation and
crash reports — this exists in one repo today.

---

## Data exposure

**Use an explicit attribute allow-list on every read that crosses the wire**, and make
sure `password` is not in it. A password hash in an attribute list, combined with a
missing ownership check, serves bcrypt hashes to any caller.

The `data` block of an error goes straight to the client — never put anything sensitive
in it.

---

## Dependencies

Do not add one without flagging it (Phase 3). When touching a repo, note whether its
`multer`, `express` or crypto libraries are behind the others — one repo is materially
older than the rest and carries known advisories.

---

## When security conflicts with a request

Raise it. Do not weaken a control to make something work, and do not quietly implement a
less-safe version. State the conflict, the risk, and the safe alternative.
