import { Hono } from "hono";
import type { AppContext, AppEnv } from "../lib/context.ts";
import { metaOf, userOf } from "../lib/context.ts";
import { reply } from "../lib/http.ts";
import { changePasswordLimiter, rateLimit } from "../lib/rateLimit.ts";
import {
  AddUserSchema,
  ChangePasswordSchema,
  CompleteUploadSchema,
  CreateReleaseSchema,
  DesktopAccessSchema,
  DisabledSchema,
  EditReleaseSchema,
  EditUserSchema,
  ListUsersQuerySchema,
  ReleaseUuidSchema,
  UserUuidSchema,
} from "../lib/schemas.ts";
import { valid } from "../middleware/request.ts";
import { adminAuth, adminAuthAllowTemporary, perm } from "../middleware/auth.ts";
import { changePassword } from "../services/auth.ts";
import * as people from "../services/adminUsers.ts";
import * as releases from "../services/releases.ts";

/**
 * The admin panel's API, at /api/admin. Every route needs an admin session opened with the
 * emailed code (middleware/auth.ts), then the permission of the route.
 */
export const adminRoutes = new Hono<AppEnv>();

const actor = (c: AppContext) => {
  const u = userOf(c);
  return { id: u.id, uuid: u.uuid, roles: u.roles, is_super_admin: u.is_super_admin, permissions: u.permissions };
};
const uuidOf = (c: AppContext): string => c.get("valid").params.uuid;

// ------------------------------------------------------------------ /admin/me: works while the password is temporary

adminRoutes.get("/me", adminAuthAllowTemporary, async (c) => reply(c, await people.getAdminSelf(actor(c)), "", "success", 200));

adminRoutes.post("/me/password", adminAuthAllowTemporary, changePasswordLimiter(), valid("body", ChangePasswordSchema), async (c) => {
  const u = userOf(c);
  const result = await changePassword(
    { id: u.id, uuid: u.uuid, sessionId: u.session_id, sessionUuid: u.session_uuid, client: "admin_web" },
    c.get("valid").body,
    metaOf(c),
  );
  return reply(c, { user: result.user }, "Your password is changed.", "success", 200);
});

// ------------------------------------------------------------------ /admin/user-management

/** Mail-sending actions are limited per admin, so a stuck button cannot flood an inbox. */
const mailLimiter = () => rateLimit({ max: 30, windowMs: 15 * 60 * 1000, perUser: true });
const personParam = valid("params", UserUuidSchema);
const um = "/user-management/users";

adminRoutes.get(um, adminAuth, perm("user_management", ["read"]), valid("query", ListUsersQuerySchema), async (c) =>
  reply(c, await people.listUsers(c.get("valid").query), "", "success", 200));

adminRoutes.post(um, adminAuth, perm("user_management", ["create"]), mailLimiter(), valid("body", AddUserSchema), async (c) => {
  const user = await people.addUser(actor(c), c.get("valid").body, metaOf(c));
  const message = user.status === "email_not_sent" ? "Added. The email could not be queued; send it again." : "Added. The invite email is on its way.";
  return reply(c, { user }, message, "success", 201);
});

adminRoutes.get(`${um}/:uuid`, adminAuth, perm("user_management", ["read"]), personParam, async (c) =>
  reply(c, await people.getUser(uuidOf(c)), "", "success", 200));

adminRoutes.patch(`${um}/:uuid`, adminAuth, perm("user_management", ["update"]), personParam, mailLimiter(), valid("body", EditUserSchema), async (c) =>
  reply(c, { user: await people.editUser(actor(c), uuidOf(c), c.get("valid").body, metaOf(c)) }, "Saved", "success", 200));

adminRoutes.post(`${um}/:uuid/send-password`, adminAuth, perm("user_management", ["update"]), personParam, mailLimiter(), async (c) =>
  reply(c, { user: await people.sendNewPassword(actor(c), uuidOf(c), metaOf(c)) }, "A new temporary password is on its way.", "success", 200));

