import request from "supertest";
import { db } from "../src/models";
import { queue, queueLogId, startWorkers, stopWorkers } from "../src/utils/queueConfig";
import { getQueue } from "../src/queues";
import { queueListEnum, queueProcessList } from "../src/helpers/queue";
import { sendMail } from "../src/helpers/sendEmail";
import { createApp } from "../src/app";

/**
 * BullMQ on the local Redis (TEST_REDIS_URL, database 15, prefix mobpilot-test). sendMail is the
 * mocked facade from tests/setup.ts, so no email leaves the machine.
 */
const MAIL = queueListEnum.mailQueueList;
const TENANT = queueListEnum.tenantProvisioningQueue;
const SECRET_LINK = "http://localhost:5500/reset-password.html#token=SECRETTOKENabcdefghijklmnopqrstuvwxyz0123";
const BOARD = { user: "board", password: "a-long-board-password-123" };
const mailJob = (email: string) => ({
  process: queueProcessList.SEND_MAIL,
  data: { email, subject: "Reset your MobPilot password", context: { buttonLink: SECRET_LINK }, templateName: "index" },
});

const until = async <T>(label: string, fn: () => Promise<T | null | undefined | false>, timeoutMs = 20_000): Promise<T> => {
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value as T;
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};
const logRow = (name: string, jobId: string) => db.QueueLog.findOne({ where: { queue_id: queueLogId(name, jobId) } });

/** An app built in its own module registry with extra env; returns it with a cleanup. */
const isolatedApp = (env: Record<string, string>) => {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  let app: any;
  let cleanup: () => Promise<void> = async () => undefined;
  jest.isolateModules(() => {
    app = require("../src/app").createApp();
    const { stopWorkers: stop } = require("../src/utils/queueConfig");
    const { closeConnectionDB } = require("../src/models");
    cleanup = async () => {
      await stop();
      await closeConnectionDB();
    };
  });
  process.env = saved;
  return { app, cleanup };
};

beforeAll(async () => {
  for (const name of [MAIL, TENANT]) await getQueue(name).obliterate({ force: true });
});

afterAll(async () => {
  await stopWorkers();
});

describe("Bull Board (/admin/queues)", () => {
  it("is not served at all without BULL_BOARD_USER and BULL_BOARD_PASSWORD (fails closed)", async () => {
    expect((await request(createApp()).get("/admin/queues")).status).toBe(404);
  });

  it("asks for basic auth, and shows mail jobs without the links they carry", async () => {
    // Added before any worker runs, so the job is still waiting when the dashboard reads it.
    const jobId = await queue.addQueue(MAIL, mailJob("board.check@example.test"));
    expect(jobId).toBeDefined();
    const { app, cleanup } = isolatedApp({ BULL_BOARD_USER: BOARD.user, BULL_BOARD_PASSWORD: BOARD.password });
    try {
      expect((await request(app).get("/admin/queues")).status).toBe(401);
      expect((await request(app).get("/admin/queues").auth(BOARD.user, "wrong-password-123456")).status).toBe(401);
      const page = await request(app).get("/admin/queues").auth(BOARD.user, BOARD.password);
      expect(page.status).toBe(200);
      const api = await request(app)
        .get(`/admin/queues/api/queues?activeQueue=${MAIL}&status=waiting&page=1&jobsPerPage=50`)
        .auth(BOARD.user, BOARD.password);
      expect(api.status).toBe(200);
      const names = api.body.queues.map((q: any) => q.name);
      expect(names).toEqual(expect.arrayContaining([MAIL, TENANT]));
      const job = api.body.queues.find((q: any) => q.name === MAIL).jobs.find((j: any) => j.id === jobId);
      expect(job.data).toEqual({ template: "index", subject: "Reset your MobPilot password", to: "b***@example.test" });
      expect(JSON.stringify(api.body)).not.toContain("SECRETTOKEN");
    } finally {
      await cleanup();
    }
  });
});

