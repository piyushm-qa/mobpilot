import request, { Response } from "supertest";
import { db } from "../../src/models";
import { queue } from "../../src/utils/queueConfig";
import { handleInviteJob } from "../../src/services/inviteService";
import { App, PASSWORD, signupAndVerify, uniqueEmail } from "./api";
import { mailbox, SentMail } from "./recorders";

/**
 * Admin-panel helpers. Admins are made from a verified sign-up plus a role row, then sign in the
 * way the panel does (client admin_web, refresh token in the mp_admin_rt cookie).
 */

export const adminCookie = (res: Response): string | undefined => {
  const raw = ([] as string[]).concat((res.headers["set-cookie"] as any) ?? []);
  const cookie = raw.find((c) => c.startsWith("mp_admin_rt="));
  return cookie ? cookie.split(";")[0].slice("mp_admin_rt=".length) : undefined;
};

export const giveRole = async (email: string, roleKey: string) => {
  const user = await db.User.findOne({ where: { email_normalized: email.toLowerCase() } });
  const role = await db.Role.findOne({ where: { key: roleKey } });
  if (!user || !role) throw new Error(`missing user or role ${roleKey}`);
  await db.UserRole.create({ user_id: user.get("id"), role_id: role.get("id"), created_at: new Date(), updated_at: new Date() });
  await db.User.update({ desktop_access: true }, { where: { id: user.get("id") } });
  return user;
};

export const adminSignin = (app: App, email: string, password = PASSWORD) =>
  request(app).post("/api/auth/signin").send({ email, password, client: "admin_web" });

export interface SignedInAdmin {
  email: string;
  uuid: string;
  id: string;
  accessToken: string;
  cookie: string;
}

export const makeAdmin = async (app: App, roleKey: "super_admin" | "admin" = "super_admin"): Promise<SignedInAdmin> => {
  const email = await signupAndVerify(app, uniqueEmail(roleKey.replace("_", "")));
  const user = await giveRole(email, roleKey);
  const res = await adminSignin(app, email);
  if (res.status !== 200) throw new Error(`admin sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    email,
    uuid: user.get("uuid") as string,
    id: String(user.get("id")),
    accessToken: res.body.data.access_token,
    cookie: adminCookie(res)!,
  };
};

// ------------------------------------------------------------------ invite jobs

interface CapturedJob {
  queueName: string;
  process: string;
  data: { user_uuid: string; invited_at: string; reason: string };
}

/** The invite jobs the API queued during this file (queue.addQueue is replaced; Redis is not used). */
export const queuedJobs: CapturedJob[] = [];
let jobCounter = 0;

/** Replaces queue.addQueue with a recorder. Pass `fail` to make the next enqueue fail like a Redis outage. */
export const captureQueue = () => {
  const spy = jest.spyOn(queue, "addQueue").mockImplementation(async (queueName: string, params: any) => {
    queuedJobs.push({ queueName, process: params.process, data: params.data });
    return `00000000-0000-4000-8000-${String(++jobCounter).padStart(12, "0")}`;
  });
  return spy;
};

export const jobsFor = (userUuid: string) => queuedJobs.filter((j) => j.process === "SEND_INVITE" && j.data.user_uuid === userUuid);

/** Runs the newest invite job queued for the person, as the mail worker would, and returns the mail it sent. */
export const deliverInvite = async (userUuid: string): Promise<{ result: string; mail?: SentMail; password?: string }> => {
  const jobs = jobsFor(userUuid);
  if (!jobs.length) throw new Error(`no invite queued for ${userUuid}`);
  const before = mailbox.length;
  const result = await handleInviteJob(jobs[jobs.length - 1].data as any, { finalAttempt: true });
  const mail = mailbox.slice(before).find((m) => m.templateName === "user-invite");
  return { result, mail, password: mail?.context.temp_password };
};

/** Signs in to the desktop app the way MobPilot does. */
export const desktopSignin = (app: App, email: string, password: string, extra: Record<string, unknown> = {}) =>
  request(app)
    .post("/api/auth/signin")
    .send({ email, password, client: "desktop", device_name: "QA-PC-07", client_platform: "win32", client_version: "4.1.0", ...extra });
