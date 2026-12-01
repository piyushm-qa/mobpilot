import { API_URL, createVerifiedAccount, expect, label, signInThroughUi, test } from "./fixtures";

/**
 * How the session this site holds for the browser behaves over time and across devices.
 */
test.describe("session", () => {
  test("an expired access cookie is refreshed before the page renders, even for parallel requests", async ({ page, context, request }) => {
    const account = await createVerifiedAccount(request);
    await signInThroughUi(page, account);
    await expect(page).toHaveURL("/account");

    // The access cookie leaves the browser a minute before the API's token expires; simulate that.
    await context.clearCookies({ name: "mp_at" });
    const pages = await Promise.all([context.newPage(), context.newPage(), context.newPage()]);
    await Promise.all(pages.map((p) => p.goto("/account")));
    for (const p of pages) await expect(p.getByRole("heading", { level: 1, name: `Hi ${account.firstName}` })).toBeVisible();

    // Every request presented the same old refresh token; the API must not have treated it as theft.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: `Hi ${account.firstName}` })).toBeVisible();
    const cookies = await context.cookies();
    const access = cookies.find((c) => c.name === "mp_at");
    expect(access?.httpOnly).toBe(true);
    expect(access?.sameSite).toBe("Lax");
  });

  test("signing out of all devices elsewhere ends this session: one trip to sign-in, no loop", async ({ page, request }) => {
    const account = await createVerifiedAccount(request);
    await signInThroughUi(page, account);
    await expect(page).toHaveURL("/account");

    // Another device signs in and signs everyone out.
    const other = await (await request.post(`${API_URL}/api/auth/signin`, { data: { email: account.email, password: account.password, client: "desktop" } })).json();
    const out = await request.post(`${API_URL}/api/auth/logout-all`, { headers: { Authorization: `Bearer ${other.data.access_token}` } });
    expect(out.status()).toBe(200);

    // Document requests only: framenavigated also fires for the router's history.replaceState.
    const visited: string[] = [];
    page.on("request", (req) => {
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) visited.push(new URL(req.url()).pathname);
    });
    await page.goto("/account");
    await expect(page).toHaveURL("/signin?reason=ended&next=%2Faccount");
    await expect(page.getByText("Your session has ended. Sign in again.")).toBeVisible();
    expect(visited).toEqual(["/account", "/api/session/end", "/signin"]);
    expect((await page.context().cookies()).filter((c) => c.name.startsWith("mp_") && c.value)).toEqual([]);

    // Signing in again works and returns to the page the person was on.
    await page.getByLabel(label("Email")).fill(account.email);
    await page.getByLabel(label("Password")).fill(account.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL("/account");
  });

  test("signing out in one tab signs out the others", async ({ page, context, request }) => {
    const account = await createVerifiedAccount(request);
    await signInThroughUi(page, account);
    await expect(page).toHaveURL("/account");
    const second = await context.newPage();
    await second.goto("/account");
    await expect(second.getByRole("heading", { level: 1 })).toBeVisible();

    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL("/signin?signed_out=signed_out");
    await expect(second).toHaveURL(/\/signin/);
  });

  test("a signed-in visitor skips the sign-in page; a signed-out one cannot open the account page", async ({ page, request }) => {
    await page.goto("/account");
    await expect(page).toHaveURL("/signin?next=%2Faccount");

    const account = await createVerifiedAccount(request);
    await signInThroughUi(page, account, "/account");
    await expect(page).toHaveURL("/account");
    await page.goto("/signin");
    await expect(page).toHaveURL("/account");
  });
});
