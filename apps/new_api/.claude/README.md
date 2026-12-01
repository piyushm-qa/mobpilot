# Backend development process

The source of truth for how AI sessions work on the in-house Express + TypeScript +
Sequelize backends. Everything an agent needs — the process, the conventions, the security rules, the design
patterns, the skills and the agent definitions — lives here.

**The backend repos are source material, not a destination.** These documents were
derived by reading their code; nothing is written back into them.

## Layout
  
```
docs/                         the shared documents (source of truth)
  development-process.md      the mandatory workflow — START HERE
  variants.md                 how the repos differ + how to detect which you are in
  security.md                 the checklist, applied to every change
  security-audit-playbook.md  the pre-launch audit to run before a production deploy
  design-patterns.md          which pattern to reach for, grounded in this code
  backend-conventions.md      layering, routing, auth, RBAC, queues, email, push, sockets
  database-conventions.md     models, migrations, repositories, seeders, columns
  senior-developer-role.md    how an AI session should behave
  payments.md                 provider-agnostic payments; Stripe as reference
  payment-integration-role.md how to add or change a payment provider
  databases.md                Postgres, Mongo, Redis, Firebase — what each is for
  realtime.md                 sockets, presence, rooms, the single-instance limit
  realtime-role.md            how to build or debug a live-update feature
  testing.md                  test-pyramid stance, what to mock, what a layer's test should cover
  deployment.md               deploy and CI/CD, process manager, migration-at-deploy caution, rollback
  observability.md            logging, log levels, health checks — never log a token or secret
  api-versioning.md           URL vs header versioning, backward compatibility, deprecation
  backend-bugs.md             symptom-first index into bugs documented elsewhere, plus Swagger drift
                              and docs-gate-ordering, which aren't written up anywhere else yet
  mcp-servers.md              which MCP servers to connect, and which are deprecated
  multi-client.md             one backend for web, Android, iOS, extension and admin: client headers, token delivery
  force-update.md             minimum supported version per platform, the version check, UPDATE_REQUIRED
  maintenance-mode.md         the maintenance flag, exempt routes, kill switches and feature flags
  sso.md                      Google, Apple and Microsoft sign-in, plus extension OAuth
  sessions-and-tokens.md      where tokens and sessions live, what each account event does to them
  otp.md                      one-time codes and password-reset tokens: storage, attempts, caps
  push-and-sessions.md        push only while the registering session is alive
  storage-and-uploads.md      accepting, storing in S3 and serving files
  bulk-processing.md          bulk sends, chunked jobs, queues, cron locks, heavy work off the event loop
  data-retention.md           the one retention table + the account-deletion cascade
  api-limits-and-errors.md    body limits, timeouts, pagination, idempotency, the client error contract
  external-apis.md            paid third-party API cost controls, SSRF, outbound timeouts
  two-factor-and-devices.md   second factor, the device gate, trusted devices, approvals, notices
  ai-connectors.md            AI apps (MCP) calling the API: recognition, read-only, write locks
  runtime-and-dependencies.md Node pins, reproducible installs, upgrade procedure, breaking changes

skills/                       Claude Code skill entry points
  nodejs-backend-developer/SKILL.md
  sequelize-db-generator/SKILL.md
                              (their references/ are GENERATED from docs/ — do not author)

agents/                       agent definitions (Claude Code spawnable)
  senior-node-backend.md
  payment-integration.md
  realtime-integration.md

```

## This folder is standalone

**Nothing is written into the backend repos.** They are read-only source material: the
conventions here were derived by reading their code, and they stay clean.

The only copies outside this folder are the Claude Code install, because the tools only
load from there:

| Destination | What | Why |
| --- | --- | --- |
| `~/.claude/skills/<name>/SKILL.md` | from `skills/` | Claude Code only loads skills from here |
| `~/.claude/skills/<name>/references/*.md` | from `docs/` | so a skill can open them on demand |
| `~/.claude/agents/*.md` | from `agents/` | Claude Code only loads agents from here |

After editing `docs/`, `skills/` or `agents/`, refresh those:

```bash
cd <this folder>
cp docs/*.md  ~/.claude/skills/nodejs-backend-developer/references/
cp docs/*.md  ~/.claude/skills/sequelize-db-generator/references/
cp skills/nodejs-backend-developer/SKILL.md ~/.claude/skills/nodejs-backend-developer/
cp skills/sequelize-db-generator/SKILL.md   ~/.claude/skills/sequelize-db-generator/
cp agents/*.md ~/.claude/agents/
```

Check for drift:

```bash
diff -rq docs ~/.claude/skills/nodejs-backend-developer/references
diff -rq docs ~/.claude/skills/sequelize-db-generator/references
```

For Codex, Gemini CLI, Cursor or Copilot — which read files from inside a repo — point
them at this folder explicitly, or paste the relevant document into their context. There
are deliberately no instruction files of any kind inside the backends.

## For ChatGPT and Gemini web

They have no repo access. Paste `docs/development-process.md` and `docs/variants.md`,
plus whichever other document is relevant, into a Project or custom instructions. That is
why these are a handful of consolidated files rather than a dozen small ones.

## Conventions of this folder

**No project names.** The documents describe patterns and the axes on which repos differ,
never which repo is which. Repo-specific facts belong in that repo's own code. No
absolute paths appear anywhere; the refresh commands above use `<this folder>` and `~`.

**Accuracy.** Everything here was verified against the repos by adversarial review —
code blocks diffed against source, counts recounted, claims checked for counterexamples.
Blocks marked *(abridged)* have lines removed; everything else is verbatim.

The most important thing these documents get right: **patterns that look universal often
hold in only one repo.** Primary key type, status columns and the whole repository shape
differ. `variants.md` is the scoping anchor — read it, and detect, before applying
anything.

**When a document and a repo disagree, the repo is right.** Follow the code and flag the
document.
