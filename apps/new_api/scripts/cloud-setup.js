#!/usr/bin/env node
/**
 * One-time and occasional set-up of the cloud server (docs/CLOUD_SERVER.md). Values that are secret
 * go from here straight into Vercel's environment variables through stdin; none is printed.
 *
 *   node scripts/cloud-setup.js db --env-file=<file> --state=<file>
 *       <file> is `vercel env pull` output with the Neon integration's DATABASE_URL (pooled) and
 *       DATABASE_URL_UNPOOLED (direct, the owner role). Creates or re-keys the app role
 *       (DB_APP_ROLE, default mobpilot_app) with a random password, sets its timeout with ALTER ROLE
 *       (Neon's pooler refuses connect-time settings), stores the app's pooled address in Vercel as
 *       APP_DATABASE_URL, and writes the two addresses this PC needs for migrations to --state
 *       (outside the repository, owner-only).
 *
 *   node scripts/cloud-setup.js secrets [--force]
 *       JWT_SECRET, CRON_SECRET and PERMIT_PRIVATE_KEY, random, into Vercel. Prints the permit's
 *       public key, which the desktop build needs (it is not secret). Without --force it stops when
 *       one is already set, because a new permit key locks out every desktop app already built.
 *
 *   node scripts/cloud-setup.js settings --site=<https://…> --mail-user=<address> [--preview-mail-to=<address>]
 *       The non-secret settings (CLOUD_SETTINGS below), for Production and Preview. MAIL_PASSWORD
 *       is never set here: paste it in Vercel → Settings → Environment Variables.
 *
 *   node scripts/cloud-setup.js run --state=<file> -- <npm script> [args]
 *       Runs a database script of this package (migrate:all, seed:all, migrate:status, admin:create)
 *       against the cloud database from this PC, over TLS, with NODE_ENV=production so no demo
 *       accounts are ever seeded.
 *
 * Vercel commands run in apps/website, the folder linked to the project.
 */
const { spawnSync } = require("child_process");
const { generateKeyPairSync, randomBytes } = require("crypto");
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const { Client } = require("pg");

const LINKED = path.resolve(__dirname, "..", "..", "website");
const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;
const args = process.argv.slice(2);
const command = args[0];
const flag = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const has = (name) => args.includes(`--${name}`);

/** Settings that are the same for every cloud deployment. Secrets are never listed here. */
const CLOUD_SETTINGS = {
  NODE_ENV: "production",
  COOKIE_SECURE: "true",
  TRUST_PROXY_HOPS: "1",
  ADMIN_LOOPBACK_ONLY: "false",
  ADMIN_SIGNIN_CODE: "on",
  SIGNUP_MODE: "open",
  QUEUE_MODE: "direct",
  QUEUE_WORKERS: "off",
  RATE_LIMIT_STORE: "postgres",
  RELEASE_STORAGE: "blob",
  DB_SESSION_TIMEOUTS: "off",
  DB_POOL_MAX: "3",
  MAIL_HOST: "smtp.gmail.com",
  MAIL_PORT: "465",
  MAIL_SECURE: "true",
  MAIL_FROM_NAME: "MobPilot",
};

const fail = (message) => {
  console.error(`cloud-setup: ${message}`);
  process.exit(1);
};

/** Runs the Vercel CLI in the linked folder. A value goes through stdin, never the command line. */
const vercel = (vercelArgs, input) => {
  const result = spawnSync("vercel", vercelArgs, {
    cwd: LINKED,
    input,
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: [input === undefined ? "inherit" : "pipe", "pipe", "pipe"],
  });
  if (result.status !== 0) fail(`vercel ${vercelArgs[0]} ${vercelArgs[1] ?? ""} failed: ${(result.stderr || "").trim().split("\n").pop()}`);
  return result.stdout || "";
};

const setEnv = (name, value, { sensitive }) =>
  vercel(
    ["env", "add", name, "--environment", "production,preview", "--force", "--yes", sensitive ? "--sensitive" : "--no-sensitive"],
    value
  );

const envNames = () =>
  new Set(
    vercel(["env", "ls", "production"])
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/)[0])
      .filter((n) => /^[A-Z][A-Z0-9_]+$/.test(n))
  );

const readEnvFile = (file) => {
  if (!file || !fs.existsSync(file)) fail(`no such file: ${file}`);
  return dotenv.parse(fs.readFileSync(file));
};

const neonUrl = (raw, what) => {
  if (!raw) fail(`${what} is missing from the env file`);
  const url = new URL(raw);
  if (!/\.neon\.tech$/.test(url.hostname)) fail(`${what} is not a Neon address`);
  return url;
};

const TLS = { ssl: { require: true, rejectUnauthorized: true } };

