---
sidebar_position: 5
---

# Test Cases

The **Test Cases** tab is a ClickUp-style board of test cases the agent
generated during Phase 0 of a run, organized by Module → Flow → Test Case.

## How they're created

Every QA run starts with Phase 0 where the agent produces a numbered list of
test cases in plain English. MobPilot parses them out of the transcript
on the fly and groups them into the table.

## Format the agent writes

```
TC_LOGIN_001 — Login with valid credentials
Module: Login
Flow: Happy Path
Pre-conditions: User has a registered account
Steps:
1. Open the app
2. Tap Email field, enter qa@example.com
3. Tap Password field, enter Pass@123
4. Tap Login
Expected: Dashboard screen appears with the user's name in the header
Priority: P0
```

The parser is **lenient** — also accepts:

- `TC-FP-001 — Title` (dash separator)
- Missing `Module:` tag → derived from the TC id (e.g. `TC_LOGIN_001` → `LOGIN`)
- Missing `Flow:` → defaults to `General`
- `Test Steps:` / `Steps to Reproduce:` / `Steps:` all treated as equivalent

## Layout

```
┌─ Bugs · {ProjectName} ────────────────────────────────────────────┐
│  ListChecks  Test cases · 24 TCs · 18 passed · 4 failed · 2 other │
│                                                                    │
│  [All 24] [Passed 18] [Failed 4] [Pending 2] [Blocked 0]  Search: │
├────────────────────────────────────────────────────────────────────┤
│  ▼ 📁 Login           24 TCs                                       │
│      ▼ Happy Path                                                  │
│        ›  TC_LOGIN_001  Login with valid credentials   P0  Passed │
│        ›  TC_LOGIN_002  Login persists across restart  P1  Passed │
│      ▶ Validation                                                  │
│      ▶ Network errors                                              │
│  ▶ 📁 Password reset                                               │
└────────────────────────────────────────────────────────────────────┘
```

- **Module folders** collapse/expand (click the row).
- **Flows** inside each module are also collapsible.
- Each TC row shows: id, title, priority, status pill.

## Status pills

| Status | Meaning |
|---|---|
| **Pending** | Not yet run |
| **Passed** | Agent verified the expected outcome |
| **Failed** | Did not match expectation |
| **Blocked** | A precondition couldn't be met (e.g. dependency missing) |
| **Skipped** | Intentionally skipped this run |

The agent sets the status by writing `Status: passed|failed|blocked|skipped`
in each test case block. If absent, status defaults to **Pending**.

## Expanding a TC

Click any TC row to expand. Shows:

- **Pre-conditions** — plain English
- **Steps** — numbered list, user-facing actions
- **Expected result** — emerald, what should happen

## Filtering

| Filter | Effect |
|---|---|
| Tab bar (All / Passed / Failed / Pending / Blocked / Skipped) | Filters by status, count next to each label |
| Search box | Matches TC id, title, module, flow |

Both apply at once.

## Copy out to ClickUp

**Copy all** button in the header dumps every visible (filtered) TC as plain
text in the canonical format. Paste straight into ClickUp's Task description
or Bulk Import.

## Empty state

If the agent didn't generate any TCs (e.g. failed early in Phase 0), the tab
shows *"No test cases yet. Run the agent and it will populate this view."*
