// queueConfig.ts: the queue facade (BullMQ on Redis).
import { randomUUID } from "crypto";
import { Job, Worker } from "bullmq";
import envs from "./envConfig";
import { addSyncLog, APILogsStatus, queueListEnum, updateSyncLog } from "../helpers/queue";
import { processQueueOperation } from "../services/processQueue";
import { closeQueues, getQueue } from "../queues";
import { closeRedisConnections, workerConnection } from "./redisConfig";

export interface QueuePayload {
  process: string;
  data: any;
}

/** How long a request may wait for Redis to accept a job before the facade gives up. */
const ENQUEUE_TIMEOUT_MS = 3000;

/** queue_logs key: queue-qualified, so two queues' job ids can never collide. */
export const queueLogId = (queueName: string, jobId: string | undefined) => `${queueName}:${jobId}`;

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer from Redis within ${ms} ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

/**
 * Producer facade (.claude/docs/backend-conventions.md, "Queues"). Always call queue.addQueue,
 * never getQueue(...).add, so every job has a queue_logs row.
 *
 * - The audit row (redacted by job type) is written FIRST, then the job is added with that id, so
 *   a fast worker can never finish before its row exists.
 * - A failed enqueue marks the row FAILED and returns undefined; it never throws and never waits
 *   more than a few seconds, so a request that enqueues is not held up by a Redis outage.
 * - A logging failure does not report an enqueued job as lost.
 */
class QueueService {
  async addQueue(queueName: string, params: QueuePayload): Promise<string | undefined> {
    const jobId = randomUUID();
    const logId = queueLogId(queueName, jobId);
    let logged = true;
    try {
      await addSyncLog(params.process, params.data, logId);
    } catch (error) {
      logged = false;
      console.error(`[queue] could not write the queue_logs row for ${logId}:`, error);
    }
    try {
      await withTimeout(getQueue(queueName).add(params.process, params.data, { jobId }), ENQUEUE_TIMEOUT_MS);
      return jobId;
    } catch (error: any) {
      console.error(`[queue] failed to add a ${params.process} job to ${queueName}: ${error?.message ?? error}`);
      if (logged) {
        await updateSyncLog(logId, APILogsStatus.FAIL, new Date().toISOString(), `enqueue failed: ${error?.message ?? error}`).catch(
          () => undefined
        );
      }
      return undefined;
    }
  }
}

export const queue = new QueueService();

// ------------------------------------------------------------------ workers

const workers: Worker[] = [];

const concurrencyFor = (queueName: string) =>
  queueName === queueListEnum.mailQueueList ? envs.QUEUE_MAIL_CONCURRENCY : 1;

/** QUEUE_WORKERS=off runs this process as a producer only (e.g. a web-only instance). */
export const shouldRunWorkers = () => envs.QUEUE_WORKERS !== "off";

/**
 * Starts one BullMQ Worker per queue name in this process. Each entrypoint says what it consumes:
 *   src/server.ts                mail
 *   src/workers/tenantWorker.ts  tenant-provisioning (needs the schema-owner connection)
 */
export const startWorkers = (queueNames: string[]) => {
  for (const name of queueNames) {
    if (workers.some((w) => w.name === name)) continue;
    const worker = new Worker(
      name,
      async (job: Job) => {
        // queue_logs is marked FAILED only after the final attempt (backend-conventions.md, "Workers").
        const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        await processQueueOperation({ process: job.name, data: job.data }, queueLogId(name, job.id), { finalAttempt });
      },
      { connection: workerConnection(), prefix: envs.QUEUE_PREFIX, concurrency: concurrencyFor(name) }
    );
    worker.on("failed", (job, error) =>
      console.error(`[queue] ${name} job ${job?.id} (${job?.name}) attempt ${job?.attemptsMade} failed: ${error?.message}`)
    );
    worker.on("error", (error) => console.error(`[queue] ${name} worker: ${error.message}`));
    workers.push(worker);
    console.log(`[queue] consuming ${name} (concurrency ${concurrencyFor(name)})`);
  }
};

/**
 * Shutdown order: workers (they finish their current job), then queues, then Redis. The caller
 * closes the database last (.claude/docs/backend-conventions.md, "Shutdown").
 */
export const stopWorkers = async (): Promise<void> => {
  await Promise.all(workers.splice(0).map((w) => w.close().catch(() => undefined)));
  await closeQueues();
  await closeRedisConnections();
};

module.exports = { queue, queueLogId, shouldRunWorkers, startWorkers, stopWorkers };
