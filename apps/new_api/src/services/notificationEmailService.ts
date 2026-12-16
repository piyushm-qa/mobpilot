import { queueMail } from "@/helpers/sendEmail";
import { oneLine } from "@/helpers/mailRedirect";
import { createError } from "@/helpers/common";

/**
 * Notification emails for project and bug events. They use the generic template
 * (src/helpers/templates/index.hbs: title, message, one button), which escapes every value.
 *
 * The API has no projects, project members or bugs yet. Call these from the services that add a
 * member to a project and assign a bug once those exist; nothing triggers them today. Like every
 * email, they follow MAIL_REDIRECT_TO while it is set (src/helpers/mailRedirect.ts).
 */

export interface ProjectMemberAddedInput {
  to: string;
  projectName: string;
  organizationName: string;
  addedByName: string;
  roleName: string;
  /** Absolute http(s) link to the project in the web portal. */
  projectUrl: string;
}

export interface BugAssignedInput {
  to: string;
  bugKey: string;
  bugTitle: string;
  projectName: string;
  assignedByName: string;
  severity?: string | null;
  /** Absolute http(s) link to the bug in the web portal. */
  bugUrl: string;
}

export interface NotificationMail {
  to: string;
  subject: string;
  template: "index";
  context: { title: string; subject: string; message: string; buttonText: string; buttonLink: string; illustration: "bell" };
}

const SUBJECT_MAX = 120;

/** One line, and at most `max` characters (a long bug title is shortened in the subject only). */
const short = (value: string, max: number) => {
  const line = oneLine(value);
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** Only absolute http(s) links reach the button, never javascript: or relative URLs. */
const safeLink = (url: string): string => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.toString();
  } catch {
    // falls through to the error below
  }
  throw createError("Email links must be absolute http(s) URLs", "INVALID_EMAIL_LINK", 500);
};

const required = (fields: Record<string, string | undefined | null>) => {
  const missing = Object.entries(fields)
    .filter(([, v]) => !oneLine(v ?? ""))
    .map(([k]) => k);
  if (missing.length) throw createError(`Missing email fields: ${missing.join(", ")}`, "INVALID_EMAIL_FIELDS", 500);
};

export const projectMemberAddedMail = (input: ProjectMemberAddedInput): NotificationMail => {
  required({ to: input.to, projectName: input.projectName, organizationName: input.organizationName, addedByName: input.addedByName, roleName: input.roleName });
  const project = oneLine(input.projectName);
  const subject = short(`You were added to ${project} on MobPilot`, SUBJECT_MAX);
  return {
    to: oneLine(input.to),
    subject,
    template: "index",
    context: {
      title: `You're on the ${project} project`,
      subject,
      message: `${oneLine(input.addedByName)} added you to ${project} in ${oneLine(input.organizationName)} as ${oneLine(input.roleName)}. Open the project to see its test cases, runs and bugs.`,
      buttonText: "Open project",
      buttonLink: safeLink(input.projectUrl),
      illustration: "bell",
    },
  };
};

export const bugAssignedMail = (input: BugAssignedInput): NotificationMail => {
  required({ to: input.to, bugKey: input.bugKey, bugTitle: input.bugTitle, projectName: input.projectName, assignedByName: input.assignedByName });
  const key = oneLine(input.bugKey);
  const title = oneLine(input.bugTitle);
  const severity = oneLine(input.severity ?? "");
  const subject = short(`Bug assigned to you: ${key} ${title}`, SUBJECT_MAX);
  return {
    to: oneLine(input.to),
    subject,
    template: "index",
    context: {
      title: "A bug was assigned to you",
      subject,
      message: `${oneLine(input.assignedByName)} assigned ${key} "${title}" in ${oneLine(input.projectName)} to you.${severity ? ` Severity: ${severity}.` : ""} Open the bug to see its steps, screenshots and video.`,
      buttonText: "Open bug",
      buttonLink: safeLink(input.bugUrl),
      illustration: "bell",
    },
  };
};

const enqueue = (mail: NotificationMail) =>
  queueMail(mail.to, mail.subject, { ...mail.context, year: new Date().getFullYear() }, undefined, undefined, mail.template);

/** Queues the "added to a project" email (retried by the mail queue). */
export const sendProjectMemberAddedEmail = (input: ProjectMemberAddedInput) => enqueue(projectMemberAddedMail(input));

/** Queues the "bug assigned to you" email (retried by the mail queue). */
export const sendBugAssignedEmail = (input: BugAssignedInput) => enqueue(bugAssignedMail(input));
