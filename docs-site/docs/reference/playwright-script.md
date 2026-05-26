---
sidebar_position: 3
---

# Playwright Script Reference

Web projects in MobPilot drive a real browser via **Playwright** (Chromium by
default, headed). Claude writes a free-form Playwright JS snippet that runs
against a live page. No `import` statements needed — `page` and `log` are
already in scope.

## Skeleton

```js
// Claude has `page` (Playwright Page) and `log(...)` ready to use.
await page.goto('https://example.com', { waitUntil: 'domcontentloaded' });

await page.getByText('Get Started').click();
log('first screen ok');

await page.getByPlaceholder('Email').fill('qa@example.com');
await page.getByRole('button', { name: 'Submit' }).click();

await page.waitForLoadState('networkidle');
if (await page.getByText('Dashboard').isVisible()) {
  log('dashboard loaded');
} else {
  throw new Error('Dashboard did not appear within time');
}
```

The script is a top-level async body — you can `await` directly.

## Locator patterns Claude uses

| Pattern | What it matches |
|---|---|
| `page.getByText('Login')` | Element with visible text "Login" |
| `page.getByRole('button', { name: 'Login' })` | Accessible role + name |
| `page.getByLabel('Email')` | Form control with label "Email" |
| `page.getByPlaceholder('Email')` | Input with that placeholder |
| `page.getByTestId('login-btn')` | `data-testid="login-btn"` |
| `page.locator('css selector')` | CSS fallback |

## Actions

```js
await page.click('button.primary');
await page.fill('#email', 'qa@example.com');
await page.press('#search', 'Enter');
await page.selectOption('select#country', 'IN');
await page.check('#tos');
await page.hover('text=Menu');
await page.dragAndDrop('#src', '#dst');
```

## Assertions / waits

```js
await page.waitForURL(/.*\/dashboard/);
await page.waitForLoadState('networkidle');
await page.waitForSelector('text=Welcome');

const visible = await page.getByText('Error').isVisible();
const text = await page.getByTestId('greeting').textContent();

if (!visible) throw new Error('expected error toast was missing');
```

The runner treats **any thrown error** as a failed step — that becomes a bug
in Phase 3.

## What MobPilot does extra

- **Headed by default.** You see the browser pop up and click. Useful for
  watching, screen-recording, screenshotting.
- **Mobile-sized viewport** (390 × 844, iPhone-14) so PWAs render in their
  responsive layout.
- **Live edit.** Pause an agent run, edit the JS in the Script tab, click
  **Run** in the tab — only your edited version executes.
- **One browser per project.** The Chromium instance is reused across runs
  in the same project (faster), and killed when you leave the studio.

## Logging vs throwing

- `log('any string')` — appends to the run output (visible in the Script tab
  below the editor). Use for "this happened" notes.
- `throw new Error('msg')` — fails the run. Use when an assertion fails.

## Available Playwright API

Anything that hangs off the `Page` object — see [playwright.dev/docs/api/class-page](https://playwright.dev/docs/api/class-page).
The script can also use `await`, `if`, `for`, normal JavaScript. No top-level
imports though.

## Why JS, not YAML

We considered Maestro Web (YAML for both mobile + web) but it's still beta and
flakier than Playwright for real e-commerce / login flows. Playwright JS is
verbose but very reliable. You can switch back to YAML in the future without
breaking Mob projects.
