# Workflow 03: Desktop sign-in and licensing

| | |
|---|---|
| Version | 0.1 (draft) |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Related | [Scope of work](../01-scope-of-work.md) (sections 5.1, 5.3, 5.7, 5.11), [Target architecture](../02-target-architecture.md) (sections 3.1, 3.5, 3.7), [Data model and permissions](../03-data-model-and-permissions.md), [Sign-up, organization and trial](01-signup-organization-trial.md), [Team invites and roles](02-team-invites-and-roles.md), [Cloud sync and migration](04-cloud-sync-and-migration.md), [Subscription and billing](06-subscription-and-billing.md), [AI gateway and usage](07-ai-gateway-and-usage.md), [Release and deployment](09-release-and-deployment.md) |

> **What was built first (16 Dec 2026, branch `admin-panel`).** An office-only version of this workflow, not the SaaS one: one office server (`apps/new_api` on a Windows PC), accounts added by an admin in `apps/admin`, no organizations or licences. Deviations from this document:
> - The app signs in **inside its own window** (email and password, handled by the Electron main process), not through the system browser with PKCE. The user asked for it, and the office server has no HTTPS yet for a browser flow.
> - The emailed password is temporary: it must be changed at first sign-in and expires after 7 days.
> - The offline grace is a signed **permit** (Ed25519, `PERMIT_PRIVATE_KEY`) with `offline_until` 7 days after the last server answer, not a licence. Turning access off, disabling or deleting a person ends their sessions at once, and the app locks within a minute: it checks its access token every minute and refreshes about every 15 minutes.
> - Only a clear server answer locks the app. Network errors, 429 and 5xx never do.
>
> **Moved to Supabase (17 Dec 2026, branch `supadb`).** The office server was replaced by the Supabase function `api` behind the website's address ([CLOUD_SERVER.md](../../CLOUD_SERVER.md)). `apps/new_api`, `deploy/office` and the office server guide were removed; the deviations above still apply.
>
> The rest of this document still describes the SaaS target.

Everything in this workflow is **proposed**. Today the desktop app has no sign-in. It has a local Fastify API on `127.0.0.1:8686` with one random token per launch, stores Jira and ClickUp secrets with Electron `safeStorage`, and starts the Claude Code CLI, which uses the user's own Claude login ([SOW section 2](../01-scope-of-work.md#2-background-where-mobpilot-is-today)). The local API and its per-launch token stay as they are.

## 1. Purpose and scope

This workflow describes how the desktop app links to a MobPilot account and organization, and how it decides what the user may do, online and offline.

**In scope**
- Sign-in through the system browser with OAuth 2.0 Authorization Code + PKCE and a loopback redirect (RFC 8252, RFC 7636).
- Token storage with Electron `safeStorage` and refresh-token rotation.
- Choosing and switching the organization in the app.
- Licence check and the signed offline licence (7-day grace, configurable).
- Read-only mode for expired trials and organizations in `read_only`, and the warning state for `past_due`.
- Minimum supported version and forced update.
- Sign out, and sign out of all devices.
- First run when the computer already has local projects (hand-off to [workflow 04](04-cloud-sync-and-migration.md)).
- Development builds that keep using a personal Claude login.

**Not in scope**
- Sign-up, password reset and web sign-in: [workflow 01](01-signup-organization-trial.md).
- How removal and role changes are made: [workflow 02](02-team-invites-and-roles.md). This workflow covers how the desktop reacts.
- Moving local projects into an organization and the sync engine: [workflow 04](04-cloud-sync-and-migration.md).
- AI gateway tokens and usage limits: [workflow 07](07-ai-gateway-and-usage.md).
- Billing transitions (`past_due` grace length, payment): [workflow 06](06-subscription-and-billing.md).
- Building, signing and publishing updates: [workflow 09](09-release-and-deployment.md).

## 2. Actors

| Actor | Description |
|---|---|
| Desktop user | Owner, Admin, QA Lead or QA Tester of one or more organizations |
| Desktop main process | Electron main process. Holds tokens, runs the loopback listener, the licence check and the sync client |
| Desktop renderer | React UI. Never holds cloud tokens. Talks only to the local API |
| Local API | Fastify on `127.0.0.1`. Gains the signed-in user and current organization as context |
| Agent | Claude Code CLI with the MobPilot MCP server. Gets only an AI gateway token, never a cloud token |
| System browser | The user's default browser, opened with Electron `shell.openExternal` |
| Cloud API | `auth`, `orgs`, `members`, `billing` modules, the authorization server for the desktop client |
| Identity provider | Checks the password, MFA and social login behind the cloud API (Decision D3) |
| Developer | MobPilot team member running a development build |

## 3. Preconditions

1. The desktop app is installed and has network access to the cloud API (except in the offline flows).
2. The user has a verified MobPilot account ([workflow 01](01-signup-organization-trial.md)).
3. The desktop client is registered in the cloud API as a public client (`client_id = mobpilot-desktop`) with redirect URI `http://127.0.0.1/callback` on any port (RFC 8252 section 7.3).
4. The licence public keys (current and next) are built into the app.
5. `app_versions` has a row for each published version with its channel and `min_supported`.

