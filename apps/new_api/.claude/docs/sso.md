# Single sign-on

This file covers Google, Apple and Microsoft sign-in for web, Android and iOS, plus OAuth from
a browser extension. It explains how the client gets the provider's ID token, how the server
verifies it, where the identity is stored, when a login may link to an existing account, and
what each provider adds. Related topics live elsewhere: the session issued afterwards is in
`sessions-and-tokens.md`, client headers are in `multi-client.md`, the error envelope is in
`api-limits-and-errors.md`, the deletion cascade is in `data-retention.md`, and general auth
rules and secrets are in `security.md`.

Two backends ship SSO today: a web-only, invite-only one (Google, Microsoft) and a consumer
backend built for web and native clients (Google, Apple; the native apps themselves were not
surveyed). An extension backend uses Google OAuth only to
connect a Google API. No repo has Sign in with Apple end to end, Apple notifications,
private-relay handling, native client-ID lists or an identities table; those are recommended.

---

## The model: the client gets the ID token, the server issues its own session

**Use the ID-token model by default.** The client runs the provider's SDK and POSTs the signed
ID token to one endpoint per provider: it POSTs `{ id_token, nonce }` (for Apple also the
authorization `code`), with device identity in the headers from `multi-client.md`. The server
verifies it and issues the app's **own** tokens. Both SSO backends work this way, with no
callback route, passport OAuth strategy or client secret, so one endpoint serves web and native,
and only Apple's code exchange (below) needs a signing key.

| Client | How it gets the ID token | `aud` it carries |
| --- | --- | --- |
| Web, Google | Google Identity Services: One Tap / FedCM `prompt()`, then the rendered button's popup | web client ID |
| Android, Google | Credential Manager or Google Sign-In, with the web client ID as `serverClientId` | web client ID |
| iOS, Google | native Google SDK | may be the iOS client ID |
| Web / iOS, Apple | Sign in with Apple JS / native Sign in with Apple | Services ID / bundle ID |
| Web, Microsoft | MSAL: authorization code plus PKCE on the SPA platform, full-page redirect | app (client) ID |

**Issue the session through the same issuer and device gate as password and OTP login.** In
the invite-only backend every login method runs one device gate. SSO gets no device shortcut
there, because, as its code comment says, SSO proves the person, not the machine. The session
row records the login method, and every method returns the same response shape. The client-side
SSO steps are the table above. The client's shared interceptor and device-header rules are in
the frontend folder's `client-contract.md`.

## Verifying the provider token

**Check every row below on every login. Never decode a token and trust it unverified.**

| Check | Rule | Provider notes |
| --- | --- | --- |
| Signature | provider library or JWKS | Google: `google-auth-library` `verifyIdToken` (caches certs for the `Cache-Control` max-age). Apple: `jose` `createRemoteJWKSet` + `jwtVerify`. Microsoft: the v2 JWKS |
| Algorithm | pinned (`algorithms: ["RS256"]`) wherever you call a JWT library yourself | Microsoft: the invite-only backend pins RS256 |
| `iss` | explicit allow-list | Google: the library pins `accounts.google.com` and `https://accounts.google.com`. Microsoft: tenant URLs |
| `aud` | explicit allow-list of this app's client IDs | see below |
| `exp` / `iat` | checked | the libraries check these; confirm yours does |
| `sub` | required, non-empty | the identity key |
| `email_verified` | `=== true` before the email is trusted. Apple may send the string `"true"` | Microsoft: see its section |
| `nonce` | equals the server-issued nonce for this attempt, consumed once | see "Replay" |

**`aud` must be an explicit allow-list of exactly this app's client IDs: web, Android, iOS, the
Apple Services ID and the bundle ID(s).** A token minted for another app also carries a
genuine provider signature. Only `aud` tells you the token was issued for this app. The
consumer backend re-checks `iss` and `aud` after Google's library returns, but accepts one
Google ID and one Apple string, so web Services-ID and native bundle-ID tokens cannot both pass.

### Fail closed when a list is empty

> **Trap:** common verifiers silently skip the audience check when the audience is
> `undefined`. `google-auth-library` compares `aud` only when an audience is passed, and
> `jsonwebtoken`'s `verify` only `if (options.audience)`. If the client-ID variable is read
> raw with no boot assertion, a token minted for **any** Google app is accepted, and so is
> one for any Microsoft app whose issuer the `iss` allow-list accepts (the personal-account
> tenant included). An attacker holding a victim's ID token from a third-party site can replay it.