adminRoutes.put(
  `${um}/:uuid/desktop-access`,
  adminAuth,
  perm("user_management", ["update"]),
  personParam,
  mailLimiter(),
  valid("body", DesktopAccessSchema),
  async (c) => {
    const enabled: boolean = c.get("valid").body.enabled;
    const user = await people.setDesktopAccess(actor(c), uuidOf(c), enabled, metaOf(c));
    return reply(c, { user }, enabled ? "Access turned on" : "Access turned off", "success", 200);
  },
);

adminRoutes.post(`${um}/:uuid/sign-out`, adminAuth, perm("user_management", ["update"]), personParam, async (c) =>
  reply(c, await people.signOutEverywhere(actor(c), uuidOf(c), metaOf(c)), "Signed out everywhere", "success", 200));

adminRoutes.put(`${um}/:uuid/disabled`, adminAuth, perm("user_management", ["update"]), personParam, valid("body", DisabledSchema), async (c) => {
  const disabled: boolean = c.get("valid").body.disabled;
  const user = await people.setDisabled(actor(c), uuidOf(c), disabled, metaOf(c));
  return reply(c, { user }, disabled ? "Disabled" : "Enabled", "success", 200);
});

adminRoutes.delete(`${um}/:uuid`, adminAuth, perm("user_management", ["delete"]), personParam, async (c) =>
  reply(c, await people.deleteUser(actor(c), uuidOf(c), metaOf(c)), "Deleted", "success", 200));

// ------------------------------------------------------------------ /admin/releases

/**
 * Desktop releases. The panel creates a draft from the signed manifest, asks for an upload token,
 * puts the file into Vercel Blob itself and then calls file/complete, where the server checks it.
 */
const releaseParam = valid("params", ReleaseUuidSchema);

adminRoutes.get("/releases", adminAuth, perm("releases", ["read"]), async (c) => reply(c, await releases.listReleases(), "", "success", 200));

adminRoutes.post("/releases", adminAuth, perm("releases", ["create"]), valid("body", CreateReleaseSchema), async (c) =>
  reply(c, { release: await releases.createDraft(actor(c), c.get("valid").body, metaOf(c)) }, "Draft created. Upload the installer next.", "success", 201));

adminRoutes.get("/releases/:uuid", adminAuth, perm("releases", ["read"]), releaseParam, async (c) =>
  reply(c, { release: await releases.getRelease(uuidOf(c)) }, "", "success", 200));

adminRoutes.post("/releases/:uuid/upload-token", adminAuth, perm("releases", ["create"]), releaseParam, async (c) =>
  reply(c, { upload: await releases.createUploadToken(uuidOf(c)) }, "", "success", 200));

adminRoutes.post("/releases/:uuid/file/complete", adminAuth, perm("releases", ["create"]), releaseParam, valid("body", CompleteUploadSchema), async (c) =>
  reply(c, { release: await releases.completeBlobUpload(actor(c), uuidOf(c), c.get("valid").body.pathname, metaOf(c)) }, "Installer uploaded", "success", 200));

adminRoutes.patch("/releases/:uuid", adminAuth, perm("releases", ["update"]), releaseParam, valid("body", EditReleaseSchema), async (c) =>
  reply(c, { release: await releases.editRelease(actor(c), uuidOf(c), c.get("valid").body, metaOf(c)) }, "Saved", "success", 200));

adminRoutes.post("/releases/:uuid/publish", adminAuth, perm("releases", ["update"]), releaseParam, async (c) =>
  reply(c, { release: await releases.publishRelease(actor(c), uuidOf(c), metaOf(c)) }, "Published", "success", 200));

adminRoutes.post("/releases/:uuid/withdraw", adminAuth, perm("releases", ["update"]), releaseParam, async (c) =>
  reply(c, { release: await releases.withdrawRelease(actor(c), uuidOf(c), metaOf(c)) }, "Withdrawn", "success", 200));

adminRoutes.delete("/releases/:uuid", adminAuth, perm("releases", ["delete"]), releaseParam, async (c) =>
  reply(c, await releases.deleteDraft(actor(c), uuidOf(c), metaOf(c)), "Draft deleted", "success", 200));
