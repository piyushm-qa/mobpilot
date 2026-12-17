// queueConfig.ts: the queue facade (BullMQ on Redis, or direct sending where no worker runs).
import { randomUUID } from "crypto";
import type { Job, Worker } from "bullmq";
import envs from "./envConfig";
import { addSyncLog, APILogsStatus, queueListEnum, queueProcessList, updateSyncLog } from "../helpers/queue";
import { processQueueOperation } from "../services/processQueue";
import { insideAfterResponse, runAfterResponse } from "./afterResponse";

// BullMQ and Redis load only in redis mode, so a serverless function never opens a Redis connection.
// In redis mode they load with this module (as a plain import would), so a copy of this module made
// with jest.isolateModules gets its own Redis connection settings.
type RedisModules = { queues: typeof import("../queues"); config: typeof import("./redisConfig") };
const loadRedis = (): RedisModules => ({ queues: require("../queues"), config: require("./redisConfig") });
let redis: RedisModules | null = envs.QUEUE_MODE === "direct" ? null : loadRedis();
const redisQueues = () => (redis ??= loadRedis()).queues;
const redisConfig = () => (redis ??= loadRedis()).config;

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
    if (envs.QUEUE_MODE === "direct") return this.runDirect(queueName, params, logId, jobId);
    try {
      await withTimeout(redisQueues().getQueue(queueName).add(params.process, params.data, { jobId }), ENQUEUE_TIMEOUT_MS);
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

  /**
   * Direct mode: the same job handler a worker runs, started right after the answer is sent, with
   * the retries BullMQ would make (QUEUE_DIRECT_RETRY_MS). Called from background work, it runs in
   * that work; called from a request, it becomes background work of its own. Tenant provisioning
   * never runs here: it needs the schema owner and must not run inside a web request.
   */
  private async runDirect(queueName: string, params: QueuePayload, logId: string, jobId: string): Promise<string | undefined> {
    if (params.process === queueProcessList.PROVISION_TENANT) {
      await updateSyncLog(logId, APILogsStatus.FAIL, new Date().toISOString(), "no tenant worker in direct mode").catch(() => undefined);
      return undefined;
    }
    const delays = envs.QUEUE_DIRECT_RETRY_MS;
    const job = async () => {
      for (let attempt = 0; attempt < delays.length; attempt++) {
        if (delays[attempt] > 0) await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
        const finalAttempt = attempt === delays.length - 1;
        try {
          await processQueueOperation({ process: params.process, data: params.data }, logId, { finalAttempt });
          return;
        } catch (error: any) {
          console.error(`[queue] ${queueName} job ${jobId} (${params.process}) attempt ${attempt + 1} failed: ${error?.message ?? error}`);
        }
      }
    };
    if (insideAfterResponse()) await job();
    else void runAfterResponse(job, `${params.process} job`);
    return jobId;
  }
}

export const queue = new QueueService();

// ------------------------------------------------------------------ workers

const workers: Worker[] = [];

const concurrencyFor = (queueName: string) =>
  queueName === queueListEnum.mailQueueList ? envs.QUEUE_MAIL_CONCURRENCY : 1;

/** QUEUE_WORKERS=off runs this process as a producer only (e.g. a web-only instance); direct mode has no workers. */
export const shouldRunWorkers = () => envs.QUEUE_WORKERS !== "off" && envs.QUEUE_MODE !== "direct";

/**
 * Starts one BullMQ Worker per queue name in this process. Each entrypoint says what it consumes:
 *   src/server.ts                mail
 *   src/workers/tenantWorker.ts  tenant-provisioning (needs the schema-owner connection)
 */
export const startWorkers = (queueNames: string[]) => {
  const { Worker } = require("bullmq") as typeof import("bullmq");
  const { workerConnection } = redisConfig();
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
  if (envs.QUEUE_MODE === "direct") return;
  await redisQueues().closeQueues();
  await redisConfig().closeRedisConnections();
};

module.exports = { queue, queueLogId, shouldRunWorkers, startWorkers, stopWorkers };