## 4. Main flow

### 4.1 Sign in

1. The user opens the app. No session is stored, so the app shows **Sign in to MobPilot** with one button, **Sign in with your browser**, and a link **Create an account**.
2. The user clicks the button. The main process:
   - creates a `code_verifier` (64 random characters) and `code_challenge = BASE64URL(SHA-256(code_verifier))`;
   - creates a random `state` (32 bytes);
   - starts an HTTP listener on `127.0.0.1` on a port chosen by the operating system, path `/callback`, valid for 5 minutes.
3. The main process opens the system browser at `GET /cloud/v1/auth/authorize` with `client_id`, `redirect_uri=http://127.0.0.1:<port>/callback`, `response_type=code`, `code_challenge`, `code_challenge_method=S256`, `state` and the app version.
4. The app shows "Continue in your browser" with **Cancel** and **Open the link again**.
5. In the browser the user signs in (or is already signed in on the web) and sees "Sign in to MobPilot desktop on [device name]?" with **Allow**.
6. The cloud API issues an authorization code (single use, valid 60 seconds, bound to the client, redirect URI and code challenge) and redirects the browser to `http://127.0.0.1:<port>/callback?code=...&state=...`.
7. The listener checks `state`, answers with a static page "You are signed in. You can close this tab and go back to MobPilot.", and closes.
8. The main process calls `POST /cloud/v1/auth/token` with `grant_type=authorization_code`, the code, the `code_verifier`, the redirect URI and the device name.
9. The cloud API checks the code and the verifier, creates a `sessions` row (`client = desktop`), and returns an access token (15 minutes), a refresh token (30 days), the user profile and the list of organizations.
10. The main process encrypts the refresh token with `safeStorage` and writes it to the user data folder. The access token stays in memory only.
11. The app brings its window to the front.

### 4.2 Choose the organization and get the licence

12. If the user has one organization where their role can use the desktop, it is selected. If they have several, the app shows the organization picker with the last used one selected (BR-12).
13. The main process calls `POST /cloud/v1/auth/switch-org` with the chosen `org_id`.
14. The cloud API checks the active membership, the role, the organization status and the client version, and returns an access token scoped to that organization plus a signed licence (BR-15).
15. The main process checks the licence signature with the built-in public key, stores the licence file, and sets the current user and organization in the local API context.
16. The app shows the organization's projects, the plan, the organization status and the remaining AI usage in the status bar ([SOW 5.3](../01-scope-of-work.md#53-desktop-app-integration)).
17. If the computer has local projects that are not in any organization, the app offers to move them ([workflow 04](04-cloud-sync-and-migration.md)). See A7.

### 4.3 While the app runs

18. About 2 minutes before the access token expires, the main process calls `POST /cloud/v1/auth/token` with `grant_type=refresh_token`. The response has a new access token, a new refresh token (the old one stops working) and a fresh licence.
19. The new refresh token is encrypted and written to disk before it is used (BR-08).
20. Every cloud response is checked for `403 membership_removed`, `401 session_revoked`, `403 org_read_only`, `403 org_suspended` and `426 client_update_required`. The app reacts at once (section 5) and does not wait for the next refresh.

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant D as Desktop main process
  participant L as Loopback listener 127.0.0.1
  participant B as System browser
  participant API as Cloud API
  participant IDP as Identity provider

  U->>D: Sign in with your browser
  D->>D: Create code_verifier, code_challenge S256, state
  D->>L: Listen on random port, path /callback, 5 min
  D->>B: Open /cloud/v1/auth/authorize with challenge and state
  B->>API: GET /auth/authorize
  API->>IDP: Check password and MFA
  IDP-->>API: User subject
  API-->>B: Allow MobPilot desktop on this device?
  U->>B: Allow
  API-->>B: Redirect to 127.0.0.1 callback with code and state
  B->>L: GET /callback?code&state
  L-->>B: Static page You are signed in
  L->>D: Code, state matches
  D->>API: POST /auth/token, code and code_verifier
  API->>API: Check code, verifier, redirect URI, create session
  API-->>D: Access token 15 min, refresh token 30 days, orgs
  D->>D: Encrypt refresh token with safeStorage
  U->>D: Choose organization
  D->>API: POST /auth/switch-org
  API->>API: Check membership, role, org status, version
  API-->>D: Org access token and signed licence
  D->>D: Verify licence signature, set local API context
  loop Every 13 minutes
    D->>API: POST /auth/token refresh_token
    API-->>D: New access token, new refresh token, new licence
  end
