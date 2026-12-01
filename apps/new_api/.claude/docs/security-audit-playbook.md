# Security audit playbook

`security.md` is the set of rules you follow **while writing** a change. This file is
different: it is the structured walkthrough you run **before a production deploy**, and
the report format that walkthrough produces. Nothing here replaces `security.md` —
every category below points back at the doc that already carries the real rule and the
cited evidence; this file exists to make sure none of those categories get skipped, and
that a finding is written down the same way every time.

Several categories point at topic files that own their rules — `sso.md`,
`sessions-and-tokens.md`, `otp.md`, `push-and-sessions.md`, `storage-and-uploads.md`,
`external-apis.md`, `maintenance-mode.md`, `force-update.md`, `multi-client.md`,
`api-limits-and-errors.md` and `data-retention.md`. The checks below are how you prove a
repo follows those rules; they are not a second copy of them.

Run this against the actual code and configuration of the repo being shipped, not from
memory of what the rules say. A rule you can recite is not the same as a route you have
actually read.

---

## Before you start

- Confirm which repo and which environment target you are auditing — `variants.md`
  first, always. A finding scoped to the wrong repo's shape is worse than no finding.
- **Do not assume the app is secure because it currently works.** Working and safe are
  unrelated claims; this playbook exists because the gap between them is where real
  incidents live.
- Do not make destructive changes, rotate credentials, or touch a production system as
  part of running this audit. An audit produces a report and a set of recommended fixes,
  not a live remediation, unless the person who asked for the audit explicitly approves
  each change separately.
- Never reproduce a real secret value in the report, even one you found while auditing.
  Name the file and the variable; never paste the value.
- Several checks below need an instance you can reconfigure — unset a variable, block an
  outbound host, switch maintenance on, suspend a test account. Arrange a non-production
  instance for them before you start; never run them against production.

---

## Audit categories

### 1. Secrets and API keys

Search the repo and its git history — not just the current tree — for keys, tokens,
passwords, connection strings and service-role credentials, tracked as well as
untracked. Confirm every sensitive `.env*` pattern is actually ignored, not just `.env`
itself. Separate anything genuinely client-safe (a public key meant to ship in a
bundle) from anything that must never leave the server.

> **Trap:** a deploy file tracked in git — a process-manager config's `env` blocks, or a
> serverless deploy file's `provider.environment` block — carrying JWT, database,
> payment-provider and mail secrets inline. Full detail and the remediation are in
> `security.md`'s Secrets section — read that before writing this finding up as new.

Search memory notes, runbooks and setup docs as well as code → `security.md` "Where
secrets actually live". Check every numeric-looking secret in a YAML deploy file is
quoted → `deployment.md` "Secrets rotation mechanics" ("Quote large numbers in YAML").

If a secret has ever been committed, deleting the file today does not undo the exposure
— the value is still in every prior commit. The finding is "rotate this credential," not
"remove this file." → see `security.md`

### 2. Authentication

Walk signup, login, logout, password reset, OAuth, session handling and token storage
against `security.md`'s Authentication and Passwords/OTP sections — rotation families,
reuse detection, replay windows, device binding, `alg` pinning, bcrypt cost, CSPRNG for
OTP, the two-lock rule for any dev backdoor. Confirm enforcement actually happens
server-side; a check that only runs in a frontend component is not an authentication
check. → see `security.md`

**Account-identity normalization is part of this category, and is easy to miss
entirely.** Two email strings that a mail provider treats as one inbox
(`user+promo@domain.com` and `user@domain.com`, and — for some providers — dots inside
the local part) can look like two distinct, unrelated accounts to a validator that only
checks string equality. Left unhandled, this produces three separate failure modes, not
one:

- **Free-trial and referral-bonus abuse** — one real inbox drives an unbounded number
  of "distinct" accounts, because every alias registers cleanly.
