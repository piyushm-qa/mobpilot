import { execFileSync, execSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { PASSWORD, createUser, db, envelope, get, mailsTo, settle, uniqueEmail } from "./helpers";

/**
 * The parts of Supabase around the function: Supabase Auth keeps the accounts and password hashes,
 * but sign-in must only work through MobPilot's own rules (lockouts, desktop access, the admin
 * code). The database's public roles reach nothing. No secret is in the repository.
 */

const SUPABASE = "http://127.0.0.1:54321";
const REPO = join(__dirname, "..", "..", "..");
let anonKey = "";
let serviceKey = "";

beforeAll(() => {
  const out = execSync("npx supabase status -o env", { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const value = (name: string) => /^(\w+)="?([^"\r\n]*)"?$/m.exec(out.split(/\r?\n/).find((l) => l.startsWith(`${name}=`)) ?? "")?.[2] ?? "";
  anonKey = value("ANON_KEY");
  serviceKey = value("SERVICE_ROLE_KEY");
  expect(anonKey).not.toBe("");
  expect(serviceKey).not.toBe("");
}, 120_000);

const auth = (path: string, body: unknown, key = anonKey) =>
  fetch(`${SUPABASE}/auth/v1${path}`, {
    method: "POST",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("Supabase Auth cannot be used around MobPilot's sign-in", () => {
  it("refuses the password grant for a real account, so lockouts and the admin code can't be skipped", async () => {
    const user = await createUser({ roles: ["super_admin"], desktop: true });
    const res = await auth("/token?grant_type=password", { email: user.email, password: PASSWORD });
    const body = await res.json();
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(body.access_token).toBeUndefined();
    // Wrong passwords tell nothing either.
    const wrong = await auth("/token?grant_type=password", { email: user.email, password: "wrong password here" });
    expect(wrong.status).toBe(res.status);
  });

  it("refuses sign-up, recovery and magic links, and sends no email", async () => {
    const user = await createUser();
    const before = (await mailsTo(user.email)).length;
    const stranger = uniqueEmail("gotrue");
    const signup = await auth("/signup", { email: stranger, password: "a long passphrase here" });
    expect(signup.status).toBeGreaterThanOrEqual(400);
    expect(await db`select 1 from auth.users where email = ${stranger}`).toHaveLength(0);
    for (const [path, body] of [["/recover", { email: user.email }], ["/otp", { email: user.email, create_user: false }], ["/magiclink", { email: user.email }]] as const) {
      const res = await auth(path, body);
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
    await settle(2000);
    expect(await mailsTo(user.email)).toHaveLength(before);
  });

  it("the public key cannot use the Auth admin API", async () => {
    const res = await fetch(`${SUPABASE}/auth/v1/admin/users`, { headers: { apikey: anonKey, authorization: `Bearer ${anonKey}` } });
    expect([401, 403]).toContain(res.status);
  });

  it("Supabase's own keys are not MobPilot tokens", async () => {
    for (const key of [anonKey, serviceKey]) {
      envelope(await get("/user/self", { token: key }), 401, "UNAUTHENTICATED");
      envelope(await get("/admin/me", { token: key }), 401, "UNAUTHENTICATED");
    }
  });
});

describe("the database's public roles reach nothing", () => {
  it("every MobPilot table has row-level security on, no policy, and no rights for anon or authenticated", async () => {
    const tables = await db`
      select c.relname, c.relrowsecurity,
             has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate,references,trigger') as anon,
             has_table_privilege('authenticated', c.oid, 'select,insert,update,delete,truncate,references,trigger') as authed
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')`;
    expect(tables.length).toBeGreaterThanOrEqual(15);
    for (const t of tables) expect({ table: t.relname, rls: t.relrowsecurity, anon: t.anon, authed: t.authed }).toEqual({ table: t.relname, rls: true, anon: false, authed: false });
    expect(await db`select policyname from pg_policies where schemaname = 'public'`).toHaveLength(0);
  });

  it("no public function, sequence or secret is open to them", async () => {
    const functions = await db`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`;
    expect(functions.map((f) => f.proname)).toEqual([]);
    const sequences = await db`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'S' and (has_sequence_privilege('anon', c.oid, 'usage,select,update') or has_sequence_privilege('authenticated', c.oid, 'usage,select,update'))`;
    expect(sequences.map((s) => s.relname)).toEqual([]);
    const [vault] = await db`
      select has_table_privilege('anon', 'vault.decrypted_secrets', 'select') as anon,
             has_table_privilege('authenticated', 'vault.decrypted_secrets', 'select') as authed`;
    expect(vault).toEqual({ anon: false, authed: false });
  });

  it("tables made later are closed by default too", async () => {
    await db.begin(async (t) => {
      await t`create table public.mobpilot_probe (id int)`;
      const [probe] = await t`select has_table_privilege('anon', 'public.mobpilot_probe', 'select') as anon,
                                     has_table_privilege('authenticated', 'public.mobpilot_probe', 'select') as authed`;
      expect(probe).toEqual({ anon: false, authed: false });
      throw new Error("rollback");
    }).catch((error) => {
      if (error.message !== "rollback") throw error;
    });
  });
});

describe("no secret in the repository", () => {
  it("the function, the migrations, the website's public files and the admin panel hold no key or token", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "supabase", "apps/admin/src", "apps/admin/public", "apps/website/public", "apps/website/src"], {
      cwd: REPO, encoding: "utf8",
    }).split(/\r?\n/).filter(Boolean);
    expect(files.length).toBeGreaterThan(20);
    const patterns: Array<[string, RegExp]> = [
      ["Blob read-write token", /vercel_blob_rw_[a-z0-9]+_[A-Za-z0-9]{10,}/i],
      ["Ed25519 private key (PKCS#8)", /MC4CAQAwBQYDK2VwBCIEI[A-Za-z0-9+/]{20,}/],
      ["PEM private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
      ["Supabase secret key", /sb_secret_[A-Za-z0-9_-]{20,}/],
      ["service-role JWT", /eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]*InNlcnZpY2Vfcm9sZSI[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+/],
      ["Gmail app password", /MAIL_PASSWORD\s*[=:]\s*["']?[a-z]{4} ?[a-z]{4} ?[a-z]{4} ?[a-z]{4}/],
    ];
    const found: string[] = [];
    for (const file of files) {
      const path = join(REPO, file);
      let text: string;
      try {
        if (statSync(path).size > 5_000_000) continue;
        text = readFileSync(path, "utf8");
      } catch {
        continue;
      }
      for (const [name, re] of patterns) if (re.test(text)) found.push(`${file}: ${name}`);
    }
    expect(found).toEqual([]);
  });
});