```

### 4.4 Sign out (detail of A8)

1. The user opens the account menu and clicks **Sign out**.
2. If an agent session or a run is active, the app asks to stop it first.
3. If the outbox has unsynced changes, the app shows "12 changes in Acme QA are not synced. **Sync now** or **Sign out anyway**". Changes kept by **Sign out anyway** stay on this computer and sync the next time the same user signs in to that organization.
4. The main process calls `POST /cloud/v1/auth/logout`, revokes the agent's gateway tokens, deletes the stored refresh token and licence, clears the access token from memory, and clears the local API context.
5. If the computer is offline, the stored tokens are deleted at once and the logout call is sent at the next start of the app that has a network.
6. Local project data stays on disk and is shown again only to a user who signs in with access to that organization (see Q4).

### 4.5 Sign out of all devices (detail of A10)

1. The user opens **Account > Devices** in the app or the portal. The list shows each session with device name, client (web or desktop), last active time and approximate location.
2. The user clicks **Sign out of all devices**, or **Sign out** on one session.
3. The cloud API sets `revoked_at` on the selected sessions and writes `session.revoked_all` or `session.revoked`.
4. Web sessions stop at the next request. Other desktops stop at their next cloud call, within 15 minutes, and also lock the organization data shown in the app.

### 4.6 Development builds (detail of A13)

1. A development build is made with a build-time flag (proposed name `MOBPILOT_BUILD_CHANNEL=dev`). The flag is compiled in. Release builds (beta and stable) do not read it from the environment or from settings (BR-25).
2. Cloud sign-in in a development build points at the local, dev or staging cloud ([architecture section 4](../02-target-architecture.md#4-environments)), with its own client id `mobpilot-desktop-dev`. The production cloud refuses that client id.
3. The agent starts the Claude Code CLI as it does today, with the developer's own Claude login, and without the gateway URL or a gateway token. AI usage is not metered by MobPilot.
4. The licence check, organization switcher and read-only rules still run against the dev or staging cloud, so these code paths are tested.
5. The app shows a permanent banner: "Development build. AI uses your personal Claude login. Not for customer work".

## 5. Alternative and error flows

### Sign-in

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A1 | User has exactly one organization where they can use the desktop | Selected without a picker | Projects of that organization |
| A2 | User has several organizations | Picker with name, role, status. Last used is selected | Organization picker. Read-only and suspended organizations are marked |
| A3 | User has no organization | No org token is issued. App offers two links | "You are not in an organization yet. Create one on the web, or ask your admin for an invitation" |
| A15 | The browser does not open | App shows the sign-in URL with a **Copy link** button. The code still comes back through the loopback listener, so no code is typed | "Your browser did not open. Copy this link into your browser" |
| E1 | User closes the browser, clicks **Cancel**, or 5 minutes pass | Listener closes. Verifier and state are discarded | "Sign-in was cancelled or timed out. Try again" |
| E2 | Callback `state` does not match, or a second request arrives | Request ignored with 400. The listener keeps waiting for the right one until the 5 minutes end. Audit not written (local event), counter logged | Nothing changes in the app. The browser tab shows "This sign-in link is not valid" |
| E3 | Code expired (over 60 seconds), already used, or the verifier is wrong | Token call fails with 400 `invalid_grant`. Audit `auth.code_exchange_failed` | "Sign-in did not complete. Try again" |
| E4 | The listener cannot start (port refused by security software) | App retries with a new port 3 times, then stops | "MobPilot could not receive the sign-in response. Check that security software allows MobPilot on 127.0.0.1" with a help link |
| E15 | Email not verified | Authorization stops in the browser | Browser: "Verify your email first". App: E1 after the user closes it |
| E16 | Account locked (failed sign-ins or by Super Admin) | Authorization refused in the browser ([workflow 01](01-signup-organization-trial.md) E9, E10) | Browser shows the lock message. App: E1 |

### Organizations and roles

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A4 | User switches organization from the switcher in the top bar | The app tries to push pending changes for up to 30 seconds, then calls `switch-org`, gets a new token and licence, and changes the local API context. Pending changes that did not go up stay in that organization's outbox and sync the next time it is selected | Switcher, then the new organization's projects. Status bar shows "3 changes in Acme QA not synced yet" if any are left |
| E17 | Switch requested while an agent session or a test run is active | Switch refused until it finishes or the user stops it | "Stop the running session in Checkout App before switching organization" |
| A9 | The user is removed from the current organization ([workflow 02](02-team-invites-and-roles.md)) | Detected at the next cloud call (403 `membership_removed`) or at the next refresh, within 15 minutes. The app stops agent sessions and runs for that organization, revokes their gateway tokens, locks the organization's local data, and opens the picker | "You no longer have access to Acme QA. Your other organizations are still available" |
| A14 | The user's role changes | The next refresh returns a licence with the new role. The local API applies it at once. Open screens that are no longer allowed close | "Your role in Acme QA is now QA Tester" |
| E7 | The user's only role in the chosen organization is Viewer / Client | No desktop licence is issued for that organization (BR-17) | "Viewers use the web portal. Open the portal". The organization is shown in the switcher but cannot be opened |

### Licence and organization status

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A5 | App starts with no network and a valid licence | App opens with the stored licence. Local work continues: viewing, editing, running saved scripts. Agent sessions need the AI gateway and are not available offline. Changes queue in the outbox | Status bar: "Offline. Changes will sync when you reconnect" |
| A6 | Offline and 2 days or less of offline grace left | Banner each day, and at app start | "Connect to the internet within 2 days to keep using MobPilot. After [date and time] the app becomes read-only until it can check your licence" |
| A16 | Organization is `past_due` | The app keeps full access during the billing grace set in [workflow 06](06-subscription-and-billing.md). The licence carries `org_status = past_due` | Owner: "Payment failed. Update your payment method" with a link. Others: "There is a billing problem with Acme QA. Your Owner has been told" |
| A11 | The organization becomes `active` while the app is open in read-only mode | Next refresh (within 15 minutes) or **Check again** returns an active licence | Read-only banner disappears. No restart needed |
| E8 | Organization is `read_only` (trial ended or billing grace ended) | The app opens in read-only mode (BR-21). The outbox is kept and syncs after the organization is active again | "Acme QA is read-only because the trial ended. Choose a plan" (Owner) or "Ask your Owner to choose a plan" (others). Link to the upgrade page in the portal |
| E9 | Organization is `suspended` | No access to that organization in the app. Local data stays on disk but is not shown | "Acme QA is suspended. Contact support" |
| E14 | Organization is `deleted` | Same as A9. The app offers to remove the organization's local data from this computer | "Acme QA was deleted by its Owner" |
| E10 | Offline grace has ended | The app switches to read-only mode until a licence check succeeds | "MobPilot could not check your licence for 7 days. Connect to the internet to continue. You can still view your projects" with **Check again** |
| E11 | Licence signature invalid, licence for another user or organization, or the clock was moved back more than 5 minutes before the last time seen from the server | The licence is treated as missing. The app needs an online check | "MobPilot needs to check your licence online" |

### Sessions and tokens

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A8 | User signs out | See section 4.4 below | Sign-in screen |
| A10 | User signs out of all devices (from the desktop or the web) | All sessions of the user are revoked. Web ends at once. Other desktops get 401 `session_revoked` at their next cloud call or refresh, within 15 minutes | This desktop: sign-in screen. Others: "You were signed out on all devices. Sign in again" |
| E5 | A refresh token that was already rotated is used again, outside the 30-second retry window (BR-09) | The cloud API treats this as theft: revokes the whole session, writes `session.refresh_reuse_detected`, emails the user | "For your security you were signed out. Sign in again". Email: "We signed you out of MobPilot desktop on [device]" |
| E6 | Refresh token expired (no use for 30 days) or the session was revoked (password reset, admin lock, sign out of all devices) | 401. Stored token deleted | "Your session has ended. Sign in again" |
| E13 | `safeStorage` cannot encrypt (on Linux, `safeStorage.getSelectedStorageBackend()` returns `basic_text` because no keyring is running) | The refresh token is kept in memory only. The user signs in again at each app start | One-time notice: "No secure key store was found. You will be asked to sign in each time MobPilot starts. Install or unlock a keyring (for example GNOME Keyring or KWallet) to stay signed in" |

### Versions

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A12 | A newer version exists but this one is still supported | Normal use. Auto-update downloads it in the background where available ([workflow 09](09-release-and-deployment.md)) | "Version 1.6.0 is ready. Restart to update" |
| E12 | This version is below `min_supported` for its channel | Every cloud call returns `426 client_update_required`. Sign-in, licence refresh, sync and agent sessions stop. Local projects open read-only. The outbox is kept and syncs after the update | Full-screen notice: "This version (1.4.2) is no longer supported. Update to 1.6.0 or later to continue" with **Update now** (auto-update) or **Download** (link to the downloads page until auto-update ships in S3). **View projects (read-only)** is also offered |

### First run and development builds

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A7 | The computer has local projects from the pre-SaaS app | After the organization is chosen, the app offers the migration. Choosing **Later** keeps the local projects on disk, untouched and outside every organization. Details, checks and conflict handling are in [workflow 04](04-cloud-sync-and-migration.md) | "We found 4 projects on this computer. Move them into Acme QA?" with **Review and move** and **Later**. A reminder stays in **Settings > Local projects** |
| A13 | Development build | See section 4.6 | "Development build" banner |

## 6. Business rules

| Id | Rule |
|---|---|
| BR-01 | The desktop never asks for or receives the user's password. Sign-in happens only in the system browser. Embedded browser windows are not used for sign-in (RFC 8252 section 8.12) |
| BR-02 | The loopback redirect uses the IP literal `127.0.0.1`, not `localhost`, a port chosen by the operating system, and the path `/callback`. The listener accepts one valid callback and closes after it or after 5 minutes |
| BR-03 | PKCE uses method `S256` only. `plain` is refused. The `code_verifier` is 64 characters from the unreserved set (RFC 7636) and is never written to disk |
| BR-04 | The authorization code is single use, valid 60 seconds, and bound to `client_id`, `redirect_uri` and `code_challenge`. A second use revokes any tokens issued from it |
| BR-05 | Access token: JWT, 15 minutes, includes `user_id`, `org_id`, `role` and the session id `sid`. It lives only in the main process memory |
| BR-06 | Refresh token: opaque, rotated on every use, valid 30 days from its last use. Stored only encrypted with `safeStorage` (Windows DPAPI, Linux keyring). The cloud stores only its hash |
| BR-07 | The renderer, the agent, the MCP server and the logs never see the access or refresh token. The local API reads the session state from the main process |
| BR-08 | The main process runs one refresh at a time. It writes the new refresh token to disk before using the new access token |
| BR-09 | Reuse of a rotated refresh token revokes the whole session (E5). Exception: if the same previous token is presented again within 30 seconds of rotation and the new token has not been used yet, the cloud returns the same new token pair. This covers a response lost on a bad network (proposed, see Q2) |
| BR-10 | The cloud API checks on every request that the session is not revoked and that the membership is active, with a cache of at most 10 seconds ([workflow 02](02-team-invites-and-roles.md) BR-19). So the cloud stops serving a removed or signed-out desktop at once; the 15-minute bound is for the app to notice when it makes no other cloud call |
| BR-11 | The desktop refreshes the access token about 2 minutes before expiry, and at app start, wake from sleep and network reconnect |
| BR-12 | The last used organization is remembered per user on the cloud (shared with the web, [workflow 01](01-signup-organization-trial.md) BR-19) and per computer. The computer's value wins on the desktop |
| BR-13 | Each organization's local data is kept apart on the computer (proposed: one local database and evidence folder per organization, defined in [workflow 04](04-cloud-sync-and-migration.md)). The local API refuses any project id that does not belong to the current organization |
| BR-14 | Switching organization is not allowed while an agent session or test run is active (E17) |
| BR-15 | The licence is a signed token (proposed: JWS with Ed25519, key id in the header). It holds: `licence_id`, `user_id`, `org_id`, `session_id`, `role`, project ids the user can open, `org_status`, `plan_id`, feature flags, `trial_ends_at`, `issued_at`, `offline_until`, `min_supported_version`. It is not secret, but any change breaks the signature |
| BR-16 | `offline_until = issued_at + offline grace`. Grace is 7 days by default, set per plan in `plans.features.offline_grace_days`, range 0 to 30 days. A Super Admin can override it per organization (proposed). For a trial organization `offline_until` is never later than `trial_ends_at` |
| BR-17 | A licence is issued only for roles Owner, Admin, QA Lead and QA Tester. Viewer / Client uses the web portal only. A user whose org role is Viewer cannot use the desktop for that organization even if a project override exists |
| BR-18 | A fresh licence comes with every token refresh, so an online app is never more than 15 minutes behind the cloud on status and role |
| BR-19 | The app keeps the latest server time it has seen. If the computer clock is more than 5 minutes earlier than that, the stored licence is not trusted (E11). `offline_until` is compared with the later of the computer clock and the latest server time |
| BR-20 | Organization status in the app: `trial` and `active` give full use. `past_due` gives full use with a warning during the billing grace ([workflow 06](06-subscription-and-billing.md)). `read_only` gives read-only mode. `suspended` and `deleted` give no access |
| BR-21 | Read-only mode in the desktop: users can open projects, view and search test cases, requirements, runs, bugs and evidence, and export PDF reports. They cannot create, edit or delete data, start agent sessions, run scripts, record evidence, or push changes. Pulling changes from the cloud continues. Same rules as the web ([workflow 01](01-signup-organization-trial.md) BR-14) |
| BR-22 | Changes already in the outbox when the app goes read-only are kept, not deleted, and pushed when the organization can be written again. The server applies its usual checks then ([data model section 6](../03-data-model-and-permissions.md#6-how-permissions-are-enforced)) |
| BR-23 | Every cloud request sends the header `MobPilot-Client: desktop/<version> (<channel>; <os>)`. If the version is below `app_versions.min_supported` for that channel, the API answers `426` with the minimum version and the download URL |
| BR-24 | Sign out revokes only the current session. Sign out of all devices revokes every session of the user on web and desktop. A password reset does the same ([workflow 01](01-signup-organization-trial.md) BR-05) |
| BR-25 | Personal Claude login is used only in development builds. Release builds always start the agent with the AI gateway URL and a gateway token ([workflow 07](07-ai-gateway-and-usage.md)) and refuse to start the agent if the gateway token is missing. A CI check confirms the release artefacts have the development flag off |
| BR-26 | On first sign-in on a computer that has local projects outside any organization, the app offers migration but never moves data without the user's confirmation ([workflow 04](04-cloud-sync-and-migration.md)) |

## 7. States

### 7.1 Desktop app access state

```mermaid
stateDiagram-v2
  [*] --> signed_out
  signed_out --> authorizing : Sign in with your browser
  authorizing --> signed_out : cancelled, timed out, error
  authorizing --> choosing_org : tokens received
  choosing_org --> licensed : licence for trial, active or past_due
  choosing_org --> read_only : licence for read_only org
  choosing_org --> no_access : viewer only, suspended or no org
  licensed --> offline_grace : network lost
  offline_grace --> licensed : licence refreshed
  offline_grace --> read_only : offline_until passed
  licensed --> read_only : org becomes read_only
  read_only --> licensed : org active and licence refreshed
  licensed --> choosing_org : switch org or removed from org
  read_only --> choosing_org : switch org or removed from org
  licensed --> update_required : 426 from cloud
  read_only --> update_required : 426 from cloud
  update_required --> signed_out : app updated and restarted
  licensed --> signed_out : sign out or session revoked
  read_only --> signed_out : sign out or session revoked
  no_access --> choosing_org : pick another org
  no_access --> signed_out : sign out