- **A quieter account-linking gap** — if the same product also offers a social/OAuth
  sign-in path, and the two paths normalize the identifying email differently, an
  attacker can sometimes register an alias that a later OAuth login treats as the same
  account as someone else's, depending on exactly how each path resolves the identity.
  This is worth testing explicitly wherever both a password path and an OAuth path
  exist side by side, not assumed safe because either path alone looks correct. Rows 1,
  2 and 4 of the SSO table below cover the linking rule; repeat row 1 with a plus or dot
  alias of the victim's address to cover normalization.
- **Cheap, scripted account creation at volume**, since no second inbox or domain is
  ever needed.

At least one of these repos already blocks plus-addressed and disposable-domain email
addresses at signup, inside its validation layer — confirm that control is still present
and still reached by every signup path (including any OAuth-initiated signup, which can
bypass a check written only for the password path) before treating this as handled.
Where it is not yet handled: normalize the email before it is checked against the
database or written — strip everything from `+` to `@`, lower-case the result, and, if
the domain is a provider known to ignore dots in the local part, strip those too — and
enforce uniqueness on the normalized form with a real constraint, not just an
application-level check that a second insert could race past.

> **The failure this prevents:** a single person quietly holding dozens of "distinct"
> accounts against a feature that was only ever meant to be granted once per person —
> discovered only once someone notices the numbers don't add up, not at the point of
> abuse.

#### SSO and social sign-in

**Run the SSO cases as live requests against a non-production instance, not as a code
read.** Each one exercises the join between the provider verifier, the account-linking
rule and the error mapping — three places that can each look correct on their own. The
rules are owned by `sso.md`; this is the test list. Where a case needs a token the
provider will not issue on demand (row 2), sign one locally against a stubbed key set in
a test.

| # | Case | How to run it | Pass |
| --- | --- | --- | --- |
| 1 | Password account first, then Google as the victim | Register `victim@…` with a password you choose and leave it unverified. Sign in with Google as the real owner of that address. Then log in with your password. | The SSO sign-in refuses to link to an unverified local account, or clears its password and revokes its sessions. The password never opens the Google-linked account. |
| 2 | `email_verified=false` for an existing email | Present a Google ID token whose `email` matches an existing verified account and whose `email_verified` is false. | No link, no session, and no change to the local account's verified flag. |
| 3 | Replay | POST the same ID token twice. | With a nonce, the second call is refused because the server consumed the nonce (or its `jti`) once. With no nonce, record a finding: the ID token is a bearer credential until it expires (Google: about an hour), and every replay mints a fresh session. |
| 4 | Second Google account, same email | Link account X to Google subject A. Sign in with a different Google account B whose email matches X. | Refused, or sent to "sign in with your existing method and link from settings". Subject A is never overwritten. |
| 5 | Provider key set unreachable | Block the JWKS / certificate fetch. Separately, send a burst of forged tokens with random `kid` values. | A key-fetch failure returns 503, not 401, and the client does not treat it as an expired session (no refresh-and-retry of the same ID token). The forged-`kid` burst does not stop real sign-ins. |
| 6 | Empty client-ID config | Boot with the provider client-ID (audience) variable unset, then empty. | The process refuses to start (`sso.md`). A token minted for any other client ID is never accepted. |
| 7 | Account state | Sign in via SSO as an account that is suspended, deactivated or not yet activated. | The same refusal that password and OTP login give for that state. |

Why each case matters: `sso.md` "Fail closed when a list is empty" (row 6) and "Linking
and first login" (rows 1, 2 and 4).

#### Access-token lifetime

**Prove every access token expires by decoding one, not by reading the config.** A
lifetime set in one place and silently dropped in another is invisible in normal use —
nothing fails, sessions just stop ending. `sessions-and-tokens.md` owns the lifetime and
revocation rules; these are the checks.

1. Log in and refresh through the real endpoints for every audience (member, partner,
   admin, and guest where one exists). Decode each access token and assert that
   `exp − iat` equals the configured TTL. One audience can keep its expiry while another
   loses it, so one decoded token is not enough.
2. Compare the response's `expires_in` with that same number and with the published API
   docs. Native clients schedule refresh from it.
