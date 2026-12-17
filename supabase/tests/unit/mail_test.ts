/**
 * The emails, without sending any: the templates as lib/mail.ts renders them, the inline images,
 * the generated lib/emailAssets.ts against templates/, MAIL_REDIRECT_TO and the masked address
 * the job logs keep. The end-to-end suite reads real mails in Mailpit; these cover what it can't
 * see quickly (every template, escaping, missing values).
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { maskEmail, oneLine, redirectMail, renderEmail } from "../../functions/api/lib/mail.ts";
import { IMAGES, PARTIALS, TEMPLATES } from "../../functions/api/lib/emailAssets.ts";
// @ts-types="./embed.d.ts"
import { render as embedAssets } from "../../functions/api/scripts/embed-email-assets.mjs";

const ASSETS_FILE = new URL("../../functions/api/lib/emailAssets.ts", import.meta.url);
const UNDERLINE = '<span style="border-bottom:4px solid #d6c4ff;white-space:nowrap;">';
const html = async (name: string, context: object) => (await renderEmail(name, context)).html;

const INVITE = {
  subject: "Your MobPilot account is ready",
  title: "Your MobPilot account is ready",
  first_name: "<b>Riya</b>",
  message: "Your admin added you to MobPilot.",
  illustration: "welcome",
  email: "riya.tester@example.test",
  temp_password: 'Ab<3&x"Yz9kQ2m',
  expires_on: "23 December 2026",
  download_url: "https://mobpilot-website.vercel.app/download",
  year: 2026,
};

Deno.test("lib/emailAssets.ts is up to date with templates/ (run scripts/embed-email-assets.mjs after a change)", async () => {
  const current = (await Deno.readTextFile(ASSETS_FILE)).replace(/\r\n/g, "\n");
  assert(current === embedAssets(), "lib/emailAssets.ts differs from templates/: run node supabase/functions/api/scripts/embed-email-assets.mjs");
});

Deno.test("the templates, partials and images are all there", async () => {
  assertEquals(Object.keys(TEMPLATES).sort(), ["index", "password-changed", "sign-in-code", "user-invite"]);
  assertEquals(Object.keys(PARTIALS).sort(), ["button", "layout", "note"]);
  for (const name of ["logo", "waves", "mail", "key", "shield", "welcome", "bell"]) assert(name in IMAGES, name);
  for (const [name, data] of Object.entries(IMAGES)) {
    const bytes = Uint8Array.from(atob(data.slice(0, 12)), (ch) => ch.charCodeAt(0));
    assertEquals([...bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${name} is a PNG`);
  }
});

for (const name of Object.keys(TEMPLATES)) {
  Deno.test(`${name}: renders with only the basic values`, async () => {
    const out = await html(name, { subject: "Subject", title: "Title", message: "Message", year: 2026 });
    assertStringIncludes(out, "&copy; 2026 MobPilot");
  });

  Deno.test(`${name}: attaches every image it shows, and only those`, async () => {
    const { html: out, attachments } = await renderEmail(name, { ...INVITE, buttonText: "Open", buttonLink: "https://x.test", note: "Note", code: "123456", minutes: 10 });
    const shown = [...new Set([...out.matchAll(/cid:([a-z0-9-]+@mobpilot)/g)].map((m) => m[1]))].sort();
    assertEquals(attachments.map((a) => a.cid).sort(), shown);
    for (const cid of ["logo@mobpilot", "waves@mobpilot"]) assert(shown.includes(cid), cid);
    for (const a of attachments) {
      assertEquals(a.contentDisposition, "inline");
      assertEquals(a.contentType, "image/png");
      assertEquals([...a.content.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    }
  });
}

Deno.test("no template or partial sends an HTML comment to the recipient", async () => {
  for (const [name, source] of [...Object.entries(TEMPLATES), ...Object.entries(PARTIALS)]) {
    assertFalse(source.includes("<!--"), name);
  }
});

Deno.test("password-changed reads as designed", async () => {
  const out = await html("password-changed", { first_name: "Piyush", year: 2026 });
  assertStringIncludes(out, "cid:shield@mobpilot");
  assertStringIncludes(out, `Your password was ${UNDERLINE}changed</span>`);
  assertStringIncludes(out, "Hi Piyush,");
  assertStringIncludes(out, "Other devices signed in to your account were signed out.");
  assertStringIncludes(out, "If you didn't change it, reset your password from the MobPilot sign-in screen at once and tell your admin.");
});

Deno.test("index shows the greeting, the button and the note, and leaves out what is missing", async () => {
  const full = await html("index", {
    title: "Reset your password",
    first_name: "Asha",
    message: "Use the button.",
    buttonText: "Set a new password",
    buttonLink: "https://x.test/reset#token=abc",
    note: "The link works once.",
    illustration: "key",
    year: 2026,
  });
  assertStringIncludes(full, "Hi Asha,");
  // Handlebars writes "=" as "&#x3D;" in values; mail programs read it back as "=".
  assertStringIncludes(full, 'href="https://x.test/reset#token&#x3D;abc"');
  assertStringIncludes(full, "The link works once.");
  assertStringIncludes(full, "cid:key@mobpilot");

  const bare = await html("index", { title: "A notice", message: "Open MobPilot.", year: 2026 });
  assertFalse(bare.includes("Hi ,"));
  assertFalse(bare.includes("href="));
  assertFalse(bare.includes("#f4efff"), "no empty note box");
});

Deno.test("an unknown illustration falls back to an image that exists", async () => {
  const out = await html("index", { title: "T", message: "M", illustration: "../../etc/passwd", year: 2026 });
  assertStringIncludes(out, "cid:mail@mobpilot");
  assertFalse(out.includes("passwd"));
});

Deno.test("the title is escaped, and only its last word is underlined", async () => {
  const out = await html("index", { title: "You're on <i>Checkout</i> app", message: "M", year: 2026 });
  assertStringIncludes(out, `You&#x27;re on &lt;i&gt;Checkout&lt;/i&gt; ${UNDERLINE}app</span>`);
  assertFalse(out.includes("<i>Checkout</i>"));
});

Deno.test("the invite shows the sign-in email, the password, its end date and the download link", async () => {
  const out = await html("user-invite", INVITE);
  assertStringIncludes(out, "riya.tester@example.test");
  assertStringIncludes(out, "Ab&lt;3&amp;x&quot;Yz9kQ2m");
  assertStringIncludes(out, "This password works until 23 December 2026.");
  assertStringIncludes(out, 'href="https://mobpilot-website.vercel.app/download"');
  assertStringIncludes(out, "cid:welcome@mobpilot");
});

Deno.test("the invite escapes every value and never shows a server address", async () => {
  const out = await html("user-invite", { ...INVITE, server_url: "http://10.0.0.9:8790" });
  assertFalse(out.includes("<b>Riya</b>"));
  assertStringIncludes(out, "Hi &lt;b&gt;Riya&lt;/b&gt;,");
  assertFalse(out.includes(INVITE.temp_password));
  assertFalse(out.includes("Server address"));
  assertFalse(out.includes("10.0.0.9"));
});

Deno.test("the invite still reads without a download link", async () => {
  const out = await html("user-invite", { ...INVITE, download_url: "" });
  assertStringIncludes(out, "riya.tester@example.test");
  assertFalse(out.includes('href=""'));
  assertStringIncludes(out, "Your admin sends you the MobPilot installer for Windows or Ubuntu.");
});

Deno.test("the sign-in code shows the code, its minutes and where it was asked from, escaped", async () => {
  const out = await html("sign-in-code", {
    title: "Your sign-in code",
    first_name: "Asha",
    message: "Use this code.",
    code: "042917",
    minutes: 10,
    requested_at: "17 Dec 2026, 14:05 UTC",
    requested_from: "<script>203.0.113.9",
    year: 2026,
  });
  assertStringIncludes(out, ">042917</td>");
  assertStringIncludes(out, "The code works once and expires in 10 minutes.");
  assertStringIncludes(out, "from &lt;script&gt;203.0.113.9.");
  assertStringIncludes(out, "cid:shield@mobpilot");
});

Deno.test("redirectMail leaves mail untouched when no redirect is set", async () => {
  assertEquals(redirectMail({ to: "asha@example.test", cc: "lead@example.test", subject: "Verify your email" }, ""), {
    to: "asha@example.test",
    cc: "lead@example.test",
    subject: "Verify your email",
    headers: {},
  });
});

Deno.test("redirectMail sends to the test inbox, keeps the real recipient visible and drops CC", async () => {
  const out = redirectMail({ to: "asha@example.test", cc: "lead@example.test", subject: "Reset your MobPilot password" }, "qa-inbox@example.test");
  assertEquals(out.to, "qa-inbox@example.test");
  assertEquals(out.cc, undefined);
  assertEquals(out.subject, "[To: asha@example.test] Reset your MobPilot password");
  assertEquals(out.headers, { "X-Original-To": "asha@example.test", "X-Original-Cc": "lead@example.test" });
});

Deno.test("a line break never starts a new mail header", async () => {
  const out = redirectMail({ to: "a@example.test\r\nBcc: evil@example.test", subject: "Hi\nBcc: evil@example.test" }, "qa-inbox@example.test");
  for (const value of [out.subject, ...Object.values(out.headers)]) assertFalse(/[\r\n]/.test(value), value);
  assertFalse(/[\r\n]/.test(redirectMail({ to: "a@example.test", subject: "Hi\r\nBcc: x@example.test" }, "").subject));
  assertEquals(oneLine("a\r\n\nb"), "a b");
});

Deno.test("maskEmail keeps the first letter and the domain only", async () => {
  assertEquals(maskEmail("riya.tester@example.test"), "r***@example.test");
  assertEquals(maskEmail("not-an-email"), null);
  assertEquals(maskEmail(""), null);
  assertEquals(maskEmail(undefined), null);
});
