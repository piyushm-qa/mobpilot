import { createHash, randomBytes } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Admin,
  as,
  auditActions,
  call,
  clearRateLimits,
  cookieValue,
  createAdmin,
  createUser,
  db,
  desktopSignin,
  envelope,
  get,
  mailsTo,
  newIp,
  PASSWORD,
  post,
  STORAGE,
  tempPasswordFrom,
  testEnv,
  uniqueEmail,
  UUID,
  waitForMail,
  WEB,
} from "./helpers";

/**
 * Organizations in the admin panel (super admin first): create, trial and status, people, the
 * approval of a free-trial request, and reading the projects members' apps synced. Also the
 * organization portal's sign-in (password + emailed code), which the server already offers.
 */

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DAY = 86_400_000;

let superAdmin: Admin;
let admin: Admin;

beforeAll(async () => {
  await clearRateLimits();
  superAdmin = await createAdmin("super_admin");
  admin = await createAdmin("admin");
});

beforeEach(async () => {
  await clearRateLimits();
});

const orgName = (tag = "Org") => `${tag} ${randomBytes(3).toString("hex")}`;

const createOrg = async (by: Admin, body: Record<string, unknown>) => envelope(await as(by).post("/admin/organizations", body), 201).organization;

const orgIdOf = async (uuid: string) => String((await db`select id from organizations where uuid = ${uuid}`)[0].id);

/** A person with desktop access in the organization, as the admin panel adds them. */
const memberOf = async (orgUuid: string, role: "owner" | "admin" | "member" = "member") => {
  const user = await createUser({ desktop: true });
  envelope(await as(superAdmin).post(`/admin/organizations/${orgUuid}/members`, { user_uuid: user.uuid, role }), 200);
  return user;
};

describe("organizations: create, list, rename", () => {
  it("creates an organization on a 14-day trial with its owner", async () => {
    const owner = await createUser({ desktop: true });
    const name = orgName("Acme QA");
    const before = Date.now();
    const org = await createOrg(superAdmin, { name: `  ${name}  `, owner_uuid: owner.uuid });
    expect(Object.keys(org).sort()).toEqual(
      [
        "created_at", "file_bytes", "name", "owner", "projects", "slug", "status", "status_changed_at", "status_reason",
        "trial_days_left", "trial_ends_at", "users", "uuid",
      ].sort(),
    );
    expect(org).toMatchObject({ name, status: "trial", status_reason: null, users: 1, projects: 0, file_bytes: 0, trial_days_left: 14 });
    expect(org.uuid).toMatch(UUID);
    expect(org.slug).toBe(name.toLowerCase().replace(/ /g, "-"));
    expect(org.owner).toMatchObject({ uuid: owner.uuid, email: owner.email });
    const ends = new Date(org.trial_ends_at).getTime();
    expect(ends - before).toBeGreaterThan(14 * DAY - 60_000);
    expect(ends - before).toBeLessThan(14 * DAY + 60_000);
    expect(org.created_at).toMatch(ISO);

    const [row] = await db`select organization_uuid from audit_logs where action = 'organization.created' and target_uuid = ${org.uuid}`;
    expect(row.organization_uuid).toBe(org.uuid);
    expect(await auditActions(owner.uuid)).toContain("organization.member_added");
  });

  it("gives a second organization with a similar name its own slug, and refuses the same name", async () => {
    const name = orgName("Beta Labs");
    const first = await createOrg(superAdmin, { name });
    const second = await createOrg(superAdmin, { name: `${name}!` });
    expect(second.slug).toBe(`${first.slug}-2`);
    envelope(await as(superAdmin).post("/admin/organizations", { name: name.toUpperCase() }), 409, "ORGANIZATION_NAME_TAKEN");
    envelope(await as(superAdmin).post("/admin/organizations", { name: "x" }), 400, "VALIDATION_FAILED");
    envelope(await as(superAdmin).post("/admin/organizations", { name: "a".repeat(81) }), 400, "VALIDATION_FAILED");
    envelope(await as(superAdmin).post("/admin/organizations", { name, extra: 1 }), 400, "UNEXPECTED_FIELDS");
  });

  it("refuses an owner who already belongs to an organization", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const person = await memberOf(org.uuid);
    envelope(await as(superAdmin).post("/admin/organizations", { name: orgName(), owner_uuid: person.uuid }), 409, "ALREADY_IN_ORGANIZATION");
  });

  it("lists organizations with search, status filter and counts", async () => {
    const tag = randomBytes(3).toString("hex");
    const a = await createOrg(superAdmin, { name: `Search ${tag} one` });
    await createOrg(superAdmin, { name: `Search ${tag} two` });
    await memberOf(a.uuid);
    const list = envelope(await as(superAdmin).get(`/admin/organizations?search=${tag}`), 200);
    expect(list.organizations.map((o: { name: string }) => o.name).sort()).toEqual([`Search ${tag} one`, `Search ${tag} two`]);
    expect(list.pagination).toMatchObject({ page: 1, total: 2 });
    expect(list.organizations.find((o: { uuid: string }) => o.uuid === a.uuid).users).toBe(1);
    const active = envelope(await as(superAdmin).get(`/admin/organizations?search=${tag}&status=active`), 200);
    expect(active.organizations).toEqual([]);
    envelope(await as(superAdmin).get("/admin/organizations?status=closed"), 400, "VALIDATION_FAILED");
    // % and _ are plain characters in the search.
    expect(envelope(await as(superAdmin).get("/admin/organizations?search=%25"), 200).organizations).toEqual([]);
  });

  it("renames, audits the change, and refuses another organization's name", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const other = await createOrg(superAdmin, { name: orgName() });
    const renamed = envelope(await as(admin).patch(`/admin/organizations/${org.uuid}`, { name: "Renamed Co " + org.slug }), 200).organization;
    expect(renamed.name).toBe("Renamed Co " + org.slug);
    // The slug stays, so links keep working.
    expect(renamed.slug).toBe(org.slug);
    envelope(await as(admin).patch(`/admin/organizations/${org.uuid}`, { name: other.name }), 409, "ORGANIZATION_NAME_TAKEN");
    envelope(await as(admin).get(`/admin/organizations/${crypto.randomUUID()}`), 404, "ORGANIZATION_NOT_FOUND");
    envelope(await as(admin).get("/admin/organizations/not-a-uuid"), 400, "VALIDATION_FAILED");
  });

  it("is for admins only: member tokens and no token get 401", async () => {
    const person = await createUser({ desktop: true });
    const session = envelope(await desktopSignin(person.email, PASSWORD), 200);
    envelope(await call("GET", "/admin/organizations", { token: session.access_token }), 401, "UNAUTHENTICATED");
    envelope(await get("/admin/organizations"), 401, "UNAUTHENTICATED");
  });
});