```

### 7.2 Cloud session (refresh token)

```mermaid
stateDiagram-v2
  [*] --> active : code exchanged
  active --> active : refresh, token rotated
  active --> revoked : sign out
  active --> revoked : sign out of all devices
  active --> revoked : password reset or account deleted
  active --> revoked : rotated token reused
  active --> expired : 30 days without use
  revoked --> [*]
  expired --> [*]
```

## 8. API endpoints (proposed)

All paths are under `/cloud/v1`. The token and authorize endpoints are shared with the web portal ([workflow 01](01-signup-organization-trial.md)).

| Method | Path | Who can call | Purpose |
|---|---|---|---|
| GET | `/cloud/v1/auth/authorize` | System browser | Start sign-in. Parameters: `client_id`, `redirect_uri`, `response_type=code`, `code_challenge`, `code_challenge_method=S256`, `state` |
| POST | `/cloud/v1/auth/token` | Desktop main process | `grant_type=authorization_code` (code, `code_verifier`, `redirect_uri`, device name) or `grant_type=refresh_token`. Returns tokens and, when an organization is selected, the licence |
| POST | `/cloud/v1/auth/switch-org` | Signed-in user with an active membership and a desktop role in the target org | Access token for that organization and its licence |
| GET | `/cloud/v1/licence` | Signed-in desktop session with an org token | Current signed licence, for **Check again** |
| GET | `/cloud/v1/public/licence-keys` | Public | Current and next licence public keys with key ids, for key rotation |
| GET | `/cloud/v1/me/organizations` | Signed-in user | Organizations with role, status and whether the desktop can open them |
| POST | `/cloud/v1/auth/logout` | Signed-in user | Revoke the current session |
| GET | `/cloud/v1/me/sessions` | Signed-in user | List own sessions: device, client, last active, approximate location |
| DELETE | `/cloud/v1/me/sessions/{session_id}` | Signed-in user, own sessions only | Revoke one session |
| POST | `/cloud/v1/me/sessions/revoke-all` | Signed-in user, recent sign-in | Revoke all sessions, including the current one |
| GET | `/cloud/v1/public/app-versions/latest` | Public | Latest version and `min_supported` for a channel and OS |

## 9. Data touched

| Table | When | Columns that change |
|---|---|---|
| `sessions` | Code exchange | New row: `user_id`, `refresh_token_hash`, `device_name`, `client = desktop`, `ip`, `last_seen_at`. Proposed new columns: `created_at`, `expires_at`, `current_org_id`, `previous_refresh_token_hash`, `rotated_at`, `client_version`, `os` |
| `sessions` | Refresh | `refresh_token_hash`, `previous_refresh_token_hash`, `rotated_at`, `expires_at`, `last_seen_at`, `ip`, `client_version` |
| `sessions` | Switch organization | `current_org_id` |
| `sessions` | Sign out, revoke, reuse detected | `revoked_at` |
| `users` | Switch organization | Proposed `last_org_id` ([workflow 01](01-signup-organization-trial.md)) |
| `memberships`, `project_members` | Licence and every request | Read only: role, status, project list |
| `organizations` | Licence | Read only: `status`, `trial_ends_at` |
| `subscriptions`, `plans` | Licence | Read only: plan, `features.offline_grace_days`, status |
| `app_versions` | Every request and update check | Read only: `version`, `channel`, `min_supported`, `notes_url` |
| `audit_log` | Events in section 11 | New rows (insert-only) |

Not stored in Postgres: authorization codes (cache, 60 seconds, hashed), the licence (signed and returned, not kept; its id is logged), the licence private key (AWS KMS or Secrets Manager).

On the desktop (proposed): the encrypted refresh token and the last licence in the user data folder, the latest server time, and the last used organization. The access token is kept in memory only.

## 10. Emails and notifications

| Event | To | Channel | Content |
|---|---|---|---|
| New desktop sign-in | User | Email | Device name, operating system, approximate location, time. "Not you? Sign out of all devices and reset your password" |
| Refresh token reuse detected | User | Email | "We signed you out of MobPilot desktop on [device] because your session was used from two places". Link to reset the password |
| Signed out of all devices | User | Email | Time and the device that asked for it |
| Offline grace ending | User | In-app | From 2 days before `offline_until` (A6) |
| Read-only, suspended, past due | User | In-app | Banners in A16, E8, E9 |
| Update available, update required | User | In-app | A12, E12 |
| Removed from organization | User | In-app on the desktop. Email from [workflow 02](02-team-invites-and-roles.md) | A9 |

## 11. Security and abuse checks

**Rate limits (proposed, configurable)**

| Action | Limit |
|---|---|
| `GET /auth/authorize` | 10 per IP per minute |
| `POST /auth/token` | 10 per session per minute, 100 per IP per minute. Failed code exchanges: 10 per IP per 15 minutes |
| `POST /auth/switch-org` | 30 per session per minute |
| `GET /licence` | 60 per session per hour |
| `POST /me/sessions/revoke-all` | 5 per user per hour |

**Authorization code flow**
- Public client: no client secret is shipped in the app. PKCE `S256` protects the code from other apps on the computer that might see the redirect.
- `state` protects against a forged callback. The listener checks it before doing anything.
- The authorize endpoint accepts a loopback redirect only for the desktop client id, only for host `127.0.0.1` and path `/callback`. Any other redirect is refused without redirecting.
- The consent page shows the device name and the app version so a user can spot a sign-in they did not start.
- `shell.openExternal` is called only with an `https` URL on our own auth domain. The app checks the URL before opening it.
- The callback page is static, has no script, and sets `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

