import { sql, tx } from "../lib/db.ts";
import { env } from "../lib/env.ts";
import { AUTH } from "../lib/constants.ts";
import { temporaryPassword } from "../lib/crypto.ts";
import { runAfterResponse } from "../lib/after.ts";
import { runJob, sendMail } from "../lib/mail.ts";
import * as identity from "./identity.ts";
import { writeAudit } from "./audit.ts";

/**
 * Invite mails and new temporary passwords for desktop accounts the admin manages.
 *
 * The job carries the user's uuid and the time of the invite, never a password. Each try makes the
 * password (lib/crypto.ts temporaryPassword), stores only its hash with a 7-day end date, and mails
 * it. A retry or a later "send new password" makes a fresh one, so only the newest password works;
 * a job that a newer invite replaced does nothing.
 */

export type InviteReason = "invite" | "new_password" | "email_changed";

interface InviteJob {
  user_uuid: string;
  invited_at: string;
  reason: InviteReason;
}

// The email's wording; the template adds "Hi <first name>," above the message.
const COPY: Record<InviteReason, { subject: string; title: string; message: string; illustration: string }> = {
  invite: {
    subject: "Your MobPilot account is ready",
    title: "Your MobPilot account is ready",
    message: "Your admin added you to MobPilot. Sign in to the MobPilot app with these details.",
    illustration: "welcome",
  },
  new_password: {
    subject: "Your new MobPilot password",
    title: "Your new temporary password",
    message: "Your admin sent you a new temporary password for MobPilot. Your old password no longer works.",
    illustration: "key",
  },
  email_changed: {
    subject: "Your MobPilot sign-in email changed",
    title: "Your sign-in email changed",
    message: "Your admin changed the email you sign in to MobPilot with. Sign in again with these details.",
    illustration: "mail",
  },
};

/**
 * Marks the account as waiting for a mail and sends it after the answer, with the usual tries.
 * Call after the admin's change has committed. Returns the invite time the job is tied to.
 */
export const queueInvite = async (userUuid: string, reason: InviteReason): Promise<Date> => {
  const invitedAt = new Date();
  await sql`update users set invite_status = 'queued', invited_at = ${invitedAt} where uuid = ${userUuid}`;
  const job: InviteJob = { user_uuid: userUuid, invited_at: invitedAt.toISOString(), reason };
  void runAfterResponse(
    () => runJob("SEND_INVITE", job, (finalAttempt) => handleInviteJob(job, { finalAttempt })),
    "sending an invite",
  );
  return invitedAt;
};

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date);

/**
 * Runs one invite try. Returns "sent", or a short reason when it had nothing to do. Throws when the
 * mail fails, so the next try runs; invite_status becomes "failed" on the last try.
 */
export const handleInviteJob = async (job: InviteJob, options: { finalAttempt?: boolean } = {}): Promise<string> => {
  const reason: InviteReason = COPY[job.reason] ? job.reason : "invite";
  const prepared = await tx(async (t) => {
    const [user] = await t`
      select id, uuid, email, first_name, is_active, is_suspended, desktop_access, invited_at
        from users where uuid = ${job.user_uuid} and deleted_at is null
         for update`;
    if (!user) return { skip: "skipped: account deleted" };
    const invitedAt = user.invited_at ? new Date(user.invited_at) : null;
    if (!invitedAt || invitedAt.toISOString() !== job.invited_at) return { skip: "skipped: replaced by a newer invite" };
    if (user.is_suspended === true || user.is_active !== true || user.desktop_access !== true) {
      await t`update users set invite_status = null where id = ${user.id}`;
      return { skip: "skipped: account cannot sign in" };
    }
    const password = temporaryPassword(AUTH.tempPasswordLength);
    const expiresAt = new Date(Date.now() + AUTH.tempPasswordTtlDays * 86_400_000);
    await identity.setPassword(t, user.id, password);
    await identity.clearLockout(t, user.id);
    await t`update users set temp_password_expires_at = ${expiresAt} where id = ${user.id}`;
    return { user, password, expiresAt };
  });
  if ("skip" in prepared) return prepared.skip as string;

  const { user, password, expiresAt } = prepared;
  const copy = COPY[reason];
  const invitedAt = new Date(job.invited_at);
  try {
    await sendMail(
      user.email,
      copy.subject,
      {
        subject: copy.subject,
        title: copy.title,
        first_name: user.first_name,
        message: copy.message,
        illustration: copy.illustration,
        email: user.email,
        temp_password: password,
        expires_on: formatDate(expiresAt),
        download_url: env.DOWNLOAD_URL,
        year: new Date().getFullYear(),
      },
      "user-invite",
    );
  } catch (error) {
    if (options.finalAttempt ?? true) {
      await tx(async (t) => {
        await t`update users set invite_status = 'failed' where id = ${user.id} and invited_at = ${invitedAt}`;
        await writeAudit({ actorType: "system", action: "user.invite_failed", targetType: "user", targetUuid: user.uuid, details: { reason } }, t);
      });
    }
    throw error;
  }

  await tx(async (t) => {
    await t`update users set invite_status = 'sent' where id = ${user.id} and invited_at = ${invitedAt}`;
    await writeAudit({ actorType: "system", action: "user.invite_sent", targetType: "user", targetUuid: user.uuid, details: { reason } }, t);
  });
  return "sent";
};
