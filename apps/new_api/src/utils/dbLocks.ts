import { Transaction } from "sequelize";
import { db } from "../models";

/**
 * Transaction-scoped advisory locks (released at commit/rollback). Raw SQL lives here, not in
 * repositories (.claude/docs/design-patterns.md:36-38).
 */

/** Waits for the lock: serialises writers of one key (e.g. one audit chain). */
export const advisoryXactLock = async (key: string, transaction: Transaction): Promise<void> => {
  await db.sequelize.query("SELECT pg_advisory_xact_lock(hashtext(:key))", {
    replacements: { key },
    transaction,
  });
};

/** Tries the lock without waiting. True when this transaction holds it. */
export const tryAdvisoryXactLock = async (key: string, transaction: Transaction): Promise<boolean> => {
  const [rows] = await db.sequelize.query("SELECT pg_try_advisory_xact_lock(hashtext(:key)) AS locked", {
    replacements: { key },
    transaction,
  });
  return Boolean((rows as Array<{ locked: boolean }>)[0]?.locked);
};
