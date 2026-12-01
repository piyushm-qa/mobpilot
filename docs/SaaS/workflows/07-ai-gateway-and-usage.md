# Workflow 07: AI gateway and usage

| | |
|---|---|
| Version | 0.1 draft |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Related | [Scope of work](../01-scope-of-work.md) (sections 5.7, 10, 16), [Target architecture](../02-target-architecture.md) (sections 3.1, 3.7), [Data model and permissions](../03-data-model-and-permissions.md) (sections 2.2, 5.1), [Workflow 06: Subscription and billing](06-subscription-and-billing.md), [Workflow 08: Super Admin and support](08-super-admin-and-support.md), [Workflow 03: Desktop sign-in and licensing](03-desktop-sign-in-and-licensing.md) |

## 1. Purpose and scope

This workflow defines how the desktop agent reaches the AI provider through the MobPilot AI gateway, how usage is measured and limited per organization, and how our records are reconciled with the provider's invoice.

**Today** (checked in code on 27 Nov 2026): `packages/ai-orchestrator/src/process.ts` and `config.ts` start the Claude Code CLI with `--print`, `--output-format stream-json`, `--input-format stream-json`, `--strict-mcp-config` and `--setting-sources project`. The CLI uses the user's own Claude login. The app reads only `total_cost_usd` per turn from the stream (`stream-json.ts`). Nothing is totalled or limited.

**Target:** the desktop starts the same CLI with `ANTHROPIC_BASE_URL` set to the gateway and `ANTHROPIC_AUTH_TOKEN` set to a short-lived gateway session token. The gateway forwards requests to the Claude API with the company key, measures usage from the provider's response, and enforces plan limits.

In scope: session token issue and refresh, request forwarding and streaming, usage metering, AI units, allowance warnings and limits, usage packs, rate and concurrency limits, model allow-list, logging and data handling, reconciliation, outages, Enterprise bring-your-own-key, development builds.

Out of scope: changes to the agent's prompts, tools or skills; payment for packs (see [workflow 06](06-subscription-and-billing.md)); support for other AI providers (SOW section 6).

## 2. Actors

| Actor | Role in this workflow |
|---|---|
| QA Lead, QA Tester, Admin, Owner | Start agent sessions on the desktop on projects they can run (permission matrix 5.2) |
| Owner, Admin | View organization usage, buy usage packs, receive warnings |
| QA Lead | Views usage of their own projects |
| QA Tester | Views their own usage |
| Desktop app (AI gateway client) | Requests a session token from the cloud, starts the CLI with the gateway settings, refreshes the token, shows remaining allowance |
| Claude Code CLI | The agent. Sends Messages API requests to `ANTHROPIC_BASE_URL` with the token. Not changed by us |
| Cloud API (usage module) | Issues session tokens after licence, role and allowance checks; serves usage pages |
| AI gateway | Validates tokens, checks limits, forwards to the Claude API, streams back, writes usage |
| Claude API (Anthropic) | AI provider, company commercial account |
| Super Admin | Watches cost and margin, sets plan AI settings, handles reconciliation differences |

## 3. Preconditions

1. The company has a commercial Claude API account with a monthly spend limit set in the Anthropic console, and the key is stored only in AWS Secrets Manager, readable only by the gateway service role.
2. The user is signed in on the desktop and the organization status is `trial` or `active` (or `past_due` within grace) ([workflow 03](03-desktop-sign-in-and-licensing.md)).
3. The user can run agent sessions on the selected project.
4. The plan row in `plans` defines `ai_allowance_units` and, in `features`, the model allow-list, request rate limit and concurrency limit.
5. The current AI rate card (units per million tokens per model and token type, section 6) is published.
6. The installed desktop version supports the gateway (it is at or above `min_supported`, [workflow 09](09-release-and-deployment.md)).

## 4. Main flow

