// src/seeders/index.ts
import { db, connectDB, closeConnectionDB } from "../models";
import { formatResult, SeedResult } from "./helpers";
import { seedModules } from "./moduleSeeder";
import { seedPermissions } from "./permissionSeeder";
import { seedRoles } from "./roleSeeder";
import { seedRolePermissions } from "./rolePermissionSeeder";
import { seedUsers } from "./userSeeder";

/**
 * Seeds the public schema in foreign-key order, in one transaction. Safe to run any number of
 * times: a second run changes nothing. Any error rolls the whole run back and fails it.
 */
export const runPublicSeeders = async (): Promise<Record<string, SeedResult>> =>
  db.sequelize.transaction(async (transaction: any) => {
    const opts = { transaction };
    return {
      modules: await seedModules(opts),
      permissions: await seedPermissions(opts),
      roles: await seedRoles(opts),
      role_permissions: await seedRolePermissions(opts),
      demo_users: await seedUsers(opts),
    };
  });

// `ts-node src/seeders/index.ts` still works; `npm run seed` goes through src/scripts/db.ts.
if (require.main === module) {
  (async () => {
    try {
      await connectDB();
      const results = await runPublicSeeders();
      Object.entries(results).forEach(([name, r]) => console.log(formatResult(name, r)));
      await closeConnectionDB();
    } catch (error) {
      console.error("Seeding failed:", error);
      await closeConnectionDB();
      process.exit(1);
    }
  })();
}
