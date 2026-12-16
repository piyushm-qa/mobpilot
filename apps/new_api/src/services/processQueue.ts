import { sendMail } from "@/helpers/sendEmail";
import {
  queueProcessList,
  updateSyncLog,
  APILogsStatus,
} from "../helpers/queue";

/**
 * Runs one job (called by the BullMQ Worker in src/utils/queueConfig.ts).
 * Throwing makes BullMQ retry the job with backoff. The queue_logs row is marked FAILED only on
 * the final attempt, and a later successful attempt clears the error of an earlier one.
 */
const processQueueOperation = async (
  data: { process: string; data: any },
  queueId: string,
  options: { finalAttempt?: boolean } = {}
) => {
  const finalAttempt = options.finalAttempt ?? true;
  switch (data.process) {
    case queueProcessList.SEND_MAIL: {
      try {
        const parsedData = data?.data ?? null;
        if (!parsedData) {
          throw new Error("No data found");
        }

        await sendMail(
          parsedData?.email,
          parsedData?.subject,
          parsedData?.context,
          parsedData?.cc,
          parsedData?.attachment,
          parsedData?.templateName
        );

        await updateSyncLog(queueId, APILogsStatus.SUCCESS, new Date().toISOString(), null);
      } catch (e: any) {
        if (finalAttempt) {
          await updateSyncLog(queueId, APILogsStatus.FAIL, new Date().toISOString(), String(e?.message ?? e)).catch(
            () => undefined
          );
        }
        throw e;
      }
      break;
    }
    case queueProcessList.SEND_INVITE: {
      // Required lazily so the queue module does not load the account services at import time.
      const { handleInviteJob } = require("./inviteService");
      try {
        const outcome = await handleInviteJob(data?.data ?? {}, { finalAttempt });
        await updateSyncLog(queueId, APILogsStatus.SUCCESS, new Date().toISOString(), outcome === "sent" ? null : outcome);
      } catch (e: any) {
        if (finalAttempt) {
          await updateSyncLog(queueId, APILogsStatus.FAIL, new Date().toISOString(), String(e?.message ?? e)).catch(
            () => undefined
          );
        }
        throw e;
      }
      break;
    }
    case queueProcessList.PROVISION_TENANT: {
      // Required lazily: only the tenant worker consumes this queue.
      const { handleProvisioningJob } = require("./tenantProvisioningService");
      const outcome = await handleProvisioningJob(data?.data ?? {});
      await updateSyncLog(
        queueId,
        outcome === "failed" ? APILogsStatus.FAIL : APILogsStatus.SUCCESS,
        new Date().toISOString(),
        outcome === "failed" ? "provisioning failed; see organizations.provisioning_error" : null
      );
      break;
    }
    default:
      console.log("Unknown process type:", data.process);
      break;
  }
};

export { processQueueOperation };