The opposite mistake fails loudly but late: an empty *array* makes `google-auth-library`
throw on every Google login, which the consumer backend reports as 401, and the same backend
returns 500 on every Apple login when its audience is empty. **Parse each list once at boot, and refuse to start when an
enabled provider's list is empty**, the fail-closed rule `security.md` already applies to the
OTP pepper and webhook secrets. A provider that is not enabled gets no route.

```ts
// Illustrative shape: parse at boot, refuse to start when an enabled provider's list is empty.
const idList = (v = "") => v.split(",").map((s) => s.trim()).filter(Boolean);
const ENABLED = idList(process.env.SSO_PROVIDERS);                         // e.g. google,microsoft
export const GOOGLE_AUDIENCES = idList(process.env.GOOGLE_CLIENT_IDS);     // web, Android, iOS
export const APPLE_AUDIENCES = idList(process.env.APPLE_AUDIENCES);        // bundle ID(s) + Services ID
export const MICROSOFT_AUDIENCES = idList(process.env.MICROSOFT_AUDIENCES); // app (client) ID
export const MICROSOFT_TENANTS = idList(process.env.MICROSOFT_TENANT_IDS);  // tenant GUIDs
const required = { google: [GOOGLE_AUDIENCES], apple: [APPLE_AUDIENCES],
  microsoft: [MICROSOFT_AUDIENCES, MICROSOFT_TENANTS] };
for (const p of ENABLED) {
  if (!required[p] || required[p].some((list) => !list.length)) throw new Error(`SSO config empty: ${p}`);
}
```

| ✅ | ⛔ |
| --- | --- |
| `audience: GOOGLE_AUDIENCES`, validated at boot | `audience: process.env.GOOGLE_CLIENT_ID`, `undefined` when unset |

**Gate:** recommended check: every `verifyIdToken` / `jwtVerify` / `jwt.verify` on a provider
token takes a boot-validated audience, and a test booting with each list empty expects exit.

### An unknown `kid` must not cost a fetch per request

> **Trap:** a verifier that fetches the key named by the `kid` in the **unverified** header
> lets anonymous traffic spend its fetch budget. In `jwks-rsa` the cache (5 keys, 10 minutes)
> wraps a limit of 10 fetches a minute, and failed lookups are not cached, so about ten forged
> tokens a minute with random `kid`s exhaust it. Every real Microsoft login then fails with
> "too many requests to the JWKS endpoint" once its key leaves the cache.

**Hold the whole key set, and let an unknown `kid` cause at most one refetch per cooldown
window shared by all requests** (`jose`'s `createRemoteJWKSet` does this with a 30 s
cooldown). Never fetch once per request, and never through a limiter that real logins share.
With `jwks-rsa`, prefetch with `getSigningKeys`, refresh on a timer, and reject an unknown
`kid` without fetching. Google's library refreshes on the cert max-age, not per `kid`.

## Storing the identity

**Store each provider identity in `user_identities` with `UNIQUE (provider, subject)`, and look
it up by `(provider, subject)` first.** Use the email only when no row exists, and only under
the linking rules. This is the `databases.md` rule: every external id gets a unique constraint.

```sql
-- Illustrative shape, not copied from any repo.
CREATE TABLE user_identities (
  user_id BIGINT NOT NULL REFERENCES users (id), provider TEXT NOT NULL, -- google|apple|microsoft
  subject TEXT NOT NULL,              -- Google/Apple `sub`; Microsoft '<tid>:<oid>'
  email_at_link TEXT, email_verified BOOLEAN, is_private_email BOOLEAN, linked_at TIMESTAMPTZ,
  UNIQUE (provider, subject)
);
```

Email can change and be reassigned. The invite-only backend matches on lowercased email alone,
safe only because an admin fixes the email at invite and no route edits it; even there a
reassigned company mailbox would inherit the old account. The consumer backend looks up by
`sub` first in unique `google_id` / `apple_id` columns. That works for two providers, but
allows one identity per provider, a third needs a schema change, and its `auth_provider`
column records only the last method used.

**For Microsoft, key on `oid` + `tid`, never on `preferred_username` or `email`.** Both are
mutable. Microsoft's claims guidance says `preferred_username` is not meant for authorization
(external guidance, not verified in this pass).

**Never overwrite on a later login.** A different existing subject for the provider is a
conflict, so refuse it. Keep the local email: in the consumer backend, a changed provider
email that another row holds hits the unique constraint and that user loses SSO.

