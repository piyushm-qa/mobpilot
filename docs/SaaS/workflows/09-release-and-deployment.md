# Workflow 09: Release and deployment

| | |
|---|---|
| Version | 0.1 draft |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Related | [Scope of work](../01-scope-of-work.md) (sections 5.11, 7 D11, 12 D8), [Target architecture](../02-target-architecture.md) (sections 3.1, 4, 6), [Data model and permissions](../03-data-model-and-permissions.md) (section 2.3), [Workflow 08: Super Admin and support](08-super-admin-and-support.md), [Workflow 03: Desktop sign-in and licensing](03-desktop-sign-in-and-licensing.md) |

> **What was built first (16 Dec 2026, branch `admin-panel`).** Desktop updates for the office server, not the cloud release feed. Deviations from this document:
> - No electron-updater or publish feed. The server's `GET /api/app/update` offers the latest published release per platform; the app's own updater (`apps/desktop/src/main/updater/`) downloads it with resume and installs it.
> - Each release is signed with an Ed25519 release key kept on a USB stick (`npm run release:key`, `release:sign`). The app installs only a signed manifest that matches the file and is newer than itself. The Windows installer itself stays unsigned, so SmartScreen still warns on the first install.
> - The portable .exe and the AppImage are dropped: they can't update themselves. The .deb is packed by `scripts/pack-deb.mjs` and updated through `pkexec` or a shown `sudo apt install` command.
> - Releases are uploaded and published in the admin panel (optional or required). The office server is deployed with `deploy/office/install.ps1` and `update.ps1`, which keep `npm ci` with dev dependencies (the database scripts run on ts-node) and run the database scripts with `NODE_ENV=development` (they send no mail, and the staging checks are for the running server).
>
> **Moved to Supabase (17 Dec 2026, branch `supadb`).** The office server was replaced by the Supabase function `api` behind the website's address ([CLOUD_SERVER.md](../../CLOUD_SERVER.md)). `apps/new_api`, `deploy/office` and the office server guide were removed; the deviations above still apply.
>
> The rest of this document still describes the SaaS target.

## 1. Purpose and scope

This workflow defines how code moves from a developer's branch to customers: branching, CI, environments, infrastructure, database migrations, cloud deployment, desktop releases with auto-update, versioning and compatibility, monitoring, on-call, and backups.

**Today** (checked on 27 Nov 2026):
- The repository is hosted on a self-hosted GitLab (`gitlab.webmobtech.biz`). There is no CI pipeline in the repository.
- `apps/desktop/electron-builder.yml` builds Windows NSIS and portable (x64) and Linux AppImage and deb. It names the Windows publisher (`publisherName: WebMobTech`) but there is no signing certificate, no macOS target and no auto-update or publish configuration. The desktop version in `apps/desktop/package.json` is 2.0.0.
- Tests are Vitest unit tests and one Electron smoke script.
- Work for the SaaS version is on a long-lived `SaaS` branch.

In scope: everything above for the desktop app, cloud API, web portal, AI gateway and Super Admin console. Out of scope: the public website's Vercel deploys (they stay as they are, decision D9) except that the downloads page reads from the release feed.

## 2. Actors

| Actor | Role in this workflow |
|---|---|
| Developer | Works on feature branches, opens merge requests, writes migrations and tests |
| Reviewer | Another developer who approves merge requests |
| QA engineer | Owns the test suites in CI, runs release checks on staging and beta builds, signs off releases |
| Tech lead | Release manager: approves production deploys and desktop stable releases |
| DevOps | Owns GitLab runners, infrastructure as code, secrets, monitoring, backups, on-call setup |
| Product and QA lead | Approves release scope and release notes |
| GitLab CI | Runs pipelines on merge requests, `main` and tags |
| AWS (ECS, RDS, S3, CloudFront, Secrets Manager) | Hosts the cloud environments |
| Update feed (S3 + CloudFront) | Serves installers and electron-updater channel files |
| Desktop app | Checks for updates, downloads, installs, enforces `min_supported` |
| On-call engineer | Responds to alerts in production |

