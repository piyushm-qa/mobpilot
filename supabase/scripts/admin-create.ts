/**
 * `npm run admin:create`: makes the super admin who signs in to the admin panel.
 *
 *   npm run admin:create -- --local --email=a@b.c --first-name=Asha [--last-name=Rao]
 *   npm run admin:create -- --env-file=<file> --email=a@b.c --first-name=Asha
 *   npm run admin:create -- ... --promote        an existing account becomes a super admin
 *
 * It never takes a password, so none lands in a shell history, a process list or a chat. The new
 * admin sets one with "Forgot password" on the website's sign-in page, then signs in to the admin
 * panel with the emailed code. With --promote an existing account keeps its password.
 *
 * Settings: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_DB_URL, read from the environment,
 * from --env-file (KEY=value lines), or from the local stack with --local (`supabase status`).
 * PUBLIC_WEB_URL (optional) names the website in the last message. No value is ever printed.
 *
 * It reuses the API function's own code (Auth admin API, profile, roles, audit trail), so an
 * admin made here is the same as one the admin panel makes.
 */

const USAGE = `Usage: npm run admin:create -- (--local | --env-file=<file>) --email=<address> --first-name=<name> [--last-name=<name>] [--promote]`;
const KNOWN = new Set(["local", "env-file", "email", "first-name", "last-name", "promote", "help"]);
const SETTINGS = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_DB_URL"] as const;

const stop = (message: string): never => {
  console.error(message);
  Deno.exit(1);
};

const args = new Map<string, string>();
for (const arg of Deno.args) {
  const match = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(arg);
  if (!match || !KNOWN.has(match[1])) stop(`Unknown argument: ${arg.split("=")[0]}\n${USAGE}`);
  args.set(match![1], match![2] ?? "");
}
if (args.has("help")) {
  console.log(USAGE);
  Deno.exit(0);
}

/** KEY=value lines; quotes around a value are removed. */
const parseEnv = (text: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || line.trimStart().startsWith("#")) continue;
    out[match[1]] = match[2].replace(/^(["'])([\s\S]*)\1$/, "$2");
  }
  return out;
};

const loadSettings = async (): Promise<Record<string, string>> => {
  if (args.has("local")) {
    // The local stack's own values, as `supabase status` gives them; never printed.
    const command = Deno.build.os === "windows"
      ? new Deno.Command("cmd", { args: ["/d", "/s", "/c", "npx supabase status -o env"], stdout: "piped", stderr: "null" })
      : new Deno.Command("npx", { args: ["supabase", "status", "-o", "env"], stdout: "piped", stderr: "null" });
    const { code, stdout } = await command.output();
    if (code !== 0) stop("The local Supabase stack is not running: start it with npx supabase start.");
    const status = parseEnv(new TextDecoder().decode(stdout));
    return { SUPABASE_URL: status.API_URL, SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY, SUPABASE_DB_URL: status.DB_URL };
  }
  const file = args.get("env-file");
  if (file !== undefined) {
    if (!file) stop("--env-file needs a path.");
    try {
      return parseEnv(await Deno.readTextFile(file));
    } catch {
      return stop(`Could not read ${file}.`);
    }
  }
  return Object.fromEntries([...SETTINGS, "PUBLIC_WEB_URL"].map((name) => [name, Deno.env.get(name) ?? ""]));
};

const settings = await loadSettings();
const missing = SETTINGS.filter((name) => !settings[name]);
if (missing.length) stop(`Missing settings: ${missing.join(", ")}.\n${USAGE}`);
for (const name of SETTINGS) Deno.env.set(name, settings[name]);
if (settings.PUBLIC_WEB_URL) Deno.env.set("PUBLIC_WEB_URL", settings.PUBLIC_WEB_URL);

const ask = (question: string): string => (prompt(question) ?? "").trim();
const email = (args.get("email") ?? ask("Admin email:")).trim();
const firstName = (args.get("first-name") ?? ask("First name:")).trim();
const lastName = (args.get("last-name") ?? (args.has("email") ? "" : ask("Last name (optional):"))).trim();
const promote = args.has("promote");

if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) stop("That email does not look right.");
if (!firstName || firstName.length > 100) stop("A first name of at most 100 characters is needed.");
if (lastName.length > 100) stop("The last name can have at most 100 characters.");