describe("organizations: trial and status", () => {
  it("extends a trial from its end, marks it active, and needs a reason to suspend", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const extended = envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "trial", trial_days: 7 }), 200).organization;
    expect(new Date(extended.trial_ends_at).getTime() - new Date(org.trial_ends_at).getTime()).toBe(7 * DAY);
    expect(extended.trial_days_left).toBe(21);
    envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "trial" }), 400, "VALIDATION_FAILED");
    envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "trial", trial_days: 91 }), 400, "VALIDATION_FAILED");
    envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "active", trial_days: 3 }), 400, "VALIDATION_FAILED");

    const active = envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "active" }), 200).organization;
    expect(active).toMatchObject({ status: "active", trial_days_left: null });
    envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "suspended" }), 400, "REASON_REQUIRED");
    envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "suspended", reason: "  " }), 400, "REASON_REQUIRED");
    const suspended = envelope(
      await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "suspended", reason: "Trial ended" }),
      200,
    ).organization;
    expect(suspended).toMatchObject({ status: "suspended", status_reason: "Trial ended" });
    // A trial that already ended starts again from today.
    await db`update organizations set trial_ends_at = now() - interval '30 days' where uuid = ${org.uuid}`;
    const again = envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "trial", trial_days: 5 }), 200).organization;
    expect(again.trial_days_left).toBe(5);
    const actions = (await db`select details from audit_logs where action = 'organization.status_changed' and organization_uuid = ${org.uuid} order by id`)
      .map((r) => `${r.details.from}>${r.details.to}`);
    expect(actions).toEqual(["trial>trial", "trial>active", "active>suspended", "suspended>trial"]);
  });

  it("a suspended organization's members can't use the desktop app until it is active again", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const person = await memberOf(org.uuid);
    const session = envelope(await desktopSignin(person.email, PASSWORD), 200);
    envelope(await call("GET", "/user/self", { token: session.access_token }), 200);

    envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "suspended", reason: "Unpaid" }), 200);
    // The app's next request and its refresh both say access is off, as released apps understand.
    envelope(await call("GET", "/user/self", { token: session.access_token }), 403, "DESKTOP_ACCESS_REQUIRED");
    envelope(await post("/auth/refresh-token", { client: "desktop", refresh_token: session.refresh_token }), 403, "DESKTOP_ACCESS_REQUIRED");
    envelope(await desktopSignin(person.email, PASSWORD), 403, "DESKTOP_ACCESS_REQUIRED");
    // The website account still works: only the app is locked.
    envelope(await post("/auth/signin", { email: person.email, password: PASSWORD, client: "web" }), 200);

    envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "active" }), 200);
    envelope(await desktopSignin(person.email, PASSWORD), 200);
  });

  it("deletes only an empty organization", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const person = await memberOf(org.uuid);
    envelope(await as(superAdmin).delete(`/admin/organizations/${org.uuid}`), 409, "ORGANIZATION_NOT_EMPTY");
    envelope(await as(superAdmin).delete(`/admin/organizations/${org.uuid}/members/${person.uuid}`), 200);
    const id = await orgIdOf(org.uuid);
    await db`insert into projects (organization_id, local_id, name) values (${id}, ${"prj_del_" + randomBytes(4).toString("hex")}, 'Kept')`;
    envelope(await as(superAdmin).delete(`/admin/organizations/${org.uuid}`), 409, "ORGANIZATION_HAS_PROJECTS");
    await db`delete from projects where organization_id = ${id}`;
    envelope(await as(superAdmin).delete(`/admin/organizations/${org.uuid}`), 200);
    envelope(await as(superAdmin).get(`/admin/organizations/${org.uuid}`), 404, "ORGANIZATION_NOT_FOUND");
  });
});

