import { createTenantSchema, dropTenantSchema, migrateUp } from "./migrator";
import { assertSchemaName } from "./tenantContext";

/**
 * Builds an organization schema: create it (as the owner role), run every tenant migration
 * (which also applies the app role's grants), then seed it. Every step is idempotent, so a retry
 * continues where a failed attempt stopped.
 *
 * `fresh` means the organization has never been ready, so the schema holds no customer data. If
 * a step fails then, the half-built schema is dropped and the next attempt starts clean.
 *
 * Runs only in the tenant worker and the CLI, never inside an HTTP request.
 */
export const provisionTenantSchema = async (
  schema: string,
  options: { fresh: boolean; log?: (message: string) => void }
): Promise<{ migrationsApplied: string[] }> => {
  assertSchemaName(schema);
  const log = options.log ?? (() => undefined);
  try {
    await createTenantSchema(schema);
    log(`${schema}: schema ready`);
    const migrationsApplied = await migrateUp({ kind: "tenant", schema }, log);
    // Required here, not at the top: seeders load the models (app role connection).
    const { runTenantSeeders } = require("../seeders/tenant");
    await runTenantSeeders(schema);
    log(`${schema}: seeded`);
    return { migrationsApplied };
  } catch (error) {
    if (options.fresh) {
      await dropTenantSchema(schema).catch((dropError) =>
        console.error(`${schema}: could not drop the half-built schema:`, dropError)
      );
    }
    throw error;
  }
};