3. List every `jwt.sign(` call and read its options. A call with no `expiresIn` (and no
   `exp` in the payload) is a finding.
4. List every `jwt.verify(` call and every passport-jwt strategy. Each must pass
   `algorithms`, plus `issuer` and `audience` where the token carries them. An unpinned
   verify breaks `security.md`'s rule even where the installed library already limits a
   string secret to HS algorithms; the pin is the only guard left if the library or key
   handling changes.

```bash
# Illustrative shape — adapt the token source and the source paths to the repo.
TOKEN="<access token from a fresh login>"
node -e 'const p = JSON.parse(Buffer.from(process.argv[1].split(".")[1], "base64url"));
         console.log({ iat: p.iat, exp: p.exp, ttl_seconds: p.exp - p.iat });' "$TOKEN"

grep -rn "jwt\.sign(" src/     # read each call's options for expiresIn
grep -rn "jwt\.verify(" src/   # each call passes algorithms
grep -rn "secretOrKey" src/    # passport-jwt strategies pass algorithms too
```

→ `sessions-and-tokens.md` "Proving the access token still expires" owns the rule, the
table and the CI gate.

#### OTP and password reset

**Test OTP behaviour by driving it, then read the rows.** `otp.md` owns storage, hashing
and lifecycle; `security.md` owns generation and limits. These checks prove a repo
actually follows them.

- **No literal codes.** Grep service and helper code for quoted six-digit literals. Every
  hit on an OTP path is a finding unless it sits behind both locks `security.md`
  requires. A generator commented out and replaced by a literal reads, in a diff, like a
  one-line change.
- **The generator is called.** Add or run a test that spies on the OTP generator and
  asserts every send path (signup, login, resend, phone verification, reset) calls it,
  and that two sends return different codes. Grep for `Math.random` near any OTP, token,
  reset or share-code generator.
- **Wrong attempts persist.** Submit N wrong codes, then read the row: the attempt
  counter equals N, and the code is burned at the maximum. A counter written inside the
  request's database transaction is rolled back by the very error it records and stays
  at 0. Then fire N wrong guesses in parallel: the counter must still reach N, and two
  concurrent correct submissions must produce exactly one session.
- **Caps fire.** Request one more code than the per-destination cap allows; the last
  request must be refused. A cap that counts rows the issue step deletes or soft-deletes
  never fires.
- **Reset requires a single-use reset token.** Call the set-new-password endpoint with no
  token, with another account's token, with a token already used once, and with an
  expired one. All four must fail. Read the column that stores it: it holds a hash, not
  the token. A reset-purpose OTP must never also mint a login session, and the forgot,
  verify and reset endpoints return the same body whether or not the account exists.

```bash
# Illustrative shape — quoted six-digit literals and non-CSPRNG generators in source.
grep -rnE "['\"][0-9]{6}['\"]" src/services src/helpers src/utils
grep -rn "Math\.random" src/
```

→ `otp.md` "The static-OTP trap" and its reset-token Trap under "Password reset: exchange,
never infer" for the failure shapes these checks catch.

### 3. Authorization

Being authenticated is a separate claim from being authorized for a specific row or
action — do not let a passing authentication check stand in for this section. Walk every
sensitive route and confirm ownership is enforced server-side, not inferred from
something the client sent. Specifically attempt, or reason through, whether caller A can
read, modify, delete or download caller B's resource by changing an id in the URL or
body. Check admin-only functionality as its own pass, not as an extension of the
regular-user pass. → see `security.md`'s Authorisation and ownership section, including
the cited live `GET /:id` example and the 404-vs-403 rule.

**Storage keys are resources too — run the delete/attach test as a second user.**