describe("organizations: people", () => {
  it("lists the organization's people with their role", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const owner = await memberOf(org.uuid, "owner");
    const tester = await memberOf(org.uuid, "member");
    const outsider = await createUser({ desktop: true });
    const list = envelope(await as(superAdmin).get(`/admin/organizations/${org.uuid}/members`), 200);
    const byUuid = Object.fromEntries(list.users.map((u: { uuid: string; organization: unknown }) => [u.uuid, u.organization]));
    expect(Object.keys(byUuid).sort()).toEqual([owner.uuid, tester.uuid].sort());
    expect(byUuid[owner.uuid]).toEqual({ uuid: org.uuid, name: org.name, role: "owner", status: "trial" });
    expect(byUuid[tester.uuid]).toMatchObject({ role: "member" });
    // The people list filters the same way; "none" is people outside every organization.
    const filtered = envelope(await as(superAdmin).get(`/admin/user-management/users?organization=${org.uuid}`), 200);
    expect(filtered.pagination.total).toBe(2);
    const none = envelope(await as(superAdmin).get(`/admin/user-management/users?organization=none&search=${outsider.email}`), 200);
    expect(none.users.map((u: { uuid: string }) => u.uuid)).toEqual([outsider.uuid]);
    expect(none.users[0].organization).toBeNull();
  });

  it("adds an existing person once, and moves them only when asked", async () => {
    const a = await createOrg(superAdmin, { name: orgName() });
    const b = await createOrg(superAdmin, { name: orgName() });
    const person = await memberOf(a.uuid);
    const session = envelope(await desktopSignin(person.email, PASSWORD), 200);
    envelope(await as(superAdmin).post(`/admin/organizations/${a.uuid}/members`, { user_uuid: person.uuid }), 409, "ALREADY_MEMBER");
    envelope(await as(superAdmin).post(`/admin/organizations/${b.uuid}/members`, { user_uuid: person.uuid }), 409, "ALREADY_IN_ORGANIZATION");
    const moved = envelope(await as(superAdmin).post(`/admin/organizations/${b.uuid}/members`, { user_uuid: person.uuid, move: true }), 200).organization;
    expect(moved.users).toBe(1);
    // The app signs in again under the new organization.
    envelope(await call("GET", "/user/self", { token: session.access_token }), 401, "UNAUTHENTICATED");
    const after = envelope(await desktopSignin(person.email, PASSWORD), 200);
    const me = envelope(await call("GET", "/user/self", { token: after.access_token }), 200);
    expect(me.organization).toMatchObject({ uuid: b.uuid, name: b.name, role: "member", status: "trial", trial_days_left: 14 });
    expect(me.last_organization_uuid).toBe(b.uuid);
    envelope(await as(superAdmin).post(`/admin/organizations/${a.uuid}/members`, { user_uuid: crypto.randomUUID() }), 404, "USER_NOT_FOUND");
  });

  it("hands the owner role over, and never leaves an organization without its owner", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const first = await memberOf(org.uuid, "owner");
    const second = await memberOf(org.uuid, "member");
    const base = `/admin/organizations/${org.uuid}/members`;
    envelope(await as(superAdmin).post(base, { user_uuid: (await createUser()).uuid, role: "owner" }), 409, "ORGANIZATION_HAS_OWNER");
    envelope(await as(superAdmin).patch(`${base}/${first.uuid}`, { role: "admin" }), 409, "ORGANIZATION_NEEDS_OWNER");
    envelope(await as(superAdmin).delete(`${base}/${first.uuid}`), 409, "ORGANIZATION_NEEDS_OWNER");
    const handed = envelope(await as(superAdmin).patch(`${base}/${second.uuid}`, { role: "owner" }), 200).organization;
    expect(handed.owner.uuid).toBe(second.uuid);
    const roles = envelope(await as(superAdmin).get(base), 200).users.map((u: { uuid: string; organization: { role: string } }) => [u.uuid, u.organization.role]);
    expect(Object.fromEntries(roles)).toEqual({ [first.uuid]: "admin", [second.uuid]: "owner" });
    envelope(await as(superAdmin).patch(`${base}/${(await createUser()).uuid}`, { role: "admin" }), 404, "NOT_A_MEMBER");
  });

  it("removing a person ends their sessions and turns off the app; their projects stay", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const person = await memberOf(org.uuid);
    const session = envelope(await desktopSignin(person.email, PASSWORD), 200);
    const id = await orgIdOf(org.uuid);
    await db`insert into projects (organization_id, local_id, name, owner_user_id) values (${id}, 'prj_kept_1', 'Kept', ${person.id})`;
    envelope(await as(superAdmin).delete(`/admin/organizations/${org.uuid}/members/${person.uuid}`), 200);
    envelope(await call("GET", "/user/self", { token: session.access_token }), 403, "DESKTOP_ACCESS_REQUIRED");
    envelope(await desktopSignin(person.email, PASSWORD), 403, "DESKTOP_ACCESS_REQUIRED");
    expect((await db`select desktop_access from users where id = ${person.id}`)[0].desktop_access).toBe(false);
    expect((await db`select count(*)::int as n from projects where organization_id = ${id}`)[0].n).toBe(1);
    const [audit] = await db`select organization_uuid, details from audit_logs where action = 'organization.member_removed' and target_uuid = ${person.uuid}`;
    expect(audit).toMatchObject({ organization_uuid: org.uuid, details: { role: "member", desktop_access_off: true } });
  });

  it("an admin who is not a super admin can't put an admin into an organization", async () => {
    const org = await createOrg(admin, { name: orgName() });
    const otherAdmin = await createUser({ roles: ["admin"] });
    envelope(await as(admin).post(`/admin/organizations/${org.uuid}/members`, { user_uuid: otherAdmin.uuid }), 403, "FORBIDDEN");
    // A super admin may join one (Piyush owns WebMobTech); they keep the app when removed.
    envelope(await as(superAdmin).post(`/admin/organizations/${org.uuid}/members`, { user_uuid: superAdmin.uuid, role: "owner" }), 200);
    const me = envelope(await as(superAdmin).get(`/admin/organizations/${org.uuid}`), 200).organization;
    expect(me.owner.uuid).toBe(superAdmin.uuid);
  });
});