## 3. Preconditions

1. GitLab runners are registered: Linux Docker runners for most jobs, and a Windows runner for Windows builds and signing (native modules are built per platform). A macOS runner only if decision D8 is approved.
2. A Windows code-signing certificate is bought. Current CA rules require the private key to be in a hardware security module, so signing uses a cloud HSM signing service or a USB token on the Windows runner (choice in open question 2).
3. AWS accounts exist for dev, staging and production (separate accounts proposed), with Terraform or AWS CDK state storage.
4. CI variables for secrets are masked and protected (available only on protected branches and tags). Long-lived AWS keys are not stored in GitLab; jobs use OIDC to assume a deploy role per environment.
5. The `SaaS` branch is merged into `main`, and from then on SaaS work uses short-lived feature branches.

## 4. Main flow

### 4.1 Change to production (cloud) and to customers (desktop)

1. The developer creates a feature branch from `main`: `feature/<ticket>-<short-name>` (or `fix/...`).
2. The developer pushes and opens a merge request. The merge request pipeline runs: lint, typecheck, unit, integration, tenant-isolation suite, sync suite, migration check, security scans, and a desktop build without signing.
3. One reviewer approves. The QA engineer reviews test changes for features with acceptance criteria. All jobs must pass; there is no merge with a failing or skipped required job.
4. The merge request is merged into `main` (squash merge). The `main` pipeline runs the same checks, builds container images tagged with the commit SHA, and deploys to **dev** automatically.
5. To release the cloud, the tech lead creates tag `cloud-vX.Y.Z` on a green `main` commit. The tag pipeline deploys the same images to **staging**, runs migrations, smoke tests and the end-to-end suite against staging (including payment sandbox and gateway with a low spend cap).
6. The QA engineer runs the release checklist (section 6, BR-17) on staging and records sign-off in the merge request or release issue.
7. The tech lead approves the manual **production** job. Migrations run first (expand step only), then the new version rolls out. Health checks and alarms are watched for 30 minutes.
8. To release the desktop, the tech lead creates tag `desktop-vX.Y.Z`. The tag pipeline builds and signs the Windows installer, builds Linux AppImage and deb, generates checksums and update metadata, and publishes to the **beta** channel.
9. Beta users (our team and beta organizations) receive the update. After at least 3 days on beta with no open critical or high bugs, the tech lead promotes the same files to **stable** with a staged rollout: 10%, then 50% after 24 hours, then 100% after another 48 hours if crash and error rates stay normal.
10. The release is recorded in `app_versions` (version, channel, release date, release notes link). If needed, the Super Admin raises `min_supported` ([workflow 08](08-super-admin-and-support.md), A11).

```mermaid
flowchart TD
  A[Feature branch from main] --> B[Merge request]
  B --> C{MR pipeline<br/>lint, typecheck, unit,<br/>integration, tenant isolation,<br/>sync, migration check, scans,<br/>unsigned desktop build}
  C -- fail --> A
  C -- pass --> D[Review approved]
  D --> E[Merge to main]
  E --> F[main pipeline: same checks,<br/>build images by commit SHA]
  F --> G[Auto deploy to dev]
  G --> H{Cloud release?}
  H -- tag cloud-vX.Y.Z --> I[Deploy same images to staging<br/>migrations, smoke, E2E, payment sandbox]
  I --> J{QA release checklist<br/>signed off?}
  J -- no --> A
  J -- yes --> K[Manual approval by tech lead]
  K --> L[Prod: backup snapshot,<br/>expand migrations,<br/>rolling or blue/green deploy]
  L --> M{Health OK for 30 min?}
  M -- no --> N[Roll back to previous task definition]
  M -- yes --> O[Release done, contract migrations later]
  G --> P{Desktop release?}
  P -- tag desktop-vX.Y.Z --> Q[Build Windows on Windows runner and sign,<br/>build AppImage and deb,<br/>optional macOS if D8]
  Q --> R[Publish to beta channel]
  R --> S{3 days on beta,<br/>no critical or high bugs?}
  S -- no --> T[Fix forward: new patch version]
  T --> Q
  S -- yes --> U[Promote to stable: 10% then 50% then 100%]
  U --> V{Crash or error rate up?}
  V -- yes --> W[Stop rollout, pull release,<br/>publish fixed patch]
  V -- no --> X[Record in app_versions,<br/>optionally raise min_supported]
```

