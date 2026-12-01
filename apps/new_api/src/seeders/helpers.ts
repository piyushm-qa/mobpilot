import { Transaction } from "sequelize";
import { tenantModel } from "../utils/tenantContext";

/**
 * Shared seeding primitives (.claude/docs/database-conventions.md:507-571).
 *
 * - Rows are matched on their natural key (`key`, a code, or a pair of foreign keys), never on `id`.
 * - Platform-owned reference data uses upsertByKey: every deploy converges on the values in code.
 * - Rows that admins can edit use seedIfMissing: an upsert would undo their changes on every deploy.
 * - Seeders never catch errors: a failure fails the whole run, which is one transaction.
 */

export interface SeedOptions {
  transaction: Transaction;
  /** Organization schema (org_<id>) for tenant seeders. Omit for public. */
  schema?: string;
}

export interface SeedResult {
  created: number;
  updated: number;
  unchanged: number;
  removed: number;
}

type NaturalKey = string | string[];

const emptyResult = (): SeedResult => ({ created: 0, updated: 0, unchanged: 0, removed: 0 });

const bind = (model: any, schema?: string) => (schema ? tenantModel(model, schema) : model);

const whereFor = (row: Record<string, any>, key: NaturalKey) =>
  Object.fromEntries((Array.isArray(key) ? key : [key]).map((k) => {
    if (row[k] === undefined || row[k] === null) throw new Error(`Seed row is missing its natural key "${k}"`);
    return [k, row[k]];
  }));

const comparable = (value: unknown) => {
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return value === undefined || value === null ? null : String(value);
};

const differs = (existing: any, row: Record<string, any>) =>
  Object.keys(row).some((k) => comparable(existing.get(k)) !== comparable(row[k]));

/** Inserts missing rows and updates rows whose values differ from the code. */
export const upsertByKey = async <T>(
  model: any,
  rows: Partial<T>[],
  key: NaturalKey,
  opts: SeedOptions
): Promise<SeedResult> => {
  const M = bind(model, opts.schema);
  const result = emptyResult();
  for (const row of rows as Record<string, any>[]) {
    const where = whereFor(row, key);
    const existing = await M.findOne({ where, transaction: opts.transaction });
    if (!existing) {
      await M.create(row, { transaction: opts.transaction });
      result.created++;
    } else if (differs(existing, row)) {
      await M.update(row, { where, transaction: opts.transaction });
      result.updated++;
    } else {
      result.unchanged++;
    }
  }
  return result;
};

/** Inserts rows that do not exist yet and never touches existing ones. */
export const seedIfMissing = async <T>(
  model: any,
  rows: Partial<T>[],
  key: NaturalKey,
  opts: SeedOptions
): Promise<SeedResult> => {
  const M = bind(model, opts.schema);
  const result = emptyResult();
  for (const row of rows as Record<string, any>[]) {
    const existing = await M.findOne({ where: whereFor(row, key), transaction: opts.transaction });
    if (existing) {
      result.unchanged++;
    } else {
      await M.create(row, { transaction: opts.transaction });
      result.created++;
    }
  }
  return result;
};

/**
 * Makes a platform-owned link table match the code exactly: inserts missing links and deletes
 * links that the code no longer lists. Only for links nobody edits by hand.
 */
export const syncLinks = async <T>(
  model: any,
  rows: Partial<T>[],
  key: string[],
  opts: SeedOptions
): Promise<SeedResult> => {
  const M = bind(model, opts.schema);
  const result = await upsertByKey<T>(model, rows, key, opts);
  const wanted = new Set((rows as Record<string, any>[]).map((r) => key.map((k) => String(r[k])).join("|")));
  const existing = await M.findAll({ attributes: ["id", ...key], transaction: opts.transaction });
  for (const row of existing) {
    const id = key.map((k) => String(row.get(k))).join("|");
    if (!wanted.has(id)) {
      await M.destroy({ where: { id: row.get("id") }, transaction: opts.transaction });
      result.removed++;
    }
  }
  return result;
};

export const formatResult = (name: string, r: SeedResult) =>
  `${name.padEnd(22)} created ${r.created}, updated ${r.updated}, unchanged ${r.unchanged}${r.removed ? `, removed ${r.removed}` : ""}`;