**SSO-only accounts need a nullable `password` and a way to recover without one.** One
backend's template declares `password NOT NULL`. In the consumer backend, reactivation needs a
password and unique constraints cover soft-deleted rows, so a deactivated SSO-only user can
neither return nor re-register. Let SSO re-authentication reactivate a *self-deactivated*
account, never an admin-suspended or blocked one (`sessions-and-tokens.md`). Re-registration
after soft delete follows `data-retention.md` (partial unique index per
`database-conventions.md`, or anonymise at deletion). Delete the account's `user_identities`
rows in that cascade, or the `(provider, subject)` lookup keeps finding the deleted user.

## Linking and first login

**Auto-link a first SSO login to an existing account only when the app has already verified
the local email (an accepted invite or a completed verification) AND the provider asserts
`email_verified === true`.** Microsoft sends no `email_verified`. There the tenant pin stands
in for it: link by email only when `iss` is a tenant you control, never the personal-account
tenant. In every other case the user signs in the existing way and links the provider from
settings. If the product insists on linking anyway, the link must clear the
local password and revoke every session.

> **Trap:** pre-account takeover. An attacker registers the victim's email with a password
> (an unverified, inactive row). The owner later signs in with Google. The lookup misses on
> `sub`, falls back to email, and "links" the row, marking it verified and active. The
> attacker's password hash is kept and nothing is revoked, so that password now opens the
> victim's account. Unverified rows that are never purged can wait indefinitely.

> **Trap:** if a verifier never reads `email_verified`, a Google account on an address nobody
> proved can link to an existing verified account with that address. On the create path it
> also sets the local email-verified flag.

Every identity path uses one email-normalisation rule (`security-audit-playbook.md`).

**Write the first-login policy down for each product and each audience (member / partner /
admin).** The consumer backend offers SSO on member routes only.

| Policy | Fits | Verified email, no account → |
| --- | --- | --- |
| Auto-signup | consumer apps | create the user and the identity. The name comes from the token, or for Apple from the first authorization |
| Invite-only | staff and business tools | reject with its own code ("contact your administrator"). The invite-only backend never auto-creates |
| Domain allow-list | company-wide | create only when the verified email's domain (or the Microsoft `tid`) is listed |

**Apply the same status gates as password and OTP login before writing any token, session or
device state.** Use one `assertCanSignIn(user)` for every method. Socket parity is in
`realtime.md`.

> **Live bug — do not copy this:** in one backend at the time of writing, SSO rejects only
> deactivated accounts, while OTP also rejects invited ones and password login rejects anything
> not active. For an invited user, some device-gate branches mint tokens (one of them also trusts
> the device), then every call returns 403; others create approval requests that can never complete. No
> access bypass, but sessions and device trust leak.

## Errors, rate limits and replay

| Situation | Response |
| --- | --- |
| Bad signature, `alg`, `iss`, `aud`, `exp` or `nonce`; missing `sub`; unknown `kid` | 401 + machine-readable code |
| Provider keys or certs could not be fetched | 503 + `Retry-After` |
| Provider config missing | refuse to boot |
| Account invited, suspended or deactivated | same status and code as password login |
| No account under invite-only or a domain allow-list | its own code, not 401 |

The envelope and codes follow `api-limits-and-errors.md`.

> **Live bug — do not copy this:** in one backend at the time of writing, a failed fetch of
> Google's certs or Apple's keys is reported as 401 "Invalid or expired token", and a
> suspended account also gets 401. The web client's 401 interceptor treats that as an expired
> session: it rotates the refresh token and re-POSTs the same ID token. A provider outage
> then looks to the user like a bad token.