describe("adding a person into an organization, and approving a free-trial request", () => {
  it("the add-person form puts them into the organization and sends the invite", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const email = uniqueEmail("tester");
    const user = envelope(
      await as(superAdmin).post("/admin/user-management/users", { first_name: "Asha", email, organization_uuid: org.uuid, organization_role: "admin" }),
      201,
    ).user;
    expect(user.organization).toEqual({ uuid: org.uuid, name: org.name, role: "admin", status: "trial" });
    const invite = await waitForMail(email);
    expect(tempPasswordFrom(invite)).toMatch(/^[A-Za-z0-9]{14}$/);
    envelope(
      await as(superAdmin).post("/admin/user-management/users", { first_name: "Nope", email: uniqueEmail(), organization_uuid: crypto.randomUUID() }),
      404,
      "ORGANIZATION_NOT_FOUND",
    );
    // Nobody was half-made by the refused request.
    const [{ n }] = await db`select count(*)::int as n from users where first_name = 'Nope'`;
    expect(n).toBe(0);
  });

  it("approving creates the organization the person asked for, makes them its owner and mails the portal link", async () => {
    const person = await createUser();
    await db`update users set signup_org_name = 'Sunrise Apps ' || ${randomBytes(2).toString("hex")} where id = ${person.id}`;
    const [{ signup_org_name: asked }] = await db`select signup_org_name from users where id = ${person.id}`;
    const listed = envelope(await as(superAdmin).get(`/admin/user-management/users?search=${person.email}`), 200).users[0];
    expect(listed).toMatchObject({ status: "pending", signup_org_name: asked, organization: null });

    const user = envelope(await as(superAdmin).post(`/admin/user-management/users/${person.uuid}/approve`, {}), 200).user;
    expect(user).toMatchObject({ desktop_access: true, organization: { name: asked, role: "owner", status: "trial" } });
    const mail = await waitForMail(person.email, 0, 20_000, /organization is ready$/);
    expect(mail.Subject).toBe("Your MobPilot organization is ready");
    expect(mail.HTML).toContain(`href="${WEB}/portal/"`);
    expect(mail.HTML).toContain("free trial until");
    // They chose their own password at sign-up, so no temporary one.
    expect((await mailsTo(person.email)).some((m) => /temporary password/i.test(m.Subject))).toBe(false);
    envelope(await as(superAdmin).post(`/admin/user-management/users/${person.uuid}/approve`, {}), 409, "ALREADY_APPROVED");
    expect(await auditActions(person.uuid)).toEqual(expect.arrayContaining(["organization.member_added", "admin.signup_approved"]));
  });

  it("the approver may rename the organization, or add the person to an existing one", async () => {
    const one = await createUser();
    const name = orgName("Renamed at approval");
    expect(envelope(await as(superAdmin).post(`/admin/user-management/users/${one.uuid}/approve`, { organization_name: name }), 200).user.organization)
      .toMatchObject({ name, role: "owner" });

    const org = await createOrg(superAdmin, { name: orgName() });
    const two = await createUser();
    const user = envelope(
      await as(superAdmin).post(`/admin/user-management/users/${two.uuid}/approve`, { organization_uuid: org.uuid, organization_role: "member" }),
      200,
    ).user;
    expect(user.organization).toMatchObject({ uuid: org.uuid, role: "member" });
    await waitForMail(two.email, 0, 20_000, /^You can now use MobPilot$/);

    const three = await createUser();
    envelope(await as(superAdmin).post(`/admin/user-management/users/${three.uuid}/approve`, {}), 400, "ORGANIZATION_NAME_REQUIRED");
    envelope(
      await as(superAdmin).post(`/admin/user-management/users/${three.uuid}/approve`, { organization_name: "Both", organization_uuid: org.uuid }),
      400,
      "VALIDATION_FAILED",
    );
    // Nothing changed for the refused approvals.
    expect((await db`select desktop_access from users where id = ${three.id}`)[0].desktop_access).toBe(false);
  });

  it("the organization name in the mail is escaped", async () => {
    const person = await createUser();
    const name = `<b>Evil</b> & Co ${randomBytes(2).toString("hex")}`;
    envelope(await as(superAdmin).post(`/admin/user-management/users/${person.uuid}/approve`, { organization_name: name }), 200);
    const mail = await waitForMail(person.email, 0, 20_000, /organization is ready$/);
    expect(mail.HTML).not.toContain("<b>Evil</b>");
    expect(mail.HTML).toContain("&lt;b&gt;Evil&lt;/b&gt;");
  });
});

