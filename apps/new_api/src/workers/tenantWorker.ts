/**
 * Tenant worker: builds organization schemas.
 *
 * - Consumes PROVISION_TENANT jobs from the BullMQ `tenant-provisioning` queue (added by the API
 *   after an organization is created).
 * - Every minute, runs a backstop that finishes organizations whose job was lost and retries
 *   failures with backoff, so provisioning completes even if Redis was down.
 * - It is the only long-running process that needs MIGRATION_DATABASE_URL (the schema owner).
 *
 *   npm run dev:worker     (development)
 *   pm2 start ecosystem.config.js --only mobpilot-tenant-worker
 */
import cron from "node-cron";
import envs from "../utils/envConfig";
import { connectDB, closeConnectionDB } from "../models";
import { queueListEnum } from "../helpers/queue";
import { startWorkers, stopWorkers } from "../utils/queueConfig";
import { runProvisioningBackstop } from "../services/tenantProvisioningService";

const log = (message: string) => console.log(`[tenant-worker] ${message}`);

const backstop = async () => {
  try {
    const handled = await runProvisioningBackstop(log);
    if (handled) log(`backstop handled ${handled} organization(s)`);
  } catch (error) {
    console.error("[tenant-worker] backstop failed:", error);
  }
};

async function main() {
  if (!envs.MIGRATION_DATABASE_URL) {
    throw new Error("MIGRATION_DATABASE_URL is required by the tenant worker (schema owner connection)");
  }
  await connectDB();
  // One job at a time per worker: each one runs DDL on its own schema.
  startWorkers([queueListEnum.tenantProvisioningQueue]);
  const task = cron.schedule("* * * * *", backstop);
  void backstop();
  log("started");

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log(`${signal} received, stopping`);
    task.stop();
    // Workers, then queues, then Redis; the database last.
    await stopWorkers();
    await closeConnectionDB();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[tenant-worker] failed to start:", error);
  process.exit(1);
});
