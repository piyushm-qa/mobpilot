import { RequestHandler } from "express";
import basicAuth from "express-basic-auth";
import envs from "./envConfig";

export const BULL_BOARD_PATH = "/admin/queues";

/**
 * Bull Board, the queue dashboard (.claude/docs/backend-conventions.md, "Bull Board").
 *
 * - Served at /admin/queues, outside /api, behind basic auth.
 * - Fails closed: not mounted at all unless BULL_BOARD_USER and BULL_BOARD_PASSWORD are set.
 * - Built on the first request, so building the Express app never connects to Redis.
 * - Mail job data is shown redacted (template, subject, masked recipient): the jobs carry
 *   verification and reset links (observability.md, "Job payloads ... queue dashboards").
 *
 * Returns the handlers to mount, or null when the dashboard is disabled.
 */
export const bullBoardHandlers = (): RequestHandler[] | null => {
  if (!envs.BULL_BOARD_USER || !envs.BULL_BOARD_PASSWORD) return null;

  let router: RequestHandler | null = null;
  const dashboard: RequestHandler = (req, res, next) => {
    if (!router) {
      const { createBullBoard } = require("@bull-board/api");
      const { BullMQAdapter } = require("@bull-board/api/bullMQAdapter");
      const { ExpressAdapter } = require("@bull-board/express");
      const { getQueue } = require("../queues");
      const { queueListEnum, queueProcessList, redactForLog } = require("../helpers/queue");

      const serverAdapter = new ExpressAdapter();
      serverAdapter.setBasePath(BULL_BOARD_PATH);
      const mail = new BullMQAdapter(getQueue(queueListEnum.mailQueueList));
      mail.setFormatter("data", (data: any) => redactForLog(queueProcessList.SEND_MAIL, data));
      const tenant = new BullMQAdapter(getQueue(queueListEnum.tenantProvisioningQueue));
      createBullBoard({ queues: [mail, tenant], serverAdapter });
      router = serverAdapter.getRouter() as RequestHandler;
    }
    return router(req, res, next);
  };

  return [basicAuth({ users: { [envs.BULL_BOARD_USER]: envs.BULL_BOARD_PASSWORD }, challenge: true }), dashboard];
};
