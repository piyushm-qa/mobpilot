import AxeBuilder from "@axe-core/playwright";
import { createVerifiedAccount, expect, signInThroughUi, test } from "./fixtures";

const PUBLIC_PAGES = ["/", "/signup", "/signin", "/verify-email", "/forgot-password", "/reset-password"];
const WIDTHS = [320, 360, 768, 1024, 1280];

/** Zero serious or critical axe violations is the gate (testing.md:129-131). */
async function seriousViolations(page: import("@playwright/test").Page) {
  // The side panel's showcase is a decorative picture of the product (aria-hidden): WCAG exempts its text.
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).exclude("[data-decorative]").analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

test.describe("accessibility", () => {
  for (const path of PUBLIC_PAGES) {
    test(`${path} has no serious or critical violations`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });
  }

  test("/account has no serious or critical violations", async ({ page, request }) => {
    await signInThroughUi(page, await createVerifiedAccount(request));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe("layout", () => {
  for (const width of WIDTHS) {
    test(`no sideways scroll at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const path of PUBLIC_PAGES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
      }
    });
  }

  test("the account page has no sideways scroll on a phone", async ({ page, request }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await signInThroughUi(page, await createVerifiedAccount(request));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
});