1. The user starts an agent session on a project in the desktop app.
2. The desktop calls `POST /cloud/v1/ai/sessions` with the project id and a client-generated session id.
3. The cloud checks: organization status, the user's role and project membership, monthly allowance remaining (allowance plus packs minus units used is above 0), and the number of open agent sessions for the organization is below the plan's concurrency limit.
4. The cloud issues a gateway session token: a signed JWT (EdDSA) with claims `org_id`, `project_id`, `user_id`, `session_id`, `plan_id`, `exp` (60 minutes) and a token id. It also returns the remaining allowance for display.
5. The desktop starts the Claude Code CLI as today, adding two environment variables to the child process only: `ANTHROPIC_BASE_URL=https://ai.<our-domain>` and `ANTHROPIC_AUTH_TOKEN=<token>`. Any `ANTHROPIC_API_KEY` from the user's environment is removed from the child process so a personal key cannot take priority.
6. The CLI sends `POST /v1/messages` (streaming) to the gateway with `Authorization: Bearer <token>`.
7. The gateway validates the token signature and expiry, checks that the token id is not revoked and the membership is still active (cached for at most 60 seconds), and checks the model against the plan's allow-list.
8. The gateway checks per-organization limits: requests per minute, in-flight requests per session, and the allowance. If the organization is at 100% of its allowance and this is a new session's first request, the request is refused (section 5, E3). If the session was already running, the request is allowed (current step may finish, BR-09).
9. The gateway forwards the request to the Claude API with the company key in place of the token. It strips headers that do not belong upstream and adds a request id.
10. The gateway streams the response back to the CLI event by event without buffering the whole response.
11. While streaming, the gateway reads usage: input, cache write and cache read token counts from `message_start`, and the final output token count from the last `message_delta`. For non-streaming requests it reads the `usage` object of the response.
12. When the response ends, the gateway converts tokens to AI units with the rate card, inserts one `usage_events` row (insert-only) and adds the units to `usage_monthly` for the organization.
13. If usage crosses 80% or 100% of the allowance, the gateway queues a warning (section 10). The desktop shows the new remaining allowance at the next refresh.
14. At 45 minutes the desktop asks `POST /cloud/v1/ai/sessions/{id}/refresh` for a new token. The CLI reads the fresh token through a credential helper script that calls the local API on `127.0.0.1`, so the CLI process does not need to restart (to be verified in the S3 spike; see open question 2).
15. When the session ends, the desktop calls `POST /cloud/v1/ai/sessions/{id}/end`. The token id is revoked and the session no longer counts toward concurrency. Sessions with no request for 30 minutes are closed by the gateway.

```mermaid
sequenceDiagram
  autonumber
  actor U as QA Tester
  participant D as Desktop app
  participant API as Cloud API (usage)
  participant CLI as Claude Code CLI
  participant GW as AI gateway
  participant PG as PostgreSQL
  participant AN as Claude API (company key)

  U->>D: Start agent session on project
  D->>API: POST /cloud/v1/ai/sessions (project, session id)
  API->>PG: Check status, role, allowance, concurrency
  API-->>D: Session token (60 min) + remaining allowance
  D->>CLI: Spawn with ANTHROPIC_BASE_URL = gateway, ANTHROPIC_AUTH_TOKEN = token
  CLI->>GW: POST /v1/messages (stream) Bearer token
  GW->>GW: Verify token, revocation, model allow-list
  GW->>PG: Check rate limit, concurrency, allowance (cached)
  GW->>AN: Forward request with company key
  AN-->>GW: Stream events (message_start with input usage)
  GW-->>CLI: Stream events as they arrive
  AN-->>GW: message_delta with final output usage, message_stop
  GW-->>CLI: Final events
  GW->>PG: Insert usage_events, update usage_monthly
  GW->>GW: 80% or 100% crossed? queue warning
  Note over D,GW: At 45 min the desktop refreshes the token
  D->>API: POST /cloud/v1/ai/sessions/{id}/refresh
  API-->>D: New token
  U->>D: End session
  D->>API: POST /cloud/v1/ai/sessions/{id}/end (token revoked)
```