A 401 from sign-in is not an expired session. The client's refresh interceptor skips `/auth/*`
(the frontend folder's `client-contract.md`), so **mount the SSO routes under `/auth/`.**

**Rate-limit after verification, keyed by `(provider, sub)` or the user id.** Before
verification the request carries no identity; the `kid` rule caps the cost of that stage. The
invite-only backend exempts SSO on the grounds that a valid token is already the gate. That
leaves verified-token volume unbounded; the `kid` rule, not a limiter, stops the JWKS flood,
and the nonce stops replay. The must-limit list is in `security.md`, carrier-NAT
keying in `multi-client.md`.

**Log failed SSO attempts to the same auth-event log as failed password logins.** The consumer
backend logs only the password failures. Never log the token itself (`observability.md`).

**Replay: bind every attempt with a server-issued, single-use nonce.** Before the SDK call, the
client asks the server for a nonce. The server stores it (or its hash) with a short TTL, tied
to the device id or a signed HttpOnly pre-auth cookie. The client passes it to GIS, MSAL or
Apple (native Apple takes its SHA-256; not verified against Apple's docs). At sign-in the
server checks that the claim equals the issued value (or its SHA-256 for native Apple) and
consumes the row atomically. An unknown, expired or reused nonce gets 401. A nonce the client
makes up and sends next to the token proves nothing, because whoever captured the token has it
too. Without a nonce, a captured ID token is a bearer credential until it expires (about an
hour), and each replay mints a new session. Neither SSO backend sets a nonce today.

## Apple

**Not verified against Apple's documentation.** No backend runs Sign in with Apple end to end.
These points come from library source and review notes; check each one against Apple's
current docs before relying on it.

- **Accept both audiences:** the bundle ID(s) and the Services ID.
- **Persist the name at first authorization.** It arrives only once, outside the ID token: in
  the `user` form_post field on the web, or through the native SDK. Accept it through
  allow-listed schema fields. The consumer backend hard-codes it to `null`.
- **Private relay email** (`@privaterelay.appleid.com`). Store `is_private_email` and
  register your sending domain with Apple's Private Email Relay so mail arrives. A relay
  address matches no existing account, so a user who already has a password account gets a
  second one. Offer linking from settings, and find returning users by `sub`.
- **`client_secret`** is an ES256 JWT signed with the `.p8` key (`iss` team ID, `sub` client
  ID, `aud` `https://appleid.apple.com`, `kid` key ID), expiring in 6 months or less. Mint it
  on demand: `passport-apple` mints a fresh one with a 180-day expiry on every exchange, so
  the expiry bites only a static JWT kept in env. `*.p8` is a private key and is covered by
  `security.md` (Secrets).
- **Exchange the authorization code so the server holds a refresh token** (encrypted). On
  account deletion, use it to revoke Sign in with Apple, as Apple's account-deletion guidance
  asks (verify against Apple's current docs). The rest of the cascade is in `data-retention.md`.
- **Receive server-to-server notifications** on an endpoint verified against the same JWKS.
  It fails closed like any webhook.
- **If the iOS app offers a third-party login such as Google, it must also offer Sign in with
  Apple or an equivalent privacy-focused login option** (App Store guideline 4.8; check the
  current wording).
- **`passport-apple` traps:** `passReqToCallback` defaults to `true` (write the six-argument
  verify callback); the key goes in `privateKeyString` or `privateKeyLocation`, and a
  `privateKey` option is ignored; `passport-oauth2`'s default store never verifies its `state`.

## Microsoft

**Pin `iss` to tenant GUIDs.** The frontend authority may be `common`, but the backend
allow-list names each tenant as `https://login.microsoftonline.com/<tenant-guid>/v2.0`: your
own, plus the personal-account tenant `9188040d-6c67-4c5b-b112-36a304b66dad` only if personal
accounts are wanted. The invite-only backend does this when its tenant variable holds the GUID
(see the live bug below), with RS256 pinned and `aud` set to its client ID. Its setup notes say not to "align" the frontend and backend values.

> **Trap:** nOAuth. Suppose a backend accepts any Entra tenant and matches users by email.
> An attacker creates a tenant, issues themselves a token carrying the victim's email, and
> signs in as the victim. Never register the app as plain "multitenant" while trusting email.

> **Live bug — do not copy this:** in one backend at the time of writing, the tenant variable
> defaults to `common` when unset. No real token carries that issuer, so every work or school
> login fails with a 400 "jwt issuer invalid". Personal accounts still pass, and nothing warns
> at boot.

**Treat the Microsoft email as unverified.** No backend checks a verified-email claim, so trust
rests on the tenant pin: link by email only inside tenants you control (whether `xms_edov`
helps is unverified; check first). **MSAL on the web needs no client secret; do not create
one.** It needs a secure context (`crypto.subtle`), so construct it lazily: a module-scope
constructor that threw once blanked the whole app. Use the same client IDs on both sides.

| Console symptom | Fix |
| --- | --- |
| Google `origin_mismatch` | register every exact JavaScript origin (`www` and the bare domain differ) |
| Only test users can sign in with Google; offline refresh tokens (e.g. the extension's API connection) stop working after 7 days | publish the consent screen (Testing mode caps it at 100 test users). Basic scopes need no verification review |
| `AADSTS9002326` / `AADSTS50011` | register the redirect under SPA, not Web / register the exact redirect URI |
| Personal Microsoft accounts are rejected | set the manifest's `requestedAccessTokenVersion` to `2` and `signInAudience` to `AzureADandPersonalMicrosoftAccount` |
| An outside company's work account is refused | invite the account as an Entra guest |

## Browser-extension OAuth

**Use `chrome.identity.launchWebAuthFlow` with the `identity` permission and the
`chrome.identity.getRedirectURL()` redirect (`*.chromiumapp.org`), and run the code exchange
on the server.** The extension backend uses this flow to connect a Google API for a user who
is already signed in. That is authorization, not sign-in, but the same rules apply to either.
- **`state`:** 32 CSPRNG bytes, bound to the signed-in user and the provider (for a sign-in
  flow, to a pre-auth session or device id), valid for 10 minutes.
  Consume it **before** the exchange: lock the row, compare in constant time, then clear the
  state whatever the result.
- **Redirect URI:** must exactly match an entry on an allow-list. Refuse if the list is unset.
- **Tokens:** request `access_type=offline` and `prompt=consent`, and store the tokens
  encrypted. When the scopes change, wipe the stored connections and force a reconnect.

> **Live bug — do not copy this:** in one extension backend at the time of writing, the
> redirect allow-list is a prefix match, and when unset it accepts any `chromiumapp.org` URI
> (Google's registered-redirect check still applies). `state` is compared with `!==` and
> cleared only after a successful exchange, so a failed exchange leaves it valid until TTL.

**Delete unused OAuth client secrets and dormant strategies.** The ID-token and MSAL SPA flows
need no secret, yet the invite-only backend still loads a Google and a Microsoft secret no code
uses. Another backend loads three OAuth strategy packages at boot with every strategy commented
out; those strategies look up by email, auto-link, auto-create and never check suspension.
Delete them rather than uncomment them.

## Testing

**Unit-test every verifier with locally signed tokens and a stubbed JWKS.** Neither SSO
backend has a single backend test for its verifiers today.

| Case | Expected |
| --- | --- |
| Valid token for each listed ID (web, Android, iOS, Services ID, bundle ID) | accepted |
| `aud` of another app; wrong `iss`; a Microsoft tenant not on the list | 401 |
| Expired; an unpinned algorithm; missing `sub`; `nonce` mismatch; a nonce already used | 401 |
| A burst of forged unknown `kid`s within one cooldown | 401 each, the stub records at most one fetch, and a real token with a cached `kid` still passes |
| Empty audience list for an enabled provider / key endpoint unreachable | the process refuses to start / 503 |
| Google/Apple token with `email_verified` false, `"false"` or missing, on the link path | no link (Apple's `"true"` is accepted) |
| Microsoft token from a controlled tenant / from the personal-account tenant, email matches | links / no link |
| Invited, deactivated or suspended account | the same status and code as password login |
| Register with a password, SSO with the same email, then log in with the password | no silent link, or the password is cleared and sessions revoked |
| Second provider account whose email matches an account linked to another `sub` | conflict, nothing overwritten |

---

## Checklist

- [ ] The client gets the ID token. The server verifies it and issues its own session via the password/OTP issuer and device gate.
- [ ] Signature checked through a library or JWKS; algorithm pinned; `iss` allow-listed; `exp`/`iat` checked; `sub` required.
- [ ] `aud` is an explicit list of this app's web, Android, iOS and Apple IDs. An empty list stops the boot.
- [ ] Keys held as a set; an unknown `kid` causes at most one refetch per cooldown; `email_verified === true` (or Apple's `"true"`; for Microsoft, a controlled tenant) before the email is used; nonce issued by the server and consumed once.
- [ ] `user_identities` with `UNIQUE (provider, subject)` is looked up first. Microsoft is keyed on `oid` + `tid`.
- [ ] Auto-link only when both emails are verified. Never overwrite a subject or the local email.
- [ ] First-login policy written down per product and audience. The same status gates as password login.
- [ ] 401 for a bad token, 503 when the key fetch fails; SSO routes mounted under `/auth/`; rate limit keyed on the verified identity; failed SSO attempts audit-logged.
- [ ] Apple: name persisted, relay email handled, `client_secret` minted on demand, refresh token held for revocation, notifications endpoint in place, guideline 4.8 (Sign in with Apple or an equivalent).
- [ ] Microsoft: tenant GUID allow-list, personal tenant only if wanted, SPA redirect, no client secret.
- [ ] Extension: single-use CSPRNG state consumed before the exchange; exact redirect allow-list.
- [ ] No unused OAuth secrets or dormant strategies. `*.p8` is treated as a secret file.
- [ ] Every verifier is covered by the test matrix above.
