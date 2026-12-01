import { randomBytes } from "node:crypto";
import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";

/**
 * End-to-end fixtures. The suite runs against the real stack: this site (`next start`), the API
 * (apps/new_api with its tenant worker) and Mailpit. Accounts are created per test, so tests never
 * share server state.
 */
export const API_URL = process.env.E2E_API_URL ?? "http://127.0.0.1:8788";
export const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? "http://127.0.0.1:8025";

export type Account = { email: string; password: string; firstName: string };

export const newAccount = (firstName = "Priya"): Account => {
  const id = randomBytes(5).toString("hex");
  return { email: `e2e.${id}@example.test`, password: `Harbor-${randomBytes(4).toString("hex")}-Quill`, firstName };
};

/** Waits for the newest email to `to` whose subject matches, and returns the first link in it to `path`. */
export async function linkFromEmail(request: APIRequestContext, to: string, subject: RegExp, path: string): Promise<string> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const search = await request.get(`${MAILPIT_URL}/api/v1/search`, { params: { query: `to:"${to}"` } });
    const messages = ((await search.json()).messages ?? []) as Array<{ ID: string; Subject: string }>;
    const message = messages.find((m) => subject.test(m.Subject));
    if (message) {
      const body = await (await request.get(`${MAILPIT_URL}/api/v1/message/${message.ID}`)).json();
      const html = String(body.HTML ?? "").replace(/&#x3D;/g, "=").replace(/&amp;/g, "&");
      const link = html.match(new RegExp(`https?://[^"'\\s<]+${path}[^"'\\s<]*`));
      if (link) return link[0];
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No "${subject}" email to ${to} within 20 s`);
}

/** A verified account created through the API (setup only; the sign-up UI has its own test). */
export async function createVerifiedAccount(request: APIRequestContext, account = newAccount()): Promise<Account> {
  const signup = await request.post(`${API_URL}/api/auth/signup`, {
    data: { first_name: account.firstName, last_name: "Tester", email: account.email, password: account.password, accept_terms: true },
  });
  expect(signup.status()).toBe(202);
  const link = await linkFromEmail(request, account.email, /verify/i, "/verify-email");
  const token = new URL(link).hash.replace("#token=", "");
  expect((await request.post(`${API_URL}/api/auth/verify-email`, { data: { token } })).status()).toBe(200);
  return account;
}

/**
 * A field's label, exactly, allowing the required marker after it. getByLabel reads the label's
 * text, marker included ("Password*"), while the accessible name leaves the hidden marker out.
 */
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const label = (text: string) => new RegExp(`^${escapeRegExp(text)}\\*?$`);

export async function signInThroughUi(page: Page, account: Account, next?: string) {
  await page.goto(next ? `/signin?next=${encodeURIComponent(next)}` : "/signin");
  await page.getByLabel(label("Email")).fill(account.email);
  await page.getByLabel(label("Password")).fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

type Fixtures = {
  /** Every request the page made, to prove the browser never calls the API itself. */
  requests: string[];
  /** Fails the test on any console error or uncaught exception, hydration errors included. */
  failOnConsoleErrors: void;
};

export const test = base.extend<Fixtures>({
  requests: async ({ page }, use) => {
    const urls: string[] = [];
    page.on("request", (request) => urls.push(request.url()));
    await use(urls);
  },
  failOnConsoleErrors: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(`console: ${message.text()}`);
      });
      page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
      await use();
      expect(problems, "console errors or page errors").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
