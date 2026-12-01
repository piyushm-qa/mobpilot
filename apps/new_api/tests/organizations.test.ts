import request from "supertest";
import { randomUUID } from "crypto";
import { Client } from "pg";
import { db } from "../src/models";
import { clock } from "../src/utils/clock";
import * as migrator from "../src/utils/migrator";
import { handleProvisioningJob, runProvisioningBackstop } from "../src/services/tenantProvisioningService";
import { resolveTenant } from "../src/services/organizationAccessService";
import { enqueued } from "./helpers/recorders";
import {
  bearer, expectEnvelope, expectOrganization, expectUser, login, makeApp, signup, uniqueEmail, verifiedUser,
} from "./helpers/api";

const app = makeApp();
afterEach(() => {
  clock.reset();
  jest.restoreAllMocks();
});

const create = (token: string, body: Record<string, unknown>, key?: string) => {
  const r = request(app).post("/api/organizations/create").set(bearer(token));
  return (key ? r.set("Idempotency-Key", key) : r).send(body);
};
const orgIdOf = async (uuid: string) => String((await db.Organization.findOne({ where: { uuid } })).get("id"));
const schemaExists = async (schema: string) => {
  const c = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await c.connect();
  try {
    return ((await c.query("SELECT 1 FROM pg_namespace WHERE nspname = $1", [schema])).rowCount ?? 0) > 0;
  } finally {
    await c.end();
  }
};

