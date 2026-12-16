import { Request, Response } from "express";
import generalResponse, { fail } from "@/helpers/generalResponse";
import {
  addUser,
  AdminActor,
  deleteUser,
  editUser,
  getAdminSelf,
  getUser,
  listUsers,
  sendNewPassword,
  setDesktopAccess,
  setDisabled,
  signOutEverywhere,
} from "@/services/adminUserService";
import { changePassword } from "@/services/authService";
import { RequestMeta } from "@/services/sessionService";

const meta = (req: Request): RequestMeta => ({ ip: req.ip, userAgent: req.headers["user-agent"] });
const actor = (req: Request): AdminActor & { permissions?: Set<string> } => {
  const u = req.user!;
  return { id: u.id, uuid: u.uuid, roles: u.roles, is_super_admin: u.is_super_admin, permissions: u.permissions };
};

/** Wraps a handler so every error answers through fail() with the standard envelope. */
const handle =
  (run: (req: Request) => Promise<{ data: unknown; message: string; status?: number }>) => async (req: Request, res: Response) => {
    try {
      const { data, message, status } = await run(req);
      return generalResponse(res, data, message, "success", status ?? 200);
    } catch (error) {
      return fail(res, error);
    }
  };

export const me = handle(async (req) => ({ data: await getAdminSelf(actor(req)), message: "" }));

export const changeMyPassword = handle(async (req) => {
  const u = req.user!;
  const result = await changePassword(
    { id: u.id, uuid: u.uuid, sessionId: u.session_id, sessionUuid: u.session_uuid, client: "admin_web" },
    req.body,
    meta(req)
  );
  return { data: { user: result.user }, message: "Your password is changed." };
});

export const list = handle(async (req) => ({ data: await listUsers(req.query as any), message: "" }));

export const details = handle(async (req) => ({ data: await getUser(req.params.uuid), message: "" }));

export const add = handle(async (req) => {
  const user = await addUser(actor(req), req.body, meta(req));
  const message = user.status === "email_not_sent" ? "Added. The email could not be queued; send it again." : "Added. The invite email is on its way.";
  return { data: { user }, message, status: 201 };
});

export const edit = handle(async (req) => ({ data: { user: await editUser(actor(req), req.params.uuid, req.body, meta(req)) }, message: "Saved" }));

export const sendPassword = handle(async (req) => ({
  data: { user: await sendNewPassword(actor(req), req.params.uuid, meta(req)) },
  message: "A new temporary password is on its way.",
}));

export const desktopAccess = handle(async (req) => {
  const user = await setDesktopAccess(actor(req), req.params.uuid, req.body.enabled, meta(req));
  return { data: { user }, message: req.body.enabled ? "Access turned on" : "Access turned off" };
});

export const signOut = handle(async (req) => ({ data: await signOutEverywhere(actor(req), req.params.uuid, meta(req)), message: "Signed out everywhere" }));

export const disabled = handle(async (req) => {
  const user = await setDisabled(actor(req), req.params.uuid, req.body.disabled, meta(req));
  return { data: { user }, message: req.body.disabled ? "Disabled" : "Enabled" };
});

export const remove = handle(async (req) => ({ data: await deleteUser(actor(req), req.params.uuid, meta(req)), message: "Deleted" }));
