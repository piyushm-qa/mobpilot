---
sidebar_position: 1
---

# Projects

Each app you test gets its own **Project**. Projects are the top-level container —
they hold your sessions, customizations, manually-added bugs, and the package name
you're testing.

## Creating a project

1. Launch MobPilot. The **Projects** screen appears with a `+ New Project` tile
   plus any existing projects.
2. Click `+ New Project`. The dialog asks for:

| Field | Purpose | Required |
|---|---|---|
| **Project name** | Display name, used in bug titles + ClickUp output | Yes |
| **Module** | Area of the app being tested (e.g. *Property Management*) | No |
| **Platform** | `Mob` or `Web` — appears in bug titles | No (default Mob) |
| **Environment** | `Dev` / `UAT` / `Prod` — appears in bug titles | No (default Dev) |
| **Description** | Free-form notes about what this project tests | No |

3. Click **Create & Open** → you land in the Studio scoped to this project.

> **No default package.** Package name isn't asked at creation — you pick it
> in the Studio cockpit each session. This way no project starts with a
> hardcoded default.

## Project card actions

On the Projects screen, each project shows:

- **Platform icon** (Mob/Web) + environment badge (Dev/UAT/Prod)
- **Project name**
- **Package** (set last time you ran in this project)
- **Module** (if set)
- **Updated** timestamp

Hover → red **trash icon** appears top-right. Click to delete (with confirm).

## Project storage

Projects persist in `localStorage` under `mobpilot.projects.v1` as a JSON array.
Switching machines? Export the key from one browser's localStorage and paste
into another:

```js
// In DevTools console of MobPilot:
copy(localStorage.getItem('mobpilot.projects.v1'));
// Paste into the other machine's MobPilot DevTools:
localStorage.setItem('mobpilot.projects.v1', '<paste here>');
```

## Switching projects

Top-left of the Studio: click the **« MobPilot / Project Name** breadcrumb to
return to the Projects screen. All live agent runs are stopped cleanly when
you leave.