// ------------------------------------------------------------------ synced projects, read by the admin panel

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const artId = () => `art_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;

const seedProject = async (orgUuid: string, ownerId: string, name: string) => {
  const id = await orgIdOf(orgUuid);
  const [p] = await db`
    insert into projects (organization_id, local_id, owner_user_id, name, platform, data, test_cases, bugs, bugs_open, last_synced_at)
    values (${id}, ${"prj_" + randomBytes(5).toString("hex")}, ${ownerId}, ${name}, 'android', ${db.json({ module: "LOGIN" })}, 2, 1, 1, now())
    returning id, uuid`;
  return { id: String(p.id), uuid: p.uuid as string, orgId: id };
};

const seedRecord = async (project: { id: string; orgId: string }, kind: string, fields: Record<string, unknown>, data: Record<string, unknown>) => {
  const [r] = await db`
    insert into project_records (organization_id, project_id, kind, local_id, code, title, status, severity, priority, module, data, content_hash, local_updated_at)
    values (${project.orgId}, ${project.id}, ${kind}, ${String(data.id)}, ${(fields.code as string) ?? null}, ${(fields.title as string) ?? null},
            ${(fields.status as string) ?? null}, ${(fields.severity as string) ?? null}, ${(fields.priority as string) ?? null},
            ${(fields.module as string) ?? null}, ${db.json(data)}, ${hash(data)}, now())
    returning uuid`;
  return r.uuid as string;
};

const seedFile = async (project: { id: string; uuid: string; orgId: string }, orgUuid: string, localId: string, uploaded = true) => {
  const fileUuid = crypto.randomUUID();
  await db`
    insert into project_files (uuid, organization_id, project_id, local_id, kind, mime, file_name, size_bytes, sha256, storage_path, status, uploaded_at)
    values (${fileUuid}, ${project.orgId}, ${project.id}, ${localId}, 'screenshot', 'image/png', 'login error.png', 2048, ${hash(localId)},
            ${`org/${orgUuid}/${project.uuid}/${fileUuid}`}, ${uploaded ? "uploaded" : "pending"}, ${uploaded ? new Date() : null})`;
  return fileUuid;
};

describe("synced projects in the admin panel", () => {
  let orgA: { uuid: string };
  let orgB: { uuid: string };
  let tester: { id: string; uuid: string };
  let projectA: { id: string; uuid: string; orgId: string };
  let projectB: { id: string; uuid: string; orgId: string };
  let bugUuid: string;
  let shot1: string;
  let shot2: string;
  let pendingFile: string;
  let fileOfB: string;

  beforeAll(async () => {
    orgA = await createOrg(superAdmin, { name: orgName("Org A") });
    orgB = await createOrg(superAdmin, { name: orgName("Org B") });
    tester = await memberOf(orgA.uuid);
    const testerB = await memberOf(orgB.uuid);
    projectA = await seedProject(orgA.uuid, tester.id, "Shop app");
    projectB = await seedProject(orgB.uuid, testerB.id, "Other company's app");
    await seedRecord(projectA, "test_case", { code: "TC_LOGIN_002", title: "Wrong password", status: "failed", priority: "High", module: "LOGIN" }, {
      id: "tc_b",
      steps: ["Open", "Type"],
    });
    await seedRecord(projectA, "test_case", { code: "TC_LOGIN_001", title: "Sign in", status: "passed", priority: "Critical", module: "LOGIN" }, {
      id: "tc_a",
      steps: ["Open"],
    });
    const a1 = artId();
    const a2 = artId();
    bugUuid = await seedRecord(projectA, "bug", { title: "Crash on sign-in", status: "open", severity: "Critical" }, {
      id: "bug_1",
      attachments: [a2, a1, "art_unknown_00000000"],
    });
    shot1 = await seedFile(projectA, orgA.uuid, a1);
    shot2 = await seedFile(projectA, orgA.uuid, a2);
    pendingFile = await seedFile(projectA, orgA.uuid, artId(), false);
    fileOfB = await seedFile(projectB, orgB.uuid, artId());
    await seedRecord(projectB, "bug", { title: "Secret bug", status: "open", severity: "High" }, { id: "bug_b" });
    await fetch(`${STORAGE}/__test/reset`, { method: "POST" });
  });

  it("lists an organization's projects with their owner and counts", async () => {
    const list = envelope(await as(admin).get(`/admin/organizations/${orgA.uuid}/projects`), 200);
    expect(list.projects).toHaveLength(1);
    expect(list.projects[0]).toMatchObject({
      uuid: projectA.uuid,
      name: "Shop app",
      platform: "android",
      owner: { uuid: tester.uuid },
      test_cases: 2,
      bugs: 1,
      bugs_open: 1,
      deleted: false,
    });
    expect(envelope(await as(admin).get(`/admin/organizations/${orgA.uuid}/projects?owner=${tester.uuid}&search=shop`), 200).projects).toHaveLength(1);
    expect(envelope(await as(admin).get(`/admin/organizations/${orgA.uuid}/projects?search=nothing`), 200).projects).toHaveLength(0);
    const detail = envelope(await as(admin).get(`/admin/organizations/${orgA.uuid}/projects/${projectA.uuid}`), 200).project;
    expect(detail.data).toEqual({ module: "LOGIN" });
  });

  it("lists records by kind: test cases by code, with filters", async () => {
    const base = `/admin/organizations/${orgA.uuid}/projects/${projectA.uuid}/records`;
    const cases = envelope(await as(admin).get(`${base}?kind=test_case`), 200);
    expect(cases.records.map((r: { code: string }) => r.code)).toEqual(["TC_LOGIN_001", "TC_LOGIN_002"]);
    expect(cases.records[0]).not.toHaveProperty("data");
    expect(cases.filters).toEqual({ statuses: ["failed", "passed"], severities: [], priorities: ["Critical", "High"], modules: ["LOGIN"] });
    expect(envelope(await as(admin).get(`${base}?kind=test_case&status=failed`), 200).records.map((r: { code: string }) => r.code)).toEqual(["TC_LOGIN_002"]);
    expect(envelope(await as(admin).get(`${base}?kind=test_case&search=wrong`), 200).pagination.total).toBe(1);
    envelope(await as(admin).get(`${base}?kind=secret`), 400, "VALIDATION_FAILED");
    envelope(await as(admin).get(base), 400, "VALIDATION_FAILED");
  });

  it("a bug comes with its attachments, in the bug's order, uploaded or not", async () => {
    const out = envelope(await as(admin).get(`/admin/organizations/${orgA.uuid}/projects/${projectA.uuid}/records/${bugUuid}`), 200);
    expect(out.record).toMatchObject({ kind: "bug", title: "Crash on sign-in", data: { id: "bug_1" } });
    expect(out.files.map((f: { uuid: string }) => f.uuid)).toEqual([shot2, shot1]);
    expect(out.files[0]).toMatchObject({ kind: "screenshot", mime: "image/png", uploaded: true, size_bytes: 2048 });
    expect(out.files[0]).not.toHaveProperty("storage_path");
  });

  it("a file link is signed by Storage for 15 minutes with the service key; pending files have none", async () => {
    const out = envelope(await as(admin).get(`/admin/organizations/${orgA.uuid}/files/${shot1}/url`), 200);
    expect(out.expires_in).toBe(900);
    const url = new URL(out.url);
    // The link points at the address browsers reach, and opens the file there.
    expect(`${url.protocol}//${url.host}`).toBe(testEnv.STORAGE_PUBLIC_URL);
    expect(url.pathname).toBe(`/object/sign/project-files/org/${orgA.uuid}/${projectA.uuid}/${shot1}`);
    expect(url.searchParams.get("token")).toMatch(/^[0-9a-f]{32}$/);
    const objectKey = `project-files/org/${orgA.uuid}/${projectA.uuid}/${shot1}`;
    await fetch(`${STORAGE}/__test/put/${encodeURIComponent(objectKey)}`, { method: "PUT", body: "png bytes" });
    const opened = await fetch(out.url);
    expect(opened.status).toBe(200);
    expect(await opened.text()).toBe("png bytes");
    const download = new URL(envelope(await as(admin).get(`/admin/organizations/${orgA.uuid}/files/${shot1}/url?download=true`), 200).url);
    expect(download.searchParams.get("download")).toBe("login error.png");
    const state = await (await fetch(`${STORAGE}/__test/state`)).json();
    const sign = state.calls.filter((c: { path: string }) => c.path.startsWith("/object/sign/"));
    expect(sign[0]).toMatchObject({ method: "POST", body: { expiresIn: 900 } });
    expect(sign[0].auth).toMatch(/^Bearer .{20,}/);
    envelope(await as(admin).get(`/admin/organizations/${orgA.uuid}/files/${pendingFile}/url`), 409, "FILE_NOT_UPLOADED");
  });

  it("another organization's project, record or file is not found through this organization", async () => {
    const a = `/admin/organizations/${orgA.uuid}`;
    envelope(await as(admin).get(`${a}/projects/${projectB.uuid}`), 404, "PROJECT_NOT_FOUND");
    envelope(await as(admin).get(`${a}/projects/${projectB.uuid}/records?kind=bug`), 404, "PROJECT_NOT_FOUND");
    envelope(await as(admin).get(`${a}/projects/${projectA.uuid}/records/${crypto.randomUUID()}`), 404, "RECORD_NOT_FOUND");
    envelope(await as(admin).get(`${a}/files/${fileOfB}/url`), 404, "FILE_NOT_FOUND");
    const listed = envelope(await as(admin).get(`${a}/projects/${projectA.uuid}/files`), 200).files.map((f: { uuid: string }) => f.uuid);
    expect(listed).not.toContain(fileOfB);
    expect(listed.sort()).toEqual([shot1, shot2, pendingFile].sort());
  });

  it("Storage being down is a clear 503 to try again, never a broken link", async () => {
    await fetch(`${STORAGE}/__test/fail`, { method: "POST" });
    const res = await as(admin).get(`/admin/organizations/${orgA.uuid}/files/${shot1}/url`);
    envelope(res, 503, "STORAGE_UNAVAILABLE");
    expect(res.headers.get("retry-after")).toBe("5");
  });
});

