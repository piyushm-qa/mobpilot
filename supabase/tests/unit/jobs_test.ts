/**
 * Mail and invite jobs against the local database (npx supabase start): the tries and their
 * queue_logs row, the shutdown marking, an invite that a newer one replaced, an invite whose mail
 * can't be sent, and sign-up while it is closed. Mail goes to a closed port, so nothing is sent.
 *
 * Don't run it while the end-to-end suite runs: both use the local database.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { sql } from "../../functions/api/lib/db.ts";
import { env } from "../../functions/api/lib/env.ts";
import { AppError } from "../../functions/api/lib/http.ts";
import { finishJobLog, markOpenJobsStopped, runJob, startJobLog } from "../../functions/api/lib/mail.ts";
import { handleInviteJob } from "../../functions/api/services/invites.ts";
import { signup } from "../../functions/api/services/auth.ts";

// postgres.js keeps its connections between tests; they close in the last test.
const test = (name: string, fn: () => Promise<void>) => Deno.test({ name, fn, sanitizeOps: false, sanitizeResources: false });

const process = () => `UNIT_${crypto.randomUUID().slice(0, 8)}`;
const rowsOf = (name: string) => sql`select status, error, ended_at from queue_logs where process_name = ${name} order by id`;

/** A closed local port: mail sent there fails at once. */
const closedPort = () => {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = (listener.addr as Deno.NetAddr).port;
  listener.close();
  return port;
};

/** A Supabase Auth account made straight in the database; the trigger adds its profile. */
const makeAccount = async () => {
  const email = `unit.${crypto.randomUUID().slice(0, 12)}@example.test`;
  const [auth] = await sql`
    insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', ${email}, now(),
            '{"provider":"email","providers":["email"]}', '{"first_name":"Unit"}', now(), now())
    returning id`;
  const [user] = await sql`
    update users set desktop_access = true, desktop_access_at = now(), email_verified_at = now(), invite_status = 'queued', invited_at = date_trunc('milliseconds', now())
     where auth_user_id = ${auth.id} returning id, uuid, invited_at`;
  return { authId: auth.id as string, id: user.id as string, uuid: user.uuid as string, email, invitedAt: new Date(user.invited_at) };
};

const removeAccount = async (account: { authId: string; id: string }) => {
  await sql`delete from users where id = ${account.id}`;
  await sql`delete from auth.users where id = ${account.authId}`;
};

test("a job that fails twice and then works is logged once, as SUCCESS with its note", async () => {
  env.MAIL_RETRY_MS = [0, 0, 0];
  const name = process();
  const finals: boolean[] = [];
  await runJob(name, { to: "a***@example.test" }, (finalAttempt) => {
    finals.push(finalAttempt);
    if (finals.length < 3) return Promise.reject(new Error(`try ${finals.length} failed`));
    return Promise.resolve("sent");
  });
  assertEquals(finals, [false, false, true]);
  const rows = await rowsOf(name);
  assertEquals(rows.length, 1);
  assertEquals([rows[0].status, rows[0].error], ["SUCCESS", "sent"]);
  assert(rows[0].ended_at);
});

test("a job that fails every try is FAILED with the last error, after exactly the configured tries", async () => {
  env.MAIL_RETRY_MS = [0, 0, 0];
  const name = process();
  let tries = 0;
  await runJob(name, {}, () => Promise.reject(new Error(`boom ${++tries}`)));
  assertEquals(tries, 3);
  const [row] = await rowsOf(name);
  assertEquals([row.status, row.error], ["FAILED", "boom 3"]);
});

test("the shutdown marks this worker's unfinished jobs, and leaves finished jobs and other workers' alone", async () => {
  const name = process();
  const open = await startJobLog(name, {});
  const done = await startJobLog(name, {});
  await finishJobLog(done, "SUCCESS", null);
  await sql`insert into queue_logs (queue_id, process_name, status, data) values (${`mail:${crypto.randomUUID()}`}, ${name}, 'INPROCESS', '{}')`;

  await markOpenJobsStopped("cpu");
  const rows = await sql`select queue_id, status, error from queue_logs where process_name = ${name} order by id`;
  assertEquals(rows.map((r: { status: string }) => r.status), ["FAILED", "SUCCESS", "INPROCESS"]);
  assertEquals(rows[0].queue_id, open);
  assertEquals(rows[0].error, "The worker stopped (cpu) before the job finished.");
  // Nothing left to mark: a second call changes nothing.
  await markOpenJobsStopped("early_drop");
  assertEquals((await sql`select error from queue_logs where queue_id = ${open}`)[0].error, "The worker stopped (cpu) before the job finished.");
});

test("an invite that a newer invite replaced does nothing: no password, no mail, status unchanged", async () => {
  const account = await makeAccount();
  try {
    const older = new Date(account.invitedAt.getTime() - 60_000).toISOString();
    assertEquals(await handleInviteJob({ user_uuid: account.uuid, invited_at: older, reason: "invite" }), "skipped: replaced by a newer invite");
    const [user] = await sql`select invite_status, temp_password_expires_at from users where id = ${account.id}`;
    assertEquals([user.invite_status, user.temp_password_expires_at], ["queued", null]);
    const [auth] = await sql`select coalesce(encrypted_password, '') as hash from auth.users where id = ${account.authId}`;
    assertEquals(auth.hash, "");
  } finally {
    await removeAccount(account);
  }
});

test("an invite whose mail can't be sent stays queued until the last try, then is marked failed and audited", async () => {
  Object.assign(env, { MAIL_HOST: "127.0.0.1", MAIL_PORT: closedPort(), MAIL_SECURE: false, MAIL_USERNAME: "", MAIL_PASSWORD: "" });
  const account = await makeAccount();
  try {
    const job = { user_uuid: account.uuid, invited_at: account.invitedAt.toISOString(), reason: "invite" as const };
    await assertRejects(() => handleInviteJob(job, { finalAttempt: false }));
    assertEquals((await sql`select invite_status from users where id = ${account.id}`)[0].invite_status, "queued");

    await assertRejects(() => handleInviteJob(job, { finalAttempt: true }));
    const [user] = await sql`select invite_status, temp_password_expires_at from users where id = ${account.id}`;
    assertEquals(user.invite_status, "failed");
    // A password was made for the try, but nobody has it: the admin sends a new one.
    assert(user.temp_password_expires_at);
    const audits = await sql`select action, actor_type, details from audit_logs where target_uuid = ${account.uuid} order by id`;
    assertEquals(audits.map((a: { action: string }) => a.action), ["user.invite_failed"]);
    assertEquals(audits[0].actor_type, "system");
    assertEquals(audits[0].details, { reason: "invite" });
  } finally {
    await removeAccount(account);
  }
});

test("sign-up while it is closed (SIGNUP_MODE=invite_only) is refused before any work", async () => {
  env.SIGNUP_MODE = "invite_only";
  try {
    const email = `unit.closed.${crypto.randomUUID().slice(0, 8)}@example.test`;
    const error = await assertRejects(
      () => signup({ first_name: "Unit", email, password: "Correct horse 42!" }, { ip: "203.0.113.9" } as never),
      AppError,
    );
    assertEquals([error.code, error.status], ["SIGNUP_NOT_ALLOWED", 403]);
    assertEquals((await sql`select count(*)::int as n from users where email_normalized = ${email}`)[0].n, 0);
  } finally {
    env.SIGNUP_MODE = "open";
  }
});

test("close the database connections", async () => {
  await sql.end({ timeout: 5 });
});
