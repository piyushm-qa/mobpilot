# Database conventions

Sequelize models, migrations, repositories and seeders.

**Read `variants.md` first.** The data layer is where these four repos have
diverged most: primary key types, status columns and the repository shape all differ
by repo. Applying one repo's patterns to another produces broken code.

Code below is drawn from the **reference repo** unless labelled otherwise.

**Identifiers have been renamed to a neutral domain** so these documents carry no project
naming. The shape is exact; the names are not. Take names from the sibling file.

## What is actually universal

Verified in all four repos:

- **`sequelize.define` inside a CommonJS export** is the dominant form — zero
  `class extends Model` across the four core repos. **A fifth repo uses the class form
  in 7 models**, so this is a per-repo axis: check the sibling file before choosing.
- **`models/index.ts` autoloads.** It reads its own directory with `fs.readdirSync`,
  does `db[model.modelName] = model`, then calls `.associate(db)` on everything.
  **Dropping the file in is the registration.** There is no registration step to
  write, and you should not edit `models/index.ts` to add a model.
- **`underscored: true` is never used.** Columns are written snake_case explicitly.
- Migrations are plain **JavaScript**, not TypeScript.

## Before generating

1. **Table name** — plural snake_case. Model name is the singular PascalCase form.
2. **Primary key** — **detect, never assume.** Most repos use BIGINT autoincrement;
   **one uses `DataTypes.UUID` with `UUIDV4` in 73 of its 74 models.** Get this wrong
   and every foreign key in the new table is the wrong type.
3. **Foreign keys** and their `onDelete` for each.
4. **Soft delete?** `deleted_at` plus the `deletedAt` option **and `paranoid: true`**.
   Re-creatable unique columns then need a partial unique index (Indexes).
5. **Status columns** — some repos use `STRING` + a CHECK constraint; **one uses
   `DataTypes.ENUM` in roughly half its models.** Follow the repo.
6. **Seeding?** Reference data yes, transactional no.
7. **Multi-tenant?** One repo has `migrations/` and `migrations/tenant/`, run by
   different commands. A file in the wrong one never executes where it is needed.

## Generation order

| # | Artifact | Path |
| --- | --- | --- |
| 1 | DBML entry | `.claude/db-schema.dbml` where the repo has one |
| 2 | Migration | `src/migrations/<timestamp>-create-<table>.js` |
| 3 | Model | `src/models/<ModelName>.ts` |
| 4 | Repository | `src/repositories/<ModelName>Repository.ts` |
| 5 | Seeder | `src/seeders/<name>Seeder.ts` + register in `index.ts` |

One repo keeps a `.claude/db-schema.dbml`. Another's models carry a header comment
pointing at a `database/*.dbml` and a schema reference guide — **that folder is not in
the repo** and the pointer is stale. Do not go looking for it.

## Use the repo's generator where it exists

The multi-tenant repo has `src/scripts/generateMigration.ts`:

```bash
npm run migration:generate            # tenant schema
npm run migration:generate:public     # public schema
```

Run that rather than hand-writing the file. The other three use plain
`sequelize-cli`; write migrations by hand, matching the timestamp format already in
the folder.

## Model template

