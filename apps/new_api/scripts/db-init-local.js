#!/usr/bin/env node
/**
 * `npm run db:init:local` creates the local databases and the app role on the docker-compose
 * Postgres (127.0.0.1:5433). Safe to run any number of times. Same steps as docker/initdb/01-roles.sql,
 * which only runs when a fresh volume is created.
 *
 * Reads from .env:
 *   MIGRATION_DATABASE_URL       owner connection (its database is created if missing)
 *   DATABASE_URL                 app role connection (role and password are taken from it)
 *   TEST_MIGRATION_DATABASE_URL  optional; its database is created too
 * Refuses to run against anything but localhost.
 */
require("dotenv").config();
const { Client } = require("pg");

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

function parse(name) {
  const raw = process.env[name];
  if (!raw) return null;
  const u = new URL(raw);
  return {
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    host: u.hostname,
    port: Number(u.port || 5432),
    database: u.pathname.replace(/^\//, ""),
  };
}

function assertIdent(value, what) {
  if (!IDENT.test(value)) throw new Error(`${what} "${value}" must match ${IDENT}`);
}

async function main() {
  const owner = parse("MIGRATION_DATABASE_URL");
  const app = parse("DATABASE_URL");
  const testOwner = parse("TEST_MIGRATION_DATABASE_URL");
  if (!owner || !app) throw new Error("Set MIGRATION_DATABASE_URL and DATABASE_URL in .env (see .env.example)");
  for (const c of [owner, app, testOwner].filter(Boolean)) {
    if (!["127.0.0.1", "localhost", "::1"].includes(c.host)) {
      throw new Error(`db:init:local only runs against a local database, not ${c.host}`);
    }
  }
  assertIdent(app.user, "App role");
  assertIdent(owner.user, "Owner role");
  const databases = [...new Set([owner.database, testOwner && testOwner.database].filter(Boolean))];
  databases.forEach((d) => assertIdent(d, "Database name"));

  const admin = new Client({ ...owner, database: "postgres" });
  await admin.connect();
  try {
    const role = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [app.user]);
    if (role.rowCount === 0) {
      // Identifiers cannot be bound as parameters; the role name was checked against IDENT above.
      await admin.query(
        `CREATE ROLE ${app.user} LOGIN PASSWORD ${admin.escapeLiteral(app.password)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
      );
      console.log(`created role ${app.user}`);
    } else {
      console.log(`role ${app.user} already exists`);
    }
    for (const db of databases) {
      const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [db]);
      if (exists.rowCount === 0) {
        await admin.query(`CREATE DATABASE ${db} OWNER ${owner.user}`);
        console.log(`created database ${db}`);
      } else {
        console.log(`database ${db} already exists`);
      }
    }
  } finally {
    await admin.end();
  }
  console.log("Local databases are ready. Next: npm run db:setup");
}

main().catch((err) => {
  console.error(`db:init:local failed: ${err.message}`);
  process.exit(1);
});
