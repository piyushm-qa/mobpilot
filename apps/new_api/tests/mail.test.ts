import { redirectMail, oneLine } from "../src/helpers/mailRedirect";
import {
  bugAssignedMail,
  projectMemberAddedMail,
  sendBugAssignedEmail,
  sendProjectMemberAddedEmail,
} from "../src/services/notificationEmailService";
import { mailbox } from "./helpers/recorders";

/**
 * MAIL_REDIRECT_TO (every email to one test inbox) and the project and bug notification emails.
 * queueMail is the in-memory recorder from tests/setup.ts, so nothing leaves the machine.
 */
const QA = "qa-inbox@example.test";

describe("redirectMail", () => {
  it("leaves mail untouched when no redirect is set", () => {
    expect(redirectMail({ to: "asha@example.test", cc: "lead@example.test", subject: "Verify your email" }, "")).toEqual({
      to: "asha@example.test",
      cc: "lead@example.test",
      subject: "Verify your email",
      headers: {},
    });
  });

  it("sends to the test inbox, keeps the real recipient visible and drops CC", () => {
    const out = redirectMail({ to: "asha@example.test", cc: "lead@example.test", subject: "Reset your MobPilot password" }, QA);
    expect(out.to).toBe(QA);
    expect(out.cc).toBeUndefined();
    expect(out.subject).toBe("[To: asha@example.test] Reset your MobPilot password");
    expect(out.headers).toEqual({ "X-Original-To": "asha@example.test", "X-Original-Cc": "lead@example.test" });
  });

  it("never lets a line break start a new header", () => {
    const out = redirectMail({ to: "a@example.test\r\nBcc: evil@example.test", subject: "Hi\nBcc: evil@example.test" }, QA);
    for (const value of [out.subject, ...Object.values(out.headers)]) expect(value).not.toMatch(/[\r\n]/);
    expect(oneLine("a\r\n\nb")).toBe("a b");
  });
});

describe("project and bug notification emails", () => {
  beforeEach(() => {
    mailbox.length = 0;
  });

  const member = {
    to: "ravi@example.test",
    projectName: "Checkout app",
    organizationName: "Brightpath Apps",
    addedByName: "Asha Rao",
    roleName: "QA tester",
    projectUrl: "https://portal.example.test/projects/7f3c",
  };
  const bug = {
    to: "ravi@example.test",
    bugKey: "BUG-142",
    bugTitle: "Payment sheet closes when the card is saved",
    projectName: "Checkout app",
    assignedByName: "Asha Rao",
    severity: "High",
    bugUrl: "https://portal.example.test/bugs/142",
  };

  it("builds the added-to-project email", () => {
    const mail = projectMemberAddedMail(member);
    expect(mail.subject).toBe("You were added to Checkout app on MobPilot");
    expect(mail.template).toBe("index");
    expect(mail.context.message).toBe("Asha Rao added you to Checkout app in Brightpath Apps as QA tester. Open the project to see its test cases, runs and bugs.");
    expect(mail.context.buttonLink).toBe("https://portal.example.test/projects/7f3c");
  });

  it("builds the bug-assigned email, with and without a severity", () => {
    const mail = bugAssignedMail(bug);
    expect(mail.subject).toBe("Bug assigned to you: BUG-142 Payment sheet closes when the card is saved");
    expect(mail.context.message).toContain('assigned BUG-142 "Payment sheet closes when the card is saved" in Checkout app to you. Severity: High.');
    expect(bugAssignedMail({ ...bug, severity: null }).context.message).not.toContain("Severity");
  });

  it("keeps long bug titles out of an over-long subject but whole in the message", () => {
    const long = "Crash ".repeat(60).trim();
    const mail = bugAssignedMail({ ...bug, bugTitle: long });
    expect(mail.subject.length).toBeLessThanOrEqual(120);
    expect(mail.context.message).toContain(long);
  });

  it("rejects links that are not absolute http(s) URLs", () => {
    for (const projectUrl of ["javascript:alert(1)", "/projects/1", "ftp://example.test/p"]) {
      expect(() => projectMemberAddedMail({ ...member, projectUrl })).toThrow(/http\(s\)/);
    }
  });

  it("rejects missing fields", () => {
    expect(() => bugAssignedMail({ ...bug, bugTitle: "  " })).toThrow(/bugTitle/);
  });

  it("queues both emails on the mail queue", async () => {
    await sendProjectMemberAddedEmail(member);
    await sendBugAssignedEmail(bug);
    expect(mailbox.map((m) => [m.to, m.subject, m.templateName])).toEqual([
      ["ravi@example.test", "You were added to Checkout app on MobPilot", "index"],
      ["ravi@example.test", "Bug assigned to you: BUG-142 Payment sheet closes when the card is saved", "index"],
    ]);
    expect(mailbox[1].context.year).toBe(new Date().getFullYear());
  });
});