## 5. Alternative and error flows

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A1 | Hotfix for production cloud | Branch `hotfix/<ticket>` from the production tag, fix, merge request with the full pipeline, tag `cloud-vX.Y.(Z+1)`, staging smoke only, then production. The fix is merged back to `main` | Nothing, or a short maintenance notice |
| A2 | Hotfix for desktop | Same as A1 with tag `desktop-vX.Y.(Z+1)`. A security fix may skip the 3-day beta wait with a second approver and go to stable at 100% | Update notice in the app |
| A3 | Forced update (`min_supported` raised) | At start, at sign-in and every 6 hours the app checks `GET /cloud/v1/app/version-policy`. Below `min_supported`, sync and agent sessions are blocked until the app updates; local data stays safe and viewing still works | "A required update is available. Update now to continue syncing and testing." with an Update button |
| A4 | Optional update | Update downloads in the background and installs on the next restart | "Version X.Y.Z is ready. Restart to update." |
| A5 | Portable Windows build or deb package | electron-updater does not update the portable build; deb support depends on the updater version (open question 4). The app checks the feed and links to the downloads page | "A new version is available. Download it from <downloads page>." |
| A6 | macOS build (only if D8 approved) | Built on a macOS runner, signed with a Developer ID certificate and notarized by Apple. Same channels and rollout | Same as Windows |
| A7 | Database migration needs a destructive change | Use expand and contract: release N adds the new column or table and writes both; release N+1 moves reads; release N+2 (at least 7 days later) drops the old one | Nothing |
| A8 | Infrastructure change | Terraform or CDK plan runs in the merge request and is posted as a comment. Apply runs per environment in order dev, staging, production, production with manual approval | Nothing |
| E1 | Required CI job fails on a merge request | Merge is blocked. Flaky tests are quarantined only with an issue and an owner, and at most 14 days | Developer sees the failed job |
| E2 | Tenant-isolation suite fails on `main` | Treated as a release blocker. No cloud tag can be created on a commit with a failed isolation job. Tech lead is notified | Pipeline red, notification |
| E3 | Production deploy fails health checks | ECS rolls back to the previous task definition automatically (deployment circuit breaker) or traffic is switched back to blue. On-call is paged | Possible short errors; status page if over 5 minutes |
| E4 | Migration fails in production | The migration runs in a transaction where possible and is rolled back. The deploy stops before new code starts. If a non-transactional step failed, follow the migration's written rollback plan; restore from point-in-time recovery only as a last resort, decided by the tech lead | Possible maintenance notice |
| E5 | Signing fails | The desktop job fails. Unsigned Windows builds are never published to any channel | Nothing |
| E6 | Bad desktop release on stable | Stop the staged rollout (set percentage to 0), mark the version as pulled in `app_versions`, publish a fixed patch. Apps that already updated get the patch; we do not ship a downgrade unless data is at risk, in which case a patch that restores the earlier behaviour is released with a higher version number | Apps receive the patch as a normal update |
| E7 | Desktop version older than the API supports | The cloud returns 426 Upgrade Required with the minimum version | Same as A3 |
| E8 | Update download fails or the file hash does not match | electron-updater rejects the file and retries at the next check | Nothing, or "Update failed, will retry" |
| E9 | Backup restore drill fails | Treated as a Sev2. Fixed and re-run within 10 working days | Nothing |

## 6. Business rules

