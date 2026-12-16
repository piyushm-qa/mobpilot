import fs from "fs";
import path from "path";
import * as handlebars from "handlebars";
import { renderEmail } from "../src/helpers/emailRender";

/**
 * The email templates, rendered the way src/helpers/sendEmail.ts renders them (src/helpers/emailRender.ts).
 * The other tests record queued mail in memory and never compile a template, so a template that fails to
 * render (the invite once did, over a "{{ }}" in a note) would only show up when a real invite is sent.
 */
const DIR = path.join(__dirname, "../src/helpers/templates");
const TEMPLATES = fs.readdirSync(DIR).filter((f) => f.endsWith(".hbs")).map((f) => f.replace(/\.hbs$/, ""));
const PARTIALS = fs.readdirSync(path.join(DIR, "partials")).filter((f) => f.endsWith(".hbs"));
const source = (file: string) => fs.readFileSync(path.join(DIR, file), "utf-8");
const render = (name: string, context: object) => renderEmail(name, context).html;

const INVITE = {
  subject: "Your MobPilot sign-in",
  title: "Welcome to MobPilot",
  first_name: "<b>Riya</b>",
  message: "Your admin added you to MobPilot.",
  illustration: "welcome",
  email: "riya.tester@example.test",
  temp_password: "Ab<3&x\"Yz9kQ2m",
  expires_on: "23 Dec 2026",
  download_url: "http://10.0.0.2:8790/download",
  year: 2026,
};

describe("email templates", () => {
  it("finds the templates and their shared frame", () => {
    expect(TEMPLATES).toEqual(expect.arrayContaining(["index", "password-changed", "user-invite"]));
    expect(PARTIALS).toEqual(expect.arrayContaining(["layout.hbs", "note.hbs", "button.hbs"]));
  });

  it.each(TEMPLATES)("%s renders", (name) => {
    expect(() => render(name, { subject: "Subject", title: "Title", message: "Message", year: 2026 })).not.toThrow();
  });

  it.each([...TEMPLATES.map((t) => `${t}.hbs`), ...PARTIALS.map((p) => `partials/${p}`)])("%s sends no HTML comments to the recipient", (file) => {
    expect(source(file)).not.toContain("<!--");
  });

  it.each(TEMPLATES)("%s attaches every image it shows, and only those", (name) => {
    const { html, attachments } = renderEmail(name, { ...INVITE, buttonText: "Open", buttonLink: "https://x.test", note: "Note" });
    const shown = [...new Set([...html.matchAll(/cid:([a-z0-9-]+@mobpilot)/g)].map((m) => m[1]))].sort();
    expect(attachments.map((a) => a.cid).sort()).toEqual(shown);
    expect(shown).toEqual(expect.arrayContaining(["logo@mobpilot", "waves@mobpilot"]));
    for (const a of attachments) {
      expect(fs.existsSync(a.path)).toBe(true);
      expect(a.contentDisposition).toBe("inline");
    }
  });

  it("the password-changed email reads as designed", () => {
    const html = render("password-changed", { first_name: "Piyush", year: 2026 });
    expect(html).toContain("cid:shield@mobpilot");
    expect(html).toContain('Your password was <span style="border-bottom:4px solid #d6c4ff;white-space:nowrap;">changed</span>');
    expect(html).toContain("Hi Piyush,");
    expect(html).toContain("Other devices signed in to your account were signed out.");
    expect(html).toContain("If you didn't change it, reset your password from the MobPilot sign-in screen at once and tell your admin.");
    expect(html).toContain("&copy; 2026 MobPilot");
  });

  it("the general email shows the greeting, the button and the note, and leaves out what is missing", () => {
    const full = render("index", { title: "Reset your password", first_name: "Asha", message: "Use the button.", buttonText: "Set a new password", buttonLink: "https://x.test/reset#token=abc", note: "The link works once.", illustration: "key", year: 2026 });
    expect(full).toContain("Hi Asha,");
    // Handlebars writes "=" as "&#x3D;" in values; mail programs read it back as "=".
    expect(full).toContain('href="https://x.test/reset#token&#x3D;abc"');
    expect(full).toContain("The link works once.");
    expect(full).toContain("cid:key@mobpilot");
    const bare = render("index", { title: "A bug was assigned to you", message: "Open the bug.", year: 2026 });
    expect(bare).not.toContain("Hi ,");
    expect(bare).not.toContain("href=");
    expect(bare).not.toContain("#f4efff");
  });

  it("an unknown illustration falls back to an image that exists", () => {
    const html = render("index", { title: "T", message: "M", illustration: "../../etc/passwd", year: 2026 });
    expect(html).toContain("cid:mail@mobpilot");
    expect(html).not.toContain("passwd");
  });

  it("the title is escaped, and only its last word is underlined", () => {
    const html = render("index", { title: "You're on <i>Checkout</i> app", message: "M", year: 2026 });
    expect(html).toContain('You&#x27;re on &lt;i&gt;Checkout&lt;/i&gt; <span style="border-bottom:4px solid #d6c4ff;white-space:nowrap;">app</span>');
    expect(html).not.toContain("<i>Checkout</i>");
  });

  it("the invite shows the sign-in email, the password, its end date and the download link", () => {
    const html = render("user-invite", INVITE);
    expect(html).toContain("riya.tester@example.test");
    expect(html).toContain(handlebars.escapeExpression(INVITE.temp_password));
    expect(html).toContain("This password works until 23 Dec 2026.");
    expect(html).toContain('href="http://10.0.0.2:8790/download"');
    expect(html).toContain("cid:welcome@mobpilot");
  });

  it("the invite never shows the server address, even when a caller still passes one", () => {
    const html = render("user-invite", { ...INVITE, server_url: "http://10.0.0.9:8790" });
    expect(html).not.toContain("Server address");
    expect(html).not.toContain("10.0.0.9");
  });

  it("the invite escapes every value", () => {
    const html = render("user-invite", INVITE);
    expect(html).not.toContain("<b>Riya</b>");
    expect(html).toContain("Hi &lt;b&gt;Riya&lt;/b&gt;,");
    expect(html).not.toContain(INVITE.temp_password);
  });

  it("the invite still reads without a download link", () => {
    const html = render("user-invite", { ...INVITE, download_url: "" });
    expect(html).toContain("riya.tester@example.test");
    expect(html).not.toContain("href=\"\"");
    expect(html).toContain("Your admin sends you the MobPilot installer for Windows or Ubuntu.");
  });
});