describe("the queue facade and workers", () => {
  beforeAll(() => startWorkers([MAIL, TENANT]));

  it("writes the redacted audit row, runs the job, and removes a mail job once sent", async () => {
    (sendMail as jest.Mock).mockClear();
    const jobId = (await queue.addQueue(MAIL, mailJob("queue.ok@example.test")))!;
    expect(jobId).toMatch(/^[0-9a-f-]{36}$/);
    const row = await until("SUCCESS row", async () => {
      const r = await logRow(MAIL, jobId);
      return r?.get("status") === "SUCCESS" ? r : null;
    });
    expect(row.get("data")).not.toContain("SECRETTOKEN");
    expect(row.get("data")).not.toContain("queue.ok@");
    expect(sendMail).toHaveBeenCalledWith(
      "queue.ok@example.test",
      "Reset your MobPilot password",
      { buttonLink: SECRET_LINK },
      undefined,
      undefined,
      "index"
    );
    // removeOnComplete: true for mail, so the link does not stay in Redis or on the dashboard.
    expect(await getQueue(MAIL).getJob(jobId)).toBeUndefined();
  });

  it("marks the audit row FAILED only after the final attempt, and a successful retry clears the error", async () => {
    (sendMail as jest.Mock).mockRejectedValueOnce(new Error("SMTP temporarily unavailable"));
    const jobId = (await queue.addQueue(MAIL, mailJob("queue.retry@example.test")))!;
    await until("first attempt failed", async () => ((await getQueue(MAIL).getJob(jobId))?.attemptsMade ?? 0) >= 1);
    const during = await logRow(MAIL, jobId);
    expect(during.get("status")).toBe("INPROCESS");
    const row = await until(
      "retried job succeeded",
      async () => {
        const r = await logRow(MAIL, jobId);
        return r?.get("status") === "SUCCESS" ? r : null;
      },
      30_000
    );
    expect(row.get("error")).toBeNull();
  });

  it("provisions an organization through the real tenant-provisioning queue", async () => {
    const email = `queue.owner.${Date.now().toString(36)}@example.test`;
    const owner = await db.User.create({ first_name: "Queue", email, email_normalized: email, password: "!", is_active: true });
    const org = await db.Organization.create({
      name: "Queued Org",
      slug: `queued-org-${Date.now().toString(36)}`,
      status: "trial",
      created_by: owner.get("id"),
    });
    const jobId = (await queue.addQueue(TENANT, {
      process: queueProcessList.PROVISION_TENANT,
      data: { organization_id: String(org.get("id")) },
    }))!;
    await until(
      "organization ready",
      async () => (await db.Organization.findOne({ where: { id: org.get("id") } }))?.get("provisioning_status") === "ready",
      60_000
    );
    const row = await until("tenant job logged", async () => {
      const r = await logRow(TENANT, jobId);
      return r?.get("status") === "SUCCESS" ? r : null;
    });
    expect(JSON.parse(row.get("data"))).toEqual({ organization_id: String(org.get("id")) });
    // Kept for the dashboard (ids only, no secret): completed jobs age out after 24 h.
    expect(await (await getQueue(TENANT).getJob(jobId))?.getState()).toBe("completed");
  });
});

describe("when Redis is unreachable", () => {
  it("gives up within seconds, never throws, and records the lost job as FAILED", async () => {
    let addQueue: any;
    let cleanup: () => Promise<void> = async () => undefined;
    const saved = { ...process.env };
    process.env.REDIS_URL = "redis://127.0.0.1:6390/0";
    jest.isolateModules(() => {
      const isolated = require("../src/utils/queueConfig");
      const models = require("../src/models");
      addQueue = (name: string, params: any) => isolated.queue.addQueue(name, params);
      cleanup = async () => {
        await isolated.stopWorkers();
        await models.closeConnectionDB();
      };
    });
    process.env = saved;
    try {
      const started = Date.now();
      const jobId = await addQueue(MAIL, mailJob("queue.down@example.test"));
      expect(jobId).toBeUndefined();
      expect(Date.now() - started).toBeLessThan(6_000);
      const row = await db.QueueLog.findOne({ where: { process_name: "SEND_MAIL", status: "FAILED" }, order: [["id", "DESC"]] });
      expect(row.get("error")).toMatch(/^enqueue failed/);
      expect(row.get("data")).not.toContain("SECRETTOKEN");
    } finally {
      await cleanup();
    }
  });
});