| Id | Rule |
|---|---|
| BR-01 | `main` is protected: no direct pushes, merge only through a merge request with a green pipeline and one approval. Tags `cloud-v*` and `desktop-v*` are protected and can be created only by the tech lead and DevOps |
| BR-02 | Feature branches live at most 5 working days before merging or rebasing on `main`. Large features merge behind a feature flag |
| BR-03 | Required CI jobs on every merge request and `main`: lint (ESLint), typecheck (`tsc --noEmit` for every package), unit tests (Vitest), integration tests (cloud API with PostgreSQL and MinIO as CI services), tenant-isolation suite, sync suite, migration check, secret detection, dependency scan, static analysis, desktop build without signing |
| BR-04 | The tenant-isolation suite calls every cloud API route as organization A against data of organization B and expects 404 or 403 with no data. A route added without an isolation test fails the suite (route list compared with the test list) |
| BR-05 | The sync suite covers offline edits, retries, duplicate uploads, conflicts and evidence hash checks ([workflow 04](04-cloud-sync-and-migration.md)) and must show no lost or duplicated records |
| BR-06 | Unit test coverage must not drop below the value on `main` for changed packages. Minimum targets for new cloud packages: 80% lines |
| BR-07 | Environments (architecture section 4): Local (Docker Compose: PostgreSQL, MinIO, API), Dev (auto deploy on every merge to `main`, fake data), Staging (cloud tags, payment sandbox, gateway with a low spend cap of USD 50 per month, fake and anonymised data), Production (customers, Multi-AZ). Production data is never copied to other environments |
| BR-08 | Infrastructure as code for every environment (Terraform or AWS CDK, one choice). No manual console changes in staging or production except during an incident, and those are written back to code within 2 working days |
| BR-09 | Secrets live in AWS Secrets Manager. CI uses OIDC roles per environment; production deploy roles can be assumed only by protected tag pipelines |
| BR-10 | Database migrations are numbered and checksummed, run once by a migration job before the new code starts, and must be backward compatible with the previous release (expand and contract). Each migration file has a written rollback plan: a down migration, or a forward fix for steps that cannot be undone. A snapshot is taken before every production migration |
| BR-11 | Cloud deploys: images are built once per commit and promoted unchanged from dev to staging to production. ECS rolling deploy with the deployment circuit breaker for the API and gateway; blue/green (CodeDeploy) for changes that cannot run old and new versions side by side. Portal and console static files deploy to S3 and CloudFront with versioned file names |
| BR-12 | Production deploys happen Monday to Thursday, 10:00 to 16:00 IST, except hotfixes. Planned maintenance with downtime is announced 72 hours ahead |
| BR-13 | Versioning: semantic versioning. Desktop `MAJOR.MINOR.PATCH` (continuing from 2.0.0). Cloud API releases have their own semver tag. The REST API path version (`/cloud/v1`) changes only on breaking changes |
| BR-14 | API compatibility: the cloud supports the current desktop minor version and the one before it (N-1). The desktop sends its version in a header on every request. Breaking API changes need a new path version, and the old one stays for at least 90 days and until `min_supported` is above every version that uses it |
| BR-15 | Desktop channels: `beta` and `stable` (electron-updater channel files `beta.yml` and `latest.yml` on the update feed). Beta for our team and beta organizations, chosen per organization in the console. Staged rollout on stable through the update metadata's staging percentage: 10%, 50%, 100% |
| BR-16 | `min_supported` is set per channel by a Super Admin ([workflow 08](08-super-admin-and-support.md), BR-15). It is raised to a version only after 7 days on stable, except for security fixes |
| BR-17 | Release checklist (QA engineer signs it for every cloud tag and every desktop stable promotion): (1) all required jobs green on the tag; (2) migrations tested on staging with a copy of the anonymised data set; (3) rollback plan written; (4) smoke tests pass on staging: sign-up, sign-in on web and desktop, sync of a project, agent session through the gateway, report download, payment sandbox checkout; (5) desktop: install and update from the previous stable version on Windows 10, Windows 11 and Ubuntu LTS, signature valid, existing local data intact; (6) release notes written; (7) no open critical or high bugs in scope; (8) monitoring dashboards and alerts updated for new features; (9) support team briefed |
| BR-18 | Monitoring: metrics, logs and traces for API, gateway, workers and database (CloudWatch plus an error tracker). Desktop crash and error reports are opt-in and contain no project data. Dashboards for the four golden signals per service |
| BR-19 | Alerting thresholds as in [workflow 08, section 11](08-super-admin-and-support.md#11-security-and-abuse-checks). Sev1 pages on-call at once; Sev2 within 15 minutes; Sev3 creates a ticket |
| BR-20 | On-call starts with the private beta (S4) in office hours and becomes 24x7 from public launch (S5). Rotation of at least 3 engineers, one week each, with a runbook per alert. Acknowledge Sev1 within 15 minutes |
| BR-21 | Backups: RDS automated backups with point-in-time recovery (RPO 15 minutes, architecture section 6), retained 35 days; daily snapshot copied to a second region; S3 versioning on evidence buckets with 30-day retention of deleted versions; infrastructure state backed up. RTO 4 hours |
| BR-22 | Restore drills every quarter in a separate account: restore the production database to a point in time, run checks (row counts per organization, audit hash chain valid, sample evidence hashes match), and record time taken. A failed drill is a Sev2 |
| BR-23 | Every production deploy, migration, desktop publish, channel promotion and `min_supported` change is recorded with who, when and the commit or version (GitLab environment history plus `audit_log` entries with `actor_type = system` or `super_admin`) |

## 7. States

Desktop release:

```mermaid
stateDiagram-v2
  [*] --> built: desktop-vX.Y.Z tag pipeline
  built --> failed: Build, test or signing failed
  built --> beta: Published to beta channel
  beta --> pulled: Critical bug found
  beta --> stable_10: Promoted after 3 days, no critical or high bugs
  stable_10 --> stable_50: 24 hours, rates normal
  stable_50 --> stable_100: 48 hours, rates normal
  stable_10 --> paused: Error or crash rate up
  stable_50 --> paused: Error or crash rate up
  paused --> stable_10: Cause found, not the release
  paused --> pulled: Release is the cause
  stable_100 --> superseded: Newer stable released
  stable_100 --> unsupported: Below min_supported
  superseded --> unsupported: Below min_supported
  pulled --> [*]
  failed --> [*]
  unsupported --> [*]
```

Cloud release: `built` → `dev` → `staging` → `approved` → `deploying` → `live` or `rolled_back`.

## 8. Pipelines and jobs

GitLab CI (`.gitlab-ci.yml` at the repository root, to be created). Stage order: `lint` → `test` → `security` → `build` → `deploy` → `release`.

| Pipeline trigger | Job | Stage | Runner | Purpose |
|---|---|---|---|---|
| Merge request, `main` | `lint` | lint | Linux | ESLint and formatting check for all packages |
| Merge request, `main` | `typecheck` | lint | Linux | `tsc --noEmit` per package |
| Merge request, `main` | `unit` | test | Linux | Vitest unit tests with coverage report in the merge request |
| Merge request, `main` | `integration` | test | Linux | Cloud API against PostgreSQL and MinIO services |
| Merge request, `main` | `tenant-isolation` | test | Linux | Cross-organization tests on every route (BR-04) |
| Merge request, `main` | `sync-suite` | test | Linux | Sync tests (BR-05) |
| Merge request, `main` | `migration-check` | test | Linux | Apply all migrations to an empty database and to the previous release's schema; check checksums; run down migrations where they exist |
| Merge request, `main` | `desktop-smoke` | test | Linux (Xvfb) | Existing Electron smoke script |
| Merge request, `main` | `secret-detection`, `dependency-scan`, `sast` | security | Linux | GitLab security templates; high findings block the merge |
| Merge request with infra changes | `iac-plan` | build | Linux | Terraform or CDK plan per environment |
| Merge request | `desktop-build-unsigned` | build | Linux, Windows | Prove installers still build |
| `main` | `images` | build | Linux | Build and push API, gateway, worker, portal and console images tagged with the commit SHA |
| `main` | `deploy-dev` | deploy | Linux | Migrations, then deploy to dev |
| Tag `cloud-v*` | `deploy-staging` | deploy | Linux | Migrations, deploy, smoke and E2E against staging |
| Tag `cloud-v*` | `deploy-prod` (manual) | deploy | Linux | Snapshot, expand migrations, deploy, post-deploy checks |
| Tag `desktop-v*` | `desktop-windows` | release | Windows | Build NSIS and portable, sign with the HSM certificate, verify signature |
| Tag `desktop-v*` | `desktop-linux` | release | Linux | Build AppImage and deb |
| Tag `desktop-v*` (if D8) | `desktop-macos` | release | macOS | Build, sign, notarize |
| Tag `desktop-v*` | `publish-beta` | release | Linux | Upload files, checksums and `beta.yml` to the update feed; record in `app_versions` |
| Manual | `promote-stable` | release | Linux | Copy the same files to stable, write `latest.yml` with staging percentage |
| Manual | `rollout-percent`, `pull-release` | release | Linux | Change staged rollout or pull a version |
| Schedule, nightly | `e2e-staging`, `payments-sandbox`, `load-smoke` | test | Linux | Longer suites against staging |
| Schedule, weekly | `dependency-scan-full`, `dast-staging` | security | Linux | Full scans |
| Schedule, quarterly (manual) | `restore-drill` | deploy | Linux | Restore drill in the drill account (BR-22) |

## 9. Data touched

| Table | How |
|---|---|
| `app_versions` | Inserted on beta publish; updated on promotion, rollout changes, pull, and `min_supported` changes |
| `audit_log` | Deploy, migration, publish, promotion and `min_supported` events (BR-23) |
| Migration history table (from DATABASE_DESIGN section 7 idea) | Written by every migration run |
| All tables | Changed by migrations; read by restore drill checks (row counts per organization, audit hash chain) |

Gaps against [03-data-model-and-permissions.md](../03-data-model-and-permissions.md), proposed: `app_versions` needs `platform` (windows, linux, macos), `rollout_percent`, `status` (beta, stable, paused, pulled), `sha512` of each file, and `min_supported` should be a per-channel setting rather than a column on each version row.

## 10. Emails and notifications

| Trigger | To | Channel |
|---|---|---|
| Pipeline failed on `main`, isolation suite failed | Commit author, tech lead | GitLab notification, team chat |
| Production deploy started, finished, rolled back | Delivery team | Team chat |
| New beta build | Our team, beta organization Owners | Email with release notes; in-app update notice |
| New stable version | All users | In-app update notice with a release notes link |
| Required update (`min_supported` raised) | Owners and Admins 7 days ahead where possible; all users in the app | Email + in-app |
| Planned maintenance | Owners and Admins | Email 72 hours ahead, status page, in-app banner |
| Production alerts | On-call | Paging tool and team chat |
| Restore drill result | Tech lead, DevOps, management | Email with the drill record |

## 11. Security and abuse checks

- Protected branches and tags, required reviews, and protected CI variables (BR-01, BR-09). Merge request pipelines from forks do not receive secrets.
- No long-lived cloud keys in CI; OIDC roles per environment, production roles only for protected tags.
- The signing key never leaves the HSM. The signing job runs only on protected tags. Every published Windows file is checked with `signtool verify` (or equivalent) before upload.
- The update feed is served over HTTPS only. electron-updater checks the SHA-512 in the channel file and, on Windows, the publisher name of the new installer matches the current one before installing.
- Release files are built once and promoted unchanged; checksums are published on the downloads page.
- Dependency, secret and static scans on every merge request; high findings block the merge. Lock files are required, and installs in CI use the lock file only.
- Desktop crash reports are opt-in and scrubbed of paths, tokens and project content.
- Production data is never copied to lower environments. Restore drills run in an isolated account and the restored copy is deleted after the drill.
- Infrastructure changes are reviewed as code. Console access to production is limited to DevOps, with MFA, and logged in CloudTrail.

## 12. Acceptance criteria

| Id | Given | When | Then |
|---|---|---|---|
| WF09-AC-01 | A merge request with a failing unit test | It is ready to merge | GitLab blocks the merge |
| WF09-AC-02 | A new cloud API route without an isolation test | The pipeline runs | The `tenant-isolation` job fails with the route name |
| WF09-AC-03 | A test that lets organization A read organization B's test case through any route | The isolation suite runs | The job fails and no `cloud-v*` tag can be deployed from that commit |
| WF09-AC-04 | A merge to `main` | The pipeline passes | Dev runs the new commit within 20 minutes, with migrations applied |
| WF09-AC-05 | A `cloud-v*` tag | The tag pipeline runs | The same image digests used in dev are deployed to staging, and production waits for manual approval |
| WF09-AC-06 | A production deploy whose new tasks fail health checks | The deploy runs | ECS rolls back to the previous version automatically and on-call is paged |
| WF09-AC-07 | A migration that drops a column still read by the previous release | The `migration-check` job runs | The job fails (backward compatibility check against the previous release's code) |
| WF09-AC-08 | A `desktop-v*` tag | The pipeline runs | A signed Windows NSIS installer, a portable build, an AppImage and a deb are produced; `signtool verify` passes on the Windows files |
| WF09-AC-09 | A signing failure | The pipeline runs | Nothing is published to any channel |
| WF09-AC-10 | A beta build published | A beta organization member opens the app | The update downloads and installs on restart; a stable-channel user does not get it |
| WF09-AC-11 | A stable promotion at 10% | 1,000 stable installs check for updates | About 100 receive it (within the updater's staging logic), the rest do not |
| WF09-AC-12 | A pulled version | Apps check for updates | No new app downloads the pulled version |
| WF09-AC-13 | `min_supported` set above an installed version | The app starts | Sync and agent sessions are blocked with the required-update message; local data is untouched and viewing works |
| WF09-AC-14 | Desktop versions N and N-1 | Both sync against the current cloud | Both work; version N-2 gets 426 with the update message if it is below `min_supported` |
| WF09-AC-15 | An update installed over the previous stable version on Windows 10, Windows 11 and Ubuntu LTS | The app starts | Projects, test cases, runs and evidence are all present (counts and hashes match) |
| WF09-AC-16 | A quarterly restore drill | It is run | The database is restored to a chosen point within 4 hours, row counts per organization match, the audit hash chain verifies, and the record is filed |
| WF09-AC-17 | A merge request from a branch without protection | Its pipeline runs | Production and signing variables are not available to it |
| WF09-AC-18 | A Sev1 alert in production | It fires | On-call acknowledges within 15 minutes (checked in a drill before S5) |

## 13. Open questions

1. Terraform or AWS CDK (architecture section 4 leaves both open).
2. Windows signing: OV or EV certificate, and cloud HSM signing service or a USB token on the Windows runner. A cloud HSM service fits CI better.
3. macOS build (decision D8): needs a Mac runner and an Apple Developer account; until approved, no macOS target.
4. Auto-update for the deb package and whether to keep the portable Windows build (it cannot auto-update). Proposal: keep portable for trials only, and confirm deb support in the electron-updater version we pin.
5. Should desktop and cloud stay in one repository (shared `packages/shared` types) with separate tags, as assumed here?
6. Separate AWS accounts per environment (proposed) or one account with separate VPCs?
7. Error tracker and paging tool choice, and whether desktop crash reports use the same tool.
8. Does the self-hosted GitLab have enough runner capacity and the security scanning features (some are in paid GitLab tiers)? DevOps to check the installed edition.
9. Deploy window (BR-12) and maintenance notice length need agreement with support and sales.