// The function's modules read their settings when first imported, so they load only now.
const { sql, tx } = await import("../functions/api/lib/db.ts");
const { env } = await import("../functions/api/lib/env.ts");
const identity = await import("../functions/api/services/identity.ts");
const { writeAudit } = await import("../functions/api/services/audit.ts");
const { normalizeEmail } = await import("../functions/api/services/auth.ts");

const masked = (address: string) => `${address.slice(0, 1)}•••@${address.split("@")[1]}`;

const run = async (): Promise<number> => {
  const [role] = await sql`select 1 from roles where key = 'super_admin' and deleted_at is null`;
  if (!role) {
    console.error("The super_admin role is missing: apply the migrations first (npx supabase db push).");
    return 1;
  }

  const [existing] = await sql`
    select id, auth_user_id from users where email_normalized = ${normalizeEmail(email)} and deleted_at is null`;
  if (existing && !promote) {
    console.error("An account with this email already exists. Run again with --promote to make it a super admin.");
    return 1;
  }
  if (existing && !existing.auth_user_id) {
    console.error("That account has no Supabase Auth account, so it can't sign in. Delete it in the admin panel first.");
    return 1;
  }

  let authUserId: string = existing?.auth_user_id;
  const created = !existing;
  if (created) {
    const id = await identity.createAuthAccount(email);
    if (!id) {
      console.error("Supabase Auth already has an account with this email. Try again in a moment, or use --promote.");
      return 1;
    }
    authUserId = id;
  }

  try {
    await tx(async (t: typeof sql) => {
      const [user] = await t`select id, uuid from users where auth_user_id = ${authUserId} and deleted_at is null for update`;
      if (!user) throw new Error("the new profile is missing");
      if (created) {
        await t`update users set first_name = ${firstName}, last_name = ${lastName || null} where id = ${user.id}`;
      }
      await t`
        update users
           set is_active = true, is_verified = true, is_suspended = false,
               email_verified_at = coalesce(email_verified_at, now()),
               desktop_access = true, desktop_access_at = coalesce(desktop_access_at, now()),
               updated_at = now()
         where id = ${user.id}`;
      await t`
        insert into user_roles (user_id, role_id, created_at)
        select ${user.id}, id, now() from roles where key in ('super_admin', 'user') and deleted_at is null
        on conflict (user_id, role_id) do update set deleted_at = null, updated_at = now()`;
      await writeAudit(
        {
          actorType: "system",
          action: created ? "admin.super_admin_created" : "admin.super_admin_promoted",
          targetType: "user",
          targetUuid: user.uuid,
          details: { by: "admin:create" },
        },
        t,
      );
    });
  } catch (error) {
    if (created) await identity.removeNewAuthAccount(authUserId);
    throw error;
  }

  console.log(`${created ? "Made" : "Promoted"} the super admin ${masked(email)}.`);
  if (created) {
    console.log(`Next: open ${env.PUBLIC_WEB_URL}/forgot-password, enter this email and set a password from the email you get.`);
    console.log(`Then sign in at ${env.ADMIN_PANEL_URL} with that password and the code MobPilot emails you.`);
  } else {
    console.log(`They keep their password and sign in at ${env.ADMIN_PANEL_URL} with the code MobPilot emails them.`);
  }
  return 0;
};

let code = 1;
try {
  code = await run();
} catch (error) {
  console.error(`Nothing was changed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await sql.end({ timeout: 5 });
}
Deno.exit(code);
