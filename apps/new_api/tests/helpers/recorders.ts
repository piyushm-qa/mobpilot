/** In-memory stand-ins for the mail queue and the provisioning queue (see tests/setup.ts). */
export interface SentMail {
  to: string;
  subject: string;
  context: Record<string, any>;
  templateName?: string;
}

export const mailbox: SentMail[] = [];
export const enqueued: string[] = [];
