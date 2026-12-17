import type HandlebarsModule from "handlebars";
import { Buffer } from "node:buffer";
import { IMAGES, PARTIALS, TEMPLATES } from "./emailAssets.ts";
import { env } from "./env.ts";
import { sql } from "./db.ts";
import { runAfterResponse, sleep } from "./after.ts";

/**
 * MobPilot's emails: the Handlebars templates in templates/ (embedded in lib/emailAssets.ts), sent
 * through the SMTP account in MAIL_* (Gmail, port 465). The logo and illustrations travel with the
 * email as inline images (cid:<name>@mobpilot).
 *
 * Every send runs after the answer, with up to three tries (MAIL_RETRY_MS), and is logged in
 * queue_logs with the template, the subject and a masked recipient only: never a link, password or
 * code (an email whose subject holds a code gives a logSubject without it).
 *
 * Handlebars and nodemailer load the first time a worker renders or sends an email. They are
 * about half of a worker's start-up CPU time, and a worker has 2 seconds of CPU time in all, so
 * the many requests that send nothing don't pay for them.
 */

type Hbs = ReturnType<typeof HandlebarsModule.create>;
type Template = HandlebarsModule.TemplateDelegate;

let engine: Promise<{ hbs: Hbs; templates: Map<string, Template> }> | null = null;
const loadEngine = () =>
  (engine ??= import("handlebars").then(({ default: Handlebars }) => {
    const hbs = Handlebars.create();
    for (const [name, source] of Object.entries(PARTIALS)) hbs.registerPartial(name, source);

    /** The title with its last word underlined in light violet, as in the design. Escapes the text. */
    hbs.registerHelper("accent", (title: unknown) => {
      const text = String(title ?? "").trim();
      const cut = text.lastIndexOf(" ");
      const lead = cut < 0 ? "" : text.slice(0, cut + 1);
      const last = cut < 0 ? text : text.slice(cut + 1);
      if (!last) return "";
      const esc = hbs.Utils.escapeExpression;
      return new hbs.SafeString(`${esc(lead)}<span style="border-bottom:4px solid #d6c4ff;white-space:nowrap;">${esc(last)}</span>`);
    });

    /** An image name that exists, or the fallback: a cid never points at nothing. */
    hbs.registerHelper("pick", (name: unknown, fallback: unknown) => {
      const wanted = typeof name === "string" ? name : "";
      return wanted in IMAGES ? wanted : String(fallback);
    });

    return { hbs, templates: new Map<string, Template>() };
  }).catch((error) => {
    engine = null;
    throw error;
  }));

export interface InlineImage {
  filename: string;
  content: Buffer;
  cid: string;
  contentType: "image/png";
  contentDisposition: "inline";
}

/** The email's HTML and the inline images it shows. */
export const renderEmail = async (templateName: string | undefined, context: object): Promise<{ html: string; attachments: InlineImage[] }> => {
  const { hbs, templates } = await loadEngine();
  const name = templateName || "index";
  let template = templates.get(name);
  if (!template) {
    const source = TEMPLATES[name];
    if (source === undefined) throw new Error(`Unknown email template: ${name}`);
    template = hbs.compile(source);
    templates.set(name, template);
  }
  const html = template({ ...context });
  const names = [...new Set([...html.matchAll(/cid:([a-z0-9-]+)@mobpilot/g)].map((m) => m[1]))];
  const attachments = names
    .filter((n) => n in IMAGES)
    .map((n) => ({
      filename: `${n}.png`,
      content: Buffer.from(IMAGES[n], "base64"),
      cid: `${n}@mobpilot`,
      contentType: "image/png" as const,
      contentDisposition: "inline" as const,
    }));
  return { html, attachments };
};

/** Removes CR and LF so a value can never start a new mail header. */
export const oneLine = (value: string): string => String(value ?? "").replace(/[\r\n]+/g, " ").trim();

/**
 * MAIL_REDIRECT_TO (testing): every email goes to that one inbox; the real recipient stays in the
 * subject and in X-Original-To. CC is dropped so no real address is copied.
 */
export const redirectMail = (mail: { to: string; cc?: string; subject: string }, redirectTo?: string | null) => {
  const target = oneLine(redirectTo ?? "");
  const subject = oneLine(mail.subject);
  if (!target) return { to: mail.to, cc: mail.cc || undefined, subject, headers: {} as Record<string, string> };
  const originalTo = oneLine(mail.to);
  const headers: Record<string, string> = { "X-Original-To": originalTo };
  if (mail.cc) headers["X-Original-Cc"] = oneLine(mail.cc);
  return { to: target, cc: undefined, subject: `[To: ${originalTo}] ${subject}`, headers };
};

/**
 * One pool of at most 3 connections per worker: a notice to every admin reuses them instead of
 * opening (and, on Gmail, encrypting) one connection per email, and stays within Gmail's limit on
 * connections at once. An idle connection closes after socketTimeout.
 */
// deno-lint-ignore no-explicit-any
let transporter: Promise<any> | null = null;
const getTransporter = () =>
  (transporter ??= import("nodemailer").then(({ default: nodemailer }) =>
    nodemailer.createTransport({
      host: env.MAIL_HOST,
      port: env.MAIL_PORT,
      secure: env.MAIL_SECURE,
      ...(env.MAIL_USERNAME ? { auth: { user: env.MAIL_USERNAME, pass: env.MAIL_PASSWORD } } : {}),
      pool: true,
      maxConnections: 3,
      maxMessages: 100,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    })
  ).catch((error) => {
    transporter = null;
    throw error;
  }));

