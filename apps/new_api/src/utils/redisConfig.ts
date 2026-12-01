import { Redis, RedisOptions } from "ioredis";
import envs from "./envConfig";

/**
 * Redis connections for the BullMQ queues (.claude/docs/bulk-processing.md, "Redis for queues").
 *
 * - The producer (queue.add) fails fast while Redis is down: finite retries and a short connect
 *   timeout, so a request that enqueues a job never hangs. The facade also caps the wait.
 * - Workers use maxRetriesPerRequest: null, which BullMQ's blocking commands require, and simply
 *   wait for Redis to come back.
 * - Redis itself must run `maxmemory-policy noeviction` with AOF persistence (docker-compose.yml
 *   does locally; verify it in every other environment).
 *
 * Nothing connects at import time: connections open on first use.
 */
const common: RedisOptions = { connectTimeout: 2000 };

let lastLogged = 0;
const logRedisError = (role: string) => (error: Error) => {
  // ioredis reports every reconnect attempt; one line per 30 s is enough.
  if (Date.now() - lastLogged > 30_000) {
    lastLogged = Date.now();
    console.error(`[redis] ${role} connection error: ${error.message}`);
  }
};

let producer: Redis | null = null;

export const producerConnection = (): Redis => {
  if (!producer) {
    producer = new Redis(envs.REDIS_URL, { ...common, maxRetriesPerRequest: 1 });
    producer.on("error", logRedisError("producer"));
  }
  return producer;
};

const workerConnections: Redis[] = [];

/** A new connection for one BullMQ Worker (BullMQ duplicates it for blocking reads). */
export const workerConnection = (): Redis => {
  const connection = new Redis(envs.REDIS_URL, { ...common, maxRetriesPerRequest: null });
  connection.on("error", logRedisError("worker"));
  workerConnections.push(connection);
  return connection;
};

const close = async (connection: Redis) => {
  try {
    if (connection.status === "ready") await connection.quit();
    else connection.disconnect();
  } catch {
    connection.disconnect();
  }
};

/** Closes every connection this process opened. Call after workers and queues are closed. */
export const closeRedisConnections = async (): Promise<void> => {
  await Promise.all(workerConnections.splice(0).map(close));
  if (producer) {
    await close(producer);
    producer = null;
  }
};
