import { Transaction } from "sequelize";
import { db } from "../models";
import { temporaryPassword } from "../helpers/crypto";
import { queueListEnum, queueProcessList } from "../helpers/queue";
import { sendMail } from "../helpers/sendEmail";
import { findOneUser, updateUser } from "../repositories/UserRepository";
import { identityProvider } from "./identityProvider";
import { writePlatformAudit } from "./auditService";
import { AUTH } from "../utils/authConfig";
import envs from "../utils/envConfig";
import { clock } from "../utils/clock";

/**
 * Invite mails and new temporary passwords for desktop accounts the admin manages.
 *
 * The queue job carries the user's uuid and the time of the invite, never a password. The worker
 * makes the password (helpers/crypto.ts temporaryPassword), stores only its hash with a 7-day end
 * date, and mails it. A retry or a later "send new password" makes a fresh one, so only the
 * newest password works; a job that a newer invite replaced does nothing.
 */

export type InviteReason = "invite" | "new_password" | "email_changed";

interface InviteJob {
  user_uuid?: string;
  invited_at?: string;
  reason?: InviteReason;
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
 * Marks the account as waiting for a mail and queues the job; call after the admin's change has
 * committed. Returns the invite time the job is tied to.
 */
export const queueInvite = async (userUuid: string, reason: InviteReason): Promise<Date> => {
  const invitedAt = clock.now();
  await updateUser({ invite_status: "queued", invited_at: invitedAt }, { where: { uuid: userUuid } });
  // Required here to avoid a circular import with the queue consumer (same as queueMail).
  const { queue } = require("../utils/queueConfig");
  const jobId = await queue.addQueue(queueListEnum.mailQueueList, {
    process: queueProcessList.SEND_INVITE,
    data: { user_uuid: userUuid, invited_at: invitedAt.toISOString(), reason },
  });
  // addQueue never throws; no id means Redis did not take the job, so the admin sees "Email not sent".
  if (!jobId) {
    await updateUser({ invite_status: "failed" }, { where: { uuid: userUuid, invited_at: invitedAt } });
  }
  return invitedAt;
};

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date);

/**
 * Runs one SEND_INVITE job. Returns "sent", or a short reason when the job had nothing to do.
 * Throws when the mail fails, so the queue retries; invite_status becomes "failed" on the last try.
 */
export const handleInviteJob = async (job: InviteJob, options: { finalAttempt?: boolean } = {}): Promise<string> => {
  const reason: InviteReason = job.reason && COPY[job.reason] ? job.reason : "invite";
  if (!job.user_uuid || !job.invited_at) return "skipped: incomplete job";

  const prepared = await db.sequelize.transaction(async (transaction: Transaction) => {
    const user = await findOneUser({
      where: { uuid: job.user_uuid, deleted_at: null },
      attributes: ["id", "uuid", "email", "first_name", "is_active", "is_suspended", "desktop_access", "invited_at"],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!user) return { skip: "skipped: account deleted" };
    const invitedAt = user.get("invited_at") as Date | null;
    if (!invitedAt || invitedAt.toISOString() !== job.invited_at) return { skip: "skipped: replaced by a newer invite" };
    if (user.get("is_suspended") === true || user.get("is_active") !== true || user.get("desktop_access") !== true) {
      await updateUser({ invite_status: null }, { where: { id: user.get("id") }, transaction });
      return { skip: "skipped: account cannot sign in" };
    }

    const password = temporaryPassword(AUTH.tempPasswordLength);
    const expiresAt = new Date(clock.now().getTime() + AUTH.tempPasswordTtlDays * 86_400_000);
    await identityProvider.setPassword(user.get("id"), password, transaction);
    await identityProvider.clearLockout(user.get("id"), transaction);
    await updateUser({ temp_password_expires_at: expiresAt }, { where: { id: user.get("id") }, transaction });
    return { user, password, expiresAt };
  });
  if ("skip" in prepared) return prepared.skip as string;

  const { user, password, expiresAt } = prepared;
  const copy = COPY[reason];
  try {
    await sendMail(
      user.get("email"),
      copy.subject,
      {
        subject: copy.subject,
        title: copy.title,
        first_name: user.get("first_name"),
        message: copy.message,
        illustration: copy.illustration,
        email: user.get("email"),
        temp_password: password,
        expires_on: formatDate(expiresAt),
        download_url: envs.DOWNLOAD_URL,
        year: new Date().getFullYear(),
      },
      undefined,
      undefined,
      "user-invite"
    );
  } catch (error) {
    if (options.finalAttempt ?? true) {
      await db.sequelize.transaction(async (transaction: Transaction) => {
        await updateUser(
          { invite_status: "failed" },
          { where: { id: user.get("id"), invited_at: new Date(job.invited_at!) }, transaction }
        );
        await writePlatformAudit(
          { actorType: "system", action: "user.invite_failed", targetType: "user", targetUuid: user.get("uuid"), details: { reason } },
          transaction
        );
      });
    }
    throw error;
  }

  await db.sequelize.transaction(async (transaction: Transaction) => {
    await updateUser({ invite_status: "sent" }, { where: { id: user.get("id"), invited_at: new Date(job.invited_at!) }, transaction });
    await writePlatformAudit(
      { actorType: "system", action: "user.invite_sent", targetType: "user", targetUuid: user.get("uuid"), details: { reason } },
      transaction
    );
  });
  return "sent";
};
