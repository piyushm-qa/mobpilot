# MobPilot SaaS: Security and Compliance

| | |
|---|---|
| Version | 0.1 (draft) |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Owner | Tech lead (security), with the product and QA lead |
| Related | [Scope of work](01-scope-of-work.md), [Target architecture](02-target-architecture.md), [Data model and permissions](03-data-model-and-permissions.md), [Delivery plan](04-delivery-plan.md), [QA and test plan](06-qa-and-test-plan.md), [Workflows](workflows/), [SECURITY_ARCHITECTURE](../SECURITY_ARCHITECTURE.md), [SaaS plan](../SAAS.md) |

## Contents

1. [Purpose and scope](#1-purpose-and-scope)
2. [What changes from today](#2-what-changes-from-today)
3. [Assets and data classification](#3-assets-and-data-classification)
4. [Actors and threats](#4-actors-and-threats)
5. [Trust boundaries](#5-trust-boundaries)
6. [Top risks](#6-top-risks)
7. [Tenant isolation](#7-tenant-isolation)
8. [Authentication and sessions](#8-authentication-and-sessions)
9. [Authorization](#9-authorization)
10. [Secrets management](#10-secrets-management)
11. [Encryption](#11-encryption)
12. [Files, input handling and outbound requests](#12-files-input-handling-and-outbound-requests)
13. [Logging, monitoring and audit](#13-logging-monitoring-and-audit)
14. [AI-specific risks](#14-ai-specific-risks)
15. [Payments](#15-payments)
16. [Super Admin and insider controls](#16-super-admin-and-insider-controls)
17. [Supply chain and releases](#17-supply-chain-and-releases)
18. [Data protection and compliance](#18-data-protection-and-compliance)
19. [Backups and disaster recovery](#19-backups-and-disaster-recovery)
20. [Vulnerability management and external assessment](#20-vulnerability-management-and-external-assessment)
21. [Security requirements](#21-security-requirements)
22. [Changes needed in SECURITY_ARCHITECTURE.md](#22-changes-needed-in-security_architecturemd)
23. [Observations from the current code](#23-observations-from-the-current-code)
24. [Open decisions](#24-open-decisions)

---

## 1. Purpose and scope

This document is the security and compliance plan for MobPilot SaaS. It covers the cloud API, database, object storage, web portal, AI gateway, Super Admin console, background workers, the desktop app's cloud features and the public website's sign-up path.

It extends [SECURITY_ARCHITECTURE](../SECURITY_ARCHITECTURE.md), which stays the reference for the desktop app's local controls (local API token, agent tool policy, prompt-injection handling, approvals, redaction, `safeFetch`). Section 22 lists what in that document has to change.

Target level: **OWASP ASVS 5.0 level 2** for the cloud API, portal, Super Admin console and AI gateway, and the **OWASP API Security Top 10 (2023)** for every cloud route. [02-target-architecture.md section 6](02-target-architecture.md#6-non-functional-targets-proposed-confirm-in-s1) names ASVS L2 for the API and portal only. This document extends it to the gateway and the console because both hold high-value secrets.

Legal statements here are planning input, not legal advice. Every item marked "confirm with legal" needs review before S3 exit.

## 2. What changes from today

| Area | Today (single-user desktop) | SaaS |
|---|---|---|
| Users | One anonymous local user | Many users, many organizations, six roles |
| Trust in the desktop | The desktop is the whole system | The desktop is an **untrusted client** of the cloud. The cloud re-checks everything it receives |
| Data location | Only on the user's machine | On the machine and in AWS Mumbai, shared with teammates and clients |
| AI | User's own Claude login, user pays | Company Claude API key behind our gateway. We pay, so abuse costs us money |
| Secrets | `safeStorage` per machine | Cloud tokens in `safeStorage`; organization secrets in AWS Secrets Manager; company AI key only in the gateway |
| Legal role | None. We ship software | We process customer data: processor for project data, fiduciary/controller for account and billing data |
| Attackers | Prompt injection, other local processes | Add: other tenants, the internet, share-link holders, staff, payment webhook forgers |

## 3. Assets and data classification

| Class | Meaning | Assets |
|---|---|---|
| **Restricted** | Leak causes direct financial loss or full compromise | Company Claude API key; JWT and licence signing keys; database master credentials; payment provider secret keys and webhook secrets; code-signing key; KMS keys; Super Admin credentials |
| **Confidential (customer)** | Customer's data. Leak across organizations is the top business risk | Uploaded SOW/PRD documents; requirements; test cases; scripts; run results; screenshots, videos, traces, HAR and logcat (may contain the customer's end-user personal data); bugs; reports; build audit results; APKs; integration secrets (Jira, ClickUp, webhook secrets); test-account credentials |
| **Confidential (MobPilot)** | Our records about customers | User accounts (name, email, IP, sessions); memberships; invoices and billing contacts; GST numbers; usage events; audit log; support grants |
| **Internal** | Low harm if leaked, still not public | Plan catalogue drafts, internal dashboards, error metrics |
| **Public** | Meant to be public | Website, pricing, docs, installers, SBOM, sub-processor list |

**Integrity assets** matter as much as secrecy: test results and reports (QA sign-off relies on them, same as SECURITY_ARCHITECTURE section 1), usage and billing records (we invoice from them), and the audit log.

## 4. Actors and threats

| # | Actor | What they can do | What they want | Main threats | Key controls (section) |
|---|---|---|---|---|---|
| A1 | **Malicious tenant** (a real paying or trial organization) | Valid account, valid tokens, full API access for their own organization | Read or change another organization's data; get more than they paid for | BOLA/IDOR by swapping ids (API1); mass assignment of `org_id` or `role` (API3); guessing S3 keys; abusing pre-signed URLs; trial farming; draining the shared AI key | 7, 9, 12, 14.3 |
| A2 | **Compromised or modified desktop** (malware on a tester's PC, or a user who patches the app) | Holds that user's refresh token and gateway token; can send any request the user could | Act beyond the user's role; steal teammates' data; free AI | Forged sync changes; replayed uploads; offline licence tampering; clock rollback; raw use of the gateway token | 8.3, 9, 14.3; SEC-19, SEC-20 |
| A3 | **Malicious share-link holder** (a forwarded link, a former client) | One link token, no account | Reach more than the one shared report | Token reuse after expiry; walking from the report to evidence of other runs; brute-forcing tokens; leaks through `Referer` | 8.6 |
| A4 | **Removed or downgraded member** | Old tokens, local copy of data | Keep access | Using a cached token or offline licence; syncing changes after removal | 8.4, 9 |
| A5 | **Insider / staff** (support, DevOps, developer) | Super Admin console, AWS access, CI | Read customer data out of curiosity or for money; tamper with billing | Reading project data without a grant; direct database access; changing audit rows | 16, 13.3 |
| A6 | **Prompt-injected agent** | Runs on the customer machine with MCP tools, a gateway token, and `Read` access | Whatever the injected text says: fake results, exfiltrate data, spend AI budget | Tool misuse; data sent to attacker hosts via the browser; reading tokens from disk; flooding bugs or Jira tickets | 14.1 |
| A7 | **External attacker** (internet) | No account, or a cheap trial account | Account takeover, data theft, service abuse | Credential stuffing; password reset abuse; sign-up spam; SSRF through integrations; DoS; forged payment webhooks | 8, 12.3, 15 |
| A8 | **Supply-chain attacker** | A compromised npm package, CI action or build machine | Ship code to every customer | Malicious dependency; tampered installer or update; leaked signing key | 17 |
| A9 | **Sub-processor incident** (AWS, identity provider, payment providers, email service, Anthropic) | Their own systems | Not hostile, but can leak or lose data | Breach at a sub-processor; data retained by the AI provider | 18.9 |

Out of scope, same as today: a fully compromised OS account of a customer user (it gets that user's data and rights, and nothing more, because the cloud treats the desktop as untrusted), and a malicious Claude CLI binary that we did not ship. Nation-state attacks on AWS are out of scope.

## 5. Trust boundaries

```mermaid
flowchart LR
  subgraph TB1 [Customer machine - untrusted by the cloud]
    AG[Agent CLI + MCP]
    LAPI[Local API 127.0.0.1]
    SYNC[Sync client]
  end
  PORTAL[Portal in browser]
  SHARE[Share-link viewer]
  subgraph CLOUD [MobPilot Cloud]
    EDGE[WAF / LB]
    API[Cloud API]
    ADMINAPI[Admin API]
    GW[AI gateway]
    WK[Workers]
    PG[(Postgres<br/>schema per org)]
    S3[(S3)]
  end
  ANT[Anthropic API]
  PAY[Razorpay / Stripe]
  EXT[Jira / ClickUp / customer webhooks]
  STAFF[Super Admin console]

  AG -- B2 local token --> LAPI
  SYNC -- B1 user tokens --> EDGE
  AG -- B3 gateway token --> GW
  PORTAL -- B4 session --> EDGE
  SHARE -- B5 link token --> EDGE
  PAY -- B6 signed webhooks --> EDGE
  STAFF -- B7 staff MFA + IP list --> ADMINAPI
  GW -- B8 company key --> ANT
  WK -- B9 egress filter --> EXT
  EDGE --> API
  API --> PG
  API --> S3
  GW --> PG
```

| Id | Boundary | Who is on the low-trust side | What crosses | Controls |
|---|---|---|---|---|
| B1 | Desktop ↔ cloud API | Desktop (A2, A4) | Sync batches, evidence uploads, licence checks | Short-lived access tokens; server re-checks every change with `can()`; server assigns `revision` and timestamps; idempotent ids; SHA-256 verified after upload |
| B2 | Agent ↔ local API (existing) | Agent (A6) | MCP tool calls | Per-session agent tokens, tool policy, approvals (SECURITY_ARCHITECTURE 3.1 to 3.8). New rule: no cloud token ever crosses this boundary |
| B3 | Agent CLI ↔ AI gateway | Agent and desktop (A2, A6) | Model requests and streamed responses | Gateway token scoped to one agent session; request shape limits; allowance check; rate limits (14.3) |
| B4 | Portal ↔ cloud API | Browser (A1, A7) | User actions | Session cookie rules, CSRF defence, CSP, same permission checks as desktop |
| B5 | Share-link viewer ↔ cloud API | Anyone holding a link (A3) | Read of one report or dashboard | Hashed random token, expiry, revocation, scope to one target, rate limit (8.6) |
| B6 | Payment provider ↔ webhook endpoint | Internet (A7) | Subscription and payment events | Signature check on the raw body, idempotency, state re-fetched from the provider (15) |
| B7 | Super Admin console ↔ admin API | Staff (A5) and anyone who steals a staff login | Platform management | Separate domain and token audience, phishing-resistant MFA, IP allow-list, reasons recorded, support grants (16) |
| B8 | AI gateway ↔ Anthropic | Leaves our control | Prompts that contain customer content | Company key only in the gateway; redaction before sending; contract terms (14.2, 18.9) |
| B9 | Cloud workers ↔ external systems | Tenant-supplied URLs (A1) | Jira/ClickUp calls, outbound webhooks, emails | Egress filter that blocks private and metadata addresses (12.3) |
| B10 | Cloud API ↔ Postgres and S3 | A bug in our own code | Every query and file access | One schema per organization, DML-only API role, org-scoped keys, pre-signed URLs issued after a check (7) |

## 6. Top risks

Score = impact (1 to 5) x likelihood (1 to 5). Ranked by score.

| # | Risk | Impact | Likelihood | Score | Main controls |
|---|---|---|---|---|---|
| R1 | One organization reads or changes another's data (BOLA/IDOR, missing RLS, wrong S3 key, cache or queue job without org context) | 5 | 4 | 20 | Section 7; SEC-01 to SEC-07 |
| R2 | Company AI key leaked or gateway abused, causing large AI bills | 4 | 4 | 16 | 14.3; SEC-22 to SEC-26 |
| R3 | Prompt injection drives the agent to misuse tools or leak data | 4 | 4 | 16 | 14.1; SEC-27, SEC-28 |
| R4 | Account takeover (stuffing, reset flaw, token theft) | 5 | 3 | 15 | Section 8 |
| R5 | Forged or replayed payment webhook grants a paid plan, or a real payment is lost | 4 | 3 | 12 | Section 15 |
| R6 | Insider reads customer data without a grant | 5 | 2 | 10 | Section 16 |
| R7 | SSRF from cloud workers into the AWS network | 5 | 2 | 10 | 12.3 |
| R8 | Tampered installer or update | 5 | 2 | 10 | Section 17 |
| R9 | Data loss with no working restore | 5 | 2 | 10 | Section 19 |
| R10 | Breach not reported in time, or personal data kept too long | 4 | 2 | 8 | Section 18 |

## 7. Tenant isolation

This is risk R1. The rule from [02-target-architecture.md principle 6](02-target-architecture.md#1-principles) is: no query and no file path works without an organization id. Isolation is enforced in four independent layers, so a bug in one is caught by another.

### 7.1 Layer 1: identity and context

- The API resolves `user_id`, `org_id` and role from the access token, then **checks the membership row** for that user and organization (see 8.4). The organization id in a URL or body is never trusted on its own. If it differs from the token's organization, the request fails.
- A request context object carries `{ userId, orgId, role, projectIds }`. Repository functions take this object as a required argument, so a query without it does not compile.

### 7.2 Layer 2: application checks

- Every route declares its permission (`can(actor, action, resource)`) when it is registered. Route registration fails at start-up if a route has no declared permission or is not on the explicit public list.
- Every query filters by `org_id`, and project routes also check project membership ([03 section 6](03-data-model-and-permissions.md#6-how-permissions-are-enforced)).
- A resource from another organization returns **404, not 403**, so ids cannot be used to test which resources exist.
- Text ids (`prefix_<base36>_<hex>`) are not secret. Isolation never depends on ids being hard to guess.

### 7.3 Layer 3: one Postgres schema per organization

**Decision D15 (30 Nov 2026): one Postgres schema per organization.** It replaces the row-level-security design this section described before.

| Rule | Why |
|---|---|
| Each organization's tables live in its own schema `org_<organizations.id>` (a generated column, never user input; validated against `^org_[0-9]+$` and always quoted) | A query, a bug or a dropped table in one organization cannot reach another's rows |
| The API connects as a role that owns nothing: data rights only, no CREATE, DROP, ALTER or TRUNCATE, and no UPDATE or DELETE on any audit log | Even a SQL injection cannot drop a table or rewrite history |
| One service (`resolveTenant`) turns a request's organization uuid into a schema name, after checking an active membership; non-members get the same 404 as a missing organization | The only door into an organization's data, reviewed and tested once |
| Tenant models default to a schema that never exists, so a query that was not bound to an organization fails | A forgotten context fails closed, not open |
| A new organization's schema is created and migrated by a background worker connected as the schema owner, never inside an HTTP request; the API answers 202 and the client polls `provisioning_status` | DDL stays out of the request path and the API never holds owner credentials |
| Cross-organization reads (a user's list of organizations, invitation accept, share-link lookup, Super Admin) use the shared `public` registry tables only | These are the only legitimate cross-tenant paths |
| Automated tests prove the API role cannot run DDL in `public` or any organization schema and that two organizations' data stay apart | Catches a grant or code change that weakens isolation |

### 7.4 Layer 4: object storage

- Keys follow `org/<org_id>/project/<project_id>/<kind>/<sha256>.<ext>` ([02 section 3.4](02-target-architecture.md#34-file-storage)). The key is built on the server from the checked context, never taken from the client.
- The bucket blocks all public access. Only pre-signed URLs reach objects. Each URL is for one key and one method, expires in 15 minutes or less, and is issued after the same permission check as the metadata route.
- Upload URLs set a maximum size and content type (pre-signed POST policy with `content-length-range`).
- The API's IAM role can only touch the evidence bucket. Workers that serve one organization still build keys from the job's checked `org_id`.

### 7.5 Other places where tenants can mix

| Place | Rule |
|---|---|
| Caches (Redis or in-process) | Keys always start with `org_id`. No cache of list results without it |
| Queue jobs | Every job carries `org_id`; the worker sets the database context from it before any query |
| Search and export | Run inside the same RLS context. Export archives are written under the organization's prefix |
| Logs and error reports | No customer content (13.2). Support tools show metadata only |
| Report rendering | Reports read only rows inside the organization's context. A report links only to evidence of its own project |
| Desktop local database | A user in two organizations has one local database per organization (or `org_id` on every local row with the same checks). Switching organizations never shows the other organization's rows |

## 8. Authentication and sessions

ASVS 5.0 chapters V6 (Authentication), V7 (Session Management), V9 (Self-contained Tokens) and V10 (OAuth and OIDC). OWASP API2.

### 8.1 Accounts and passwords

The managed identity provider (Decision D3) handles passwords, verification, MFA and social login. We configure it to these rules and test them through our own flows.

| Control | Rule |
|---|---|
| Password length | At least 12 characters (proposed), up to at least 64. No forced composition rules. Paste allowed (WCAG 2.2 3.3.8) |
| Breached passwords | Rejected using the provider's breached-password check |
| Sign-in throttling | SOW 5.1: 10 failed sign-ins in 15 minutes lock the account for 15 minutes. Add a per-IP limit as well, so one attacker cannot lock many accounts without being slowed, and alert on mass lockouts |
| Enumeration | Sign-in, sign-up and password reset give the same message and similar timing whether or not the email exists |
| Email verification | Required before creating an organization (SOW 5.1) |
| Reset, verify and invite tokens | At least 128 bits from a CSPRNG, stored only as a hash, single use, expire (reset: 60 minutes proposed; invite: 7 days per SOW 5.2), invite bound to the invited email |
| MFA | Authenticator app for all users (SOW "should"). **Required** for Super Admin, using a phishing-resistant method (WebAuthn/passkey) where the provider supports it. Recommended prompt for Owners |
| Re-authentication | Needed within the last 10 minutes (proposed) for: change email, change password, disable MFA, transfer ownership, export or delete the organization, change payment method |

### 8.2 Tokens

| Token | Lifetime | Storage | Rules |
|---|---|---|---|
| Access token (JWT) | 15 minutes | Memory only (portal); memory in the desktop main process | Signed with an asymmetric key (ES256 or EdDSA). `alg` pinned on verify; `iss`, `aud`, `exp`, `nbf` checked. Separate audiences: `cloud-api`, `admin-api`, `gateway` |
| Refresh token | 30 days, rotating | Portal: `__Host-` cookie, `HttpOnly`, `Secure`, `SameSite=Strict`. Desktop: `safeStorage` | Stored server-side only as a hash (`sessions.refresh_token_hash`). Reuse of an old refresh token revokes the whole session family and alerts |
| Gateway token | One agent session, 60 minutes with renewal (proposed) | Desktop memory, passed to the CLI process | Audience `gateway` only. Bound to `org_id`, `project_id`, `user_id`, `session_id`. Useless against the cloud API (14.3) |
| Signed licence | Up to 7 days offline (SOW 5.3) | Desktop disk | Signed by a cloud key (Ed25519). Contains organization, user, plan, status, device id, issued and expiry time. The public key is pinned in the app |
| Share-link token | Until expiry or revoke | Only in the link | See 8.6 |
| Local API token (existing) | One launch | Desktop memory | Unchanged, but see section 22 |

Tokens, cookies and pre-signed URLs are never written to logs (SOW 5.1 acceptance criteria; 13.2).

### 8.3 Desktop sign-in and licence

- OAuth 2.0 Authorization Code with PKCE (S256) through the system browser and a loopback redirect on `127.0.0.1` with a random port ([RFC 8252](https://www.rfc-editor.org/rfc/rfc8252)). The `state` value is checked, the code is single use, and the loopback listener closes after one response.
- Refresh tokens go into `safeStorage`. When `safeStorage.isEncryptionAvailable()` is false (for example Linux without an unlocked keyring), the app keeps the session **in memory only** and asks the user to sign in at every launch. It never writes a token in plain text (open decision OD-3).
- `safeStorage` data is bound to the machine and OS account. It cannot be synced or copied to another machine. A copied or restored profile must fail to decrypt and fall back to a fresh sign-in, not to an error loop.
- Offline: the app checks the licence signature and expiry. It stores the latest time it has seen and treats a clock that moved backwards by more than 24 hours (proposed) as expired, so rolling back the clock does not extend the licence.
- Cloud tokens never enter the agent's environment, the temporary `mcp.json`, the agent workspace or the local API's responses.

### 8.4 Membership changes and revocation

- [SOW 5.2](01-scope-of-work.md#52-organizations-and-teams) says a removed member loses web access **at once**. A 15-minute JWT alone cannot do that. The API therefore checks the current membership row on each request (a cache of up to 60 seconds is acceptable only if it is cleared when the membership changes).
- Removal, role change, organization suspension and "sign out of all devices" revoke refresh tokens and gateway tokens at once.
- Desktop: a removed member who is online loses access at the next token refresh (within 15 minutes). A removed member who stays **offline** keeps the local copy and can keep working until the offline licence expires (up to 7 days). Their changes are rejected when they sync. This gap is accepted only if the product owner agrees (open decision OD-2 covers local data wipe).

### 8.5 Web portal session

- Access token in memory, refresh token in the cookie described in 8.2. No tokens in `localStorage` or `sessionStorage`.
- CSRF: the refresh and sign-out endpoints accept only `POST` with a matching `Origin` header, on top of `SameSite=Strict`.
- Idle timeout 8 hours and absolute timeout 30 days (proposed), aligned with the refresh token.
- Security headers on the portal, admin console and website: strict CSP (no `unsafe-inline` scripts, `frame-ancestors 'none'`), HSTS with `includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy` that denies unused features.

### 8.6 Share links

| Rule | Detail |
|---|---|
| Token | At least 128 bits random, stored as a hash (`share_links.token_hash`) |
| Expiry | Required. Default 7 days, maximum 90 days (proposed, OD-7) |
| Scope | One target (report or dashboard) in one project. Read only. Evidence download only for evidence that the shared target references |
| Revoke | Immediate. Revoked or expired links return the same "link not available" page |
| Leak through `Referer` | Share pages use `Referrer-Policy: no-referrer` and load no third-party resources |
| Brute force | Rate limit per IP on share-link lookups; alert on many misses |
| Indexing | `X-Robots-Tag: noindex` |
| Audit | Create, revoke and each view (count plus first and last view time) |

## 9. Authorization

ASVS V8 (Authorization). OWASP API1, API3, API5.

- The permission matrix in [03 section 5](03-data-model-and-permissions.md#5-permission-matrix) is the source of truth. One `can()` function in `packages/shared` is used by the cloud API and the local API.
- **Function level (API5):** admin routes live on the admin API with their own token audience. Billing routes check Owner or Admin. Viewer / Client tokens reach only shared-item routes.
- **Property level (API3):** request schemas are strict (`zod` `.strict()`), so unknown fields are rejected. The server sets `org_id`, `created_by`, `updated_by`, `revision`, `role` and plan fields itself. Response schemas list the fields that may leave the server; secret fields (for example integration tokens) are write-only and shown only as "set" with the last 4 characters.
- **Sync:** the desktop caches the user's role for offline work. Every change is checked again on the server when it syncs. A rejected change is returned with a reason and shown to the user (03 section 6.5). The server never trusts the client's `org_id`, `revision` or clock for ordering.
- **Agent actions** are stored as `agent:<session_id>` plus the user who started the session (03 section 3). The agent never has more rights than that user.
- **Denials** on admin, billing and cross-organization routes are logged and alert on repeats (03 section 6.6).

## 10. Secrets management

| Secret | Where it lives | Who can read it | Rotation |
|---|---|---|---|
| Company Claude API key | AWS Secrets Manager, read only by the gateway's task role | Gateway process only. Never in the desktop, portal, CI logs or developer machines | Every 90 days and at once on suspected leak. Keep a second key ready so rotation has no downtime |
| JWT signing keys, licence signing key | AWS KMS (asymmetric keys, sign operation only) or Secrets Manager | API and licence service | Yearly; publish new public key before switching (key id in the header) |
| Database credentials | Secrets Manager with automatic rotation, or IAM database authentication | API and workers | Automatic, 30 days |
| Payment secret keys and webhook secrets | Secrets Manager | Billing module only | On staff change and yearly |
| Organization integration secrets (Jira, ClickUp tokens, outbound webhook secrets) | Secrets Manager (one secret per connection) or envelope-encrypted with KMS in Postgres. Only `secret_ref` in `integration_connections` | Worker that runs the integration, inside the organization's context | Customer-controlled; we show last-used date |
| Desktop cloud refresh token | `safeStorage` on the user's machine | That OS user | Rotates on every refresh |
| Test-account credentials and test secrets | Today: local `safeStorage` (SECURITY_ARCHITECTURE 3.7). SaaS: open decision OD-1 | Runner process at execution time | Customer-controlled |
| Code-signing key | Hardware-backed signing service (cloud HSM or an EV token) | Release pipeline only, after approval | Per certificate |
| CI cloud access | Short-lived OIDC federation to AWS; no long-lived access keys | CI jobs per environment | Not applicable |

Rules:
- `safeStorage` is machine-bound, so a secret saved on one machine never appears on a teammate's machine. Organization-level secrets that the whole team needs must live in the cloud, and the desktop gets only what a run needs, when it needs it.
- No secret in source, `.env` files in the repository, container images or Terraform state in plain text. Secret scanning runs on every commit (SEC-42).
- Each environment (dev, staging, production) has its own secrets. Staging uses provider test keys and a separate Claude API key with a low spend limit.

## 11. Encryption

| Where | Control |
|---|---|
| In transit, public | TLS 1.2 or higher (1.3 preferred) at CloudFront and the load balancer; modern cipher suites only; HSTS. Plain HTTP only redirects |
| In transit, internal | TLS between the load balancer and services, and to RDS (`rds.force_ssl = 1`). The gateway calls Anthropic over HTTPS |
| At rest, cloud | RDS storage and snapshots encrypted with KMS; S3 with SSE-KMS and bucket keys; SQS and Secrets Manager with KMS; KMS key rotation on |
| At rest, desktop | Tokens in `safeStorage`. The local SQLite database and evidence files are protected only by the OS account today. Encrypting the local database is open decision OD-2 |
| Per-organization keys | Not in the MVP. A separate KMS key per organization is an Enterprise option (OD-9) |

## 12. Files, input handling and outbound requests

### 12.1 Uploads to S3

Files go straight from the desktop to S3 with pre-signed URLs, so the API cannot check bytes while they stream (unlike SECURITY_ARCHITECTURE 3.6). Instead:

1. The pre-signed POST limits size and content type.
2. After upload, a worker checks the SHA-256 against the key, checks magic bytes against the declared type, and checks the size. A mismatch moves the object to a quarantine prefix and marks the evidence row as rejected.
3. DOCX and archive bomb checks run in the worker with the same limits as today (entry count, total uncompressed size, 30 seconds).
4. Downloads use `Content-Disposition: attachment`, the detected MIME type and `nosniff`. HTML, HAR and trace files are never rendered inline from our domains.
5. Evidence and documents are served from a separate download domain with no cookies.

### 12.2 Input validation

- Every route has `zod` schemas for params, query, body and response, shared with the desktop (Decision D1). OpenAPI is generated from them.
- Page size limits on every list (for example at most 200 items), body size limits per route, and string length limits in schemas (OWASP API4).
- Rich text in bugs, comments and requirements is stored as text or Markdown and rendered with an allow-list sanitizer in the portal. Customer content is never inserted as raw HTML.

### 12.3 Outbound requests from the cloud (SSRF, OWASP API7)

Today the desktop's `safeFetch` allows private network targets because on-premise Jira and CI are common (SECURITY_ARCHITECTURE 3.11). In the cloud this rule is dangerous: a tenant could point a Jira URL or webhook at our VPC, RDS or the instance metadata service.

Cloud rules:
- Workers send outbound requests only through one egress client: `https` only; private, loopback, link-local, carrier-grade NAT, IPv6 unique-local and VPC ranges denied **after DNS resolution** and on every connection; no redirects; 15-second timeout; response size limit.
- IMDSv2 required on any EC2 host; ECS task metadata not reachable from the egress client.
- Workers run in a subnet whose egress goes through a NAT with a deny list (or an egress proxy).
- An organization with on-premise Jira files bugs from the desktop app, which keeps today's rules. The portal shows this choice clearly.

## 13. Logging, monitoring and audit

ASVS V16 (Security Logging and Error Handling).

### 13.1 Audit log

- `audit_log` ([03 section 2.3](03-data-model-and-permissions.md#23-platform)): insert-only and hash-chained per organization (`hash = sha256(prev_hash || row)`), written in the same transaction as the change.
- The API's database role has `INSERT` and `SELECT` on `audit_log` only. No `UPDATE` or `DELETE` grants.
- A hash chain inside the same database does not stop someone with database admin rights from rewriting the whole chain. Therefore a daily job writes each organization's latest hash to a separate S3 bucket with Object Lock (compliance mode). A verify job recomputes the chain each day and alerts on any break.
- Events: sign-in success and failure, MFA changes, sessions revoked, membership and role changes, invitations, project access, share links (create, revoke, views), exports, deletions, integration changes, plan and billing changes, support grants and every read under a grant, every Super Admin action with its reason, policy denials, results recorded, approvals.
- Owners and Admins can view and export their organization's audit log (03 section 5.1).

### 13.2 Application logs

- Structured JSON with a request id on every line (same as SECURITY_ARCHITECTURE 3.10), shipped to CloudWatch Logs.
- **Never logged:** access, refresh, gateway, invite, reset and share-link tokens; cookies; `Authorization` headers; pre-signed URL query strings (`X-Amz-Signature` and related); request and response bodies of sync, upload and gateway routes; **prompt and completion contents**; passwords; integration secrets.
- Redaction is enforced by the logger's `redact` paths plus a test that seeds canary secrets through every route and fails if any appears in captured logs (SEC-38).
- 5xx responses return `{ error, requestId }` only.

### 13.3 Monitoring and alerts

| Signal | Alert when |
|---|---|
| Cross-organization denials (404s from isolation checks, RLS zero-row on direct id fetch) | More than 20 per user per hour |
| Failed sign-ins | Spike per IP, or many accounts locked |
| Refresh token reuse | Any |
| Super Admin actions and support grants | Every action is sent to a staff channel |
| Gateway spend | An organization uses more than 3 times its 7-day daily average, or the company-wide daily spend passes a threshold |
| Webhook signature failures | More than 10 per hour |
| Audit chain verify | Any break |
| Egress denials | Any request to a metadata or private address |

Log retention: application and security logs at least 180 days, which matches the CERT-In directions of April 2022 for log retention in India (confirm with legal). Audit log retention is in 18.6.

## 14. AI-specific risks

Mapped to the OWASP Top 10 for LLM Applications (2025): LLM01 Prompt Injection, LLM02 Sensitive Information Disclosure, LLM06 Excessive Agency, LLM10 Unbounded Consumption.

### 14.1 Prompt injection from app content (LLM01, LLM06)

The agent reads untrusted content all day: PRDs, app screens, web pages, logcat, API responses. SECURITY_ARCHITECTURE 3.5 already treats this content as data and enforces policy on the server. SaaS adds new impacts:

| New impact | Control |
|---|---|
| The agent now sees content synced from teammates (bugs, test cases, requirements written by others or by other agent sessions). One poisoned item can affect many sessions | Treat synced content as untrusted and wrap it in the same `<untrusted>` provenance tags |
| MCP tools that write to the cloud (report bug, save test cases) can flood the organization or its Jira/ClickUp | Per-session rate limits on write tools (for example 50 bugs per hour, proposed); filing to Jira/ClickUp keeps its approval rules |
| The agent could read the gateway token or local API token from disk or the process environment (for example the temporary `mcp.json` today, see section 23) | Cloud tokens never in the CLI env or files. The gateway token is in the CLI env by design, so it is scoped to one session and to the gateway only (14.3). Remove the launch token from `mcp.json` (Roadmap 1.5) |
| Exfiltration through the browser (the agent navigates to an attacker URL with data in the query) | Existing `web_goto` rules stay. Add a per-project option "only allow hosts of this project's environments" for customers who want it, and log every navigation host |
| Results faked by injected text | Unchanged: no API the agent can reach sets a PASS (SECURITY_ARCHITECTURE principle 1). Portal reports are built only from stored results (SOW 5.5) |

Verification: an injection regression suite with seeded hostile documents and app screens (SEC-27), run against the staging gateway.

### 14.2 Data sent to the AI provider (LLM02)

- What leaves the customer machine for Anthropic through the gateway: the system prompt and guides, document text, UI trees, screenshots, web snapshots, log extracts, test cases and the conversation. Test secrets are sent only as `{"$secret":"name"}` placeholders, and redaction (SECURITY_ARCHITECTURE 3.7) runs before content is passed to the agent.
- The gateway itself does not store prompt or completion contents. It stores only usage metadata (`usage_events`).
- Anthropic is listed as a sub-processor (18.9). We use the company's commercial API account under Anthropic's commercial terms (SOW assumption 2). Before S3 exit, confirm in writing the provider's data retention period and that API data is not used for training, and record it in the DPA and privacy policy. Ask whether zero data retention is available for the account (OD-5).
- The Claude Code CLI may make other network calls besides model requests (for example telemetry or error reporting). The desktop must start the CLI with non-essential traffic turned off (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`) and the desktop E2E suite must confirm by network capture that the agent talks only to the gateway (SEC-28). This needs validation against the pinned CLI version.
- Customers are told plainly that project content is sent to an AI provider. Enterprise "bring your own AI account" (SOW 5.7 should) moves that relationship to the customer.

### 14.3 Gateway abuse and cost attacks (LLM10, OWASP API4, API6)

The gateway spends our money. Anyone who gets a gateway token, or a cheap trial account, may try to use it as a free general-purpose Claude proxy.

| Threat | Control |
|---|---|
| Stolen gateway token | Short lifetime; bound to one agent session; revoked when the session stops, the member is removed or the organization is suspended; one active stream per session |
| Using the gateway for non-MobPilot work | Model allow-list; `max_tokens` cap per request; request body size cap; only the API features the agent needs; per-user and per-organization rate limits; daily hard spend cap per organization on top of the monthly allowance. Checks on request shape (for example the MobPilot system prompt present) are a speed bump only, documented as such |
| Trial farming (many free organizations) | Email verification before an organization; sign-up rate limits and bot protection on the website form; small trial AI allowance; alert on many trials from one IP range or payment fingerprint |
| Runaway agent loop | Per-session token and turn limits; the allowance check runs before each forwarded request (SOW 5.7: work in progress may finish its current step) |
| Under-metering (streams cut off, retries) | Usage read from the provider's response, including streamed responses; a client disconnect still records what the provider reported; events idempotent by provider request id; daily reconciliation within 2% (SEC-25) |
| Company-wide blow-up | Spend limit set on the provider account itself, below the level that would hurt the business; alert at 50% and 80% of it |

## 15. Payments

OWASP API6 (sensitive business flows) and API10 (unsafe consumption of third-party APIs).

| Rule | Detail |
|---|---|
| No card data on our servers | Use the provider's hosted checkout or elements only (Razorpay Checkout, Stripe Checkout or Elements). This keeps MobPilot in the smallest PCI DSS scope (self-assessment SAQ A, confirm with the providers) |
| Webhook signature | Verify on the **raw** request body before parsing: Razorpay `X-Razorpay-Signature` (HMAC-SHA256 with the webhook secret); Stripe `Stripe-Signature` with a timestamp tolerance of 5 minutes. Unsigned or invalid requests get 400 and are logged |
| Idempotency | `billing_events` unique on `(provider, event_id)` ([03 section 2.2](03-data-model-and-permissions.md#22-billing-and-usage)). A duplicate returns 200 and does nothing |
| Out-of-order events | Never apply state from the event body alone. Re-fetch the subscription or payment from the provider's API and apply the latest state. Older events cannot move a subscription backwards |
| Amounts and plans | Prices come from the server's plan catalogue. The client never sends an amount. The paid amount and currency in the provider record must match the expected invoice before the plan changes |
| Redirects | The "payment success" redirect only shows a waiting page. The plan changes only after a verified webhook or a server-side fetch |
| Reconciliation | Daily job compares `subscriptions` and `invoices` with the provider records (SOW 5.6: invoices match payments) |
| Stored payloads | `billing_events.payload` may hold billing names and emails. It is kept only as long as needed (18.6) |

## 16. Super Admin and insider controls

| Control | Detail |
|---|---|
| Separation | Console on a separate domain; admin API with its own token audience; customer tokens rejected ([02 section 3.11](02-target-architecture.md#311-super-admin-console)) |
| Strong sign-in | Phishing-resistant MFA (WebAuthn/passkey) required; staff accounts in a separate identity pool or a staff-only role; IP allow-list or company VPN |
| Least privilege | Staff roles inside Super Admin (proposed): Support (read organization settings and sync health), Billing (plans, trials, invoices), Platform (health, versions). Only named staff get each role |
| Reasons | Every admin action asks for a reason and writes an audit row (SOW 5.8) |
| Customer data | Read only with an active `support_grants` row approved by the Owner or an Admin, read-only, limited scope, expires automatically (24 hours default, 72 hours maximum, proposed). The customer sees every read made under the grant in their audit log |
| No write to customer data | Super Admin cannot change project data ([03 section 5.3](03-data-model-and-permissions.md#53-super-admin)) |
| Production infrastructure | No standing human access to production Postgres or S3. Break-glass role with a second person's approval, MFA, time limit, CloudTrail and session logging, and an alert to the security channel |
| Access reviews | Quarterly review of staff roles, AWS access and CI secrets. Access removed on the day someone leaves |
| Developer machines | No production data on developer machines. Staging uses fake data (see [06 section 6](06-qa-and-test-plan.md)) |

## 17. Supply chain and releases

| Control | Detail | Phase |
|---|---|---|
| Lockfile | `package-lock.json` committed; CI installs with `npm ci` only | S1 |
| Dependency scanning | On every PR and nightly (for example `npm audit` plus OSV-Scanner). Fails on critical or high with a fix available. Automated update PRs (Renovate or Dependabot) | S1 |
| Secret scanning | On every commit and PR (for example gitleaks), plus the CI provider's push protection if available | S1 |
| SAST | On every PR (for example Semgrep or CodeQL) with rules for missing `org_id` filters and raw SQL | S1 |
| Container scanning | Images for API, gateway and workers scanned before deploy (for example Trivy). Minimal base images | S1 |
| SBOM | CycloneDX SBOM for the desktop app, cloud API, gateway and portal on every release, stored with the release | S3 |
| CI hardening | Third-party CI actions pinned by commit SHA; OIDC to AWS; production deploy needs an approved environment; protected `main` with required review | S1 |
| Windows signing | Authenticode signing of the NSIS installer, portable build and the app binary, with the key in a hardware-backed signing service. Timestamped signatures | S1 to S3 (SOW 5.11) |
| Linux packages | SHA-256 checksums and a detached signature published next to AppImage and deb | S3 |
| Auto-update | `electron-updater` from our own HTTPS origin; update manifest carries SHA-512 (checked by the updater); on Windows the updater checks the publisher signature. Channels beta and stable. Cloud-set minimum version (SOW 5.3) | S3 |
| Electron hardening | Set Electron fuses: `onlyLoadAppFromAsar`, embedded ASAR integrity validation, `nodeOptions` off, `nodeCliInspect` off. `runAsNode` stays on today because the app runs the MCP server, Appium and runners with `ELECTRON_RUN_AS_NODE` (see `apps/desktop/src/main/index.ts`). That makes the signed binary usable as a Node interpreter by local code (OD-10) | S3 |
| Claude Code CLI | Bundled or installed at a pinned version, verified by checksum before use, upgraded only after the regression and injection suites pass (SOW risk "Claude Code behaviour changes") | S3 |

## 18. Data protection and compliance

### 18.1 Roles

| Data | Examples | India DPDP Act 2023 | GDPR |
|---|---|---|---|
| **Customer project data** | Documents, test cases, scripts, results, evidence (may contain the customer's end users' personal data), bugs, reports, test accounts | Customer = **Data Fiduciary**; MobPilot = **Data Processor** | Customer = **controller**; MobPilot = **processor** (Article 28) |
| **Account and membership data** | Name, email, avatar, time zone, IP, sessions, roles | MobPilot = Data Fiduciary for running the service (the customer decides who is a member) | MobPilot is controller for account security and service operation; processor for the customer's member list (confirm with legal) |
| **Billing data** | Billing contact, GST number, invoices, payment status | MobPilot = Data Fiduciary | MobPilot = controller |
| **Website and marketing data** | Sign-up and demo forms, analytics | MobPilot = Data Fiduciary | MobPilot = controller |
| **Usage and audit data** | AI usage per user, audit log | Processor for the customer's view; fiduciary for our security and billing use | Same split |

The terms of service should tell customers to use test data, not real end-user personal data, wherever they can, and that they are responsible for having a lawful basis for any personal data they put into MobPilot (for example production screenshots).

### 18.2 Legal documents (before S4, so pilots sign them)

| Document | Must include |
|---|---|
| Terms of service | Service description, acceptable use (no attacks on systems the customer does not own or is not authorized to test; MobPilot drives the customer's own devices), suspension, liability, data export on exit, service for businesses and adults only |
| Privacy policy | What we collect, why, lawful basis or consent (DPDP notice in clear language, in English and on request in the languages listed in the Eighth Schedule of the Indian Constitution, per DPDP section 5; confirm with legal), retention, sub-processors, transfers, rights, grievance contact |
| Data processing agreement | Processing only on the customer's documented instructions; confidentiality of staff; security measures (this document, summarized); sub-processor list and 30 days' notice of changes with a right to object (proposed); help with data principal requests; breach notice (18.8); deletion or return at the end; audit rights (reports first, on-site by agreement) |
| Sub-processor list | Public page (18.9) |
| Cookie notice | Website and portal. The portal uses only strictly necessary cookies; analytics only with consent |

Acceptance of terms and DPA is recorded with the document version and time.

### 18.3 Data principal and data subject rights

- For **customer project data**, we help the customer (fiduciary/controller) answer requests: export, correction and deletion of specific records through the portal and API, and staff help on request within 10 working days (proposed).
- For **our own data**, users can view and edit their profile, download their account data, and delete their account (an Owner must first transfer or delete the organization).
- Publish a grievance contact (DPDP section 8(10) requires a way to raise grievances; confirm whether a Data Protection Officer is needed with legal) and a privacy email.

### 18.4 Children's data

MobPilot is a business tool for adults. Sign-up requires confirming the user is 18 or older. We do not knowingly process children's personal data as a fiduciary. Customers testing apps for children must use test data.

### 18.5 International transfers

- Data is stored in AWS ap-south-1 (Mumbai) (SOW assumption 4).
- Content sent to Anthropic, and data held by the identity provider, payment providers and email service, may be processed outside India. DPDP allows transfers except to countries the government restricts; check the restricted list before launch.
- For customers in the EU or UK, the DPA must include the EU Standard Contractual Clauses (and the UK addendum) for the transfer to India and onward to US sub-processors (confirm with legal).

### 18.6 Retention and deletion schedule

| Data | Kept for | Then |
|---|---|---|
| Active organization project data and evidence | While the subscription or trial is active, or until the customer deletes it | Deleted with the project or organization |
| Trial that never converts | 30 days after trial end in read-only mode, then 30 more days (proposed) | Organization deleted, with emails at 7 and 1 days before |
| Organization after cancellation or failed payment | Read-only for 60 days (proposed; SOW 5.6 says no data is deleted during the grace period) | Deleted after notice |
| Organization deletion request | 30-day soft-delete window, can be undone by the Owner | Hard delete of rows and S3 objects; deletion confirmation email |
| Backups | 35 days (19) | Deleted data disappears from backups when they expire. Restores re-apply pending deletions |
| Share links | Until expiry or revoke | Row kept 90 days for audit, token hash removed |
| Sessions | 30 days after last use | Deleted |
| Invitations | 30 days after expiry, accept or revoke | Deleted |
| Application logs | 180 days (13.3) | Deleted |
| Audit log | 1 year after the organization is deleted (proposed), with user identifiers pseudonymised at deletion; IP addresses removed after 180 days | Deleted |
| Usage events | 24 months for billing disputes and analysis; aggregated after that | Aggregated, user id removed |
| Invoices and billing records | At least 6 years for GST and tax law (confirm the exact period with finance) | Deleted |
| `billing_events` payloads | 13 months | Payload removed, row kept for idempotency |
| User account after account deletion | 30 days | Deleted; audit entries keep a pseudonymous id |
| Desktop local data | On the customer's machine; the customer controls it | Uninstall or "remove local data" option |

Audit rows survive project deletion (SECURITY_ARCHITECTURE 3.9). This is a legitimate need for security records, but it must be stated in the privacy policy and DPA.

### 18.7 Data export

- Owner only (03 section 5.1), with re-authentication.
- A background job builds a ZIP with JSON (one file per entity type, documented schema) plus evidence files and their SHA-256 list, under the organization's S3 prefix.
- The download link is a pre-signed URL (15 minutes, renewable from the portal). The archive is deleted after 7 days.
- The export is in the audit log and the Owner gets an email.

### 18.8 Breach notification process

| Step | When | Who |
|---|---|---|
| 1. Detect and log the incident | At once | On-call engineer |
| 2. Triage: is personal data or customer data affected? Severity | Within 4 hours | Incident lead (tech lead) |
| 3. Report to CERT-In if the incident is a reportable cyber incident | Within 6 hours of noticing it (CERT-In directions, April 2022; confirm with legal) | Incident lead |
| 4. Contain, preserve evidence (logs, snapshots) | Ongoing | Engineering |
| 5. Notify affected customers (we are their processor) | Without undue delay, target within 24 hours of confirming that their data is affected (proposed; the DPA states the final figure) | Product owner with legal |
| 6. For data where MobPilot is fiduciary/controller: notify the Data Protection Board of India and affected people as the DPDP Rules require, and the relevant EU authority within 72 hours where GDPR applies | DPDP Rules timelines (confirm with legal); GDPR Article 33: 72 hours | Product owner with legal |
| 7. Help customers meet their own notice duties: facts, data affected, time window, actions taken | Within the same 24 hours, then updates | Incident lead |
| 8. Post-incident review and fixes | Within 10 working days | Tech lead |

A tabletop exercise of this process runs before S4 (SEC-49).

### 18.9 Sub-processors

| Sub-processor | Purpose | Data | Location |
|---|---|---|---|
| Amazon Web Services | Hosting: compute, Postgres, S3, queues, email (if Amazon SES is chosen), logs | All cloud data | India (ap-south-1); backups may be copied to a second Indian region (19) |
| Identity provider (Decision D3: AWS Cognito, Auth0 or Clerk) | Sign-in, MFA, social login | Name, email, password hash, MFA factors, sign-in IPs | Depends on the chosen provider and region; India residency is a selection criterion |
| Razorpay | Payments in India | Billing contact, payment details (held by Razorpay) | India |
| Stripe | International payments | Billing contact, payment details (held by Stripe) | Depends on the Stripe account entity |
| Email service (Decision D7: Amazon SES or Resend) | Transactional emails | Email address, name, email content | Depends on the choice |
| Anthropic | AI model for the agent, through the gateway | Prompt content: project content the agent reads | United States (per Anthropic's terms) |
| Vercel (candidate) | Hosts the public website (Decision D9) | Website visitor IPs and request logs; sign-up form data if it passes through Vercel | Confirm whether it counts as a sub-processor for our own (fiduciary) data |

Jira and ClickUp are chosen and configured by the customer. They are the customer's own processors, not ours.

## 19. Backups and disaster recovery

Targets from [02 section 6](02-target-architecture.md#6-non-functional-targets-proposed-confirm-in-s1): RPO 15 minutes, RTO 4 hours.

| Item | Control |
|---|---|
| Postgres | RDS Multi-AZ; point-in-time recovery on (5-minute log granularity gives the 15-minute RPO); automated daily snapshots kept 35 days; encrypted snapshot copies to a second region (for example ap-south-2 Hyderabad, to keep data in India) |
| S3 | Versioning on; lifecycle removes old versions after 35 days; cross-region replication of the evidence bucket to the second region; Object Lock only on the audit-anchor bucket |
| Secrets and keys | KMS multi-region keys or a documented re-encryption path so backups in the second region can be decrypted |
| Infrastructure | Terraform or CDK for every environment, so production can be rebuilt in the second region |
| Restore test | Full restore into an isolated account before S3 exit (SOW 5.9 and section 8), then every quarter. Measure the RTO. Check row counts, evidence hashes and audit chain after restore |
| Deletion and backups | A restore re-applies deletions that happened after the backup (deletion log kept outside the restored database) |
| Desktop | Local data is the customer's copy and keeps working offline. It is not our backup |
| Runbook | Written for: database restore, region loss, leaked company AI key, leaked signing key, compromised staff account |

## 20. Vulnerability management and external assessment

### 20.1 Fix times

| Severity (CVSS or assessor rating) | Fix in production within |
|---|---|
| Critical | 7 days (mitigate within 24 hours) |
| High | 30 days |
| Medium | 90 days |
| Low | Next planned release, or accepted in writing |

A critical or high finding in a phase's scope blocks that phase's sign-off (SOW section 13).

### 20.2 Disclosure

Publish `/.well-known/security.txt` and a vulnerability disclosure page before S5, with a security email and a promise to reply within 3 working days.

### 20.3 External security assessment

| Item | Detail |
|---|---|
| When | During S3, after billing, gateway and admin console are feature complete, and **before S4** because the private beta puts real customer data in production. Retest before S5 |
| Who | An independent assessor (SOW dependency "external security assessor") |
| Scope | Cloud API (all routes), tenant isolation with two or more test organizations, web portal, share links, Super Admin console, AI gateway (abuse and cost), payment webhooks, desktop app (sign-in, token storage, update channel, local API, agent tool policy), AWS configuration review, CI and release pipeline |
| Method | Authenticated grey-box testing with source access, against staging with fake data, plus a configuration review of production |
| Exit | All critical and high findings fixed and retested (SOW S3 exit); medium findings have a dated plan |
| Output | Report kept internally; a summary letter can be shared with customers on request |

Note: [SOW 5.9](01-scope-of-work.md#59-security-data-and-compliance) says "before public launch". The S3 exit criterion already requires critical and high findings to be fixed, so the assessment has to start in S3.

## 21. Security requirements

Phase = the phase that must deliver it. A requirement stays in force for every later phase. "Standard" gives the ASVS 5.0 chapter and OWASP API Top 10 (2023) item. Test ids refer to [06-qa-and-test-plan.md](06-qa-and-test-plan.md).

| Id | Requirement | Phase | Standard | How it is verified |
|---|---|---|---|---|
| SEC-01 | Every organization-owned table has `org_id NOT NULL` with RLS enabled and forced; the API role is not the owner and has no `BYPASSRLS` | S1 | V8; API1 | CI schema check on `pg_class` / `pg_policies` fails the build on any gap |
| SEC-02 | Organization context set per transaction with `set_config(..., true)`; policies fail closed when it is missing | S1 | V8; API1 | Integration test with a shared connection pool and interleaved tenants; query without context returns 0 rows |
| SEC-03 | Every route declares a permission and filters by `org_id`; start-up fails for a route with no declared permission | S1 | V8; API1, API5 | Unit test of the route registry; isolation suite |
| SEC-04 | Automated cross-tenant test for every API route and method, kept at 100% of routes | S1 | V8; API1 | Route inventory compared with the isolation manifest in CI; missing route fails the build |
| SEC-05 | S3 keys built on the server under the organization prefix; pre-signed URLs only after a permission check, one key and method, at most 15 minutes, with size and type limits; public access blocked | S2 | V5, V8; API1 | Isolation tests on file routes; AWS configuration scan |
| SEC-06 | Resources of another organization return 404 | S1 | V8; API1 | Isolation suite asserts 404 and identical body |
| SEC-07 | Strict request schemas; server-set `org_id`, `created_by`, `revision`, `role`; response field allow-list; secret fields write-only | S1 | V2, V4; API3 | API tests sending extra and forbidden fields; response schema tests |
| SEC-08 | Desktop sign-in with authorization code + PKCE (S256), loopback redirect, `state` check, single-use code | S1 | V10 | Desktop E2E plus negative tests (wrong state, replayed code) |
| SEC-09 | Access JWT 15 minutes, asymmetric, `alg` pinned, `iss`/`aud`/`exp` checked; refresh rotation with reuse detection | S1 | V7, V9; API2 | API tests: expired, wrong audience, `alg: none`, reused refresh token revokes family |
| SEC-10 | Membership checked on every request so removal is effective at once on the web | S1 | V8; API5 | Test: remove member, next request fails |
| SEC-11 | Sign out and sign out of all devices revoke refresh and gateway tokens; the desktop clears stored tokens | S1 | V7 | API and desktop E2E tests |
| SEC-12 | Password and throttling rules in 8.1; no account enumeration | S1 | V6; API2 | Auth test suite; timing check on reset and sign-up |
| SEC-13 | MFA available to all users; phishing-resistant MFA required for Super Admin | S1 (users), S3 (staff) | V6 | Auth tests; console access test without MFA fails |
| SEC-14 | Reset, verification and invite tokens: 128-bit, hashed, single use, expire, invite bound to email | S1 | V6 | Tests for reuse, expiry, other email |
| SEC-15 | Portal: tokens never in web storage; refresh cookie `__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict`; Origin check on cookie routes | S2 | V3, V7 | Playwright checks storage and cookie flags; CSRF test |
| SEC-16 | Security headers (CSP, HSTS, nosniff, Referrer-Policy, frame-ancestors) on portal, console and website | S2 | V3 | Header test in CI; DAST baseline |
| SEC-17 | Share links per 8.6 | S2 | V7, V8; API1 | Tests for expiry, revoke, scope escape, rate limit, `no-referrer` |
| SEC-18 | Desktop refresh token in `safeStorage`; memory only when encryption is unavailable; never plain text | S1 | V14 | Desktop tests with encryption forced off; disk scan for token canary |
| SEC-19 | Signed offline licence (Ed25519, pinned key, at most 7 days, clock rollback detection) | S1 | V9 | Tests: tampered licence, expired licence, clock moved back |
| SEC-20 | Sync: server re-checks every change; rejected changes returned with a reason; server assigns revision and time | S2 | V8; API1, API3 | Sync tests with role revoked offline; forged `org_id` and `revision` in a batch |
| SEC-21 | Local API: Roadmap 1.5 items done (per-session agent tokens, signed URLs instead of `?token=`, launch token not in `mcp.json`); no cloud token reachable from the local API or the agent | S0 to S1 | V7 | Existing SECURITY_ARCHITECTURE section 4 tests plus a scan of the agent workspace, temp files and CLI env for cloud tokens |
| SEC-22 | Company Claude API key only in Secrets Manager, readable only by the gateway role | S3 | V13, V14 | IAM policy review; secret scan of repository, images, desktop build and CI logs |
| SEC-23 | Gateway tokens per agent session, audience `gateway`, bound to organization, project, user and session, revoked on stop, removal or suspension | S3 | V9; API2 | Gateway tests: token used on cloud API fails; revoked token fails within 60 s |
| SEC-24 | Gateway request policy: model allow-list, `max_tokens` cap, size cap, rate and concurrency limits, allowance check, daily hard cap per organization, provider-side spend limit | S3 | V2; API4, API6 | Gateway abuse tests; load test hitting limits |
| SEC-25 | Metering from provider responses incl. streams and aborts, idempotent by request id; daily reconciliation within 2% | S3 | V16; API6 | Reconciliation test (06 section 5.11) |
| SEC-26 | No prompt or completion content in any log or table | S3 | V16; LLM02 | Canary prompt test greps all logs and tables |
| SEC-27 | Synced and app content treated as untrusted; write-tool rate limits; injection regression suite passes | S2 to S3 | LLM01, LLM06 | Injection suite on staging gateway, nightly |
| SEC-28 | CLI started with non-essential traffic off; agent network traffic only to the gateway and allowed project hosts | S3 | LLM02 | Desktop E2E with network capture |
| SEC-29 | Organization integration secrets in Secrets Manager or envelope encryption; only `secret_ref` in Postgres; never returned by the API | S2 | V13, V14; API3 | API tests; database scan for secret canaries |
| SEC-30 | Cloud egress client per 12.3 (https only, private and metadata ranges denied after DNS, no redirects); IMDSv2 | S2 | V12, V15; API7 | SSRF tests: metadata, private, DNS rebinding, redirect to private |
| SEC-31 | Post-upload checks (SHA-256, magic bytes, size, bombs), quarantine, `attachment` downloads from a cookie-less domain | S2 | V5 | Upload tests: spoofed type, wrong hash, zip bomb, HTML evidence |
| SEC-32 | Payment webhooks: raw-body signature check, idempotency, state re-fetched, amounts from catalogue | S3 | V2, V4; API6, API10 | Billing sandbox tests: invalid signature, replay, out of order, wrong amount |
| SEC-33 | No card data handled by MobPilot; hosted checkout only | S3 | PCI DSS | Code review; DAST shows no card fields on our origins; SAQ A completed |
| SEC-34 | Super Admin on a separate domain and audience, MFA, IP allow-list, reasons recorded, staff roles | S3 | V8; API5 | Tests: customer token rejected; action without reason rejected; access from a non-listed IP fails |
| SEC-35 | Support grants: approved, scoped, read-only, time-limited, every read audited and visible to the customer | S3 | V8 | Tests: no grant → denied; expired grant → denied; write → denied; audit rows present |
| SEC-36 | No standing human production access; break-glass with approval and logging; quarterly access review | S3 | V13 | Access review record; CloudTrail alert test |
| SEC-37 | Audit log insert-only, hash-chained per organization, daily anchor to Object Lock bucket, daily verify | S1 (chain), S3 (anchor) | V16 | Tamper test breaks verify; grant check shows no UPDATE/DELETE |
| SEC-38 | Logs never contain tokens, cookies, pre-signed signatures, secrets or sync and gateway bodies | S1 | V16 | Canary secret test across all routes |
| SEC-39 | Security alerts per 13.3; logs kept at least 180 days | S3 | V16 | Alert fire drill in staging |
| SEC-40 | TLS 1.2+ externally and internally; HSTS; RDS forces TLS | S1 | V12 | TLS scan (for example testssl.sh) on every public host; RDS parameter check |
| SEC-41 | Encryption at rest with KMS for RDS, snapshots, S3, SQS, Secrets Manager; key rotation on | S1 | V11, V14 | AWS configuration scan (for example Prowler) in the release check |
| SEC-42 | Supply chain checks in CI: `npm ci`, dependency scan, secret scan, SAST, container scan; pinned CI actions; OIDC | S1 | V15 | CI configuration review; seeded vulnerable package and fake secret are blocked |
| SEC-43 | Signed Windows binaries and installers; signed Linux checksums; update manifest with SHA-512 from our origin; Electron fuses; SBOM per release | S3 | V15 | Release check: signature verify, SBOM present, tampered update rejected |
| SEC-44 | Rate limits and resource limits (auth, sign-up, invites, share links, sync, pre-sign, list page size, body size) | S1 to S2 | V2; API4 | API tests reach each limit and get 429 |
| SEC-45 | Trial abuse controls (verification, sign-up limits, bot protection, small trial AI allowance) | S3 | V2; API6 | Sign-up abuse tests |
| SEC-46 | Backups per section 19; restore tested before S3 exit and quarterly; RTO measured | S3 | V14 | Restore test report with counts, hashes and audit chain check |
| SEC-47 | Data export and organization deletion per 18.6 and 18.7, including S3 objects and pending deletions on restore | S3 | V14 | E2E export and delete test on a seeded organization; S3 listing after hard delete is empty |
| SEC-48 | Terms, privacy policy, DPA, sub-processor list and cookie notice published; acceptance recorded with version | S3 | Legal | Legal sign-off; check of acceptance records |
| SEC-49 | Breach response runbook and a tabletop exercise | S3 | Legal, V16 | Exercise report before S4 |
| SEC-50 | External security assessment; critical and high fixed and retested | S3 (test), S5 (retest) | All | Assessor report and retest letter |
| SEC-51 | `security.txt`, disclosure page and fix-time policy live | S5 | V13 | Check the URL and a test report reply |
| SEC-52 | Removed members and suspended organizations: sync and gateway stop at the next online check; offline use ends with the licence | S1 | V8 | Desktop E2E: remove member while online and while offline |

## 22. Changes needed in SECURITY_ARCHITECTURE.md

| Section | Today | Change |
|---|---|---|
| Header and 1 (threat model) | "MobPilot is a single-user desktop app" | Add the SaaS scope, actors A1 to A9, boundaries B1 to B10, and link to this document. State that the cloud treats the desktop as an untrusted client |
| 1 (out of scope) | Compromised OS account out of scope | Keep, and add: the blast radius is that user's rights only, because the cloud re-checks everything |
| 2 (principles) | Six desktop principles | Add: "The server decides" and "Every row and file belongs to one organization" (from 02 section 1); "Cloud tokens never reach the agent" |
| 3.1 (local API auth) | Per-session agent tokens and signed URLs are planned | Mark them as S0 requirements (SEC-21). Add the cloud tokens (8.2) and the rule that none of them reaches the local API's clients or the agent |
| 3.2 (project authorization) | "A `user` principal may access any project" | Project access follows organization role and project membership through the shared `can()` (02 section 7 already lists this) |
| 3.3 (MCP policy) | Policy by agent role | Add the organization role of the user who started the session as an upper bound. Add rate limits on cloud write tools |
| 3.5 (prompt injection) | Untrusted content from documents and apps | Add content synced from teammates and other sessions; add the gateway and CLI traffic rule (14.2) |
| 3.7 (secrets) | All secrets in local `safeStorage` | Split: organization secrets in the cloud; cloud refresh token in `safeStorage` with memory-only fallback; test-account secrets per OD-1. State that `safeStorage` values cannot sync |
| 3.9 (audit) | Local hash-chained audit, `actor` is the string `user` | Real user ids and `agent:<session_id>`; local audit rows sync to the cloud chain per organization; daily anchoring |
| 3.10 (logging) | Local pino logs | Add cloud logging rules (13.2), especially "never log prompt contents or pre-signed URLs"; desktop logs uploaded to support only with the user's consent |
| 3.11 (outbound HTTP) | `safeFetch` allows private networks | Keep for the desktop. Add the stricter cloud egress rule (12.3) |
| New sections | None | Cloud authentication and sessions; tenant isolation; AI gateway; payment webhooks; Super Admin and support access; release signing and update channel; data protection |
| 4 (verification) | Desktop tests | Add the isolation suite, gateway abuse tests, webhook tests, SSRF tests for cloud egress, and link to [06](06-qa-and-test-plan.md) |

## 23. Observations from the current code

These are facts from the code on 27 Nov 2026 that matter for SaaS. They are inputs to S0 and S1, not confirmed vulnerabilities in the SaaS design.

| # | Observation | Evidence | Why it matters for SaaS |
|---|---|---|---|
| O1 | The local API still accepts the launch token in the `?token=` query string | `packages/http-api/src/server.ts` (token check reads `req.query.token`) | Already planned to change (SECURITY_ARCHITECTURE 3.1). Must be done before cloud data is reachable through the local API (SEC-21) |
| O2 | The launch token is given to the MCP server through a temporary `mcp.json`, and the agent has the `Read` tool | `packages/ai-orchestrator/src/session.ts` (writes `mcp.json`), `server.ts` (`MOBPILOT_TOKEN: opts.token`), `config.ts` (allowed tools include `Read`) | Known and planned (Roadmap 1.5). In SaaS the local API will serve organization data, so a prompt-injected agent holding the full token is a bigger problem |
| O3 | The agent CLI is started with the whole parent environment (`...process.env`) | `packages/ai-orchestrator/src/session.ts` | Anything added to the main process environment (for example a cloud token) would reach the agent. Build the CLI environment from an allow-list instead |
| O4 | `safeStorage` decrypt returns values without the `enc:` prefix as plain text, to read secrets saved by older versions | `apps/desktop/src/main/index.ts` (`secretCodec`) | Plain-text secrets from old versions stay on disk. The S0 migration should re-encrypt them or ask the user to re-enter them |
| O5 | The local API's CORS rule accepts the `null` origin | `packages/http-api/src/server.ts` (`LOCAL_ORIGIN`) | Candidate only: a sandboxed page sends `Origin: null`. The token is still required, so impact depends on O1. Recheck when O1 is fixed |
| O6 | The desktop runs Node tools with `ELECTRON_RUN_AS_NODE` | `apps/desktop/src/main/index.ts` (`nodeEnv`) | The `runAsNode` Electron fuse cannot be turned off without changing how the MCP server and runners start (OD-10) |

## 24. Open decisions

| # | Decision | Options | Needed by |
|---|---|---|---|
| OD-1 | Where test-account credentials and test secrets live in SaaS | (a) local `safeStorage` only, each tester enters them; (b) per-project secrets in the cloud secrets manager, sent to the runner at execution | S2 |
| OD-2 | Desktop local data at rest and after removal | (a) rely on OS account; (b) encrypt the local database; (c) wipe local organization data when the cloud reports removal | S1 |
| OD-3 | Linux without a keyring | Memory-only session (proposed) or refuse sign-in | S1 |
| OD-4 | Gateway token lifetime and request-shape checks | 60 minutes with renewal (proposed); how strict the request shape checks are | S3 |
| OD-5 | AI provider data terms | Confirm retention and no-training terms; ask about zero data retention; Enterprise bring-your-own key | S3 |
| OD-6 | Customer breach notice time in the DPA | 24 hours (proposed), 48 or 72 hours | S3 |
| OD-7 | Share-link default and maximum expiry | 7 and 90 days (proposed) | S2 |
| OD-8 | Identity provider choice | Must support India data residency (or accepted transfer), MFA, passkeys, breached-password check, per-IP throttling | S1 week 1 |
| OD-9 | Per-organization encryption keys | Enterprise option after launch, or never | After S5 |
| OD-10 | `runAsNode` fuse | Keep, or start the MCP server and runners with a bundled Node binary so the fuse can be turned off | S3 |
| OD-11 | Audit log retention after organization deletion | 1 year with pseudonymised users (proposed) | S3 |
| OD-12 | Website analytics and Vercel | Whether the website uses analytics, and whether Vercel is listed as a sub-processor | S3 |

## Change log

| Version | Date | Change |
|---|---|---|
| 0.1 | 27 Nov 2026 | First draft |
