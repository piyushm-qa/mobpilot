import { createVerifiedAccount, expect, label, signInThroughUi, test } from "./fixtures";

test.describe("security", () => {
  test("responses carry the security headers; pages with a token in the URL send no referrer", async ({ request }) => {
    const home = await request.get("/");
    const headers = home.headers();
    expect(headers["content-security-policy"]).toContain("connect-src 'self'");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-powered-by"]).toBeUndefined();
    for (const path of ["/verify-email", "/reset-password"]) {
      expect((await request.get(path)).headers()["referrer-policy"]).toBe("no-referrer");
    }
  });

  test("an off-site ?next= is ignored after sign-in (no open redirect)", async ({ page, request }) => {
    const account = await createVerifiedAccount(request);
    await signInThroughUi(page, account, "//evil.example/steal");
    await expect(page).toHaveURL("/account");
  });

  test("links in emails already sent (.html addresses) still work and keep their token", async ({ page }) => {
    await page.goto("/reset-password.html#token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    await expect(page).toHaveURL(/\/reset-password$/);
    // The token was carried over the redirect and read: the form can be sent, and the API refuses the fake one.
    await page.getByLabel(label("New password")).fill("Harbor-Quill-8823");
    await page.getByLabel("Confirm new password").fill("Harbor-Quill-8823");
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(page.getByRole("heading", { name: "This link didn't work" })).toBeVisible();
  });

  test("one user cannot read another user's organization through this site", async ({ page, browser, request }) => {
    const owner = await createVerifiedAccount(request);
    await signInThroughUi(page, owner);
    await page.getByLabel("New organization name").fill("Owner's Lab");
    await page.getByRole("button", { name: "Create organization" }).click();
    await expect(page.getByText(/is ready/)).toBeVisible({ timeout: 60_000 });
    const uuid = await page.evaluate(async () => {
      const entries = performance.getEntriesByType("resource").map((e) => e.name);
      return entries.map((name) => name.match(/\/api\/organizations\/([0-9a-f-]{36})/)?.[1]).find(Boolean) ?? null;
    });
    expect(uuid).not.toBeNull();

    const strangerContext = await browser.newContext();
    const stranger = await strangerContext.newPage();
    await signInThroughUi(stranger, await createVerifiedAccount(request));
    await expect(stranger).toHaveURL("/account");
    await expect(stranger.getByText("Owner's Lab")).toHaveCount(0);
    const answer = await stranger.evaluate(async (id) => (await fetch(`/api/organizations/${id}`)).status, uuid);
    expect(answer).toBe(404);
    await strangerContext.close();
  });
});