/** Renders and sends one email. Throws when the mail server refuses it. */
export const sendMail = async (to: string, subject: string, context: object, templateName?: string) => {
  const { html, attachments } = await renderEmail(templateName, context);
  const routed = redirectMail({ to, subject }, env.MAIL_REDIRECT_TO);
  const info = await (await getTransporter()).sendMail({
    from: `${env.MAIL_FROM_NAME} <${env.MAIL_FROM}>`,
    to: routed.to,
    subject: routed.subject,
    cc: routed.cc,
    headers: routed.headers,
    html,
    attachments,
  });
  console.log(`email sent: ${info?.messageId ?? "-"}${env.MAIL_REDIRECT_TO ? " (redirected to the test inbox)" : ""}`);
};

export const maskEmail = (email?: string): string | null => {
  if (!email || !email.includes("@")) return null;
  const [local, domain] = email.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
};

/** Jobs this worker has started and not finished, for the shutdown handler (index.ts). */
const openJobs = new Set<string>();

/**
 * Marks this worker's unfinished jobs as failed. The runtime stops a worker at its CPU, memory or
 * time limit, and the work it still had after the answer stops with it. Best effort: the worker
 * may be gone before the update lands; the daily clean-up catches the rest.
 */
export const markOpenJobsStopped = (reason: string) => {
  const ids = [...openJobs];
  openJobs.clear();
  if (!ids.length) return Promise.resolve();
  return sql`update queue_logs set status = 'FAILED', ended_at = now(), error = ${`The worker stopped (${reason}) before the job finished.`}
              where queue_id in ${sql(ids)} and status = 'INPROCESS'`.catch((e: unknown) => console.error("[mail] marking stopped jobs failed:", e));
};

/** A queue_logs row for one job; its data is already redacted by the caller. */
export const startJobLog = async (processName: string, data: unknown): Promise<string> => {
  const id = `mail:${crypto.randomUUID()}`;
  openJobs.add(id);
  try {
    await sql`insert into queue_logs (queue_id, process_name, status, data, started_at)
              values (${id}, ${processName}, 'INPROCESS', ${JSON.stringify(data ?? {})}, now())`;
  } catch (error) {
    console.error(`[mail] could not write the queue_logs row for ${id}:`, error);
  }
  return id;
};

export const finishJobLog = async (id: string, status: "SUCCESS" | "FAILED", error: string | null) => {
  openJobs.delete(id);
  await sql`update queue_logs set status = ${status}, ended_at = now(), error = ${error} where queue_id = ${id}`.catch(
    (e: unknown) => console.error(`[mail] could not update the queue_logs row for ${id}:`, e),
  );
};

/**
 * Runs `attempt` with the configured tries. `attempt` gets whether it is the last try. The log row
 * becomes FAILED only after the last one; a later success clears an earlier error.
 */
export const runJob = async (
  processName: string,
  logData: unknown,
  attempt: (finalAttempt: boolean) => Promise<string | null | void>,
): Promise<void> => {
  const id = await startJobLog(processName, logData);
  const delays = env.MAIL_RETRY_MS.length ? env.MAIL_RETRY_MS : [0];
  for (let i = 0; i < delays.length; i++) {
    if (delays[i] > 0) await sleep(delays[i]);
    const finalAttempt = i === delays.length - 1;
    try {
      const note = await attempt(finalAttempt);
      await finishJobLog(id, "SUCCESS", note ?? null);
      return;
    } catch (error) {
      // deno-lint-ignore no-explicit-any
      const message = String((error as any)?.message ?? error);
      console.error(`[mail] ${processName} attempt ${i + 1} failed: ${message}`);
      if (finalAttempt) await finishJobLog(id, "FAILED", message);
    }
  }
};

export interface OutgoingMail {
  to: string;
  subject: string;
  template: "index" | "password-changed" | "sign-in-code" | "user-invite";
  context: Record<string, unknown>;
  /** The subject as queue_logs keeps it, when the real one holds a secret such as a sign-in code. */
  logSubject?: string;
}

/**
 * Sends after the work is done and does not wait, so every public route answers in the same time.
 */
export const deliver = (...mails: Array<OutgoingMail | null | undefined>) => {
  for (const mail of mails) {
    if (!mail) continue;
    void runAfterResponse(
      () =>
        runJob("SEND_MAIL", { template: mail.template, subject: mail.logSubject ?? mail.subject, to: maskEmail(mail.to) }, () =>
          sendMail(mail.to, mail.subject, { ...mail.context, year: new Date().getFullYear() }, mail.template)
        ),
      "sending an email",
    );
  }
};

type LinkMailCopy = {
  title: string;
  firstName: string;
  message: string;
  buttonText: string;
  buttonLink: string;
  /** The lavender note under the button. */
  note?: string;
  /** shield, key, mail, welcome or bell (templates/images). */
  illustration: string;
};

/** A link email in the general template; the template adds "Hi <first name>," above the message. */
export const linkMail = (to: string, subject: string, copy: LinkMailCopy): OutgoingMail => ({
  to,
  subject,
  template: "index",
  context: {
    title: copy.title,
    subject,
    first_name: copy.firstName,
    message: copy.message,
    buttonText: copy.buttonText,
    buttonLink: copy.buttonLink,
    note: copy.note ?? "",
    illustration: copy.illustration,
  },
});
