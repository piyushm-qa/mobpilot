import {
  createQueueLogHistory,
  updateQueueLogHistory,
} from "@/repositories/queueLogHistory";

// Must match the queue_logs.status ENUM (INPROCESS, SUCCESS, FAILED).
export const APILogsStatus = {
  INPROCESS: "INPROCESS",
  FAIL: "FAILED",
  SUCCESS: "SUCCESS",
};

/**
 * BullMQ queue names. Plain names: BullMQ uses ":" as its key separator and rejects names that
 * contain one. Environments are separated by the `prefix` option (QUEUE_PREFIX), not the name.
 */
export const queueListEnum = {
  mailQueueList: "mail",
  tenantProvisioningQueue: "tenant-provisioning",
};

export const queueProcessList = {
  //mailQueueList
  SEND_MAIL: "SEND_MAIL",
  // Invite or new temporary password: the job carries the user's uuid only; the worker makes the
  // password, so it never sits in Redis, queue_logs or the dashboard (services/inviteService.ts).
  SEND_INVITE: "SEND_INVITE",
  //tenantProvisioningQueue
  PROVISION_TENANT: "PROVISION_TENANT",
};

const maskEmail = (email?: string): string | null => {
  if (!email || !email.includes("@")) return null;
  const [local, domain] = email.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
};

/** Job types whose payload is ids only and may be logged and shown as-is. */
const LOGGABLE_AS_IS = new Set<string>([queueProcessList.PROVISION_TENANT, queueProcessList.SEND_INVITE]);

/**
 * What a job may show outside the short-lived job itself: in queue_logs and on the Bull Board
 * dashboard (.claude/docs/observability.md, "Job payloads, queue audit rows and queue dashboards").
 * Mail jobs carry verification and password-reset links, so only the template, the subject and a
 * masked recipient are kept. Any other job type is reduced to its keys unless allow-listed above.
 */
export const redactForLog = (processName: string, data: any) => {
  if (LOGGABLE_AS_IS.has(processName)) return data ?? {};
  if (processName === queueProcessList.SEND_MAIL) {
    return { template: data?.templateName ?? "index", subject: data?.subject ?? null, to: maskEmail(data?.email) };
  }
  return { keys: Object.keys(data ?? {}) };
};

export const addSyncLog = async (processName, data, queueId) => {
  try {
    const createdProcess = await createQueueLogHistory({
      process_name: processName,
      data: JSON.stringify(redactForLog(processName, data)),
      status: APILogsStatus.INPROCESS,
      started_at: new Date(),
      queue_id: queueId,
    });
    return createdProcess;
  } catch (error) {
    console.error("Error in creation of QueueLogHistory:", error);
    throw new Error(error);
  }
};

/** Pass `error: null` to clear an error left by an earlier attempt. */
export const updateSyncLog = async (
  queueId: string,
  status: string,
  ended_at: string,
  error?: string | null
) => {
  try {
    await updateQueueLogHistory(
      {
        ...(status ? { status: status } : {}),
        ...(ended_at ? { ended_at: ended_at } : {}),
        ...(error !== undefined ? { error: error } : {}),
      },
      { where: { queue_id: queueId } }
    );
  } catch (error) {
    console.error("Error in update QueueLogHistory:", error);
    throw new Error(error);
  }
};

module.exports = {
  queueListEnum,
  APILogsStatus,
  queueProcessList,
  redactForLog,
  addSyncLog,
  updateSyncLog,
};
