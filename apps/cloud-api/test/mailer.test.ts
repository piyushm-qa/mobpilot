import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { MemoryMailer, RedirectMailer, Templates } from '../src/lib/mailer.js';

const BASE = {
  DATABASE_URL: 'postgres://x', JWT_SECRET: 'a-test-secret-that-is-long-enough-123', PUBLIC_WEB_URL: 'http://localhost:5500', SMTP_URL: 'smtp://127.0.0.1:1025',
};

describe('test inbox redirect (MAIL_REDIRECT_TO)', () => {
  it('sends every email to the team inbox, keeping the real recipient in the subject and a header', async () => {
    const inbox = new MemoryMailer();
    const mailer = new RedirectMailer(inbox, 'qa@webmobtech.com');
    await mailer.send({ to: 'new.user@example.test', ...Templates.verifyEmail('Asha', 'http://localhost:5500/verify?t=1') });
    expect(inbox.sent).toHaveLength(1);
    expect(inbox.sent[0]).toMatchObject({
      to: 'qa@webmobtech.com',
      subject: '[To: new.user@example.test] Verify your email for MobPilot',
      headers: { 'X-Original-To': 'new.user@example.test' },
    });
    // The email itself is unchanged, so the team sees exactly what the user would get.
    expect(inbox.sent[0]!.html).toContain('http://localhost:5500/verify?t=1');
    expect(inbox.to('new.user@example.test')).toEqual([]);
  });

  it('cannot be used to add mail headers through the address or subject', async () => {
    const inbox = new MemoryMailer();
    await new RedirectMailer(inbox, 'qa@webmobtech.com').send({ to: 'a@example.test\r\nBcc: x@evil.test', subject: 'Hi\nBcc: y@evil.test', text: '', html: '' });
    expect(inbox.sent[0]!.subject).not.toMatch(/[\r\n]/);
    expect(inbox.sent[0]!.headers!['X-Original-To']).not.toMatch(/[\r\n]/);
  });

  it('is read from the settings, must be an email, and is refused in production', () => {
    expect(loadConfig({ ...BASE, MAIL_REDIRECT_TO: 'qa@webmobtech.com' }).mailRedirectTo).toBe('qa@webmobtech.com');
    expect(loadConfig({ ...BASE, MAIL_REDIRECT_TO: '' }).mailRedirectTo).toBeUndefined();
    expect(loadConfig(BASE).mailRedirectTo).toBeUndefined();
    expect(() => loadConfig({ ...BASE, MAIL_REDIRECT_TO: 'not-an-email' })).toThrow(/MAIL_REDIRECT_TO/);
    const prod = { ...BASE, NODE_ENV: 'production', COOKIE_SECURE: 'true' };
    expect(() => loadConfig({ ...prod, MAIL_REDIRECT_TO: 'qa@webmobtech.com' })).toThrow(/must be empty in production/);
    expect(loadConfig(prod).mailRedirectTo).toBeUndefined();
  });
});