describe("creating an organization", () => {
  it("an unverified user cannot create one (BR-06)", async () => {
    const email = uniqueEmail();
    await signup(app, email).expect(202);
    const { accessToken } = await login(app, email);
    expectEnvelope(await create(accessToken, { name: "Acme QA" }), 403, "EMAIL_NOT_VERIFIED");
  });

  it("the first one starts a 14-day trial with the creator as Owner and queues its schema (BR-08, BR-10)", async () => {
    const u = await verifiedUser(app);
    const before = Date.now();
    const res = await create(u.accessToken, { name: "Acme QA", time_zone: "Asia/Kolkata" });
    const org = expectOrganization(expectEnvelope(res, 202).organization);
    expect(res.headers.location).toBe(`/api/organizations/get/${org.uuid}`);
    expect(org).toMatchObject({ name: "Acme QA", status: "trial", role: "owner", time_zone: "Asia/Kolkata", trial_days_left: 14, provisioning_status: "pending" });
    expect(org.slug).toMatch(/^acme-qa(-[a-f0-9]+)?$/);
    const ends = Date.parse(org.trial_ends_at);
    expect(Math.abs(ends - before - 14 * 86_400_000)).toBeLessThan(10_000);
    expect(enqueued).toContain(await orgIdOf(org.uuid));
    const me = expectUser(expectEnvelope(await request(app).get("/api/user/self").set(bearer(u.accessToken)), 200));
    expect(me.last_organization_uuid).toBe(org.uuid);
  });

  it("a second one does not get another free trial (BR-08)", async () => {
    const u = await verifiedUser(app);
    await create(u.accessToken, { name: "First Org" }).expect(202);
    const second = expectOrganization(expectEnvelope(await create(u.accessToken, { name: "Second Org" }), 202).organization);
    expect(second.status).toBe("read_only");
    expect(second.trial_ends_at).toBeNull();
  });

  it("limits creation to 3 per user per day (BR-09) with Retry-After", async () => {
    const u = await verifiedUser(app);
    for (let i = 1; i <= 3; i++) await create(u.accessToken, { name: `Org number ${i}` }).expect(202);
    const fourth = await create(u.accessToken, { name: "Org number 4" });
    expectEnvelope(fourth, 429, "ORG_LIMIT_REACHED");
    expect(Number(fourth.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("gives each organization a unique slug even with the same name", async () => {
    const a = await verifiedUser(app);
    const b = await verifiedUser(app);
    const one = expectEnvelope(await create(a.accessToken, { name: "Same Name Ltd" }), 202).organization;
    const two = expectEnvelope(await create(b.accessToken, { name: "Same Name Ltd" }), 202).organization;
    expect(one.slug).not.toBe(two.slug);
  });

  it.each([
    ["too short a name", { name: "A" }, "VALIDATION_FAILED"],
    ["too long a name", { name: "x".repeat(81) }, "VALIDATION_FAILED"],
    ["an unknown time zone", { name: "Valid Name", time_zone: "Mars/Olympus" }, "VALIDATION_FAILED"],
    ["a field the action does not take", { name: "Valid Name", status: "active" }, "UNEXPECTED_FIELDS"],
  ])("rejects %s with 400 (BR-07)", async (_label, body, code) => {
    const u = await verifiedUser(app);
    expectEnvelope(await create(u.accessToken, body), 400, code);
  });

  it("an Idempotency-Key makes a repeated request return the same organization, once", async () => {
    const u = await verifiedUser(app);
    const key = randomUUID();
    const first = expectEnvelope(await create(u.accessToken, { name: "Double Click Org" }, key), 202).organization;
    const again = expectEnvelope(await create(u.accessToken, { name: "Double Click Org" }, key), 202).organization;
    expect(again.uuid).toBe(first.uuid);
    const user = await db.User.findOne({ where: { uuid: (await request(app).get("/api/user/self").set(bearer(u.accessToken))).body.data.uuid } });
    expect(await db.Organization.count({ where: { created_by: user.get("id") } })).toBe(1);
  });

  it("shows a trial that has ended as read_only on every request (BR-13)", async () => {
    const u = await verifiedUser(app);
    const org = expectEnvelope(await create(u.accessToken, { name: "Expiring Org" }), 202).organization;
    clock.advance(14 * 86_400_000 + 60_000);
    const fresh = await login(app, u.email);
    const got = expectOrganization(expectEnvelope(await request(app).get(`/api/organizations/get/${org.uuid}`).set(bearer(fresh.accessToken)), 200).organization);
    expect(got.status).toBe("read_only");
    expect(got.trial_days_left).toBeNull();
  });
});

describe("cross-organization isolation", () => {
  it("a member of org A cannot read org B: the same 404 as a missing organization", async () => {
    const a = await verifiedUser(app);
    const b = await verifiedUser(app);
    const orgA = expectEnvelope(await create(a.accessToken, { name: "Alpha Corp" }), 202).organization;
    const orgB = expectEnvelope(await create(b.accessToken, { name: "Beta Corp" }), 202).organization;
    expectEnvelope(await request(app).get(`/api/organizations/get/${orgA.uuid}`).set(bearer(a.accessToken)), 200);
    const foreign = await request(app).get(`/api/organizations/get/${orgB.uuid}`).set(bearer(a.accessToken));
    const missing = await request(app).get(`/api/organizations/get/${randomUUID()}`).set(bearer(a.accessToken));
    expectEnvelope(foreign, 404, "NOT_FOUND");
    expectEnvelope(missing, 404, "NOT_FOUND");
    expect(foreign.body.meta.message).toBe(missing.body.meta.message);
    expect(JSON.stringify(foreign.body)).not.toContain("Beta Corp");
    const list = expectEnvelope(await request(app).get("/api/organizations/all").set(bearer(a.accessToken)), 200);
    expect(list.organizations.map((o: any) => expectOrganization(o).uuid)).toEqual([orgA.uuid]);
  });

  it("every organization route requires sign-in", async () => {
    const id = randomUUID();
    for (const [method, url] of [["post", "/api/organizations/create"], ["get", "/api/organizations/all"], ["get", `/api/organizations/get/${id}`], ["post", `/api/organizations/retry-provisioning/${id}`]]) {
      expectEnvelope(await (request(app) as any)[method](url), 401, "UNAUTHENTICATED");
    }
  });
});

describe("schema provisioning (loading state)", () => {
  it("builds the organization's own schema in the background: pending → ready", async () => {
    const u = await verifiedUser(app);
    const org = expectEnvelope(await create(u.accessToken, { name: "Provisioned Org" }), 202).organization;
    const id = await orgIdOf(org.uuid);
    const user = await db.User.findOne({ where: { uuid: (await request(app).get("/api/user/self").set(bearer(u.accessToken))).body.data.uuid } });
    await expect(resolveTenant(user.get("id"), org.uuid, { requireReady: true })).rejects.toMatchObject({ code: "ORGANIZATION_NOT_READY", statusCode: 409 });

    expect(await handleProvisioningJob({ organization_id: id })).toBe("ready");
    const got = expectEnvelope(await request(app).get(`/api/organizations/get/${org.uuid}`).set(bearer(u.accessToken)), 200).organization;
    expect(got.provisioning_status).toBe("ready");
    expect(await schemaExists(`org_${id}`)).toBe(true);
    const tenant = await resolveTenant(user.get("id"), org.uuid, { requireReady: true });
    expect(tenant.schema).toBe(`org_${id}`);
    // A second delivery of the same job does nothing.
    expect(await handleProvisioningJob({ organization_id: id })).toBe("skipped");
  });

  it("a failure is recorded, the half-built schema is removed, and an Owner can retry", async () => {
    const u = await verifiedUser(app);
    const org = expectEnvelope(await create(u.accessToken, { name: "Flaky Org" }), 202).organization;
    const id = await orgIdOf(org.uuid);
    jest.spyOn(migrator, "migrateUp").mockRejectedValueOnce(new Error("simulated failure at postgres://secret@db/x"));
    expect(await handleProvisioningJob({ organization_id: id })).toBe("failed");
    const failed = await db.Organization.findOne({ where: { id } });
    expect(failed.get("provisioning_status")).toBe("failed");
    expect(failed.get("provisioning_error")).not.toContain("secret@");
    expect(await schemaExists(`org_${id}`)).toBe(false);
    expect(expectEnvelope(await request(app).get(`/api/organizations/get/${org.uuid}`).set(bearer(u.accessToken)), 200).organization.provisioning_status).toBe("failed");

    enqueued.length = 0;
    const retry = await request(app).post(`/api/organizations/retry-provisioning/${org.uuid}`).set(bearer(u.accessToken));
    expect(expectEnvelope(retry, 202).organization.provisioning_status).toBe("pending");
    expect(enqueued).toEqual([id]);
    expect(await handleProvisioningJob({ organization_id: id })).toBe("ready");
  });

  it("only an Owner or Admin may retry; another member gets 403", async () => {
    const owner = await verifiedUser(app);
    const viewer = await verifiedUser(app);
    const org = expectEnvelope(await create(owner.accessToken, { name: "Shared Org" }), 202).organization;
    const viewerUser = await db.User.findOne({ where: { email_normalized: viewer.email } });
    await db.Membership.create({ organization_id: await orgIdOf(org.uuid), user_id: viewerUser.get("id"), role: "viewer", status: "active" });
    expectEnvelope(await request(app).post(`/api/organizations/retry-provisioning/${org.uuid}`).set(bearer(viewer.accessToken)), 403, "FORBIDDEN");
  });

  it("the backstop finishes an organization whose job was lost", async () => {
    const u = await verifiedUser(app);
    const org = expectEnvelope(await create(u.accessToken, { name: "Lost Job Org" }), 202).organization;
    clock.advance(2 * 60_000);
    await runProvisioningBackstop();
    expect((await db.Organization.findOne({ where: { uuid: org.uuid } })).get("provisioning_status")).toBe("ready");
  });
});