1. As user A, upload a file and note the key and URL returned.
2. As user B, write A's key or CDN URL into every user-writable field that holds a file
   reference (avatar, logo, a document's `file_key` or `file_url`), then replace or clear
   it. A's object must still exist afterwards — fetch it.
3. As user B, attach A's key to B's own record through any upload-then-attach flow. It
   must be refused: the server checks the key's prefix and that this user created it.
4. As user B, call the read route for A's uploaded documents by A's id: 404.

→ `storage-and-uploads.md` owns the rule (server-only key column, ownership check before
any delete).

### 4. Data-layer exposure and isolation

This category adapts to the data layer actually in use — check `databases.md` and
`variants.md` first rather than assuming a specific engine's access-control model.
Where the data layer is a conventional relational database reached only through this
codebase's own service layer, the relevant question is not "are row-level policies
configured" but: is every read and write actually scoped to the caller through the
service-layer ownership pattern in `security.md`, or does any path reach the database
directly from a route or controller, bypassing that scoping entirely? Where a repo does
front its data with a platform that has its own declarative access-control layer
(database-level row policies, or a rules file for a document store), audit that
configuration directly, table by table and collection by collection, rather than
assuming the default is safe — a default-open rule on a newly added table is invisible
until someone queries it from outside the app.

### 5. API surface

Inventory every route, server action, webhook and RPC-style endpoint the repo exposes —
not just the ones already known to be sensitive. For each: confirm authentication and
authorization are both actually checked, confirm every untrusted parameter is validated
server-side (never trust a validation result computed only in the browser), and confirm
rate limits exist on anything abuse-sensitive — auth endpoints, uploads, messaging,
AI-model calls, anything that spends money per request. → see `security.md`'s Rate
limiting section and `backend-bugs.md`'s entries on a commented-out limiter and on a
health check mounted behind a limiter so it reports the wrong status.
Where the service calls out to a third-party URL supplied or influenced by a user, check
for SSRF — that the target is validated against an allow-list rather than fetched as
given.

**Check SSRF at every server-side fetch of a request-derived URL, not only at named
integrations.** Grep for `fetch(`, `axios(`, `axios.get(` and similar whose URL comes from
a request body, a stored user field or an admin form — image-from-URL, cover-from-URL,
remote-image moderation, link previews. First confirm the fetch cannot be removed
(`external-apis.md`: never fetch a user-supplied URL on the server); where it stays, check
all six controls in `external-apis.md` "Fetching a URL someone else gave you (SSRF)".
Admin-only routes are not exempt.

**Treat per-call-billed APIs as an abuse surface, not just a cost line.** Inventory every
call site of a third-party API billed per request — geocoding, places, IP lookup, LLMs,
SMS and voice, image moderation. Fill in `external-apis.md`'s inventory table for every
call site found, and flag any empty column.

**Rate limiters: check the numbers, the mounting, and that they fire.**

1. Read each limiter's window and maximum and report the numbers you read, not the
   comment → `backend-bugs.md` "A rate limiter is switched on but never fires".
2. List every limiter attached with `router.use(` and the path its router is mounted at →
   `api-limits-and-errors.md` "Mounting rate limiters".
3. Exercise each limiter until it answers: 429 with `Retry-After` in the standard envelope
   (`api-limits-and-errors.md`).
4. Confirm every endpoint on `security.md`'s must-limit list is limited, plus OTP verify,
   upload and presign routes and the public version/config probe. Keying under carrier
   NAT → `multi-client.md` "Rate limits behind carrier NAT".

### 6. Input handling and injection

Check for SQL/NoSQL injection, XSS, path traversal and unsafe dynamic queries anywhere
user input reaches a query, a file path or a rendered template. → see `security.md`'s
Injection section for the allow-listed `ORDER BY` pattern and the input-validation
middleware's two required halves (`stripUnknown` and writing the coerced value back).
Confirm output is encoded for the context it is rendered into, not just validated on the
way in.

Socket events are input too. Confirm every socket event handler validates its payload
with the same schema and size caps as the equivalent REST route — a chat event that skips
the REST body cap accepts anything up to the socket library's buffer limit. → see
`realtime.md` "Inbound events — parity with REST".

### 7. File uploads and storage

Confirm size and type are both restricted, that the declared filename and
browser-supplied MIME type are never trusted on their own, and that the storage key is
built from a generated name rather than unsanitised user input. → `storage-and-uploads.md`
owns the upload rules; `security.md`'s File upload section carries the short form. A
sniffed stored Content-Type is not validation; run the SVG-declared-as-PNG case from
`storage-and-uploads.md` and record what the CDN actually serves (Content-Type,
Content-Disposition, `nosniff`/CSP). Review bucket or storage-provider permissions
directly rather than assuming the SDK's default is private.

Also confirm: SVG is refused or rasterised; private files (IDs, contracts, recordings,
chat media) are served through short-lived signed URLs, never a permanent public CDN
path; pre-signed uploads cap size and abandoned uploads are cleaned up; and uploaded
objects follow the orphan and retention policy in `data-retention.md`.

### 8. Frontend trust boundaries

Everything running in a browser or an extension is attacker-controlled the moment it
ships — a check that exists only in frontend code is not a security control, it is a UX
convenience. Confirm every sensitive decision made in the frontend is checked again on
the server, and confirm no privileged credential is bundled into frontend JavaScript. →
see the sibling `frontend-development-process` folder's `security.md` for the
frontend-side half of this boundary, including the PII-in-console-logs and
endpoint-drift entries.

Two searches belong here as well:

- **No token in a URL.** Look for any mobile-to-web, email or redirect hand-off that puts
  an access or refresh token in a query string. Access logs and `Referer` headers record
  it. The replacement is a one-time, short-lived hand-off code exchanged server-side →
  `sessions-and-tokens.md`, `multi-client.md`.
- **No paid key in a bundle.** Search each frontend's build-time public variables
  (`VITE_*` and equivalents) for paid API keys. A key there ships in the bundle, and one
  ever committed to an env file stays in git history, so it needs rotating, not just
  deleting. Browser map keys must be referrer-restricted → `external-apis.md`.

### 9. Admin routes

Locate every admin dashboard, admin API, moderation tool and internal-only endpoint as
its own inventory, separate from the general route list — it is easy for an admin
surface to be reviewed once at launch and never walked again. Confirm each one checks a
real server-side role or permission, not a client-side flag or a route that is merely
"not linked from the regular UI." Specifically reason through whether a normal
authenticated (non-admin) user could invoke the same endpoint directly, with their own
valid token, by calling the route rather than clicking a button that happens not to be
shown to them — an unlinked route is not a protected route.

Repeat the §3 storage-key test against admin edit forms: an admin path that stores a file
reference and deletes the old object on change has the same shape as the user one.

Then go one step past admin versus non-admin: **which admin roles can flip a kill
switch?** Maintenance mode, a force-update release row and a feature flag each change what
every user gets. A generic settings endpoint open to every active admin — a narrowly
scoped content role included — lets that role switch the product off. Confirm those
routes sit behind the strictest admin gate the repo has; §10 covers the toggle itself.

### 10. Security configuration

Check CORS is an explicit allow-list rather than a reflected `Origin` combined with
credentials — → see `security.md`'s Transport, headers, CORS section, which documents
this exact combination already present in more than one repo. Check relevant security
headers are set (`helmet` or equivalent), check cookie flags (`httpOnly`, `secure` in
production, `sameSite`), and confirm the production build cannot have debug mode,
verbose error output, or any development-only setting enabled. An error response should
never return a stack trace, an internal file path, a raw database error, or any
configuration detail to the caller — confirm the production error handler actually
strips these rather than assuming a generic "production mode" flag does it.

Check CORS with a real preflight against the running app, not by reading the middleware:
a `cors()` call registered after a hand-rolled header middleware overwrites what that
middleware set. And do not credit CORS with access control — native apps send no
`Origin` and bypass it entirely, so every route still needs authentication, ownership
checks and rate limits → `multi-client.md`.

**Maintenance mode and force update are security configuration: walk them live.**
`maintenance-mode.md` and `force-update.md` own the contracts; run these against a
non-production instance.

| Check | How | Pass |
| --- | --- | --- |
| Public probe shape | Call the maintenance-status / app-config probe with no credentials. | An allow-listed shape only: flag, message, end time, and `force-update.md`'s verdict, latest version and build, store URL and message. No operator email or `updated_by`, no echoed IP or device token, no `NODE_ENV`. The probe is not under an `/admin` prefix, is rate-limited, and does not 400 on an unknown query parameter. |
| Exemptions | Switch maintenance on and walk the surface. | Every route in `maintenance-mode.md` "Routes that stay open" answers (health, public probe, admin auth and the toggle, payment/store/SMS webhooks). Everything else — HTTP routes, socket handshakes, web clients — gets the maintenance response. |
| 503 contract | Read one maintenance response. | 503, a `Retry-After` header, and a body with a machine-readable maintenance code, the message and a nullable end time — not a hard-coded "30 minutes" string. |
| Failure mode | Make the flag unreadable (stop the store it lives in). | The behaviour matches a written fail-open or fail-closed decision. The same goes for a force-update table with no latest row. |
| Propagation | Toggle through one instance; read through another. | Every process converges within the window the admin UI states. A per-process cache is cleared after commit, not before. |
| Toggle protection | Try the toggle as a non-admin, as a low-privilege admin, and without the second factor. | Admin auth plus the right role, plus a separate per-environment secret compared in constant time; rate-limited; every attempt audit-logged with actor, outcome and old and new value. No public, secret-only toggle exists, and no runbook points at one. |
| Force-update verdict | Publish a mandatory release, then a later optional one as latest, and check a client below the mandatory one. Try to save `v1.2.0` as a version. | The client is still forced. The admin write rejects the malformed version. Versions compare numerically (`1.10.0` above `1.9.0`). Exactly one latest row per app × platform, and no seeder overwrites admin-owned release rows. |

The toggle's failure shapes → `maintenance-mode.md` "Protecting the toggle".

The version and platform headers these checks rely on are compatibility inputs only;
confirm nothing uses them for authorization → `multi-client.md`.

### 11. Dependencies and supply chain

Run the ecosystem's audit tool against the lockfile and read the result — don't just
check that a lockfile exists. Flag packages with known high-severity advisories,
packages that are unused, and packages that are materially behind the rest of the
dependency tree (`variants.md` already notes one repo is older here and carries known
advisories on exactly the libraries this matters most for — crypto, HTTP framework,
upload handling). Review CI/CD workflow files for a secret passed to an untrusted step,
or a workflow that runs on a pull request from a fork with repo secrets in scope — a
fork-triggered workflow with write access to secrets is a supply-chain hole regardless
of how well the application code itself is written.

### 12. Logging and monitoring

Confirm failed authentication attempts and other security-relevant events are actually
observable somewhere, and confirm nothing sensitive reaches a log line. → see
`observability.md` and `security.md`'s cited live bug: a bearer token logged on every
authenticated request. Recommend an alert on the kind of pattern that indicates active
abuse (a burst of failed logins, a burst of OTP requests against one destination)
rather than treating "we have logs" as equivalent to "we would notice."

**Validation errors must not log the request.** Send a login or reset body that fails
the schema and carries a recognisable password, then search the captured logs for it. Log
only each detail's `path` and `type` → `observability.md` "Validation errors carry the
request".

**Failed OTP and SSO attempts leave a record outside the secret's own row.** An OTP
row's attempt counter is not an audit trail: once a retention job purges OTP rows, the
only record of a guessing attack goes with them. Confirm that wrong guesses, exhaustion,
send-throttle rejections and failed SSO sign-ins are written to an auth-event log —
never with the code or its hash — under the retention set in `data-retention.md`. Then
search queue audit rows and stored job payloads for OTP codes: a mail or SMS job's
context can carry the code into a table and a queue dashboard that outlive the OTP
itself. → `otp.md` (auth-event row per outcome; the code never reaches a queue audit row).

**Push after logout is a monitoring question: run the stale-row query.** Run the query in
`push-and-sessions.md` "Auditing for stale rows" and record `stale` and
`revoked_but_present`. If the push table has no link to a session, record that as the
finding.

### 13. Production configuration

Confirm environment separation is real — that a development-only setting cannot reach
production by a missing or wrong environment variable, not just that it is "supposed"
to be set correctly. → see `deployment.md`'s "Environment separation" and
"Environment-gated controls" sections. Check that
database and storage endpoints are not reachable from outside the environments that
should reach them, and run these checks:

- Diff every environment key in the production merge against what was reviewed →
  `deployment.md` "Environment separation".
- Confirm no storage bucket, database cluster or database user is shared between
  environments → `deployment.md`'s shared-resources table.
- Find where the env config reads `NODE_ENV` and what it falls back to, and list every
  gate keyed on it (`grep -rn "NODE_ENV" src/`). Boot the build once with `NODE_ENV`
  unset and once with an unexpected value, and confirm API docs, webhook signatures,
  static OTP, CORS and OTP logging all stay closed → `security.md` two-lock rule (every
  `NODE_ENV`-keyed gate) and `deployment.md` "Environment-gated controls".
- Grep route, controller and service code for `exec(`, `execSync(`, `spawn(` and
  `db:migrate`. No HTTP route may run migrations → `deployment.md` "Migrations at deploy
  time". Data-fix ops endpoints, where a repo has them, follow the recipe in
  `bulk-processing.md` "Ops backfills, silence and coalescing" and the environment
  interlock in `deployment.md`.
- Confirm no CI step prints a deploy manifest or config into its log → `deployment.md`.

### 14. Attacker-persona walkthrough

Close the audit by reasoning through three roles against the surface just reviewed, not
as a repeat of the categories above but as a check that nothing was missed by only
thinking one role at a time:

- **Unauthenticated** — what is reachable with no credentials at all: any route that
  should require a session but doesn't, any file or document URL guessable or
  enumerable without one, any docs-serving route without its gate actually verified live
  (→ see `backend-bugs.md`'s docs-gating-ordering entry — a gate that exists in the code
  is not the same claim as a gate that is reachable-before the protected route).
- **A normal authenticated user** — what they could reach that isn't theirs, by
  changing an id, calling an admin route directly, or hitting an endpoint with no rate
  limit until it becomes an abuse vector rather than a bug.
- **A deliberately malicious user** — combine the two above: authenticated, and
  actively trying to reach another user's data, another user's account (via the
  normalization gap in §2), or a state the application never expected (a duplicate
  webhook delivery, a race on a rate-limited action, a replayed request).

Then walk two personas that only exist after an account event. The per-request checks
usually look fine for them; the state left behind is what fails:

- **A signed-out device.** Sign in on device A and register it for push. End that
  session each way the product offers — logout, sign-out-everywhere from device B, a
  password change from B, an admin revoke, letting the session lapse — and after each one,
  trigger a notification for the account. Device A receives nothing, apart from a
  deliberately minimal security notice where the product sends one. Then, with A's old
  access token, call the push-registration endpoint with a push token: it must be
  refused, because a signed-out bearer that can re-register switches push back on. →
  `push-and-sessions.md`, and the §12 stale-row query.
- **A blocked user holding a still-valid access token.** Keep an account's access token,
  refresh token and an open socket, then suspend, deactivate or delete the account. With
  the old credentials: call an authenticated route, refresh, open a new socket and
  re-register push — each must fail on the next request — and confirm the already-open
  socket was disconnected at the block. A block that only bites at access-token expiry
  is itself a finding: a signature-only check with no bump, against the
  `sessions-and-tokens.md` matrix. Then unblock or restore the
  account and replay the old access and refresh tokens: they stay dead, because a
  reactivation that only clears a flag brings back every session not revoked at the
  block, a stolen one included (`sessions-and-tokens.md`).
  → `sessions-and-tokens.md` for the account-event → token-effect matrix and socket
  revocation.

---

## Report format

Every finding gets written up the same way, in this order:

- **Finding** — one sentence, the actual problem.
- **Severity** — Critical / High / Medium / Low.
- **Location** — the file, route or configuration the finding is about.
- **Evidence** — what you actually read that supports this, or an explicit
  `NEEDS MANUAL VERIFICATION` where the code alone can't confirm it (a live request
  wasn't made, a production config wasn't inspected directly).
