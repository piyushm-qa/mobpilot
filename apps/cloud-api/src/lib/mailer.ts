import nodemailer from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Extra mail headers, e.g. X-Original-To on a redirected test email. */
  headers?: Record<string, string>;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export class SmtpMailer implements Mailer {
  private readonly transport;
  constructor(url: string, private readonly from: string) {
    this.transport = nodemailer.createTransport(url);
  }
  async send(m: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, to: m.to, subject: m.subject, text: m.text, html: m.html, ...(m.headers ? { headers: m.headers } : {}) });
  }
}

/** Removes CR and LF, so a value can never start a new mail header. */
const oneLine = (value: string): string => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();

/**
 * Testing only (MAIL_REDIRECT_TO): every email goes to one team inbox instead of its recipient, so the
 * team sees exactly what users would get without mailing them. The real recipient stays visible in the
 * subject ("[To: …]") and the X-Original-To header. Refused in production (see loadConfig).
 */
export class RedirectMailer implements Mailer {
  private readonly target: string;
  constructor(private readonly inner: Mailer, redirectTo: string) {
    this.target = oneLine(redirectTo);
  }
  async send(m: MailMessage): Promise<void> {
    const original = oneLine(m.to);
    await this.inner.send({
      ...m,
      to: this.target,
      subject: `[To: ${original}] ${oneLine(m.subject)}`,
      headers: { ...m.headers, 'X-Original-To': original },
    });
  }
}

/** Keeps messages in memory. Used by tests. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  async send(m: MailMessage): Promise<void> {
    this.sent.push(m);
  }
  to(email: string): MailMessage[] {
    return this.sent.filter((m) => m.to === email);
  }
  clear(): void {
    this.sent.length = 0;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f2f1ed;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1a1a18">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#fcfcfa;border-radius:16px;padding:32px">
<tr><td><p style="margin:0 0 24px;font-weight:700;font-size:18px">MobPilot</p>
<h1 style="margin:0 0 16px;font-size:22px">${escapeHtml(title)}</h1>${bodyHtml}
<p style="margin:32px 0 0;font-size:12px;color:#86867d">If you did not expect this email, you can ignore it.</p>
</td></tr></table></td></tr></table></body></html>`;
}

function button(href: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="background:#5b4bf0;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600;display:inline-block">${escapeHtml(label)}</a></p>
<p style="font-size:13px;color:#62625b;word-break:break-all">Or open this link: ${escapeHtml(href)}</p>`;
}

export const Templates = {
  verifyEmail(name: string, link: string): Omit<MailMessage, 'to'> {
    return {
      subject: 'Verify your email for MobPilot',
      text: `Hi ${name},\n\nConfirm your email to finish creating your MobPilot account:\n${link}\n\nThe link works once and expires in 24 hours.`,
      html: layout('Verify your email', `<p>Hi ${escapeHtml(name)},</p><p>Confirm your email to finish creating your MobPilot account. The link works once and expires in 24 hours.</p>${button(link, 'Verify email')}`),
    };
  },
  accountExists(name: string, signInLink: string, resetLink: string): Omit<MailMessage, 'to'> {
    return {
      subject: 'You already have a MobPilot account',
      text: `Hi ${name},\n\nSomeone tried to sign up with this email, but you already have an account.\nSign in: ${signInLink}\nForgot your password? ${resetLink}`,
      html: layout('You already have an account', `<p>Hi ${escapeHtml(name)},</p><p>Someone tried to sign up with this email, but you already have a MobPilot account.</p>${button(signInLink, 'Sign in')}<p>Forgot your password? <a href="${escapeHtml(resetLink)}">Reset it</a>.</p>`),
    };
  },
  /** Sign-up for an email that has an unverified account: finish by setting a password (replaces any earlier one). */
  finishSignup(name: string, link: string): Omit<MailMessage, 'to'> {
    return {
      subject: 'Finish setting up your MobPilot account',
      text: `Hi ${name},\n\nAn account was started with this email but never verified. If this is you, set your password to finish:\n${link}\n\nThe link works once and expires in 60 minutes. If you did not sign up, you can ignore this email.`,
      html: layout('Finish setting up your account', `<p>Hi ${escapeHtml(name)},</p><p>An account was started with this email but never verified. If this is you, set your password to finish. The link works once and expires in 60 minutes.</p>${button(link, 'Set your password')}`),
    };
  },
  passwordReset(name: string, link: string): Omit<MailMessage, 'to'> {
    return {
      subject: 'Reset your MobPilot password',
      text: `Hi ${name},\n\nUse this link to set a new password:\n${link}\n\nThe link works once and expires in 60 minutes. Resetting signs you out on every device.`,
      html: layout('Reset your password', `<p>Hi ${escapeHtml(name)},</p><p>Use the button to set a new password. The link works once and expires in 60 minutes. Resetting signs you out on every device.</p>${button(link, 'Set a new password')}`),
    };
  },
  passwordChanged(name: string): Omit<MailMessage, 'to'> {
    return {
      subject: 'Your MobPilot password was changed',
      text: `Hi ${name},\n\nYour password was just changed and you were signed out on every device. If this was not you, reset your password straight away and contact support.`,
      html: layout('Your password was changed', `<p>Hi ${escapeHtml(name)},</p><p>Your password was just changed and you were signed out on every device. If this was not you, reset your password straight away and contact support.</p>`),
    };
  },
};