// ------------------------------------------------------------------ organization portal sign-in (server side)

const portalSignin = (email: string, ip = newIp()) => post("/auth/signin", { email, password: PASSWORD, client: "portal_web" }, { ip });

const portalLogin = async (email: string) => {
  const ip = newIp();
  const before = (await mailsTo(email)).filter((m) => /organization portal sign-in code$/.test(m.Subject)).length;
  const challenge = envelope(await portalSignin(email, ip), 200).challenge as string;
  const mail = await waitForMail(email, before, 20_000, /organization portal sign-in code$/);
  const code = mail.Subject.slice(0, 6);
  const res = await post("/auth/signin/verify-code", { challenge, code, client: "portal_web" }, { ip });
  return { res, data: envelope(res, 200), cookie: cookieValue(res, "mp_portal_rt")!, mail };
};

describe("organization portal sign-in", () => {
  it("owners and admins sign in with the password and an emailed code; the session is the portal's own", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const owner = await memberOf(org.uuid, "owner");
    const { res, data, cookie, mail } = await portalLogin(owner.email);
    expect(mail.HTML).toContain("organization portal");
    const claims = JSON.parse(Buffer.from(data.access_token.split(".")[1], "base64url").toString());
    expect(claims.aud).toBe("mobpilot-portal");
    expect(cookie).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookieValue(res, "mp_admin_rt")).toBeUndefined();
    expect(res.setCookies.find((c) => c.startsWith("mp_portal_rt="))).toMatch(/HttpOnly/i);
    expect(res.setCookies.find((c) => c.startsWith("mp_portal_rt="))).toMatch(/SameSite=Strict/i);
    // A portal token opens neither the admin panel nor the member routes.
    envelope(await call("GET", "/admin/me", { token: data.access_token }), 401, "UNAUTHENTICATED");
    envelope(await call("GET", "/user/self", { token: data.access_token }), 401, "UNAUTHENTICATED");
    // Its cookie refreshes it, from the website's origin only.
    const refreshed = await call("POST", "/auth/refresh-token", { body: { client: "portal_web" }, cookie: `mp_portal_rt=${cookie}`, origin: WEB });
    expect(JSON.parse(Buffer.from(envelope(refreshed, 200).access_token.split(".")[1], "base64url").toString()).aud).toBe("mobpilot-portal");
    envelope(await call("POST", "/auth/refresh-token", { body: { client: "portal_web" }, cookie: `mp_portal_rt=${cookie}`, origin: "https://evil.example" }), 403, "ORIGIN_NOT_ALLOWED");
    // The admin cookie name with the portal client reads nothing.
    envelope(await call("POST", "/auth/refresh-token", { body: { client: "admin_web" }, cookie: `mp_portal_rt=${cookieValue(refreshed, "mp_portal_rt")}`, origin: WEB }), 401);
    expect(await auditActions(owner.uuid)).toEqual(expect.arrayContaining(["portal.login_code_sent", "organization.member_added"]));
  });

  it("members, people outside an organization and suspended organizations are refused after the password", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const member = await memberOf(org.uuid, "member");
    envelope(await portalSignin(member.email), 403, "PORTAL_ACCESS_REQUIRED");
    envelope(await portalSignin((await createUser({ desktop: true })).email), 403, "PORTAL_ACCESS_REQUIRED");
    const admin2 = await memberOf(org.uuid, "admin");
    envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "suspended", reason: "Test" }), 200);
    envelope(await portalSignin(admin2.email), 403, "ORGANIZATION_SUSPENDED");
    // A wrong password says nothing about the organization.
    envelope(await post("/auth/signin", { email: admin2.email, password: "Wrong password 1!", client: "portal_web" }), 401);
    expect(await auditActions(member.uuid)).toContain("portal.login_refused");
  });

  it("a code is only good for the app it was sent for", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    const owner = await memberOf(org.uuid, "owner");
    const ip = newIp();
    const challenge = envelope(await portalSignin(owner.email, ip), 200).challenge as string;
    const code = (await waitForMail(owner.email, 0, 20_000, /organization portal sign-in code$/)).Subject.slice(0, 6);
    // The admin panel's verify (client left out = admin_web) can't use a portal challenge.
    envelope(await post("/auth/signin/verify-code", { challenge, code }, { ip }), 400, "CODE_EXPIRED");
    const ok = await post("/auth/signin/verify-code", { challenge, code, client: "portal_web" }, { ip });
    envelope(ok, 200);
    expect(cookieValue(ok, "mp_portal_rt")).toBeTruthy();
  });

  it("losing the admin role or the organization being suspended ends portal sessions", async () => {
    const org = await createOrg(superAdmin, { name: orgName() });
    await memberOf(org.uuid, "owner");
    const lead = await memberOf(org.uuid, "admin");
    const { cookie } = await portalLogin(lead.email);
    envelope(await as(superAdmin).patch(`/admin/organizations/${org.uuid}/members/${lead.uuid}`, { role: "member" }), 200);
    envelope(await call("POST", "/auth/refresh-token", { body: { client: "portal_web" }, cookie: `mp_portal_rt=${cookie}`, origin: WEB }), 401);

    envelope(await as(superAdmin).patch(`/admin/organizations/${org.uuid}/members/${lead.uuid}`, { role: "admin" }), 200);
    const again = await portalLogin(lead.email);
    envelope(await as(superAdmin).put(`/admin/organizations/${org.uuid}/status`, { status: "suspended", reason: "Test" }), 200);
    envelope(await call("POST", "/auth/refresh-token", { body: { client: "portal_web" }, cookie: `mp_portal_rt=${again.cookie}`, origin: WEB }), 401);
  });

  it("a portal sign-in never takes the body channel", async () => {
    envelope(await post("/auth/refresh-token", { client: "portal_web", refresh_token: "x".repeat(43) }), 400, "VALIDATION_FAILED");
  });
});