**Token handling**
- Tokens are never logged by the desktop, the local API, the cloud API or crash reports. Log redaction covers `Authorization` headers and fields named `*token*`.
- The refresh token is encrypted with `safeStorage`. If only `basic_text` is available, it is not written to disk (E13).
- Refresh-token rotation with reuse detection (BR-09). Each rotation and each reuse is tied to one `sessions` row.
- The agent gets only a short-lived gateway token for its session, never a cloud token ([workflow 07](07-ai-gateway-and-usage.md)).
- The local API keeps its per-launch random token and binds only to `127.0.0.1`. The SaaS change adds user and organization context but no new way in.

**Licence integrity**
- The licence is checked with the public key built into the app. The private key never leaves the cloud key store.
- Two public keys are built in (current and next) so keys can rotate without breaking offline users.
- Clock moved back: BR-19.
- A licence is bound to a user, an organization and a session. A licence copied to another computer does not work there without that session's refresh token.
- A changed app could skip the licence check. The cloud is the real gate: sync, the AI gateway and every cloud route check membership and organization status on the server ([architecture principle 4](../02-target-architecture.md#1-principles)). The offline licence only governs local, offline use.

**Isolation**
- The org token works only for its `org_id`. A desktop request for another organization's project gets 403 and `access.denied_cross_org`.
- The local API refuses project ids from other organizations (BR-13), so switching organization cannot show the previous organization's data.

**Audit log entries**

| Action | Details |
|---|---|
| `user.signed_in` | Client `desktop`, device name, app version, IP |
| `auth.code_exchange_failed` | Reason (expired, reused, verifier mismatch) |
| `session.revoked`, `session.revoked_all` | Which sessions, who asked |
| `session.refresh_reuse_detected` | Session id, both IPs. Alerts Super Admin after 3 in an hour across the platform for one user |
| `licence.refused` | Reason: viewer only, suspended, deleted, no membership, version too old |
| `access.denied_cross_org` | Route, caller |

## 12. Acceptance criteria

| Id | Scenario |
|---|---|
| WF03-AC-01 | **Given** a verified user with one organization, **when** they click **Sign in with your browser** and sign in in the browser, **then** the app shows that organization's projects without the user copying any code ([SOW 5.3](../01-scope-of-work.md#53-desktop-app-integration)) |
| WF03-AC-02 | **Given** the sign-in flow, **when** the network traffic and the app's files are checked, **then** the password never reaches the app, the authorize request uses `code_challenge_method=S256`, and the redirect URI is `http://127.0.0.1:<port>/callback` |
| WF03-AC-03 | **Given** a callback with a wrong `state`, **when** it reaches the listener, **then** no token request is made and the app stays on the sign-in screen |
| WF03-AC-04 | **Given** an authorization code, **when** it is exchanged a second time, or after 60 seconds, or with a different `code_verifier`, **then** the exchange fails with `invalid_grant` |
| WF03-AC-05 | **Given** a signed-in app on Windows, **when** the user data folder is searched, **then** the refresh token is present only in encrypted form, and no access token is on disk |
| WF03-AC-06 | **Given** a signed-in app, **when** the app, local API and cloud API logs and a crash report are searched, **then** no access or refresh token appears |
| WF03-AC-07 | **Given** a signed-in app, **when** 15 minutes pass, **then** the app has refreshed the token, the old refresh token no longer works, and the user saw nothing |
| WF03-AC-08 | **Given** a refresh token that was rotated 5 minutes ago, **when** it is used again, **then** the session is revoked, the app asks the user to sign in again, the user gets an email, and `session.refresh_reuse_detected` is logged |
| WF03-AC-09 | **Given** a user with organizations A and B, **when** they switch from A to B, **then** only B's projects are visible, the local API refuses A's project ids, and a cloud call with the new token to an A route returns 403 |
| WF03-AC-10 | **Given** an agent session running in A, **when** the user tries to switch to B, **then** the switch is refused with a message to stop the session |
| WF03-AC-11 | **Given** a user whose only role in organization C is Viewer, **when** they choose C in the desktop, **then** no licence is issued and the app points them to the web portal |
| WF03-AC-12 | **Given** a member signed in on the desktop and online, **when** an Admin removes them, **then** within 15 minutes the app stops their agent sessions in that organization, hides its data and opens the picker, and their other organizations still work |
| WF03-AC-13 | **Given** a trial organization whose trial has ended, **when** a QA Tester opens the desktop, **then** the app opens read-only, they can view and export a report, editing a test case and starting an agent session are blocked, and the upgrade link opens the portal |
| WF03-AC-14 | **Given** the app in read-only mode with 3 changes in the outbox, **when** the Owner pays and the next refresh happens, **then** the app returns to full use without a restart and the 3 changes sync |
| WF03-AC-15 | **Given** an organization in `past_due` inside its billing grace, **when** a QA Tester runs a test, **then** it runs and a billing banner is shown |
| WF03-AC-16 | **Given** a valid licence with default settings, **when** the app runs offline for 6 days, **then** local work and saved scripts work; **and when** the 7-day grace passes, **then** the app becomes read-only until a licence check succeeds |
| WF03-AC-17 | **Given** a plan with `offline_grace_days = 2`, **when** the app is offline for 3 days, **then** it is read-only from the end of day 2 |
| WF03-AC-18 | **Given** a trial ending in 3 days, **when** the app goes offline, **then** the licence's `offline_until` is the trial end, not 7 days later |
| WF03-AC-19 | **Given** a stored licence, **when** one byte of it is changed, or the computer clock is set back by a day, **then** the app does not accept it and asks for an online check |
| WF03-AC-20 | **Given** `min_supported` for the stable channel is raised above the installed version, **when** the app makes its next cloud call, **then** it shows the update screen, sync and agent sessions stop, local projects open read-only, and the outbox is kept |
| WF03-AC-21 | **Given** a signed-in desktop with unsynced changes, **when** the user signs out with **Sign out anyway**, **then** the session is revoked on the cloud, the stored tokens are deleted, and the changes sync after the same user signs in again |
| WF03-AC-22 | **Given** a user signed in on the web and on two desktops, **when** they use **Sign out of all devices** on one desktop, **then** the web session ends at the next request and the other desktop asks for sign-in within 15 minutes |
| WF03-AC-23 | **Given** a computer with 4 local projects from the pre-SaaS app, **when** the user signs in for the first time and chooses **Later**, **then** the projects stay on disk unchanged, are not uploaded, and the reminder is in **Settings > Local projects** |
| WF03-AC-24 | **Given** a development build, **when** the agent starts, **then** it uses the developer's personal Claude login, the banner is shown, and signing in to the production cloud is refused |
| WF03-AC-25 | **Given** a stable or beta build with the environment variable `MOBPILOT_BUILD_CHANNEL=dev` set, **when** the agent starts, **then** it still uses the AI gateway and never the personal login |
| WF03-AC-26 | **Given** a Linux computer without a keyring, **when** the user signs in, **then** the notice in E13 is shown, no refresh token is written to disk, and the next app start asks for sign-in |
| WF03-AC-27 | **Given** an organization suspended by a Super Admin, **when** a member opens it in the desktop, **then** no project data is shown and the message says to contact support |

## 13. Open questions

| Id | Question | Proposed answer |
|---|---|---|
| Q1 | Is the 30-day refresh token lifetime sliding (30 days from last use) or absolute (30 days from sign-in)? The backbone only says "rotating, 30 days" | Sliding 30 days, with an absolute limit of 90 days after which the user signs in again |
| Q2 | Do we allow the 30-second retry window for a lost refresh response (BR-09)? It needs a `previous_refresh_token_hash` column | Yes. Without it, users on poor networks get signed out often |
| Q3 | A removed or signed-out member whose desktop is offline can keep working locally until `offline_until` (up to 7 days), although nothing they do will sync. Is that acceptable, or do some customers need a shorter grace? | Acceptable as the default. Enterprise can set grace to 0 or 1 day per organization |
| Q4 | On a shared computer, should sign-out remove the organization's local data? | Offer **Also remove this organization's data from this computer** at sign-out. Off by default. Decide with workflow 04 |
| Q5 | Should the desktop keep syncing the outbox of the previous organization in the background after a switch? | Not in MVP. Pending changes sync when that organization is selected again |
| Q6 | Should read-only mode allow running saved scripts without AI (no AI cost)? | No. Read-only means no new results, the same as the web |
| Q7 | Do development builds need a local-only mode with no cloud at all, for contributors without a dev cloud account? | Yes, with Docker Compose for the local cloud ([architecture section 4](../02-target-architecture.md#4-environments)) rather than a no-cloud mode, so licence code paths are always exercised |
| Q8 | Should `past_due` limit the desktop at all (for example no new agent sessions) before it becomes `read_only`? | No. Full use until the billing grace ends, as set in workflow 06 |
