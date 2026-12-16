import bcrypt from "bcrypt";
import { db } from "../models";
import envs, { isOpenEnv } from "../utils/envConfig";
import { SeedOptions, SeedResult, seedIfMissing } from "./helpers";

/**
 * Demo accounts for local development and tests only.
 *
 * Created only when NODE_ENV is development or test (an allow-list) AND SEED_DEMO_PASSWORD is set,
 * so no environment ever gets a known password by accident. An existing account is never changed:
 * re-running the seeders does not reset a password someone set.
 */
const demoUsers = [
  { first_name: "Super", last_name: "Administrator", email: "superadmin@mobpilot.local", role_key: "super_admin" },
  { first_name: "System", last_name: "Administrator", email: "admin@mobpilot.local", role_key: "admin" },
  { first_name: "Demo", last_name: "User", email: "demo.user@mobpilot.local", role_key: "user" },
];

export const seedUsers = async (opts: SeedOptions): Promise<SeedResult> => {
  const empty: SeedResult = { created: 0, updated: 0, unchanged: 0, removed: 0 };
  if (!isOpenEnv || !envs.SEED_DEMO_PASSWORD) return empty;

  const passwordHash = await bcrypt.hash(envs.SEED_DEMO_PASSWORD, 12);
  const now = new Date();
  const users = await seedIfMissing(
    db.User,
    demoUsers.map(({ role_key: _role, ...u }) => ({
      ...u,
      // Demo accounts may sign in to the desktop app too (MOBPILOT_SIGN_IN=1 in development).
      desktop_access: true,
      email_normalized: u.email.toLowerCase(),
      password: passwordHash,
      is_active: true,
      is_verified: true,
      is_suspended: false,
      email_verified_at: now,
      password_changed_at: now,
    })),
    "email_normalized",
    opts
  );

  const roleRows = await db.Role.findAll({ attributes: ["id", "key"], transaction: opts.transaction });
  const roleId = new Map<string, string>(roleRows.map((r: any) => [r.get("key"), r.get("id")]));
  const userRows = await db.User.findAll({
    where: { email_normalized: demoUsers.map((u) => u.email.toLowerCase()) },
    attributes: ["id", "email_normalized"],
    transaction: opts.transaction,
  });
  const userId = new Map<string, string>(userRows.map((u: any) => [u.get("email_normalized"), u.get("id")]));
  const links = demoUsers
    .filter((u) => roleId.has(u.role_key))
    .map((u) => ({ user_id: userId.get(u.email.toLowerCase()), role_id: roleId.get(u.role_key) }));
  await seedIfMissing(db.UserRole, links, ["user_id", "role_id"], opts);
  return users;
};
