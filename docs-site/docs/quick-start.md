---
sidebar_position: 3
---

# Quick Start

From zero to a first QA run in **10 minutes**. Assumes MobPilot is already
installed (see [Installation](installation)).

---

## 1. Connect your device

Plug an Android phone in via USB.

1. Enable **Developer options** on the phone (tap *Build number* 7× in
   Settings → About).
2. Enable **USB debugging** in Developer options.
3. Run `adb devices` from a terminal — your device should be listed as
   `device`. If it shows `unauthorized`, tap **Allow** on the phone when the
   USB debugging confirmation pops up.

---

## 2. Create a project

1. Launch MobPilot. The **Projects** screen appears.
2. Click **+ New Project**.
3. Fill in:
   - **Project name** — anything (e.g. *Capture Ski*)
   - **Module** — optional, used in bug titles (e.g. *Onboarding*)
   - **Platform** — Mob / Web
   - **Environment** — Dev / UAT / Prod
   - **Description** — what this project tests
4. Click **Create & Open**.

You land in the **Studio**: a 3-column layout with Figma flow grid on the left,
a live phone bezel in the center, and the Agent panel on the right.

---

## 3. Pick the app to test

1. In the bottom **cockpit bar**, click the **Select package** dropdown.
2. It auto-populates with every app installed on your device.
3. Pick the package under test.

---

## 4. (Optional) Wire up Figma

If you want visual-diff comparison against design:

1. Get a Figma personal access token (see [Configuration](configuration#figma-token)).
2. Save it once in `~/.config/MobPilot/mobpilot.json`:
   ```json
   { "figmaToken": "figd_..." }
   ```
   Then restart MobPilot.
3. Toggle the **Figma** button in the center column header.
4. Paste your Figma **file key** (the long ID in a Figma URL).
5. Pick a **Flow** from the dropdown (uses Figma sections — e.g.
   *Onboarding Screens*). The center column shows every frame in that flow.

---

## 5. Run the agent

1. Click **Run** (bottom-right).
2. If Figma is on, a confirmation modal shows the flow's frames — verify it's
   the right one, click **Right flow — start QA**.
3. The agent runs in 4 phases:
   - **Phase 0** — short test plan
   - **Phase 1** — clicks through every screen, screenshots each
   - **Phase 2** — visual-diff vs Figma (if on)
   - **Phase 3** — ClickUp-formatted bug report

You'll see screenshots stream into the **Agent** tab. Switch to:

- **Test Cases** tab — auto-parsed `TC_MODULE_NNN` cases, grouped by Module → Flow
- **Bugs** tab — ClickUp-style bug board with priority pills, expand to see
  Steps / Expected / Actual / Screenshot

---

## 6. Reply to the agent (mid-run)

If the agent pauses or gets stuck, the **reply input** at the bottom of the
Agent panel is live. Type a nudge ("tap Skip then Continue") and hit Enter.
Or use the quick-action chips: *Continue clicking*, *Tap Next*, *Try back button*,
*Screenshot now*.

---

## 7. Add bugs manually

Found a bug the agent missed?

1. Switch to the **Bugs** tab.
2. Click **+ New bug**.
3. Fill in the ClickUp template: title, steps, expected/actual, priority,
   attachment path.
4. **Save** — appears in the table with a green *manual* badge.

Click **Copy all** to grab every bug as ClickUp-paste text.

---

## 8. Switch between flows

A project can hold many sessions — one per flow:

1. Click the session picker in the top-right (`History` icon).
2. **+ New session** clears the current view, ready for a new flow.
3. Pick any past session to replay its transcript + bugs + test cases.
4. Hover → ✏️ to rename a session. ✗ to delete.

Sessions persist across restarts. Auto-named from the agent's first text
response unless you rename them.

---

## Where to next

- [Configuration](configuration) — Figma token, custom prompts, per-project setup
- [Troubleshooting](troubleshooting) — fixes for common errors