- **Why it matters** — the concrete consequence, not a generic severity label.
- **How it could be abused** — the shortest real path from "code as written" to impact.
- **Recommended fix**.
- **Verification test** — the specific check (a request, a query, a re-read) that would
  confirm the fix actually closed the gap, not just that code was changed.

Never state a finding is confirmed unless you have read the code or configuration that
supports it. A category you could not check from the code alone (live CORS behaviour,
whether a header is actually sent, whether a production env var is actually set) is
reported as `NEEDS MANUAL VERIFICATION`, not silently skipped and not asserted as safe.

Close the report with a **pre-launch checklist** — one line per category above, marked
`[PASS]`, `[FAIL]`, or `[NEEDS MANUAL REVIEW]` — and a **top 5**, prioritized toward
whatever is most directly exploitable: exposed secrets, broken authentication, broken
authorization or cross-user data access, an exposed database or storage bucket, and
unrestricted expensive operations, ahead of anything lower-impact.

**Do not close a report by calling the application "secure."** No obvious issues found
is a statement about what this pass covered, not a guarantee — say plainly what still
needs a live request against a running instance, a real penetration test, or production
configuration nobody has access to from a code read alone.

---

- [ ] Every category above has either a finding, an explicit pass with evidence, or a
      `NEEDS MANUAL VERIFICATION` — none are silently skipped
