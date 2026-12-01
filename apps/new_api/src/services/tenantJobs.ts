import { queueListEnum, queueProcessList } from "../helpers/queue";

/**
 * Asks the tenant worker to provision an organization schema. Call it only after the transaction
 * that created the organization has committed (.claude/docs/bulk-processing.md:158-173).
 * A failed publish is not an error for the caller: the organization stays `pending` and the
 * worker's backstop picks it up within a minute.
 */
export const enqueueTenantProvisioning = async (organizationId: string): Promise<boolean> => {
  const { queue } = require("../utils/queueConfig");
  const messageId = await queue.addQueue(queueListEnum.tenantProvisioningQueue, {
    process: queueProcessList.PROVISION_TENANT,
    data: { organization_id: String(organizationId) },
  });
  return Boolean(messageId);
};
