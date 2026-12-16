/**
 * `npm run admin:create`: creates the super admin who signs in to the admin panel.
 *
 *   npm run admin:create                      asks for the email, the name and the password
 *   npm run admin:create -- --email=a@b.c --first-name=Asha [--last-name=Rao] [--promote]
 *
 * The password is always typed in (hidden) or, when stdin is not a terminal, read from its first
 * line; it is never taken from a flag or an environment variable, so it does not land in shell
 * history or process lists. --promote makes an existing account a super admin instead of
 * refusing it. Run `npm run seed` first: the roles must exist.
 */
import readline from "readline";
import { Transaction } from "sequelize";
import { checkPassword } from "../helpers/passwordPolicy";
import envs from "../utils/envConfig";

type Flag = (name: string) => string | undefined;

const ask = (question: string): Promise<string> =>
  new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });

/** Reads a line without echoing it (a terminal), or the next line of piped input. */
const askHidden = (question: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      const rl = readline.createInterface({ input: stdin });
      rl.once("line", (line) => {
        // Resolve first: close() fires "close" at once, and its empty answer would win.
        resolve(line);
        rl.close();
      });
      rl.once("close", () => resolve(""));
      return;
    }
    process.stdout.write(question);
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(value);
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          return reject(new Error("Cancelled"));
        }
        if (ch === "\u0008" || ch === "\u007f") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });

export const createSuperAdmin = async (flag: Flag, log: (m: string) => void): Promise<number> => {
  const email = (flag("email") ?? (await ask("Admin email: "))).trim();
  const firstName = (flag("first-name") ?? (await ask("First name: "))).trim();
  const lastName = (flag("last-name") ?? (await ask("Last name (optional): "))).trim();
  const promote = flag("promote") !== undefined;
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || email.length > 254) {
    log("That email does not look right.");
    return 1;
  }
  if (!firstName || firstName.length > 100) {
    log("A first name is required.");
    return 1;
  }

  const password = await askHidden("Password (hidden): ");
  const issues = checkPassword(password, email);
  if (issues.length) {
    issues.forEach((i) => log(`Password: ${i.message}`));
    return 1;
  }
  if (process.stdin.isTTY && (await askHidden("Type it again: ")) !== password) {
    log("The two passwords differ. Nothing was changed.");
    return 1;
  }

  const models = require("../models");
  await models.connectDB();
  try {
    const { db } = models;
    const { identityProvider } = require("../services/identityProvider");
    const { writePlatformAudit } = require("../services/auditService");
    const { normalizeEmail } = require("../services/authService");
    const result: string = await db.sequelize.transaction(async (transaction: Transaction) => {
      const superRole = await db.Role.findOne({ where: { key: "super_admin", deleted_at: null }, attributes: ["id"], transaction });
      const userRole = await db.Role.findOne({ where: { key: "user", deleted_at: null }, attributes: ["id"], transaction });
      if (!superRole) return "no-role";
      const now = new Date();
      let user = await db.User.findOne({
        where: { email_normalized: normalizeEmail(email), deleted_at: null },
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (user && !promote) return "exists";
      if (!user) {
        user = await db.User.create(
          {
            first_name: firstName,
            last_name: lastName || null,
            email,
            email_normalized: normalizeEmail(email),
            password: "!",
            is_active: true,
            is_verified: true,
            is_suspended: false,
            email_verified_at: now,
            desktop_access: true,
            created_at: now,
            updated_at: now,
          },
          { transaction }
        );
      } else {
        await user.update(
          { is_active: true, is_suspended: false, desktop_access: true, temp_password_expires_at: null, email_verified_at: user.get("email_verified_at") ?? now, is_verified: true, updated_at: now },
          { transaction }
        );
      }
      await identityProvider.setPassword(user.get("id"), password, transaction);
      await identityProvider.clearLockout(user.get("id"), transaction);
      for (const role of [superRole, userRole].filter(Boolean)) {
        const has = await db.UserRole.findOne({ where: { user_id: user.get("id"), role_id: role.get("id"), deleted_at: null }, transaction });
        if (!has) await db.UserRole.create({ user_id: user.get("id"), role_id: role.get("id") }, { transaction });
      }
      await writePlatformAudit(
        { actorType: "system", action: promote ? "admin.super_admin_promoted" : "admin.super_admin_created", targetType: "user", targetUuid: user.get("uuid") },
        transaction
      );
      return "ok";
    });
    if (result === "no-role") {
      log("The super_admin role is missing. Run npm run seed first.");
      return 1;
    }
    if (result === "exists") {
      log("An account with this email already exists. Run again with --promote to make it a super admin.");
      return 1;
    }
    log(`Super admin ${email} is ready. Sign in at http://localhost:${envs.PORT}/admin`);
    return 0;
  } finally {
    await models.closeConnectionDB();
  }
};