## 5. Alternative and error flows

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A1 | Allowance reaches 80% | One warning per organization per period | Owner and Admins get an email and an in-app notice; desktop shows "80% of this month's AI allowance used" |
| A2 | Allowance reaches 100% during a running session | The running session may finish its current step: requests already in flight complete, and the session may continue for at most 10 more requests or 15 minutes, whichever comes first, then requests are refused with E3. Packs are used first if available | Desktop: "AI allowance used up. The current step will finish. Buy a usage pack or wait until <reset date>." |
| A3 | Pack available when the monthly allowance runs out | Usage continues from the oldest valid pack with no break | Desktop shows the remaining pack units |
| A4 | Usage pack bought at 100% | `usage_monthly.packs_added` increases on the payment webhook. New sessions are allowed within 1 minute | Desktop banner clears at the next licence or allowance check |
| A5 | Month resets | At the start of the billing period a new `usage_monthly` row is created with the plan allowance. Unused monthly allowance does not roll over | Usage page shows the new period |
| A6 | Token refresh | New token issued with the same session id; old token accepted for a 2-minute overlap | Nothing visible |
| A7 | Enterprise bring-your-own-key (should) | The organization stores its own Claude API key in a secrets manager reference. The gateway uses that key for this organization. Usage is still metered for reporting, but AI units are not charged against an allowance | Admin settings show "AI provider: your own account" |
| A8 | Development build | When the desktop is a development build (not a signed release) and the developer turns on "Use my own Claude login", the CLI starts without the gateway variables, as today. Release builds do not offer this setting | Settings shows "Development mode: personal Claude login" in a warning colour |
| A9 | Model not allowed by plan | The CLI asked for a model outside the allow-list. The gateway rejects with 403 and a clear message. The desktop only offers allowed models in its model picker | Desktop: "This model is not included in your plan." |
| E1 | Token expired or invalid | 401 from the gateway. The desktop refreshes and the CLI retries once. If refresh fails (for example the user was removed), the session ends | "Your session has ended. Sign in again." |
| E2 | Membership removed or organization suspended during a session | Revocation is checked at most every 60 seconds. Next request gets 403 | "You no longer have access to this organization." |
| E3 | Allowance exhausted, new session | `POST /cloud/v1/ai/sessions` returns 402 with remaining 0 and the reset date | Owner/Admin: "Buy a usage pack" button. Others: "Ask your Owner or Admin to add AI usage." |
| E4 | Organization rate limit hit | Gateway returns 429 with `retry-after`. The CLI retries with backoff. The agent treats a repeated 429 as a blocked case (current agent behaviour, commit 73fbf79) | "AI requests are being slowed down for your organization. The agent will continue shortly." |
| E5 | Concurrency limit hit | New session refused with 409 | "Your plan allows 5 agent sessions at the same time. Close a session or upgrade." |
| E6 | Provider returns 429 or 529 (overloaded) | Gateway passes the status and `retry-after` through. Not counted as usage. Alert if more than 5% of requests in 5 minutes | Same as E4 |
| E7 | Provider returns 5xx or the connection drops mid-stream | Gateway closes the stream with an error event. Usage already reported in `message_start` is recorded with `status = incomplete`; output tokens are recorded from the last usage seen | Agent shows the error and can retry the step |
| E8 | Gateway down or unreachable | The desktop shows a clear error. Production builds never fall back to a personal login or key | "MobPilot AI is unavailable right now. Your tests and data are safe. Try again in a few minutes. Status: <status page link>" |
| E9 | Usage write to PostgreSQL fails | The gateway writes the event to a durable local buffer (queue) and retries; the response to the CLI is not delayed. Duplicates are prevented by the unique `request_id` | Nothing visible |
| E10 | Request to a path other than the allowed Messages paths | Gateway returns 404. Logged as possible misuse | Nothing visible in normal use |
| E11 | Organization not `trial`, `active` or `past_due` | Session start refused with 403 and the status reason | "This organization is read-only. AI testing is paused." |

