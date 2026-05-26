---
sidebar_position: 6
---

# Bugs

The **Bugs** tab is a ClickUp-style bug board with everything you need to
triage, copy out, or manually add defects.

## Two sources of bugs

1. **Auto-parsed from agent transcript** — Phase 3 output is parsed line by
   line for `Title:` / `Steps to Reproduce:` / `Expected Result:` /
   `Actual Result:` / `Priority:` / `Attachment:`. Each match becomes a row.
2. **Manually added** — click **+ New bug** to file one yourself. Marked
   with a green `manual` badge in the table.

Both kinds mix in one sorted-by-priority table.

## ClickUp bug format

The agent (and the New Bug form) produces bugs in this exact shape:

```
Title: Property Management - Dev/Mob - Duplicate user validation triggers at incorrect stage
Steps to Reproduce:
1. Login to the application
2. Navigate to Property Management
3. Select an Organization that already has an Organization Master assigned
4. Add the same user as Property Master
5. Click on Save Property
Expected Result:
The system should validate and display an error only when the user clicks
"Save Property", preventing duplicate Organization Master + Property Master
assignment.
Actual Result:
The validation triggers during the "Add Property Master" action itself
instead of during the final Save Property action.
Priority: P1
Attachment: /tmp/captures/property_master_duplicate.png
```

This is exactly how senior QA writes in ClickUp — plain English, user
perspective, no automation jargon. The agent is explicitly forbidden from
writing things like `execute_dsl with action:tap` or `mcp__mobpilot__*`.

## Layout

```
┌─ Bugs · {ProjectName} ────────────────────────────────────────────────┐
│  🐛  Bugs · 12 total · 8 from agent · 4 added manually · Module: Onb.│
│                                            [+ New bug] [Copy all] [✗]│
│  [All 12] [P0 2] [P1 5] [P2 3] [P3 1] [P4 1]              Search: …  │
├──────────────────────────────────────────────────────────────────────┤
│  ›  Property Management ... triggers at incorrect stage   P1 High  5│
│  ›  Login button shows spinner forever on slow network    P0 Urgent│
│       ↑                                                   ↑          │
│       click row to expand                              priority pill  │
│                                                                       │
│  ▼  OTP screen does not show resend timer            manual  P2  3   │
│      Steps to reproduce       Expected result        Actual result    │
│      1. Enter valid email     A 60-second countdown  No countdown     │
│      2. Tap Continue          + Resend disabled      shows. Resend    │
│      3. Land on OTP screen    until 0.                always enabled. │
│                                                                       │
│      Attachment: [────── screenshot preview ──────]                   │
└──────────────────────────────────────────────────────────────────────┘
```

## Priority pills

Color-coded throughout the UI:

| Pill | Meaning | Threshold |
|---|---|---|
| **P0 Urgent** (red)    | Crash, data loss, blocker | Fix this hour |
| **P1 High** (orange)   | Major flow broken         | Fix this sprint |
| **P2 Normal** (amber)  | Minor functional defect   | Backlog top |
| **P3 Low** (sky)       | UX / polish               | Backlog |
| **P4 Trivial** (zinc)  | Typo / nice-to-have       | When idle |

Defaults to **P2** for manually-added bugs.

## Filtering

- **Priority tabs** — All / P0 / P1 / P2 / P3 / P4, with counts
- **Search box** — matches title, expected, actual

## Manual bug entry (`+ New bug`)

Opens a form with the ClickUp template pre-shaped:

- **Title** — placeholder shows the exact `Module - Env/Platform - Title` format
- **Steps to Reproduce** — one per line; numbering is optional
- **Expected Result** — green focus ring
- **Actual Result** — red focus ring
- **Priority** — segmented P0–P4 selector
- **Attachment** — path to a screenshot/video; click in the bug row to
  preview the image inline

Hit **Add bug** to save. Manual bugs persist to `localStorage` per project
(`mobpilot.bugs.{projectId}`) so they survive reload.

To delete a manual bug, expand it and click the trash icon (only shown on
manual rows, not agent-parsed ones).

## Attachment preview

Click an expanded bug → if it has an Attachment:

1. If the path is an `http://` URL or `data:` URI → loaded directly.
2. If it's a local file path with image extension → loaded via MobPilot's
   `GET /api/v1/files?path=...` route.
3. **Fallback:** if the path 404s or has no extension, MobPilot uses the
   **last captured screenshot from the run transcript** as the preview.
   A small amber note says *"last captured screenshot · agent path: &lt;path&gt;"*
   so you know it's a fallback.

Click any preview → fullscreen lightbox.

## Copy out

**Copy all** button dumps every visible (filtered) bug as plain text in the
canonical format. Paste into ClickUp's task description, Bulk Import, or
straight into a Slack DM.

## Manual + auto bugs together

Manual bugs always appear at the top of the table (they're prepended to the
list). Sorted by priority within each group.
