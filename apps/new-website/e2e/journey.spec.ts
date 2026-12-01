import { API_URL, expect, label, linkFromEmail, newAccount, test } from "./fixtures";

/**
 * The main journey through the UI: sign up, verify from the email, sign in, create an organization
 * and watch its workspace being set up, then sign out. The browser only ever talks to this site.
 */
test("sign up → verify → sign in → create an organization → ready → sign out", async ({ page, request, requests }) => {
  const account = newAccount("Priya");

  await test.step("sign up", async () => {
    await page.goto("/signup");
    await expect(page.getByRole("heading", { level: 1, name: "Start your free trial" })).toBeVisible();
    await page.getByLabel("First name").fill(account.firstName);
    await page.getByLabel(/Last name/).fill("Tester");
    await page.getByLabel("Work email").fill(account.email);
    await page.getByLabel(label("Password")).fill(account.password);
    await page.getByLabel("Confirm password").fill(account.password);
    await expect(page.getByText("Passwords match")).toBeVisible();
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "You're almost done" })).toBeFocused();
    await expect(page.getByText(account.email)).toBeVisible();
    await page.getByRole("button", { name: "Stay on this page" }).click();
    await expect(page.getByText("You can go to the sign-in page whenever you are ready.")).toBeVisible();
  });

  await test.step("verify from the email (opening the link alone verifies nothing)", async () => {
    const link = await linkFromEmail(request, account.email, /verify/i, "/verify-email");
    expect(new URL(link).origin).toBe("http://localhost:3000");
    await page.goto(link.replace("http://localhost:3000", ""));
    const verify = page.getByRole("button", { name: "Verify my email" });
    await expect(verify).toBeEnabled();
    // The one-time token has left the address bar before anything is sent.
    await expect.poll(() => new URL(page.url()).hash).toBe("");
    await verify.click();
    await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();
    await page.getByRole("link", { name: "Sign in" }).click();
    await expect(page.getByText("Your email is verified. Sign in to continue.")).toBeVisible();
  });

  await test.step("a wrong password is refused with the API's message", async () => {
    await page.getByLabel(label("Email")).fill(account.email);
    await page.getByLabel(label("Password")).fill("not-the-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "incorrect" })).toBeVisible();
    await expect(page).toHaveURL(/\/signin/);
  });

  await test.step("sign in", async () => {
    await page.getByLabel(label("Password")).fill(account.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL("/account");
    await expect(page.getByRole("heading", { level: 1, name: `Hi ${account.firstName}` })).toBeVisible();
    await expect(page.getByText(`${account.firstName} Tester`).first()).toBeVisible();
  });

  await test.step("create an organization and wait for its workspace", async () => {
    await page.getByLabel("New organization name").fill("Acme QA Lab");
    await page.getByRole("button", { name: "Create organization" }).click();
    await expect(page.getByText("Setting up Acme QA Lab")).toBeVisible();
    await expect(page.getByText("Acme QA Lab is ready. Your 14-day trial has started.")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Trial · 14 days left/)).toBeVisible();
    // The form is ready for the next organization (a new form, with a new idempotency key).
    await expect(page.getByLabel("New organization name")).toHaveValue("");
  });

  await test.step("sign out", async () => {
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL("/signin?signed_out=signed_out");
    await expect(page.getByText("You are signed out.")).toBeVisible();
    await page.goto("/account");
    await expect(page).toHaveURL(/\/signin\?next=%2Faccount/);
  });

  const apiOrigin = new URL(API_URL).origin;
  expect(requests.filter((url) => url.startsWith(apiOrigin) || /:878[78]\//.test(url))).toEqual([]);
});

test("the sign-up form reports every problem at once and keeps what was typed", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Work email").fill("not-an-email");
  await page.getByLabel(label("Password")).fill("short");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Enter your first name")).toBeVisible();
  await expect(page.getByText("Enter a valid email address")).toBeVisible();
  await expect(page.getByText("Use at least 8 characters")).toBeVisible();
  await expect(page.getByText("Accept the terms to continue")).toBeVisible();
  await expect(page.getByLabel("First name")).toBeFocused();
  await expect(page.getByLabel("Work email")).toHaveValue("not-an-email");
});