## 6. Business rules

| Id | Rule |
|---|---|
| BR-01 | All agent AI requests from release builds go through the gateway. The company API key never leaves the gateway: not in the desktop, not in logs, not in the cloud API |
| BR-02 | Session token: signed JWT, lifetime 60 minutes, refreshed at 45 minutes, 2-minute overlap for the old token. Claims: `org_id`, `project_id`, `user_id`, `session_id`, `plan_id`, token id, `exp`. One token per agent session. Token ids are revocable |
| BR-03 | **AI units (proposal).** Plans are measured in AI units, not tokens or dollars, so prices are not tied to raw provider prices. A versioned rate card gives units per million tokens for each allowed model and each token type (input, cache write, cache read, output). At launch the rate card is set so that 1 AI unit is about USD 0.01 of provider list-price cost. Example: if a model costs USD 3 per million input tokens and USD 15 per million output tokens, its rate card row is 300 units per million input tokens and 1,500 units per million output tokens |
| BR-04 | Rate card changes take effect at the start of a billing period and are announced 30 days before. If provider prices go down, the rate card may stay the same; if they go up, the new rate card applies only after the 30-day notice. Existing usage is never re-rated |
| BR-05 | Units for one request = sum over token types of (tokens x units per million for that type and model) / 1,000,000, rounded up to 0.01 unit. Each `usage_events` row also stores the raw token counts and the provider cost in USD at list price, so units and cost can both be reported |
| BR-06 | Allowance per period = `plans.ai_allowance_units` (per seat for Team and Business, see [workflow 06](06-subscription-and-billing.md#11-plan-catalogue-draft)) x seats purchased. Trial: 2,000 units for the whole trial. Unused monthly allowance does not roll over |
| BR-07 | Order of use: monthly allowance first, then packs, oldest pack first. Packs expire 6 months after purchase |
| BR-08 | Warnings at 80% and 100% of (allowance + packs), once each per period |
| BR-09 | At 100%: no new agent sessions. A session already running may finish its current step: at most 10 more requests or 15 minutes after the limit is reached, whichever comes first |
| BR-10 | Per-organization limits (proposal): Trial 30 requests per minute and 2 concurrent sessions; Team 120 requests per minute and 5 sessions; Business 400 requests per minute and 20 sessions; Enterprise custom. At most 4 in-flight requests per session. A platform-wide cap keeps total traffic below 80% of our provider rate limit |
| BR-11 | Model allow-list per plan, stored in `plans.features`: Trial and Team: the current standard model family and the small model the CLI uses for background tasks; Business: also the most capable model family; Enterprise: configurable. Exact model ids are kept in the catalogue and updated when the CLI version is pinned |
| BR-12 | Request parameters that raise cost above plan (for example premium speed modes) are rejected unless the plan allows them |
| BR-13 | **Logging policy.** By default the gateway does not store prompt or response content. It stores metadata only: time, org, project, user, session, request id, model, token counts, units, cost, status code, latency, and error type. Request bodies are not written to logs, traces or error reports. Debug capture of content is off in production and can be turned on only for one organization, with the Owner's written consent, for at most 24 hours, audited |
| BR-14 | **Data handling statement** (for the privacy policy and DPA): prompts and responses pass through the gateway in memory only and are sent to Anthropic for processing under our commercial agreement. MobPilot does not use them to train any model. Anthropic's retention and use of API data follows its commercial terms (to be confirmed, open question 1). Screenshots and documents the agent reads are part of prompts and are covered by the same statement |
| BR-15 | Reconciliation: each month, the sum of `usage_events.cost_usd` for the company account must match the provider's invoice and usage report within 2%. A daily check compares our totals with the provider's usage and cost report and alerts if the difference is above 2% for a day |
| BR-16 | `usage_events` is insert-only. `request_id` is unique, so retried writes never double-count |
| BR-17 | The CLI's own `total_cost_usd` is shown to the user only as an estimate. Billing and limits use the gateway's figures only |
| BR-18 | No fallback to personal keys or logins in production. Development builds may use a personal login (A8) |
| BR-19 | Bring-your-own-key (Enterprise, should): the customer key is stored in AWS Secrets Manager under the organization, referenced by id, used only by the gateway, and can be removed by the Owner at any time |
| BR-20 | The gateway accepts only the Messages paths the CLI needs (`POST /v1/messages` and the token-counting path if the CLI uses it). The list is checked against the pinned CLI version |

## 7. States

Agent session (gateway view):

```mermaid
stateDiagram-v2
  [*] --> requested: Desktop asks for a session
  requested --> refused: Status, role, allowance or concurrency check failed
  requested --> active: Token issued
  active --> active: Token refreshed (every 45 min)
  active --> limit_grace: Allowance reached 100%
  limit_grace --> blocked: 10 requests or 15 min used
  limit_grace --> active: Pack added
  active --> revoked: Member removed, organization suspended
  active --> ended: Desktop ends session
  active --> ended: Idle 30 min
  blocked --> ended: Desktop ends session
  revoked --> [*]
  ended --> [*]
  refused --> [*]
```

Organization allowance in a period: `normal` (below 80%) → `warned_80` → `exhausted` (100%, new sessions blocked) → back to `normal` when a pack is added or the period resets.

## 8. API endpoints (proposed)

| Method | Path | Who can call | Purpose |
|---|---|---|---|
| POST | /cloud/v1/ai/sessions | Owner, Admin, QA Lead, QA Tester with run permission on the project | Start an agent session and get a gateway token |
| POST | /cloud/v1/ai/sessions/{id}/refresh | The user who owns the session | Get a new token for the same session |
| POST | /cloud/v1/ai/sessions/{id}/end | The user who owns the session | End the session and revoke the token |
| GET | /cloud/v1/ai/allowance | Any member | Remaining units, packs, reset date, warning level |
| GET | /cloud/v1/usage | Owner, Admin (all); QA Lead (own projects); QA Tester (own usage) | Usage by period, project, user and model |
| GET | /cloud/v1/usage/export | Owner, Admin | CSV export of usage for a period |
| PUT | /cloud/v1/ai/provider-key | Owner (Enterprise with BYOK enabled) | Set or remove the organization's own Claude API key |
| POST | (gateway) /v1/messages | Holder of a valid gateway token | Forward to the Claude API; Anthropic-compatible request and response |
| GET | /admin/v1/usage/costs | Super Admin | AI cost, units, revenue and margin per organization |
| GET | /admin/v1/usage/reconciliation | Super Admin | Daily and monthly comparison with the provider report |
| PUT | /admin/v1/ai/rate-cards | Super Admin | Publish a new rate card version with its start date |
| POST | /admin/v1/orgs/{id}/ai/debug-capture | Super Admin, with Owner consent on record | Turn on 24-hour content capture for one organization |
| POST | /admin/v1/orgs/{id}/ai/block | Super Admin | Block AI for an organization (abuse), with reason |

## 9. Data touched

| Table | How |
|---|---|
| `usage_events` | Insert one row per request (org, project, user, session, model, token counts, cost, request id) |
| `usage_monthly` | Increase `units_used`; read `units_allowance` and `packs_added` for limit checks |
| `usage_packs` | Read for remaining pack units and expiry |
| `plans` | Read allowance, model allow-list, rate and concurrency limits |
| `subscriptions`, `organizations` | Read status and seats |
| `memberships`, `project_members` | Read role and project access at session start and for revocation |
| `audit_log` | Session start refused for limits, BYOK key set or removed, debug capture on or off, AI block, rate card publish |
| `notifications` | 80% and 100% warnings |
| `integration_connections` pattern (`secret_ref`) | Reused for the BYOK key reference |

Gaps against [03-data-model-and-permissions.md](../03-data-model-and-permissions.md), proposed: `usage_events` needs `units`, separate `cache_write_tokens` and `cache_read_tokens` (they are priced differently), `rate_card_version` and `status` (complete, incomplete); `usage_packs` needs `units_remaining`; new tables `ai_rate_cards` and `ai_sessions` (session id, token id, status, started, ended) are needed; `usage_monthly` should state whether "month" is a calendar month or the billing period (this document uses the billing period).

## 10. Emails and notifications

| Trigger | To | Channel |
|---|---|---|
| 80% of allowance used | Owner, Admins | Email + in-app; desktop banner for everyone in the organization |
| 100% of allowance used | Owner, Admins | Email + in-app; desktop banner for everyone |
| Session refused because of allowance | The user who tried | Desktop message |
| Pack added | Owner, Admins | Email (sent by [workflow 06](06-subscription-and-billing.md)) |
| Rate card change, 30 days before | Owner | Email |
| Gateway error rate above 2% for 5 minutes, latency p95 to first byte above 5 s, provider 429/529 above 5% | On-call, DevOps | Alert |
| Reconciliation difference above 2% | Super Admin, Finance | Alert |
| Company spend above 80% of the provider monthly spend limit | Super Admin, management | Alert |
| Unusual usage: one organization above 3x its 7-day average in an hour | Super Admin | Alert |

## 11. Security and abuse checks

- The company key is only in Secrets Manager and gateway memory. It is never returned in any response, header or error. A test checks that no gateway response or log line contains the key prefix.
- The gateway token is visible to the agent process and to any shell command the agent runs (the agent can be given Bash). This is accepted because the token is limited to one session, one organization and 60 minutes, can be revoked, and can only call the allowed Messages paths. It is never written to MobPilot logs or the local database.
- A user could copy the token and call the gateway outside MobPilot. Usage still counts against their organization. The terms of service forbid it. The gateway flags sessions whose requests do not look like MobPilot agent traffic (for example no MobPilot MCP tools in the request) for Super Admin review; it does not block on this heuristic alone.
- Tokens are signed with a key held by the cloud; the gateway has only the public key. Clock skew tolerance is 60 seconds.
- Cross-organization isolation: the gateway takes `org_id` only from the verified token, never from headers or the body. Usage queries in the cloud API run under row-level security.
- Request size limit (proposal 32 MB) and response time limit (10 minutes per request) protect the gateway.
- `ANTHROPIC_API_KEY` and other provider variables from the user's environment are removed from the CLI child process in release builds, so the session cannot bypass metering by accident.
- Usage pages for QA Testers return only their own rows; QA Leads only rows for their projects (permission matrix 5.1).
- The gateway runs in its own service with its own scaling and WAF rules, so a flood of AI traffic does not take down the cloud API.
- All Super Admin AI actions (block, debug capture, rate card) need MFA and a reason and are audited.

## 12. Acceptance criteria

| Id | Given | When | Then |
|---|---|---|---|
| WF07-AC-01 | A release build with no personal Claude login on the machine | A QA Tester starts an agent session | The session runs through the gateway and completes test steps; the CLI child process has `ANTHROPIC_BASE_URL` set to the gateway and no `ANTHROPIC_API_KEY` |
| WF07-AC-02 | A streamed agent request | It completes | One `usage_events` row exists with input, cache and output tokens equal to the provider's `usage` figures for that request, and `usage_monthly.units_used` increases by the computed units |
| WF07-AC-03 | The same usage write is retried after a timeout | The retry arrives | Only one row exists for the `request_id` |
| WF07-AC-04 | An organization at 79% of its allowance | A request takes it past 80% | Owner and Admins get exactly one 80% email and in-app notice for the period |
| WF07-AC-05 | An organization at 100% with no packs | A user starts a new session | The cloud returns 402 and the desktop shows the buy-pack or ask-Owner message by role |
| WF07-AC-06 | A session running when the organization reaches 100% | The agent continues | At most 10 more requests or 15 minutes are allowed, then requests are refused with a clear message; no partial step leaves corrupt local data |
| WF07-AC-07 | An organization at 100% | An Admin buys a pack | New sessions are allowed within 1 minute of the payment webhook |
| WF07-AC-08 | A gateway token for organization A | It is used with a body or header naming organization B or B's project | Usage is recorded for A only; no data or limit of B is touched |
| WF07-AC-09 | A token past its expiry by 3 minutes | It is sent to the gateway | 401; the desktop refreshes and the session continues |
| WF07-AC-10 | A member removed from the organization during a session | The next request after 60 seconds | 403, and the desktop ends the session |
| WF07-AC-11 | A Team plan | The CLI requests a model not in the Team allow-list | 403 with "This model is not included in your plan" and no provider call is made |
| WF07-AC-12 | A Team organization sending 200 requests in a minute | The limit of 120 is reached | Further requests get 429 with `retry-after`; other organizations' latency is unaffected (checked in a load test) |
| WF07-AC-13 | Gateway logs, traces and error reports for a full test day in staging | They are searched for prompt text, response text and the company key | None is found |
| WF07-AC-14 | One month of staging or beta usage | Our cost total is compared with the provider's invoice | The difference is within 2% (SOW 5.7) |
| WF07-AC-15 | The gateway is stopped in staging | A user starts a session on a release build | The desktop shows the "MobPilot AI is unavailable" message and does not use any personal login or key |
| WF07-AC-16 | A development build with "Use my own Claude login" on | An agent session starts | The CLI uses the personal login, no gateway token is requested, and the setting is not present in release builds |
| WF07-AC-17 | A QA Tester | They open the usage page or call `/cloud/v1/usage` for the whole organization | They get only their own usage; organization totals return 403 |
| WF07-AC-18 | Organization A's Owner | They call `/cloud/v1/usage` with organization B's id | 404, and row-level security returns no rows for B |
| WF07-AC-19 | An Enterprise organization with its own key (should) | Its agent runs | The gateway uses the customer key, usage is recorded, and no AI units are charged against an allowance |
| WF07-AC-20 | A request to `/v1/models/...` or any path outside the allowed list | It reaches the gateway | 404, no provider call, misuse counter increased |

## 13. Open questions

1. **Anthropic commercial terms must be verified before launch**: that a company API account may serve our customers' agent sessions through our gateway, data retention and training terms for API data, whether zero data retention is available and needed, and any rules on reselling or metering. Legal and management to confirm in S3.
2. Token refresh inside a long-running CLI process: confirm in an S3 spike which mechanism the pinned Claude Code version supports (credential helper with a refresh interval, or restart with `--resume`). If neither works, use a token lifetime equal to the maximum session length with revocation as the control.
3. Which endpoints and background models the pinned CLI version calls (for BR-11 and BR-20). Check with the CLI version that ships in S3.
4. AI unit value and allowances per plan: confirm after the S4 cost analysis. Is per-seat allowance (proposed) better than a flat allowance per organization?
5. Should usage packs be shared across months (6 months proposed) or expire at period end?
6. Should the running step at 100% be limited by requests and time (proposed) or by a unit overdraft (for example 2% of allowance)?
7. Does prompt caching need to be configured by us for cost control, or is the CLI's default caching enough? Measure cache read share in beta.
8. Gateway hosting: same region as the cloud (Mumbai) adds latency to the provider; measure and decide if a second region is needed.
9. Bring-your-own-key: is it only for Enterprise, and does it change the price?
10. The SOW says a removed member loses desktop access within 15 minutes. The gateway token lives 60 minutes, so revocation must be checked by the gateway (60-second cache proposed). Confirm this is acceptable.