const db = async () => {
  const env = readEnvFile(flag("env-file"));
  const state = flag("state");
  if (!state) fail("--state=<file> is required (outside the repository)");
  if (path.resolve(state).startsWith(path.resolve(__dirname, "..", "..", ".."))) fail("--state must be outside the repository");
  const owner = neonUrl(env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING, "DATABASE_URL_UNPOOLED");
  const pooled = neonUrl(env.DATABASE_URL || env.POSTGRES_URL, "DATABASE_URL");
  const role = process.env.DB_APP_ROLE || "mobpilot_app";
  if (!IDENT.test(role)) fail("DB_APP_ROLE is not a plain name");
  const database = owner.pathname.replace(/^\//, "");
  if (!IDENT.test(database)) fail("the database name is not a plain name");
  const password = randomBytes(32).toString("base64url");

  const client = new Client({ connectionString: owner.toString(), ...TLS });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
    // Identifiers cannot be bound as parameters; role and database were checked against IDENT.
    const verb = exists.rowCount ? "ALTER" : "CREATE";
    await client.query(`${verb} ROLE ${role} LOGIN PASSWORD ${client.escapeLiteral(password)} NOSUPERUSER NOCREATEDB NOCREATEROLE`);
    await client.query(`GRANT CONNECT ON DATABASE ${database} TO ${role}`);
    await client.query(`ALTER ROLE ${role} SET idle_in_transaction_session_timeout = '60s'`);
    console.log(`${exists.rowCount ? "Re-keyed" : "Created"} the app role ${role}.`);
  } finally {
    await client.end();
  }

  const app = new URL(pooled.toString());
  app.username = role;
  app.password = password;
  setEnv("APP_DATABASE_URL", app.toString(), { sensitive: true });
  console.log("Stored APP_DATABASE_URL in Vercel (Production and Preview).");

  const direct = new URL(owner.toString());
  direct.username = role;
  direct.password = password;
  fs.mkdirSync(path.dirname(path.resolve(state)), { recursive: true });
  fs.writeFileSync(
    state,
    `# Written by scripts/cloud-setup.js db: the cloud database, for migrations from this PC. Keep private.\n` +
      `MIGRATION_DATABASE_URL=${owner.toString()}\nDATABASE_URL=${direct.toString()}\nDB_APP_ROLE=${role}\n`,
    { mode: 0o600 }
  );
  console.log(`Wrote the migration addresses to ${state}.`);
};

const secrets = () => {
  const present = envNames();
  const names = ["JWT_SECRET", "CRON_SECRET", "PERMIT_PRIVATE_KEY"];
  const set = names.filter((n) => present.has(n));
  if (set.length && !has("force")) fail(`already set: ${set.join(", ")}. Run with --force to replace them.`);
  setEnv("JWT_SECRET", randomBytes(48).toString("base64url"), { sensitive: true });
  setEnv("CRON_SECRET", randomBytes(32).toString("base64url"), { sensitive: true });
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  setEnv("PERMIT_PRIVATE_KEY", privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"), { sensitive: true });
  console.log("Stored JWT_SECRET, CRON_SECRET and PERMIT_PRIVATE_KEY in Vercel.");
  console.log(`Permit public key for the desktop build (MOBPILOT_PERMIT_KEYS): ${publicKey.export({ format: "der", type: "spki" }).toString("base64")}`);
};

const settings = () => {
  const site = flag("site");
  const mailUser = flag("mail-user");
  if (!site || !/^https:\/\/[a-z0-9.-]+$/.test(site)) fail("--site=https://<host> is required");
  if (!mailUser || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mailUser)) fail("--mail-user=<address> is required");
  const values = {
    ...CLOUD_SETTINGS,
    PUBLIC_WEB_URL: site,
    ALLOWED_ORIGINS: site,
    ADMIN_PANEL_URL: `${site}/admin`,
    DOWNLOAD_URL: `${site}/download`,
    MAIL_USERNAME: mailUser,
    MAIL_FROM: mailUser,
  };
  for (const [name, value] of Object.entries(values)) setEnv(name, value, { sensitive: false });
  const previewMailTo = flag("preview-mail-to");
  if (previewMailTo) {
    // Preview deployments send every email to one address, so tests never reach real people.
    vercel(["env", "add", "MAIL_REDIRECT_TO", "--environment", "preview", "--force", "--yes", "--no-sensitive"], previewMailTo);
  }
  console.log(`Stored ${Object.keys(values).length + (previewMailTo ? 1 : 0)} settings. MAIL_PASSWORD is yours to paste in Vercel.`);
};

const run = () => {
  const stateFile = flag("state");
  const at = args.indexOf("--");
  const script = at >= 0 ? args[at + 1] : undefined;
  const allowed = ["migrate:all", "migrate:status", "seed:all", "seed:verify", "admin:create"];
  if (!allowed.includes(script)) fail(`run one of: ${allowed.join(", ")}`);
  const state = readEnvFile(stateFile);
  const env = {
    ...process.env,
    ...state,
    NODE_ENV: "production",
    SEED_DEMO_PASSWORD: "",
    // The production checks want these; nothing in the database scripts uses them.
    COOKIE_SECURE: "true",
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || "https://localhost.invalid",
    MAIL_HOST: process.env.MAIL_HOST || "localhost.invalid",
    JWT_SECRET: randomBytes(48).toString("base64url"),
    PERMIT_PRIVATE_KEY: generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    RELEASE_STORAGE: "disk",
    BULL_BOARD_USER: "",
    BULL_BOARD_PASSWORD: "",
  };
  const result = spawnSync("npm", ["run", script, "--", ...args.slice(at + 2)], {
    cwd: path.resolve(__dirname, ".."),
    env,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  process.exit(result.status ?? 1);
};

const commands = { db, secrets, settings, run };
if (!commands[command]) fail("use one of: db, secrets, settings, run (see the comment at the top)");
Promise.resolve(commands[command]()).catch((error) => fail(error.message));
