# Multi-client backends

One backend serving the web app, native Android (Google Play) and iOS (App Store) apps, a browser
extension and an admin panel at once. This file owns the server side of that contract: client
headers, the platform enum, token delivery per client, per-surface sessions and handoff, native
user agents, CORS, carrier-NAT rate limiting, old builds, deep-link files and socket parity.
Neighbours own the rest: the update gate in `force-update.md`, maintenance and kill switches in
`maintenance-mode.md`, token storage and revocation in `sessions-and-tokens.md`, push registration
in `push-and-sessions.md`, uploads in `storage-and-uploads.md`, errors, limits and idempotency in
`api-limits-and-errors.md`, account deletion in `data-retention.md`, social sign-in in `sso.md`, and
the client half in the frontend folder's `client-contract.md`. The native apps themselves were not
surveyed: where a rule says what a native build sends, it is a requirement, not a description.

---

## What differs per client type

| | Web SPA | Android | iOS | Browser extension | Admin panel |
| --- | --- | --- | --- | --- | --- |
| **Origin / CORS** | exact origin, allow-listed | no `Origin` from a native HTTP stack; a hybrid/WebView app sends a fixed one | no `Origin` from a native HTTP stack; a hybrid/WebView app sends a fixed one | `chrome-extension://<id>`: one ID per store (each store's item has its own ID), plus dev builds and other browsers' IDs | its own exact origin |
| **Token transport** | Bearer; refresh cookie only if origin pinned and same-site | JSON body + Bearer | JSON body + Bearer | JSON body + Bearer | as web, shorter lifetimes |
| **Token storage** | memory + cookie jar, or as the frontend folder's `security.md` allows | encrypted storage keyed by the Android Keystore | Keychain | extension storage | as web |
| **Device identity** | UUID in local storage, lost when cleared | UUID persisted by the app | UUID persisted by the app | UUID in extension storage | as web |
| **Push transport** | FCM web push, data-only | FCM, `android` block | FCM, `apns` block | none assumed; pull and acknowledge | as web, if enabled |
| **Update mechanism** | next load of an uncached shell | store release; old builds stay live | store release; old builds stay live | store review, days to weeks | redeploy |
| **Upload path** | per the decision table in `storage-and-uploads.md` | large or private files: presigned multipart, resumable; images: through the API (`storage-and-uploads.md`) | large or private files: presigned multipart, resumable; images: through the API (`storage-and-uploads.md`) | per the decision table in `storage-and-uploads.md` | per the decision table in `storage-and-uploads.md` |

Two rows cause most incidents: a store fix ships only when each user updates, and a native HTTP
stack never sends `Origin` (a WebView or hybrid app does, from a fixed scheme such as
`capacitor://localhost`, and needs that origin allow-listed), so a CORS bug that breaks the web
passes every test run on a native build.

## The canonical header set

**Every client sends the same headers on every request, including sign-in, refresh and logout.**

```http
# illustrative shape, not a captured request; comments show the allowed values
GET /api/member/notifications?limit=20 HTTP/1.1
Authorization: Bearer <access token>
X-Client-Platform: android              # ios | android | web | extension
X-Client-Version: 3.2.0                 # stored as ≤32 chars of [\w.+-]; compared only by force-update.md's pattern
X-Client-Build: 412                     # integer build number
X-Device-Id: <client-generated uuid>    # an identifier, never a credential
X-Device-Token: <push token>            # when present; see backend-conventions.md
User-Agent: ExampleApp/3.2.0 (Android 14; <model>) okhttp/4.12
```

**Parse them once, in one global middleware, into `req.client` = `{ app, platform, version, build,
deviceId, pushToken }`.** `app` (member | partner | admin) comes from the URL audience prefix, never
a header. Trim every value and cap its length; lower-case and clamp only the platform to the enum,
else `unknown`; accept the version only if it matches the pattern and the build only if it is an
integer, else null (unknown); keep `X-Device-Id` and `X-Device-Token` byte-for-byte (push tokens are
case-sensitive) and set them to null when missing or malformed — never the string `unknown`. The
reference repo's global `deviceMiddleware` (`backend-conventions.md`) fills `req.device`: extend
that parser rather than adding a second, and give its object one name (`req.client`, as
`force-update.md` reads it). One backend reads device headers only on sign-in, refresh, logout,
device-registration and force-update-check calls, with no per-request middleware, so no other
handler knows which build calls. Push-token capture is in `backend-conventions.md` ('Token capture
— the trap'); re-registration and the client push contract are in `push-and-sessions.md`.
`X-Language` joins the set where the repo has i18n.

**Read the version from the request, never from a stored "last seen" field**, which one backend
ignores because a throttled fire-and-forget update writes it, maybe from another device.

> **The failure this prevents:** one extension backend read its version header on every request,
> but only the client's telemetry call sent it. Version data existed only for users who had hit a
> problem, so fleet statistics were silently a sample of the broken installs.

**Store platform, version and build on the session row and the device row.** One backend keeps its
version only on one feature's log. Another writes its `app_version` column as null on every session
path, and its web refresh sends no device headers, so each new refresh row loses its device.

**Never reject a request because a client header is missing.** A build that predates the header
must keep working, so record the value as unknown. A per-route default ("only the extension calls
this") holds while the route has one caller and becomes a confident wrong answer when it has two.

> **Live bug — do not copy this:** in one backend at the time of writing, a `NOT NULL` device
> column is filled from an optional, unvalidated platform header. A native client that sends a
> device id without that header fails sign-in, OTP verify, OAuth and refresh with a 400.

**Device identity travels in headers, not the body.** One backend's login schema rejects unknown
body keys, so a native client that puts `device_id` in the body gets a 400.

### One platform enum

**Use one lower-case enum wherever a platform is stored or compared: `ios | android | web |
extension`, plus `unknown`.** One backend has `ANDROID`/`IOS` in its force-update table,
`ios`/`android`/`web` and an empty string in its device table, and a third, unvalidated enum
(`mobile_app | web_browser`) for another header. Export the array once; mirror it as a CHECK and a
Joi `.valid(...)`. **The admin panel is not a platform**: it is `web` on the admin audience, and
audience lives in the URL (`backend-conventions.md`, "Routing").

### Hyphens, never underscores

**Name every custom header with hyphens.** nginx and ingress-nginx drop headers whose names contain
an underscore by default, so `device_id` arrives as nothing and neither side reports an error. One
backend reads both `fcm-token` and `fcm_token`; the underscore form breaks behind such a proxy.

### Allow-list where the preflight is answered, before any client sends it

**A browser sends a custom header only after the preflight response names it.** List every
non-safelisted header any browser or extension client sends: the canonical set plus
`Authorization`, `Content-Type`, `Idempotency-Key` (`api-limits-and-errors.md`), `X-Language` and
admin-only headers such as the maintenance key (`maintenance-mode.md`). List them in the layer that
answers the preflight in each deploy target (`cors()` `allowedHeaders` when `OPTIONS` reaches
Express, the gateway's `cors:` block when an API Gateway answers first), and make that live before
any build sends it. Native HTTP stacks never preflight, so a missing entry breaks only browser-based
clients.

> **Trap:** a hand-rolled header middleware registered *after* `cors()` never sees a preflight,
> because `cors()` already ended the `OPTIONS` request; one backend's comment names three places to
> list a header, and only two can ever matter. The before-`cors()` variant, where
> `cors({ origin: "*" })` overwrites the list and reflects every requested header, is in
> `backend-conventions.md` ('CORS') and `security.md` ('Transport, headers, CORS'). Pass an
> explicit `allowedHeaders` array and delete the hand-rolled list.

| ✅ | ⛔ |
| --- | --- |
| `X-Device-Id`, `X-Client-Version` | `device_id`, `X_Client_Version` |
| explicit `allowedHeaders` in the layer that answers the preflight | a list after `cors()`, or reliance on reflection |
| allow-list live in every deploy target before the build ships | ship the build, then add the header |

**Gate:** recommended check — per deployed environment, send a preflight naming each of those
headers and assert each returns in `Access-Control-Allow-Headers`; also send an unlisted header
(`X-Not-Allowed`) and assert it is *not* returned, which fails a reflecting config; fail the build
on any header name containing `_` that the server reads or a client sets.

## Client identity is never authorization

**Use client headers for display, audit, statistics and compatibility — never to decide what a
caller may do.** Any caller can send any value. One backend's client-info parser labels devices
from the User-Agent, `Sec-CH-UA` hints and a custom device-hint header (iPad Safari sends a Mac UA;
Brave's UA is Chrome's), takes the IP from `req.ip` after `trust proxy` (`security.md`), and feeds
none of it to authorization. Another calls its client-source header informational: spoofing it
pollutes a column and grants nothing. A legacy response, or a refusal below the minimum
(`force-update.md`), is compatibility, not authorization — it harms only a caller who lies.

**A device id is an identifier, not a credential.** When it is missing, one backend generates one
server-side, so the device looks new and needs approval — a missing id never skips a gate. Remembering
a device needs a server-issued secret, not the id (`two-factor-and-devices.md`).

**Native clients send a descriptive `User-Agent`: app name and version, OS and version, model.**
Default stacks (okhttp, CFNetwork, Dart) send nothing browser-shaped. One backend's labeller classes
`okhttp/` and `axios/` as scripts and labels them "Unknown device", which its familiarity signal
then ignores, so a native user looks new at every sign-in. Class native stacks as apps.

## Tokens per client type

**Fix the token channel per surface; login, refresh and handoff redeem all return over it.**

| Surface | Access token | Refresh token | Kept in |
| --- | --- | --- | --- |
| Android / iOS | JSON body → Bearer | JSON body; back in the body or as Bearer | encrypted storage keyed by the Android Keystore / Keychain |
| Browser extension | JSON body → Bearer | JSON body | extension storage |
| Web or admin, origin pinned and same-site | JSON body → Bearer | `httpOnly` cookie on the refresh path (flags: `security.md`) | memory + cookie jar |
| Web or admin, cross-site, or API answers CORS with `*` (shared with an extension) | JSON body → Bearer | JSON body | memory, or the narrowest storage the frontend folder's `security.md` allows; offset by shorter lifetimes |

**A refresh cookie needs a pinned origin.** Credentials need an exact Allow-Origin; `*` cannot carry
them, and `cors({ origin: true })` reflects every origin, so it is not a pin. It also needs the API
on the same site as the web app (`app.example.com` with `api.example.com`): a `sameSite: "strict"`
cookie (`security.md`) is not sent cross-site, and browsers block third-party cookies. On a
different site, use the body channel. One extension backend answers preflight with `*` from its
gateway because it does not enumerate its extension IDs (one per store, plus dev builds), so it
returns refresh tokens in the body and compensates with shorter admin lifetimes.

> **Live bug — do not copy this:** in one backend at the time of writing, the refresh token is
> issued only as an `httpOnly` cookie: none in the login JSON, and a rotated one only as a cookie.
> A client with no cookie jar can sign in and can never refresh.

**Every client's refresh is single-flight.** With rotation, a parallel refresh replays the rotated
token and reuse detection revokes the whole session — one backend records exactly that. The client
rule is in the frontend folder's `client-contract.md`; reuse and grace concretes are in
`sessions-and-tokens.md`.

## One session per surface, and the handoff code

**Give each surface its own session; never copy one surface's tokens into another.** Signing out of
the web must not sign out the phone, and per-surface lifetimes only work on separate sessions. One
backend is built to give extension, website and admin panel each a session, bridged only by a
one-time code (one direction was not yet live when surveyed).

```text
# illustrative shape: the phone app opens the web app already signed in
1. app  POST /api/member/auth/handoff        Authorization: Bearer <app token>
        <- { data: { code: "<one-time code>", expires_in: 60 } }
2. app  opens https://app.example.com/auth/handoff#code=<code>      a code, never a token
3. web  drops the fragment from history, then POST /api/member/auth/handoff/redeem { code }
        <- a NEW session for the web surface, over the web surface's own channel
```

Mint the code from 32 bytes of CSPRNG, store only its hash, give it about 60 s, and consume it with
one conditional update (`… WHERE used_at IS NULL AND expires_at > now()`). Only an authenticated
surface mints; redeem is keyed on the code's hash with a generous IP flood ceiling, never on IP
alone, and re-checks that the minting session and its account are still active (as refresh does,
`sessions-and-tokens.md`); retention is in `data-retention.md`.

**Never put a token in a URL, a deep link, a redirect or an email** — the general rule and the
incident are in `sessions-and-tokens.md` ('Never a token in a URL'), and handoff is where the
temptation is strongest.

Carry the code in the fragment (never sent to a server) or keep query strings out of the access log.
Several holders of one session (an extension's side panel, worker and injected script; an app and
its widget) need the parked-access-hash window in `sessions-and-tokens.md` ('Rotation, reuse and
grace') and single-flight refresh on the client.

## CORS is not access control

**Treat every route as reachable by a client that ignores CORS.** Native HTTP stacks, scripts and
curl send no `Origin` and never preflight; CORS protects browser users, not the API. Every route
still needs authentication, ownership and limits (`security.md`). Allow no-Origin requests
deliberately, as two backends do, rather than letting an allow-list callback refuse them by accident.

> **Live bug — do not copy this:** in one backend at the time of writing, the origin list is
> `(env || "").split(",")`. Unset, that is `[""]` (length 1), so the `"*"` fallback never runs and
> every browser origin is refused while no-Origin clients work; untrimmed entries mean the second
> origin in `"a.com, b.com"` never matches. Wherever the variable is unset, it works on mobile and
> fails on the web.

## Rate limits behind carrier NAT

**Key each limiter on the identity being acted on; IP is only a separate, generous flood ceiling.**
Carrier NAT puts many phones behind one IPv4 address and phone networks hand out fresh addresses
freely, so an IP key throttles honest users too hard and attackers too little. One backend keys its
auth limiters on the body's request id, then email, then refresh token, then a shared bucket, never
on IP (its shared fallback bucket lets one caller exhaust it for everyone; give identity-less
requests the IP flood ceiling instead), and answers 429 with draft-7 `RateLimit` headers; its
in-process counters are safe only at one replica (`security.md` requires Redis). Another keys on
`req.ip` with no `trust proxy`, so every client shares the proxy's bucket; it later raised every
limit a hundredfold (the comment-drift trap is in `security.md`).

| Route | Primary key | Plus |
| --- | --- | --- |
| sign-in, OTP send and verify, reset | normalised email or phone targeted | IP flood ceiling; destination caps (`otp.md`) |
| refresh | refresh-token family, or hash of the presented token | IP flood ceiling |
| handoff redeem | hash of the code | IP flood ceiling |
| authenticated routes | user id (`security.md`) | — |
| anonymous public reads | device id | IP ceiling, since a client can rotate its device id |

> **Trap:** refresh and handoff redeem run without `authMiddleware`, so a "per-user" key silently
> falls back to IP and every user behind one carrier-NAT address shares one refresh and redeem
> budget. Key those routes on the token or the code.

> **Trap:** a per-identity limiter that never fires. With a library that clamps `remainingPoints`
> at zero, `remainingPoints < 0` is never true, leaving only an IP counter — and if that IP is a
> hand-parsed `X-Forwarded-For[0]` behind a proxy that appends to the client's header, the caller
> chooses it; read `req.ip` with a hop-count `trust proxy` (`security.md`). **Test that each
> limiter returns 429.** The 429 envelope and `Retry-After` are in `api-limits-and-errors.md`.

## Old builds in the field

**Assume every native and extension build you ever shipped is still calling you.** Store builds are
replaced only as users update; one extension store's review takes days to weeks, and another has
no rollback or staged rollout (check each store's current docs).

- **Deploy the backend first.** Where order matters, force it (backend, web, then store builds), as
  one backend mandates. **New request fields are optional in both directions**: old builds never
  send them, and new builds may meet an old backend mid-rollout.
- **Response changes are additive**: old builds must tolerate unknown fields; a new enum value is
  additive only when every shipped client has a default branch for unknown values
  (`api-versioning.md`). Socket payloads and push `data` keys are API too.
- **Fix installed builds from the server.** One extension backend ships response-only shims, so a
  backend deploy alone fixes installed builds.
- **Vary a response by version only through a helper that treats unknown as legacy.** One backend
  serves the legacy shape below a minimum; a missing or unparseable version is "unknown" and its
  `versionAtLeast` returns false. Numeric comparison is in `force-update.md`.
- **A cached web shell is an old build.** One backend's cacheable `index.html` served old bundles
  against a new API (`Cache-Control`: `api-limits-and-errors.md`).
- **Do not version one endpoint mid-path**; the mixed-scheme trap and deprecated aliases are in
  `api-versioning.md`.
- **To stop a build, use the gate** in `force-update.md`; planned outages: `maintenance-mode.md`.

Phones kill apps mid-request, so **keep results until the client acknowledges them**, as one
backend does with a pending-delivery endpoint (window in `data-retention.md`). Retries after a lost
response rely on an `Idempotency-Key` (`api-limits-and-errors.md`).

## Deep-link association files

**Serve `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` from the web
domain the links use, before an app build claiming it ships** — `application/json`, HTTP 200, no
redirect, no extension on the Apple file. None of the surveyed backends serves either; usually the
web host serves them, not the API. Check Apple's and Google's current docs for the file contents.

> **Trap:** a typical SPA nginx config has `location ~ /\. { deny all; }`, a regex location that
> beats `location /`, so `/.well-known/*` returns 403. A missing root-level association file falls
> through `try_files … /index.html` and returns the SPA's HTML; once added to the build, it is
> served with `default_type`, not `application/json`. Add an explicit
> `location ^~ /.well-known/ { default_type application/json; }` block, then curl each URL after
> deploy for status, content type and body. Behind Express, use an explicit route:
> `express.static` dot-directory handling varies by version — verify it first.

**A link that must open the app is an absolute https URL on an associated domain, or route data the
app maps itself.** One backend's push link is a relative path its web service worker resolves, which
a native handler cannot use; its targets travel as query parameters, so email, push and the in-app
list share one link. No link carries a token.

## Socket events

**A socket event that does a REST route's job applies the same schema and size caps.** One backend's
REST send-message route caps body length and attachment count through Joi; the socket equivalent
skips the schema, bounded only by socket.io's 1 MB default buffer. **Native socket clients send the
token in `auth` or an `Authorization` header, never the query string** (`realtime.md`,
'Authenticating the handshake'). Handshake account checks: `realtime.md`; disconnect on
revocation: `sessions-and-tokens.md`.

## Store requirements

**Store apps need in-app account deletion, and Google Play also needs a web page to request it
without the app** (App Store guideline 5.1.1(v), Google Play's account-deletion policy; check the
current wording before each submission). The in-app copy must match what the backend does; the
three phases, the cascade and its windows, the deactivation-vs-deletion live bug and the
stale-token trap are in `data-retention.md` ('Account deletion').

**Decide billing with `payments.md` before a native app sells digital goods or credits** ('Native
store billing'). Verify current store policy for the product. **Native Google or Apple sign-in needs
each native client ID in the audience list**; native audiences and guideline 4.8: `sso.md`.

---

## Checklist

- [ ] Every request carries the canonical headers, parsed once into `req.client`; missing or
      malformed is unknown, never a 400; device id and push token kept byte-for-byte, else null
- [ ] Version logic reads the request header; platform, version and build sit on session and device
- [ ] Headers are hyphenated, allow-listed where the preflight is answered (incl. `Authorization`,
      `Content-Type`, `Idempotency-Key`), before builds send them; the preflight gate fails reflection
- [ ] One lower-case platform enum everywhere, mirrored as a CHECK and a Joi `.valid()`
- [ ] No client header or device id is an authorization input; native clients send a descriptive UA
- [ ] One token channel per surface for login, refresh and redeem; refresh cookies only when the
      origin is pinned and the API is same-site
- [ ] One session per surface; handoff is a hashed, ~60 s, single-use code, never a token in a URL
- [ ] No route relies on CORS for protection; no-Origin requests are allowed deliberately
- [ ] Limiters key on identity, token or code, with IP as a separate ceiling; a test proves each 429
- [ ] Backend first; new request fields optional; changes additive; unknown version means legacy
- [ ] Association files return 200 `application/json` with no redirect, checked with curl
- [ ] Socket events share the REST schema and caps; socket tokens travel in `auth` or a header,
      never the query string
- [ ] In-app deletion and Play's web page match their copy; store sales decided with `payments.md`
