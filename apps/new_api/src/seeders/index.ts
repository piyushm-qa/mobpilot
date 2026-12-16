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
    const modules = await seedModules(opts);
    const before = new Set<string>((await db.Permission.findAll({ attributes: ["key"], transaction })).map((p: any) => p.get("key")));
    const permissions = await seedPermissions(opts);
    const after: string[] = (await db.Permission.findAll({ attributes: ["key"], transaction })).map((p: any) => p.get("key"));
    const created = new Set(after.filter((k) => !before.has(k)));
    return {
      modules,
      permissions,
      roles: await seedRoles(opts),
      role_permissions: await seedRolePermissions(opts, created),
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
