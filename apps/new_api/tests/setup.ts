/**
 * Every test file: the mail and job-queue facades are replaced by in-memory recorders (mock the
 * facade, not the client: .claude/docs/testing.md:100). The database is real.
 */
jest.mock("../src/helpers/sendEmail", () => {
  const { mailbox } = require("./helpers/recorders");
  return {
    queueMail: jest.fn(async (email: string, subject: string, context: any, _cc?: string, _a?: any, templateName?: string) => {
      mailbox.push({ to: email, subject, context, templateName });
    }),
    // The worker's direct send (invite mails with a temporary password) is recorded too.
    sendMail: jest.fn(async (email: string, subject: string, context: any, _cc?: string, _a?: any, templateName?: string) => {
      mailbox.push({ to: email, subject, context, templateName });
      return true;
    }),
  };
});

jest.mock("../src/services/tenantJobs", () => {
  const { enqueued } = require("./helpers/recorders");
  return {
    enqueueTenantProvisioning: jest.fn(async (organizationId: string) => {
      enqueued.push(String(organizationId));
      return true;
    }),
  };
});

afterAll(async () => {
  const { clock } = require("../src/utils/clock");
  clock.reset();
  const { closeConnectionDB } = require("../src/models");
  await closeConnectionDB();
});
