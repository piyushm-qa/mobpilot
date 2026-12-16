import { createTransport, Transporter } from "nodemailer";
import envs from "../utils/envConfig";
import { queueListEnum, queueProcessList } from "./queue";
import { redirectMail } from "./mailRedirect";
import { renderEmail } from "./emailRender";

// One SMTP transport per process, created on first use (no credentials needed at import time).
let transporter: Transporter | null = null;
const getTransporter = (): Transporter => {
  if (!transporter) {
    transporter = createTransport({
      host: envs.MAIL_HOST,
      port: Number(envs.MAIL_PORT), // Ensure the port is a number
      secure: envs.MAIL_SECURE === "true", // false for 587, true for 465
      requireTLS: envs.MAIL_SECURE_TLS === "true", // Force TLS for AWS SES
      ...(envs.MAIL_USERNAME ? { auth: { user: envs.MAIL_USERNAME, pass: envs.MAIL_PASSWORD } } : {}),
      tls: envs.MAIL_SECURE_TLS === "true" ? { minVersion: "TLSv1.2" } : undefined,
    });
  }
  return transporter;
};

/**
 * Renders a template and sends it. Waits for the SMTP server and throws on failure, so the queue
 * consumer marks the job failed and retries it instead of reporting success too early.
 */
export const sendMail = async (
  email: string,
  subject: string,
  context: object,
  cc?: string,
  attachment?: any,
  templateName?: string
) => {
  const { html: htmlToSend, attachments: images } = renderEmail(templateName, context);
  // MAIL_REDIRECT_TO (testing): every email goes to that one inbox; the real recipients stay in
  // the subject and the X-Original-* headers (src/helpers/mailRedirect.ts).
  const routed = redirectMail({ to: email, cc, subject }, envs.MAIL_REDIRECT_TO);
  const info = await getTransporter().sendMail({
    from: `${envs.MAIL_FROM_NAME} <${envs.MAIL_FROM}>`,
    to: routed.to,
    subject: routed.subject,
    cc: routed.cc,
    headers: routed.headers,
    html: htmlToSend,
    // The logo and illustrations travel with the email (cid:), followed by any file the caller attached.
    attachments: [...images, ...(Array.isArray(attachment) ? attachment : attachment ? [attachment] : [])],
  });
  console.log("Email sent: " + info.messageId + (envs.MAIL_REDIRECT_TO ? " (redirected to the test inbox)" : ""));
  return true;
};

export const queueMail = async (
  email: string,
  subject: string,
  context: object,
  cc?: string,
  attachment?: any,
  templateName?: string
) => {
  const data = {
    email,
    subject,
    context,
    cc,
    attachment,
    templateName,
  };
  // Required here rather than at the top to avoid a circular import with the queue consumer.
  const { queue } = require("../utils/queueConfig");
  await queue.addQueue(queueListEnum.mailQueueList, {
    process: queueProcessList.SEND_MAIL,
    data,
  });
};