`src/models/<ModelName>.ts`. From `models/MemberProfile.ts` *(abridged — the real
file has ~25 columns and ~20 associations; `paranoid: true` and the live-rows-only
uniqueness on `user_id` are this document's corrections)*:

```ts
import { DataTypes, Sequelize } from 'sequelize';

/** Allowed by `chk_member_profile_status`. PostgreSQL rejects anything else. */
export const MEMBER_PROFILE_STATUS = ['pending', 'approved', 'suspended', 'rejected'] as const;
export type MemberProfileStatus = (typeof MEMBER_PROFILE_STATUS)[number];

export type MemberProfileAttributes = {
  id: bigint;
  user_id: bigint;
  member_code: string;
  country_id?: bigint | null;
  profile_status: MemberProfileStatus;
  created_at: string | Date;
  updated_at: string | Date;
  deleted_at?: string | Date | null;
};

module.exports = (sequelize: Sequelize) => {
  let MemberProfile = sequelize.define(
    'MemberProfile',
    {
      id: {
        type: DataTypes.BIGINT,
        autoIncrement: true,
        primaryKey: true,
        allowNull: false,
      },
      user_id: {
        type: DataTypes.BIGINT,
        allowNull: false, // unique among live rows: partial index, see Indexes
      },
      country_id: {
        type: DataTypes.BIGINT,
        allowNull: true,
        references: {
          model: 'countries',
          key: 'id',
        },
      },
      profile_status: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: 'pending', // 'pending', 'approved', 'suspended', 'rejected'  (chk_member_profile_status)
      },
      created_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
      updated_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
      deleted_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      modelName: 'MemberProfile',
      tableName: 'member_profiles',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
      paranoid: true, // without it deletedAt is ignored
    },
  );

  (MemberProfile as any).modelName = 'MemberProfile';

  (MemberProfile as any).associate = (models: any) => {
    MemberProfile.belongsTo(models.User, {
      foreignKey: 'user_id',
      as: 'user',
    });

    MemberProfile.hasMany(models.Order, {
      foreignKey: 'member_id',
      as: 'orders',
    });

    MemberProfile.hasOne(models.MemberWallet, {
      foreignKey: 'member_id',
      as: 'memberWallet',
    });
  };

  return MemberProfile;
};
```

### Why each part is there

**`module.exports = (sequelize: Sequelize) => {...}`** — `models/index.ts` calls
`require(file)(sequelize, Sequelize)`. An ES `export default` is never called and the
model silently will not exist.

**`(Model as any).modelName = 'X'`** — required. `models/index.ts` keys `db` off it.
Without it the model registers as `undefined` and every `db.X` lookup fails.

**`(Model as any).associate = (models) => {...}`** — called after all models load, so
it may reference models defined later.

**Options block** — `modelName`, `tableName`, and the explicit `createdAt` /
`updatedAt` / `deletedAt` mappings. Without those three Sequelize looks for
`createdAt`/`updatedAt` and every query fails.

**Inline `references`** points at the **table** name (`'countries'`), not the model
name.

**Exported const + derived type** for CHECK-constrained columns. The Joi schema
imports the same array, so the API allow-list and the database constraint cannot drift.

**Exported `XAttributes` type** — hand-written. `bigint` for BIGINT, `string | Date`
for DATE, `?: T | null` for nullable. Services import this instead of typing rows `any`.

### Associations

- `foreignKey` is the snake_case column.
- `as` is **camelCase** — plural for `hasMany`, singular for `belongsTo`/`hasOne`.
- An `as` alias must not collide with a real column name.
- **Sequelize v6 cannot express composite foreign keys.** Where the database has one,
  the association joins on the single meaningful column and a comment says so.

### The timestamp trio is not universal

Coverage by repo runs from 55/63 to 63/64 models — high, but never total.
`timestamps: false` appears once or twice in most repos and **eight times in one**.
Check the sibling model rather than assuming.

## Migration template

`src/migrations/<YYYYMMDDHHMMSS>-create-<table_name>.js`. Timestamp, then a kebab-case
description — `create-<table>` for a new table, otherwise describe the change
(`add-region-to-member-profiles`).

From `20260811000043-create-member-profiles.js` *(abridged — the real file has ~25
columns; the live-rows-only uniqueness on `user_id` is this document's correction)*:

```js
'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('member_profiles', {
      id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        autoIncrement: true,
        primaryKey: true
      },
      user_id: {
        type: Sequelize.BIGINT,
        allowNull: false // unique among live rows: partial index, see Indexes
      },
      country_id: {
        type: Sequelize.BIGINT,
        allowNull: true,
        references: {
          model: 'countries',
          key: 'id'
        },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      approved_by: {
        type: Sequelize.BIGINT,
        allowNull: true,
        references: {
          model: 'users',
          key: 'id'
        },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      capacity: {
        type: Sequelize.DECIMAL(12,3),
        allowNull: true
      },
      profile_status: {
        type: Sequelize.STRING(20),
        allowNull: false,
        defaultValue: 'pending'
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('now()')
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('now()')
      },
      deleted_at: {
        type: Sequelize.DATE,
        allowNull: true
      }
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.dropTable('member_profiles');
  }
};
```

Differences from the model file: `Sequelize.BIGINT` not `DataTypes.BIGINT` (it is the
second argument to `up`), no trailing commas, and `onUpdate`/`onDelete` live here
rather than in the model.

**Timestamp default:** on PostgreSQL use `Sequelize.literal('now()')` — in the reference
repo 63 of 90 migrations do, effectively every one that creates a table, against exactly
one using `CURRENT_TIMESTAMP`. **Every Sequelize repo in this family runs PostgreSQL**, so
`now()` is correct everywhere. If a non-Postgres engine is ever introduced, that becomes a
per-repo axis — check `dialect` in `utils/sequelizeConfig.js` rather than guessing from
`package.json`, which carries at least one unused driver.

**Referential actions:** `onDelete: 'RESTRICT'` is the common default — these are
business records and deleting a country out from under a profile should fail loudly.
But it is not uniform: `approved_by` above uses `SET NULL`, which is right for an
optional pointer where losing the reference is acceptable. `CASCADE` only for rows
that cannot outlive their parent.

Rows only their owner needs — OTP codes, tokens, sessions, push registrations — are that
case: `ON DELETE CASCADE` on the owner FK. A soft delete never fires it; retiring a
soft-deleted owner's children, in foreign-key order, is `data-retention.md`.

### Altering

Never edit a migration that has run anywhere. Add a new one:

```js
'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('member_profiles', 'region', {
      type: Sequelize.STRING(120),
      allowNull: true
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.removeColumn('member_profiles', 'region');
  }
};
```

Update the model in the same change — the model and migration are the same column
definition written twice, and they drift.

### CHECK constraints — raw SQL, in a dedicated migration

`queryInterface.addConstraint({ type: 'check' })` appears in **zero migrations across
all four repos**. Do not use it. The real idiom, from
`20260811000920-add-check-constraints.js`:

```js
'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`ALTER TABLE partner_requests
    ADD CONSTRAINT chk_request_status CHECK (((request_status)::text = ANY ((ARRAY['draft'::character varying, 'active'::character varying, 'closed'::character varying, 'removed'::character varying])::text[])));
ALTER TABLE partner_requests
    ADD CONSTRAINT chk_demand_quantity CHECK ((required_quantity > (0)::numeric));`);
  },
};
```

Constraints are batched into one migration rather than declared per table. The same
applies to anything else raw — PostgreSQL generated columns, partial indexes,
triggers. All of these are PostgreSQL features, and every Sequelize repo here runs
PostgreSQL — but confirm `dialect` before relying on them.

### Indexes

```js
await queryInterface.addIndex('member_profiles', ['country_id'], {
  name: 'idx_member_profiles_country_id'
});
```

Name every index explicitly — the `down` needs it and generated names differ between
engines.

A unique column a person or admin can re-create after a soft delete (email, phone,
provider subject, an admin-managed natural key) is a **partial** unique index, not
column-level `unique: true` — raw SQL, like the CHECK constraints above (why: Soft delete,
under Column conventions):

```js
await queryInterface.sequelize.query(`CREATE UNIQUE INDEX idx_member_profiles_user_id_unique
  ON member_profiles (user_id) WHERE deleted_at IS NULL;`);
```

System-minted identifiers (`uuid`, public codes) keep a global unique constraint;
anonymising the value at deletion is the alternative (`data-retention.md`).

**Index every column a hot path filters on.** Each rate-limiter count and each lookup on the
refresh path needs an index that matches its `WHERE` — for OTP rows, destination + purpose +
`created_at`. In one repo at the time of writing, the per-phone OTP count filters on
`phone_number` + `purpose` + `created_at` and `phone_number` has no index: a sequential
scan on a table that never shrinks. A table a retention job purges also needs an
index that matches its purge predicate; windows and mechanisms are in `data-retention.md`.

### Running

```bash
npm run migrate
npm run migrate:undo
npm run migrate:status     # not present in every repo
```

The multi-tenant repo:

```bash
npm run migrate            # public schema
npm run migrate:tenant     # one tenant
npm run migrate:tenants    # all tenants
npm run tenant:create
```

## Repository template — the full shape

**This section describes one repo only** — the one that is 64 models to 64 repositories
with all eight functions. The others differ on filename, coverage, function count, delete
verb and singular-vs-plural naming. See `variants.md`, then **copy a sibling repository
file** rather than this template.

`src/repositories/<ModelName>Repository.ts` — shape exact, names neutralised, from
`MemberProfileRepository.ts`:

```ts
import { db } from "../models";

const { MemberProfile } = db;

const findOneMemberProfile = (args: any) => {
  return MemberProfile.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllMemberProfile = (args: any) => {
  return MemberProfile.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createMemberProfile = (args: any, otherArgs?: any) => {
  return MemberProfile.create(
    {
      ...(args ? { ...args } : {}),
    },
    {
      ...(otherArgs ? { ...otherArgs } : {}),
    }
  );
};

const bulkCreateMemberProfile = (args: any[], otherArgs?: any) => {
  return MemberProfile.bulkCreate(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateMemberProfile = (data: any, args: any) => {
  return MemberProfile.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const destroyMemberProfile = (args: any) => {
  return MemberProfile.destroy({
    ...(args ? { ...args } : {}),
  });
};

const countAllMemberProfile = (args: any) => {
  return MemberProfile.count({
    ...(args ? { ...args } : {}),
  });
};

const memberProfileFindAndCountAll = (data: any) => {
  return MemberProfile.findAndCountAll({
    ...(data ? { ...data } : {}),
  });
};

export {
  findOneMemberProfile,
  findAllMemberProfile,
  createMemberProfile,
  bulkCreateMemberProfile,
  updateMemberProfile,
  destroyMemberProfile,
  countAllMemberProfile,
  memberProfileFindAndCountAll,
};
```

Seven functions are `<verb><ModelName>`; the eighth inverts to
`<modelName>FindAndCountAll`. Names are **singular** — `findAllOrder`, not
`findAllOrders`. That inconsistency is the convention; match it.

Details: relative `import { db } from "../models"`, not `@/models`. Named `const`
declarations with one `export { ... }` block at the bottom. Everything typed `any` —
the repository is a pass-through and typing lives in the service. `create` and
`bulkCreate` take a second `otherArgs` for options, which is how a transaction is
threaded through.

No `where` defaults, no `include`, no pagination maths, no ownership checks. The
service composes the full options object:

```ts
const { rows, count } = await orderFindAndCountAll({
  where: { member_id: memberId },
  include: [{ model: db.MemberProfile, as: "member" }],
  order: [[sortColumn, order]],
  limit,
  offset: (page - 1) * limit,
});
```

## Seeder template

`src/seeders/<name>Seeder.ts`, then registered in `src/seeders/index.ts`. Run with
`npm run seed`.

A whole seeder file — shape exact:

```ts
import type { LanguageAttributes } from "../models/Language";
import { upsert } from "./_helpers";

const languages: Partial<LanguageAttributes>[] = [
  { code: "en", name: "English", native_name: "English", is_default: true, is_active: true, sort_order: 1 },
  { code: "fr", name: "French", native_name: "Français", is_default: false, is_active: true, sort_order: 2 },
];

export const seedLanguages = () => upsert("Language", ["code"], languages);
```

Shape is always: a doc comment naming the source of the values, an
`import type { XAttributes }` so a misspelled column is a **compile error** rather
than a silent no-op, a `Partial<XAttributes>[]` array, and a one-line export.

`upsert` from `seeders/_helpers.ts` matches on a **natural key** — `code`, `key`,
`slug` — never `id`. That is what makes `npm run seed` safe to re-run.

**Two rules:**

- **Failures propagate.** Do not wrap a seeder in try/catch. Earlier demo seeders did,
  so a failed seed still printed "SEEDING COMPLETED" and exited 0. A database missing
  its `status_transitions` rows looks fine until the first order INSERT is rejected by
  a trigger.
- **Re-runnable.** Upsert platform-owned reference data on the table's real natural key.
  Admin-owned rows — release and force-update config, maintenance and kill-switch rows, a
  feature flag's `is_enabled` — use `seedIfMissing` instead (`design-patterns.md`,
  'Template Method'): an upsert resets them on every run, which can revert a live
  mandatory update or re-enable a switched-off feature (`force-update.md`,
  `maintenance-mode.md`).

### Registering

Add to the `steps` array in `seeders/index.ts`:

```ts
const steps: [string, () => Promise<any>][] = [
  ["languages", seedLanguages],
  ["modules", seedModules],
  ["permissions", seedPermissions],
  ["roles", seedRoles],
  ["users", seedUsers],
  ["roles_permissions", seedRolePermissions],
  ["status_definitions", seedStatusDefinitions],
  ["status_transitions", seedStatusTransitions],
];
```

**Order is a topological sort of the foreign-key graph**, not a convention:

- `permissions` needs `modules`
- `roles_permissions` needs `roles` + `permissions`
- `status_transitions` needs `status_definitions` (composite FK)
- `regions`/`providers` need `countries`; `communities` need `regions`
- `translations` needs everything it translates
- `users` needs `roles` and `languages`

A freshly migrated database is structurally complete but semantically empty, and
several features fail outright until seeding runs.

## Column conventions

**Naming** — tables plural snake_case; columns snake_case; foreign keys
`<singular_table>_id`, or named for their role where there are two to the same table
(`approved_by`, `created_by`); association aliases camelCase.

**Types**

| Use | Type |
| --- | --- |
| Bounded text | `STRING(n)` — always give `n` |
| Long text | `TEXT` |
| Money, quantities | `DECIMAL(p,s)`. **Never `FLOAT`** |
| Counts, ids | `BIGINT`, or `INTEGER` for small bounded counts |
| Flags | `BOOLEAN` with an explicit default |
| Timestamps | `DATE` |
| Structured blobs | `JSONB` — available, and used, in every Sequelize repo here |

**Time zones** — `DATE` is `timestamptz` on PostgreSQL; `DATEONLY` is for calendar dates
only. The rules are in `api-limits-and-errors.md`, "Time zones and dates".

**Primary keys** — BIGINT autoincrement in most repos; **UUID in one**. Detect before
choosing. Repos using BIGINT still add a separate `uuid` column for anything named in a
URL: the APIs expose uuids, never numeric ids.

**Status columns** — the reference repo uses `STRING(20)` plus a CHECK constraint rather
than `DataTypes.ENUM`, because widening a CHECK is a cheap drop-and-add while altering a
PostgreSQL enum type is a locking migration. **Another repo uses `ENUM` heavily** —
follow the repo you are in.

`queue_logs.status` is a real PostgreSQL enum and has already caused one bug: the code
sent `"FAIL"`, the enum only accepts `"FAILED"`, and the rejected write was swallowed.

**Generated columns** — one repo uses PostgreSQL `GENERATED ALWAYS ... STORED` for
normalised search columns. Readable, **never writable** — an INSERT or UPDATE naming
one is rejected, so they must be excluded from every write path. Declare them in the
model so they can be selected, and comment that they are generated.

**Soft delete** — `deleted_at` plus the `deletedAt` option **and `paranoid: true`**, for
anything a user can remove that other rows still reference. Skip it for append-only logs
and join tables.

**`deletedAt` does nothing without `paranoid: true`.** In Sequelize v6 a model that maps
`deletedAt` alone gets no automatic `deleted_at IS NULL` filter, and `destroy()` is a real
`DELETE`. At least three repos have models in that shape. Detect it per model, not per repo
(`variants.md`, "Soft delete"): on an existing model without `paranoid`, every query adds
`deleted_at: null` by hand, and a lookup that forgets returns deleted accounts. A new model
sets `paranoid: true`. A purge on a paranoid model needs `force: true`
(`data-retention.md`).

**Re-creatable unique columns on a soft-deleted table** get a partial unique index
(`WHERE deleted_at IS NULL`, see Indexes), not column-level `unique: true`. A global
constraint still counts the deleted row: the paranoid duplicate check passes, the INSERT
fails, and a re-signup fails with a 409 or a raw unique-violation error while an admin
re-creating a deleted row gets a generic error. Keeping both does not help — the global
constraint defeats the partial one.
