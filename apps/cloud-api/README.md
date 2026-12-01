# MobPilot Cloud API

The server side of MobPilot SaaS (phase S1). This first slice covers accounts and organizations:
sign-up, email verification, sign-in, sessions, password reset and creating an organization with a
14-day trial. Design: [docs/SaaS](../../docs/SaaS/README.md), mainly
[workflow 01](../../docs/SaaS/workflows/01-signup-organization-trial.md) and
[the data model](../../docs/SaaS/03-data-model-and-permissions.md).

## Run it locally

Needs Node.js 24 and Docker Desktop (running).

```bash
# 1. Database and test mailbox (from the repo root)
docker compose up -d

# 2. Config: copy the example and set a long random JWT_SECRET
cp apps/cloud-api/.env.example apps/cloud-api/.env
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

# 3. Create the tables
npm -w @mobpilot/cloud-api run migrate

# 4. Start the API on http://127.0.0.1:8787
npm -w @mobpilot/cloud-api run dev

# 5. Serve the website pages on http://localhost:5500
cd apps/website && python -m http.server 5500
```

Open http://localhost:5500/signup.html. Emails (verification, password reset) land in Mailpit at
http://localhost:8025. Use `localhost` (not `127.0.0.1`) for the website, so the browser treats the
pages and the API as the same site and sends the sign-in cookie.

## Tests

```bash
docker compose up -d
npm -w @mobpilot/cloud-api test
```

The tests run against a real Postgres database (`mobpilot_cloud_test`), which they reset on every
run. They check response shapes against the schemas in `src/contracts.ts`, every error path,
account enumeration, sign-in throttling, pre-registration hijack, spoofed `X-Forwarded-For`,
refresh-token rotation and reuse detection, server-side sign-out,
password reset, organization rules (BR-06 to BR-13) and cross-organization isolation, including
row-level security on its own. The root `npm test` skips these suites because they share one
database; run them with the command above.

## Routes

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/cloud/v1/health` | none | Health check (includes a database ping) |
| POST | `/cloud/v1/public/signup` | none | Create an account and send the verification email. Same response for existing emails |
| POST | `/cloud/v1/public/verify-email` | link token | Verify the email (single use, 24 h) |
| POST | `/cloud/v1/public/verify-email/resend` | none | New verification link (60 s cooldown). Same response for every email |
| POST | `/cloud/v1/public/password-reset` | none | Send a reset link (60 min). Same response for every email |
| POST | `/cloud/v1/public/password-reset/confirm` | link token | Set a new password; signs out every session |
| POST | `/cloud/v1/auth/login` | none | Email and password sign-in (interim, see below) |
| POST | `/cloud/v1/auth/token` | refresh cookie or desktop body + `X-MobPilot-Client` | Rotate the refresh token, get a new access token |
| POST | `/cloud/v1/auth/logout` | refresh cookie + `X-MobPilot-Client` | End this session |
| POST | `/cloud/v1/auth/logout-all` | bearer | Sign out of all devices |
| GET | `/cloud/v1/me` | bearer | Profile |
| GET | `/cloud/v1/me/organizations` | bearer | Organizations the user belongs to |
| POST | `/cloud/v1/orgs` | bearer, verified email | Create an organization; the first one starts the 14-day trial |
| GET | `/cloud/v1/orgs/{orgId}` | bearer, member | Organization details. Non-members get the same 404 as a missing id |

Errors always have the shape `{ "error": { "code", "message", "requestId", "details?" } }`.

## How sign-in works today

- **Passwords:** scrypt (N = 2^17, r = 8, p = 1), stored in `local_credentials`. This is an interim
  local identity provider behind the `IdentityProvider` interface
  (`src/modules/auth/identity.ts`). Decision D3 (managed provider) is still open; when it is made,
  an adapter replaces this class and `/auth/login` gives way to the browser PKCE flow in
  workflows 01 and 03.
- **Access token:** HS256 JWT, 15 minutes, kept only in page memory. The session behind it is
  checked on every request, so sign-out and password reset take effect immediately.
- **Refresh token:** 256-bit random value, stored only as a SHA-256 hash, rotated on every use,
  30 days sliding and 90 days maximum. Browsers get it as an `httpOnly`, `SameSite=Lax` cookie
  scoped to `/cloud/v1/auth`. Reusing an old one revokes the whole session family.
- **Sign-in throttling:** 10 failed sign-ins for one account from one IP in 15 minutes pause sign-in
  from that IP for 15 minutes; 50 failures across all IPs pause the account. A paused sign-in gets
  the same 401 as a wrong password (no account enumeration), and a password reset ends the pause.
  Throttling per IP means a stranger cannot lock the real user out from another network.
- **Existing emails:** signing up with a verified email sends an "account exists" notice (once per
  15 minutes). Signing up with an unverified one sends a set-password link instead of a verification
  link, which removes any earlier password and session, so nobody can claim an email before its owner.
- **Timing:** every public route does the same hashing work and sends email in the background, so
  response time does not show whether an account exists.
- **Email links:** the token is in the URL fragment (`#token=`), never sent to a server or in a
  `Referer` header, and the page removes it from the address bar.

## Tenancy and row-level security

Organizations and memberships have row-level security. The API connects as `mobpilot_app`, which
is not the table owner, so the policies always apply. Access is granted by an active membership
(`app_is_member`); the organization id from the URL is never enough on its own. Migrations run as
the owner role through `MIGRATION_DATABASE_URL`.

## Before production

- Set `COOKIE_SECURE=true`, a real `SMTP_URL` and a strong `JWT_SECRET` (start-up refuses otherwise).
- Host the website pages and the API on the same site (for example `app.<domain>` and
  `api.<domain>`), otherwise browsers treat the refresh cookie as third-party and may block it.
- Update the pages' `mobpilot-api` meta tag and CSP `connect-src` to the production API URL.
- Set `TRUST_PROXY_HOPS` to the number of proxies in front of the API (1 behind a load balancer).
  Never trust `X-Forwarded-For` blindly: its first entry is chosen by the client.
- Rate limits use in-memory counters; with more than one API instance, move them to a shared store.
- Terms of service and privacy policy pages linked from sign-up do not exist yet (S3 legal task).