- [ ] No real secret value appears anywhere in the report, only file and variable names
- [ ] Every account-identity path (password signup, OAuth signup, any account-linking
      flow) was checked against the same normalization rule, not just one of them
- [ ] Every admin route was tested against "can a normal authenticated user reach this
      directly," not just "is it linked from the admin UI" — and every kill-switch route
      against "can a low-privilege admin role reach this"
- [ ] All seven SSO cases in §2 were run (live against a non-production instance; row 2
      in a test with a stubbed key set), each with a recorded result
- [ ] A freshly issued access token was decoded for every audience and `exp − iat`
      equals the configured TTL; no `jwt.sign(` lacks `expiresIn`; every `jwt.verify(`
      and passport-jwt strategy pins `algorithms`
- [ ] OTP: no quoted literal codes on an OTP path, the generator is asserted to run,
      wrong attempts persist (serially and in parallel), caps fire, and the reset
      endpoint accepts only a single-use, hashed reset token
- [ ] The storage-key delete/attach test was run as a second user, on user and admin
      edit paths
- [ ] Every per-call-billed API call site and every server-side fetch of a
      request-derived URL was checked against `external-apis.md`
- [ ] Every rate limiter's values were read and reported, each one returns 429 when
      exercised, every `router.use(` limiter's mount point was listed, and every endpoint
      on `security.md`'s must-limit list is limited
- [ ] Maintenance and force update: probe shape, exemptions, 503 contract, failure mode,
      propagation, toggle protection and the force-update verdict were each walked live
- [ ] A validation failure was sent and the logs were searched for the request's password
- [ ] The `push-and-sessions.md` stale-row query was run and its `stale` and
      `revoked_but_present` counts recorded (or its impossibility recorded as the finding)
- [ ] The build was booted with `NODE_ENV` unset and with an unexpected value, and every
      environment-keyed gate stayed closed; no HTTP route can run migrations
- [ ] The signed-out-device and blocked-user personas were walked, including
      reactivation replay
- [ ] The report closes with severity-tagged findings, a PASS/FAIL/NEEDS-MANUAL-REVIEW
      checklist, and a prioritized top 5 — not a bare "looks fine"
