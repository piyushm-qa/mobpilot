---
name: sequelize-db-generator
description: Design and generate Sequelize models, migrations, repositories and seeders for the in-house Express + TypeScript + Sequelize backends. Use when adding a table or column, changing a schema, writing associations, or scaffolding the data layer for a new module. Sequelize only — do NOT use for the MongoDB/Mongoose service.
---

# Sequelize database generator

A new table means five artifacts that must agree with each other. Generate them in
order, and **detect the repo's conventions before assuming a shape** — the data layer is
where these backends have diverged most.

## Do this first

1. **Open the repo** — `package.json`, `src/models/`, and a sibling model, migration and
   repository.
2. **Read `references/variants.md`** — the axes and how to detect them.
3. **Open a sibling model, migration and repository** and copy their shape.

## Detect before generating

| Question | How to check |
| --- | --- |
| Primary key | `grep -rl 'DataTypes.UUID' src/models \| wc -l` vs `DataTypes.BIGINT`. One repo is UUID in 73 of 74 models — get this wrong and every FK is the wrong type |
| Status column | `grep -rl 'DataTypes.ENUM' src/models \| wc -l`. `STRING`+CHECK in some repos, `ENUM` in another |
| Engine | `grep -E "dialect" src/utils/sequelizeConfig.js` — **not** package.json, which carries an unused driver in one repo. All Sequelize repos here are PostgreSQL today |
| Repository shape | `ls src/repositories \| head`, then open one |
| Model filenames | `ls src/models \| head -20` — singular PascalCase in most, camelCase plural in one |
| Multi-tenant | `ls -d src/migrations/tenant` — if present there are two migration sets run by different commands |

## Generation order

| # | Artifact | Path |
| --- | --- | --- |
| 1 | DBML entry | `.claude/db-schema.dbml`, where the repo has one |
| 2 | Migration | `src/migrations/<timestamp>-create-<table>.js` — plain **JS**, not TS |
| 3 | Model | `src/models/<ModelName>.ts` |
| 4 | Repository | matching the repo's own naming |
| 5 | Seeder | `src/seeders/<name>Seeder.ts` + register in `seeders/index.ts` |

**There is no model registration step.** Every `models/index.ts` autoloads its directory
with `fs.readdirSync` and calls `.associate(db)`. Dropping the file in is the
registration — verified in every repo. Do not edit `models/index.ts`.

## Hard rules

- **Never edit a migration that has run anywhere.** Add a new one. These repos carry
  14–150 migrations of shared history, and one keeps its migrations in TypeScript rather
  than JavaScript — match the folder you are in.
- **CHECK constraints are raw SQL**, batched into a dedicated migration via
  `queryInterface.sequelize.query(...)`. The
  `queryInterface.addConstraint({ type: 'check' })` idiom appears in **zero** migrations
  anywhere — do not use it.
- **Use the repo's generator where it exists** — the multi-tenant repo has
  `src/scripts/generateMigration.ts` (`npm run migration:generate[:public]`), and a
  migration in the wrong folder never executes.
- Model and migration are the same column definition written twice. Update both.
- Seeders match on a **natural key**, never `id`, and must not swallow errors. Order in
  `seeders/index.ts` is a topological sort of the foreign-key graph.
- **Choose the seeder helper deliberately:** `upsert` for platform-owned reference data,
  `seedIfMissing` for admin-editable master data — `upsert` would silently undo an
  admin's rename on every deploy.
- **Adding a status is two seeder rows, not an `if`** where the status state machine is
  in use. A migrated-but-unseeded database rejects every insert the trigger guards.

## References

| File | When |
| --- | --- |
| `references/development-process.md` | **First, always** — the mandatory workflow |
| `references/variants.md` | **Second** — detect before generating |
| `references/databases.md` | **Which store this even belongs in** — Postgres vs Mongo vs Redis |
| `references/database-conventions.md` | Model, migration, repository, seeder templates and column conventions |
| `references/design-patterns.md` | Seeder helpers (`upsert` vs `seedIfMissing`), the status state machine |
| `references/security.md` | Does the new column hold anything sensitive? Is it excluded from default attribute lists? |
| `references/backend-conventions.md` | How the data layer is consumed by services |
| `references/data-retention.md` | **Does the new table grow forever?** Give it a row in the retention table, a purge job, and an index on the purge predicate |
| `references/sessions-and-tokens.md` | Only if the table holds refresh tokens or sessions — where that state lives and what revokes it |
| `references/otp.md` | Only if the table holds OTPs or password-reset tokens — what the row holds and how it is hashed and consumed |
| `references/push-and-sessions.md` | Only if the table holds push registrations (device tokens): which session each row belongs to, and when it is pushable |
| `references/storage-and-uploads.md` | Only if a column points at an uploaded file: store the S3 key, never a client-supplied URL |
