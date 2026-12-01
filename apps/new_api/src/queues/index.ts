import { JobsOptions, Queue } from "bullmq";
import envs from "../utils/envConfig";
import { producerConnection } from "../utils/redisConfig";
import { queueListEnum } from "../helpers/queue";

/** Defaults for every queue (.claude/docs/backend-conventions.md, "Queue definitions"). */
export const defaultJobOptions: JobsOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

/**
 * Per-queue options.
 * - mail: jobs carry verification and password-reset links, so they are removed on completion and
 *   a failed one is kept at most 1 hour, the lifetime of a reset link (data-retention.md).
 * - tenant-provisioning: one attempt; retries come from the organization's registry row and the
 *   worker's backstop, which also cover a job lost while Redis was down. The payload is an id only.
 */
export const queueJobOptions: Record<string, JobsOptions> = {
  [queueListEnum.mailQueueList]: { ...defaultJobOptions, removeOnComplete: true, removeOnFail: { age: 3600 } },
  [queueListEnum.tenantProvisioningQueue]: { ...defaultJobOptions, attempts: 1 },
};

const queues = new Map<string, Queue>();

/** The producer-side Queue for a name, created on first use (no connection at import). */
export const getQueue = (name: string): Queue => {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, {
      connection: producerConnection(),
      prefix: envs.QUEUE_PREFIX,
      defaultJobOptions: queueJobOptions[name] ?? defaultJobOptions,
    });
    queue.on("error", (error) => console.error(`[queue] ${name}: ${error.message}`));
    queues.set(name, queue);
  }
  return queue;
};

export const closeQueues = async (): Promise<void> => {
  const all = [...queues.values()];
  queues.clear();
  await Promise.all(all.map((q) => q.close().catch(() => undefined)));
};
