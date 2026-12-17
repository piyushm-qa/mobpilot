# MobPilot | Product walkthrough and rebuild guide

MobPilot is a desktop QA studio that helps a team answer **“Does this mobile app or website behave the way we promised?”** It tests Android apps on phones and emulators, iOS apps on an iPhone connected to the computer, and websites in Chromium. A tester supplies the product, its requirements and a goal. An AI assistant reads the brief, asks about gaps, operates the product and saves work the team can inspect and repeat. The team gets test cases, runnable scripts, results and bug reports with evidence. A separate **Product insights** review answers a different question: **“Where do users struggle, and what should we improve?”**

This guide describes the MobPilot 2.0.0 desktop source in the 8 December 2026 working tree. Start with the walkthrough to explain the product to a colleague. Use the architecture, skill inventory and build instructions to implement or run it. All paths below are relative to the repository root unless marked as runtime data.

## Follow one test from requirement to evidence

Imagine a team preparing to release a shopping app. Its requirements say that an empty cart must show a message and let the customer return to shopping. Here is how that requirement moves through MobPilot. The example describes an expected workflow, not a result from an actual run.

| Stage | What the team does | What MobPilot produces |
|---|---|---|
| 1. Set up | Open the setup guide. Connect an Android phone or emulator, connect an iPhone (see [Test on an iPhone](#test-on-an-iphone)), or install Chromium for web. Sign in to Claude Code for agent sessions, and to Codex if you run agents on it. | A readiness check that identifies missing tools or a device awaiting authorization. |
| 2. Create the project | Choose the platform and environment, enter the website URL or the app's Android package, iOS bundle ID or both, attach the requirements and describe the goal. A mobile project can also have related web URLs, such as an admin panel. | A project that keeps the target, documents, instructions and later evidence together. |
| 3. Agree on coverage | Start a kickoff in Studio. The assistant reads the requirements and asks what should happen after the customer removes the last item. The tester answers, then ticks the test-case titles worth writing. | A session history and an approved list of test cases covering features such as Cart, Checkout and Orders. |
| 4. Explore and record | Watch the device or browser in Studio. The assistant inspects controls, removes the last item and checks the screen. The tester can reply or redirect the session. | A case such as `TC_CART_001`, with starting conditions, steps, expected outcome and an actual result once exercised. |
| 5. Make the check repeatable | Select stable cases for automation. The assistant writes editable scripts and runs them against the chosen target. | A versioned script and a run with individual results, output and available evidence. The team can run it again on the next build. |
| 6. Review a failure | If the Continue shopping button is missing, compare the screen with the requirement. If the script failed to find a button that still works, inspect its locator instead. | A product defect can become a bug with steps, expected and actual behavior and a screenshot. A broken script can enter a repair session, with an approval and rerun. |
| 7. Hand over | Review cases, evidence and run history. Export the cases or script project, generate a bug report, or file reviewed bugs to a configured tracker. | QA can repeat the check, a developer can reproduce the issue, and a release owner can see what passed, failed or remains blocked. |

**A shorter path for early planning.** If the team has only a specification, it can generate cases from the document before a device or test site is available. Those cases describe intended coverage. Execution results come later. When the specification changes, regeneration keeps a copy of the old cases, writes a new set from the titles the tester approves, and lets the tester keep it or restore the old one.

**A product manager’s path.** Start a Product insights review with a target, user roles and a focus such as “first-time shoppers finding delivery information.” The assistant walks those journeys, captures screens and saves recommendations, defect candidates and questions for the team. The report records coverage and limitations alongside priority, effort and confidence. The team can review the findings and export the report as Markdown or PDF.

## How the desktop platform fits together

```text
Tester → Electron desktop (React screens)
                    │ HTTP requests ↓        ↑ live events
                    ▼
              Local Fastify API ──────→ Project records and evidence on disk
                    │
                    ├─ Device engine ─┬→ Android Debug Bridge → phone or emulator
                    │                 └→ go-ios and WebDriverAgent → iPhone over USB
                    ├─ Live browser → Playwright → Chromium
                    ├─ Script runners → Appium/WebdriverIO or Playwright Test
                    ├─ Build audit (APK or IPA), reports, issue trackers and webhooks
                    │
                    └─ Agent manager → Claude Code CLI, or Codex (codex app-server)
                                          │ tool call over standard input/output
                                          ▼
                                    MobPilot MCP server
                                          │ authenticated HTTP request
                                          └────────→ same local API
```

Electron’s main process starts the API on the loopback address, normally port 8686, and chooses a free port if needed. The desktop bridge supplies the actual connection details. The renderer requests project data and subscribes to server-sent events (SSE) for live updates. Native operations such as file selection use Electron’s preload bridge. The agent uses the Model Context Protocol (MCP) adapter to reach the same services, so a case saved during a conversation appears in the project’s Test cases view.

**Live exploration and repeatable execution have separate jobs.** Android exploration uses agent-device (Callstack) for input, screenshots, the screen's accessibility tree with a ref on each element, and frame and memory measurements; ADB still handles permissions, logs, device details, show touches and the fast mirror, and it takes over all input when agent-device can't run or Settings → Drivers chooses adb. Android automation runs TypeScript specs through WebdriverIO, Appium and UiAutomator2. iPhone exploration uses go-ios for the phone, its apps and its log, and WebDriverAgent on the phone for input, screenshots and the screen's element tree. Appium scripts don't run on an iPhone from this computer, because Appium's iOS driver needs a Mac; they are exported with iOS settings instead. Web exploration uses agent-browser (Vercel Labs), which launches Playwright's Chromium and performs the agent's navigation, snapshots with refs, actions and Web Vitals; Playwright attaches to the same browser over the Chrome DevTools Protocol for mirror frames, screenshots, the console log, recordings and Product insights pictures. With the Playwright driver, or when agent-browser can't run, Playwright does all of it. Refs are only for live driving; saved scripts use real locators. Saved web specs run through Playwright Test. A mobile project with associated web URLs can expose both sets of exploration tools, or target just the web side for a session. Each saved script uses one framework. The dedicated Twin Studio combined-run design is a roadmap item.

### Components and ownership

| Repository component | Responsibility |
|---|---|
| `apps/desktop` | Electron main process and preload, React renderer, Zustand UI state, Monaco script editor, setup wizard, packaging and bundled test runtime. Screens include Projects, Devices, Studio, Build audit, Test cases, Bugs, Scripts, Runs, Product insights and Settings. |
| `packages/shared` | TypeScript contracts for projects, sessions, events, cases, scripts, runs, bugs, audits and insights, plus common limits and redaction helpers. |
| `packages/store` | Project-scoped JSON files, event journals, document and evidence files, keyed write locks and record IDs. |
| `packages/http-api` | Fastify routes under `/api/v1`, input validation, session and run managers, human questions, SSE, evidence collection and report generation. |
| `packages/ai-orchestrator` | Builds the session brief and guidance workspace, launches or resumes Claude Code or Codex, and turns the output of either into the same application events. |
| `packages/mcp-server` | Registers the tools appropriate to the session and translates calls into HTTP operations scoped to the project, session and target. |
| `packages/core-engine` | Discovers Android devices, emulators and iPhones, parses the Android UI hierarchy and the iOS element tree, ranks locators, sends input and captures device evidence. Its iPhone side runs go-ios, starts WebDriverAgent and reaches it through Apple's USB service on 127.0.0.1 only. |
| `packages/appium-runner` | Starts Appium, sets device capabilities, materializes WebdriverIO scripts, executes them and exports runnable projects. Exports include iOS settings when the project has an iOS bundle ID. |
| `packages/web-runner` | Owns live Chromium sessions, executes Playwright Test scripts and exports web test projects. |
| `packages/build-audit` | Inspects an APK’s packaged manifest, resources, bytecode and native libraries, or an IPA’s Info.plist, provisioning profile, entitlements, privacy manifest, frameworks and executable, for reviewable findings. Build audit gives the tester evidence from the package itself. |
| `packages/integrations` | Turns a reviewed bug into an issue in Jira or ClickUp using configured credentials. |
| `packages/webhooks` | Publishes lifecycle events and delivers them to configured subscribers. |
| `packages/doctor` | Checks local prerequisites and supports setup and troubleshooting, including go-ios, Apple's USB service, a trusted iPhone and WebDriverAgent. |

### What happens when a tester starts a session

1. The UI requests a session with the project, mode, goal and optional target, device, script or failed run. The API saves the session. The opening prompt includes document references and project instructions.
2. The orchestrator prepares a managed agent directory and a session-specific MCP configuration. It starts a signed-in Claude Code CLI process with streaming JSON input and output, or, for an agent set to a Codex model, `codex app-server` with MobPilot's tools and nothing else. Project and session IDs, API connection settings and platform determine what the MCP server can act on.
3. The agent reads the relevant guide sections, obtains project context and uses typed tools to act. For example, `web_snapshot` reads a browser screen, `save_test_cases` persists a batch and `run_script` returns execution results. Tool availability depends on platform and review purpose. A product review gets findings and report tools in place of QA authoring tools.
4. When the agent calls `ask_user` or `request_approval`, the question broker puts the session into a waiting state. The UI displays the question. Answering it resolves the pending call so the agent can continue with the decision.
5. The API journals session events and streams updates to the UI. The project store keeps structured outputs independently of the transcript. Sessions can finish, stop or error. A stored Claude session ID, or Codex thread ID, allows a later message to resume the conversation.

### The twelve session modes

| Mode | Entry goal and outcome |
|---|---|
| `kickoff` | Understand the documents, clarify scope, get the test-case titles approved, then write those cases and proceed through testing as directed. |
| `testcases` | Derive case titles from documents, get them approved, then write them and finish with module totals. This path supports planning before live testing. |
| `explore` | Walk the live target module by module, get the case titles approved, then run them, generate automation and report observed failures. |
| `generate` | Convert existing cases into scripts and run them. |
| `heal` | Diagnose a failed run, propose a repair, obtain approval and verify it by rerunning the script. |
| `regenerate` | Replace the cases of a module, or all of them, with a new set that matches changed requirements. The titles are approved first, and the old set can be restored until the new one is kept. |
| `cleanup` | Find cases that repeat each other, don't belong to the product or can't be run, and suggest which to merge or remove. Nothing is removed before the tester approves it, cases used by an open bug or a script stay, and everything can be restored until the clean-up is kept. |
| `security` | Review defensive controls within the team’s test scope using test accounts and dummy data. Record checks, evidence and unverified candidates. |
| `retest` | Retest bugs the developers marked as fixed, exactly as reported and several times each. A verified fix closes the bug with a screenshot; a failing one stays open or is reopened; an unreachable one is blocked. Started from the Bugs page. |
| `regression` | Re-run what exists in a chosen scope: retest the open bugs, run the automation scripts, then execute the cases Critical first. Each pass keeps its own results and report, and lists what it did not reach as not run. Blocked cases get a second try at the end. Started from Studio, or from **Run blocked again** on the Test cases page for the blocked cases alone. |
| `chat` | Work from a tester’s specific request using the current project context and tools. |
| `insights` | Explore real user journeys and save an improvement backlog, evidence, coverage and a review report. |

## Test portals in parallel

A project with several web URLs (a user portal and an admin panel), or a phone and a web URL, can be tested
by **one agent per surface at the same time**.

1. In Studio, start a session (Kickoff, Explore, Automate, Security or Regression). With two or more surfaces
   the **Test portals in parallel** switch is on; untick a surface to leave it out.
2. For Kickoff, Explore, Automate and Security, a **lead** agent reads the documents (release notes included),
   asks its questions once, gets the plan approved and starts one agent per surface. A regression pass starts
   the agents straight away, each with its own share of the cases.
3. Each portal has its own browser and sign-in, so the admin and the user stay signed in together. A check
   that needs both sides (admin approves, the user sees it) is handed from one agent to the other.
4. Follow every agent in **Settings → Orchestrator**: the tree shows each team run, its lead and agents, their
   helpers and hand-offs, what each is doing and anything that needs you. Open a conversation, stop an agent,
   or resume a team from there. The limits (agents at once, per project) and the default for the switch are
   set there too.

Parallel runs finish sooner and use more tokens: one agent per surface, plus the lead.

## Choose the program and model for each agent

Every agent runs on Claude Code unless you choose otherwise. **Settings → Agent** shows whether Claude Code and
Codex can run agents on this computer, with their versions and where they are, and lists every agent with its
model:

| Group | Agents | Default model |
|---|---|---|
| Research | Kickoff, Explore, Product insights | Opus 5.5 |
| Writing | Generate, regenerate and clean up test cases; fix failing scripts | Opus 5.5 |
| Writing | Generate scripts | Sonnet 5.5 |
| Testing | Regression, Retest bugs, Security | Opus 5.5 |
| Chat and teams | Chat, Team lead, Team agents, Helpers | Opus 5.5 |

1. Pick a Claude or Codex model for an agent, with its price per million tokens. **Use one model for all**
   sets every agent at once; **Reset to defaults** puts them all back. Another model ID (an older model, an
   alias or a gateway's model) can be typed in.
2. The form that starts a session shows that agent's model, and a team run shows the lead's and the agents'.
   Changing it there changes it in Settings too.
3. A conversation keeps the model it started on. Its own menu, at its top, moves only that conversation to
   another model of the same program, from the next message.
4. If an agent is set to Codex and Codex is missing, too old or signed out, the agent does not start and says
   why. MobPilot never swaps a model silently.

**Codex agents, good to know.** They read the text of PDFs, not their pictures, and start no helpers (helpers
are Claude Code's, so they stay on a Claude model). Their cost is MobPilot's estimate at OpenAI's API prices; a
model without a known price shows its tokens and no cost. On a Claude or ChatGPT plan, the plan's limits apply
instead of these prices. Their conversations also appear in the Codex app's history, named by their first
message. Archiving one there is fine: MobPilot brings it back when the conversation carries on. Codex's interface
for apps like MobPilot is marked experimental by OpenAI, so a Codex update can break Codex agents; Claude agents
are not affected.

## Skills and how MobPilot uses them

A **mode** sets the assignment, a **skill section** explains how to do the work, and a **tool** performs an action. For the cart example, `generate` sets the assignment, `playwright-script-author` explains how to write a web check, and `write_script` saves the files. One agent can use several sections during the same session.

| Built-in section | Guidance it supplies |
|---|---|
| `mobpilot-qa-workflow` | Read the brief, clarify gaps, map modules, agree on coverage, explore, automate and report. |
| `iphone-testing` | Work on an iPhone: the app's bundle ID and TestFlight builds, pop-ups answered with `handle_alert`, going back without a Back button, iOS locators, and what can't be done on an iPhone from this computer. |
| `test-case-writer` | Propose the titles first, then write module-specific cases with concrete data and observable expectations. A separate case only when the rule or the expected result differs. How many follows the depth the tester chose: Smoke (the main flows), Standard (by risk) or Full. |
| `appium-script-author` | Organize Android TypeScript specs and page objects, verify locator uniqueness and wait for observable conditions. |
| `playwright-script-author` | Organize browser specs, prefer accessible roles and labels, and use Playwright’s retrying assertions. |
| `bug-reporter` | Capture the failing state, annotate relevant screenshot regions and record impact, reproduction steps, expected and actual behavior. Add video when motion matters. The same problem on several screens is reported once, as a common bug with a list of places. |
| `locator-healer` | Inspect the failed step and current UI, identify what changed, propose a targeted correction and verify the original assertion. |
| `security-tester` | Review relevant authorization, session, data handling and transport controls. Distinguish confirmed observations from items that need investigation. |
| `retest-and-regression` | Retest a fixed bug under its original conditions with a minimum number of attempts, and work through a regression pass in queue order, recording a result for every case. |
| `product-insights` | Review by persona and journey, document observed friction, prioritize improvements and record the method, evidence and limitations. |

**The QA playbook.** The repository’s `.claude/skills/qa-playbook/SKILL.md` consolidates the earlier collection of 51 skills. Its 18 topics cover exploratory testing, Android and mobile, iPhone and iOS, web and browsers, visual and UI checks, accessibility, APIs and integrations, security, payments, email/SMS/OTP, privacy/consent/analytics, performance and resilience, test data/databases/environments, test design and planning, bug reproduction and triage, automation quality, release readiness and reporting, and AI/LLM features. These are testing techniques. A topic such as payments describes how to test a product that takes payments. It does not imply MobPilot ships a payment processor.

**How to reproduce skill loading.** In the repository, the playbook is a Claude Code project skill. In the desktop product, `packages/ai-orchestrator/src/workspace.ts` provisions `workspace/agent/` under Electron user data. It generates `guides/mobpilot-guide.md` from the ten sections and copies the shipped playbook into `guides/qa-playbook.md`. A generated `CLAUDE.md` indexes both by line offset and length. The agent uses `Read` to retrieve the relevant passages. The standalone Skill tool is disabled in this runtime.

**How to maintain the guidance.** Edit the workflow and authoring sections in `packages/ai-orchestrator/src/skills.ts`. Edit general testing methods in the repository playbook. Maintain team-specific rules in `packages/ai-orchestrator/src/learnings.ts` and mirror them in `docs/QA_LEARNINGS.md`. For the product review method, edit `docs/skills/product-experience-improvement.md` and run `node scripts/sync-insights-skill.mjs` to refresh its embedded text. The MCP-specific review instructions live in `product-insights.ts` beside the other orchestration sources. Preserve the upstream MIT notices in `.claude/skills/` when redistributing the playbook.

## Records, evidence and trust boundaries

| Record | What a rebuild needs to preserve |
|---|---|
| Project and document | Target platform, environment, package or URLs, instructions, document metadata and readable files. An insights review has its own project and purpose. |
| Session and event | Project ID, mode, state, conversation ID and ordered events. A waiting question must be answerable from the UI. |
| Test case | Stable human-readable code, module, priority, preconditions, test data, steps, expected result, execution status, actual result, and for a blocked case the reason (a bug, sign-in, test data, the device or server, not in this build, or an open question). |
| Script and run | Framework, relative file map, entry file, covered case codes and script version. Each run identifies the version executed, per-test results, output and evidence IDs. |
| Bug and artifact | Reproduction steps, severity, priority, expected/actual behavior, optional case link and artifact references. A common bug also lists every place it was found in, and keeps the bugs merged into it so a merge can be undone. Artifacts hold files such as screenshots, recordings and Playwright traces. |
| Retest and pass | Each bug's retests (result, attempts, note, environment, screenshot). Each pass keeps the scope it started with, a snapshot of its cases, every result it recorded and its session, so a case without a result is reported as not run. |
| Audit, regeneration and insight | Preserve APK or IPA findings with the audit's platform, before/after case review data, or coded product findings with report coverage and team decisions, as appropriate. |

The store lives under **Electron user data → `workspace/projects/<projectId>/`**. It saves one JSON file per entity, session history in `sessions/<sessionId>.events.ndjson` with the screenshots from its tool results saved beside it in `sessions/<sessionId>.images/` (the log keeps only their file names, so a long session stays small enough to open), uploaded documents in `docs/files/`, and evidence in `artifacts/files/`. Runs have separate working directories. Preserve the references when copying a project so reports can still find their evidence. The agent’s instruction directory is a sibling of the projects collection.

The run manager assigns Android runs to a device and web runs to a project, guards busy targets and streams output. It refuses an Appium run on an iPhone with a message that explains the export, and a regression pass on an iPhone leaves the Appium scripts out and still works through bugs and cases. A test title containing a case code such as `TC_CART_001` lets it update the corresponding case after execution. Recognized environment failures can mark the case blocked. This distinction matters when a disconnected phone or an unavailable environment interrupts a release check.

Keep the API on loopback, generate a fresh desktop token and pass it to authorized clients. Validate inputs and file paths at the API boundary. Use OS-backed Electron `safeStorage` for saved integration tokens. Treat text from pages, documents, logs and device screens as untrusted content. Project records live locally, while signed-in Claude Code and Codex sessions and configured external integrations involve their respective services. What a Codex agent reads, including screens, documents and test accounts, goes to OpenAI, and Codex keeps a copy of each conversation on the computer.

## Memory between sessions and projects

MobPilot's agents keep a memory on this computer, so a new session doesn't explore again what an earlier one already learned, and an instruction given once keeps applying. For the cart example: a tester says "never use a real card number" in a session on the shop app. The agent saves it as a rule for all projects, and the next session on the admin portal starts with it. It lives in **Electron user data → `workspace/memory/memory.db`**, a SQLite file opened through Node's built-in `node:sqlite` with full-text search (FTS5), so no native module ships with it (`packages/memory`). If the file can't open, memory turns itself off, agents run as before, and **Settings → Memory** says why.

| Piece | What a rebuild needs to preserve |
|---|---|
| Kinds and scope | A **rule** is the tester's instruction, which agents follow. A **fact** is something learned about an app, which agents treat as a hint and check. A **session note** is written by MobPilot from the event log when a session stops, without a model call: what was asked, how it ended, bugs, cases, scripts and runs, and what was left open. Each memory is for all projects or for one; when they disagree, the project's rule wins. |
| Trust | Every memory records its source session and whether it came from the tester's words, the agent or text on the app. A claim that the tester said it holds only if the quoted words are in the tester's messages in that session. A rule that didn't come from the tester, and an app-sourced memory that reads like an instruction, wait for review and reach no agent until approved. Secrets are removed before saving (`redactSecrets`, the local API token and the keys saved in Settings), and facts and notes reach agents wrapped as untrusted data. |
| What agents get | A **What MobPilot remembers** section before **My request**, at most 8,000 characters (about 2,000 tokens): the tester's rules for all projects, then for this project, the most useful facts, the last sessions in this project and a list of other topics. Carrying a conversation on sends only what changed since, as **Memory updates** (at most 3,000 characters). The `recall` tool searches memories and this project's past sessions (8 results, about 3,000 characters); `remember` and `forget` save and close memories. Claude Code's own auto memory is turned off for agent sessions (`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`), so the two never disagree. |
| Sessions | Every event MobPilot saves is also indexed for search: the tester's messages, the agent's replies and tool results cut to 1,500 characters, never screenshots. Older sessions are indexed once, a minute after start, one at a time. When Claude's or Codex's own copy of a conversation is gone, carrying it on starts a new conversation from MobPilot's record (a hand-over with the reason `gone`). Claude Code 2.1.335 reports this only in the result's `errors` ("No conversation found with session ID …", `startup_failure_reason: resume_target_not_found`); MobPilot reads both. Studio reopens the session last open in each project. |
| Changes and undo | Every change is logged with who made it. Undo puts back the last change and anything changed with it. A daily tidy, without model calls, merges exact duplicates, archives agent-learned facts unused for 60 days and session notes older than 180 days, deletes forgotten memories after 30 days, and suggests **Use for all projects?** when two projects hold the same rule. Rules never expire. |
| Settings → Memory | The list with filters, search and each memory's details on the left; the graph (sigma and ForceAtlas2, with positions saved) on the right. Edit (an edited memory counts as the tester's own), move between all projects and one, approve, forget, undo, keep first, add a rule, export JSON, and forget a project or everything (asked first, no undo). The figures show the tokens memory adds to each session and how often a search finds something. Turning memory off stops the brief and new saves; the tab still works. |

**Backups and privacy.** Back up `memory.db` with MobPilot closed (while it runs, SQLite keeps recent changes in `memory.db-wal` beside it), or use **Export as JSON**. The file holds text from sessions, so it contains what the agents saw on the apps under test; it is not encrypted. Passwords, one-time codes, card numbers and keys are masked before anything is stored, also when written in a sentence ("the password is …"). Deleting a project forgets its memories and session text and keeps the rules for all projects. **Forget everything** (for one project or all) deletes for good and leaves no readable copy in the file: deleted rows are overwritten (`secure_delete`), the search indexes are rebuilt and the `-wal` file is emptied. Edits and single forgets keep the old text in the memory's history, so they can be undone. The memory routes need the local API token, like every other route, and an agent can only reach memory for its own session's project.

## Sign-in, the admin panel and updates

From version 4.1, MobPilot opens only for people an admin adds. The MobPilot server holds the accounts and publishes new versions: since 4.0.1 it is the Supabase function `api` (`supabase/functions/api`), reached at `https://mobpilot-website.vercel.app/api`, with the admin panel (`apps/admin`) at `/admin` on the same site. [docs/CLOUD_SERVER.md](docs/CLOUD_SERVER.md) is the admin's guide and [docs/INSTALL.md](docs/INSTALL.md) the colleague's.

| Piece | What a rebuild needs to preserve |
|---|---|
| Accounts | The admin adds a person; a mail job makes a temporary password (7 days) and emails it. The plain password is never stored, logged or shown in the panel. The person chooses their own password at first sign-in; until then every other route answers `PASSWORD_CHANGE_REQUIRED`. Turning access off, disabling and deleting end the person's sessions at once; the app notices within a minute, through a light check of its access token (`CloudSession.ping`). |
| Sign-in in the app | The Electron main process signs in (`apps/desktop/src/main/cloud-session.ts`); tokens never reach the window, the local API, agents or logs, and the session file is encrypted with `safeStorage`. The server signs a short Ed25519 permit (`permit.ts`) that lets the app start offline for 7 days and stops a fake server from unlocking it. Only a clear answer from the server locks the app; network errors, 429 and 5xx never do. |
| The gate | While MobPilot is signed out, the local API answers every route except health with 403 `signed_out`, queued agents don't start, and `suspend()` stops agents (saved, so they can carry on), cancels runs and saves recordings. The MCP server turns that 403 into "MobPilot is signed out. Stop here; the work is saved." and the agent guide tells agents to stop on it. |
| Updates | `apps/desktop/src/main/updater/` checks `/api/app/update` at start, after sign-in and hourly, downloads with resume, and installs only a file whose manifest is signed by a release key built into the app (`MOBPILOT_RELEASE_KEYS`), matches its size and SHA-512, and is newer than the running version. Windows runs the NSIS setup silently (`--updated /S --force-run`, per-user or all-users from the install folder); Ubuntu runs the fixed `mobpilot-update.sh` through `pkexec`, or shows the `sudo apt install` command. |
| Releases | `npm run release:key` makes a passphrase-protected key outside the repository, `release:sign` writes `<installer>.sig.json` and refuses a reused or lower version, and the panel's **Publish update** page uploads both. `scripts/pack-deb.mjs` packs the .deb with ustar and GNU long names, because dpkg on Ubuntu 24.04 rejects PAX headers. |

Development runs with the gate off unless `MOBPILOT_SIGN_IN=1`. A packaged build refuses to build without `MOBPILOT_SERVER_URL`, `MOBPILOT_PERMIT_KEYS` and `MOBPILOT_RELEASE_KEYS` (`apps/desktop/scripts/check-sign-in.mjs`).

## Test on an iPhone

MobPilot tests iOS builds on a real iPhone connected to a Windows computer by USB cable. No Mac is needed to explore the app, save cases, file bugs or audit the build. Two tools make it work:

- **go-ios** (version 1.3.2, MIT licence) ships with MobPilot in `runtime/go-ios/`. It lists iPhones, installs apps, reads the phone's system log and starts WebDriverAgent. It reaches the phone through Apple's USB service. On iOS 17 and later it opens its own userspace tunnel to the phone, which needs no admin rights or extra driver.
- **WebDriverAgent** is a test runner app on the iPhone. It carries out taps, swipes, typing and screenshots, and returns the screen's element tree.

**One-time setup.**

1. Install the **Apple Devices** app from the Microsoft Store, or iTunes. Either one provides Apple's USB service. Without it no iPhone appears, and Settings → iPhone says the service isn't running.
2. Connect the iPhone, unlock it, tap **Trust** on “Trust This Computer?” and enter the passcode. The Devices page then lists the phone with its UDID.
3. Ask the developer for a **development** certificate (`.p12`) with its password, and a development provisioning profile (`.mobileprovision`) that includes this iPhone's UDID. MobPilot never needs the distribution certificate.
4. In MobPilot, open **Settings → iPhone**. Choose the iPhone, then the certificate and the profile with the file pickers, enter the password and install WebDriverAgent. Before the install, MobPilot shows the profile's name, team and expiry date, and whether it includes the chosen iPhone.
5. On iOS 16 and later, turn on **Developer Mode** on the iPhone (Settings → Privacy & Security → Developer Mode) and restart it when asked. The setting appears once a developer app such as WebDriverAgent is installed.
6. Install the build to test from the **TestFlight** app on the phone. The agent can also install a development or ad-hoc `.ipa` signed for this iPhone with `install_app`.

**Set up the project.** Add the app's **iOS bundle ID** to the mobile project, next to the Android package when the app has both. The connected device decides which app MobPilot tests, so both platforms share the project's cases, bugs and regression passes. Then select the iPhone in Studio.

| Area | What is different on an iPhone |
|---|---|
| Studio | The mirror has Home and Lock buttons in place of Back and the app switcher. Launch and Close app use the bundle ID. A bar shows an open iOS pop-up with its buttons, so the tester can answer it. Device logs show the iPhone's system log, and the inspector shows iOS element types, names, labels and values. |
| Agent | The `iphone-testing` guide section applies. The agent answers pop-ups with `handle_alert`, goes back with the app's own back control or an edge swipe, and prefers accessibility identifiers for locators. |
| Build audit | Choose the build's `.ipa` with **Audit a build file**. MobPilot can't copy an app off an iPhone. The developer can export the `.ipa` from the Xcode archive they uploaded to TestFlight. |
| Scripts | Appium scripts don't run on an iPhone from this computer, because Appium's iOS driver needs a Mac. The export includes iOS settings, so the scripts can run on a Mac or a device cloud. |
| Not available yet | Screen recording: record on the phone with Control Centre → Screen Recording when motion matters. Changing permissions by command: change them in the iPhone's Settings app. |

**Security.**

- WebDriverAgent has no password, so anyone who can reach its port can control the phone. MobPilot sends each request over its own connection through Apple's USB service, so the port is never opened on this computer. On the phone, MobPilot first starts WebDriverAgent on the phone's own loopback address, so devices on the phone's Wi-Fi can't reach it. Only if USB connections don't arrive that way does it start WebDriverAgent on all of the phone's network interfaces.
- MobPilot accepts the certificate and the profile only through the file picker and never copies them into the workspace. Keep both out of git.
- The certificate password goes only to go-ios, for the install. MobPilot doesn't store, log or show it. go-ios takes it only on its command line, which programs running as you and administrators can read while the install runs, so ask the developer for a password used only for this certificate.
- Use a test Apple ID and test accounts on the phone.

## Run the existing source

From the root of a checkout containing this working tree, use Node.js 22.12 or later and npm with workspace support. The installed Electron dependency declares that Node minimum. The desktop package pins Electron 44.10.2, and the script runtime specifies Playwright Test 1.60.0 and Appium 2.19.0. Use the repository manifests and lockfile when reproducing the build.

```sh
npm ci
npm run build
npm run dev
```

The build creates the MCP bundle the development app looks for and compiles the desktop. The dev command prepares the separate test runtime and starts Electron. For an agent session, install Claude Code, run `claude` once to sign in, then confirm detection in Settings. To run agents on Codex as well, install Codex (the Codex app, the VS Code extension or the npm package), run `codex login` once, and check Settings → Agent. For web, use the setup guide to install Chromium. For Android, configure the Android SDK/platform-tools and JDK 17, then connect a USB-debugging-enabled phone and accept its authorization prompt, or start an emulator. For an iPhone, the dev command also downloads go-ios into `apps/desktop/runtime/go-ios/` and checks it against a pinned hash; then follow [Test on an iPhone](#test-on-an-iphone). Packaged desktop builds use Electron’s bundled Node runtime for the MCP server and script runners.

| Task from the repository root | Command |
|---|---|
| Check TypeScript across the workspace | `npm run typecheck` |
| Run the Vitest suite | `npm test` |
| Run the desktop end-to-end suite | `npm -w mobpilot-desktop run test:e2e` |
| Package Windows x64 installer and portable builds | `npm -w mobpilot-desktop run release:win` |
| Package Linux AppImage and Debian builds | `npm -w mobpilot-desktop run release:linux` |

## Build an equivalent platform from scratch

The following order is a suggested implementation sequence. Each milestone ends in something a second person can verify. A team can build the first four milestones around one small web journey before adding a mobile device or external tracker.

| Milestone | Implement | Check it through the product |
|---|---|---|
| 1. Project and storage | Define the shared record types, project-scoped store and authenticated local API. Add an Electron shell with a Projects screen and a narrow preload bridge. | Create a project, attach a brief, restart the app and reopen both. |
| 2. One working target | Add a live browser driven by agent-browser (with Playwright as the fallback and attached for screenshots), navigation, snapshots with refs, actions and screenshot artifacts. Show the target and evidence in Studio. | Open a test site, follow one link by ref and retrieve the captured screen by artifact ID. |
| 3. One guided session | Add the CLI process manager, guide provisioning, session-scoped MCP adapter, event journal, SSE and question broker. Expose context, browser, question and case-saving tools first. | Start a session, answer a question and see a saved case appear in Test cases. Reopen the session and inspect its history. |
| 4. Repeatable QA | Add a versioned script file map, Playwright Test runner, per-test results, case-code matching and bug evidence. Add script review, rerun and export. | Run the same cart case twice. On a known failing fixture, inspect the failed assertion, case status and screenshot from the UI. |
| 5. Android and iPhone | Add device discovery, agent-device input and inspection with ADB as the fallback, a performance reading (frames, memory, Web Vitals), then Appium, UiAutomator2 and WebdriverIO execution. Support picking a device and working with an associated web panel. For iPhones, add go-ios, WebDriverAgent reached through Apple's USB service, pop-up handling and iOS locators. | Explore an app on a selected device, save a case, execute its Android spec and retrieve the evidence. Repeat the exploration on an iPhone. |
| 6. Complete the workflows | Add case regeneration and diff review, approved script repair, APK and IPA audits, bug reports, tracker filing, webhooks and the distinct insights project type. | Review a proposed case removal, rerun a repaired script, export a bug report and produce an insights report with evidence and coverage gaps. |
| 7. Ship the desktop | Package the MCP bundle, indexed guidance, playbook licenses and platform-specific test runtime. Provide prerequisite detection and actionable setup messages. | Install on a clean supported machine, complete setup and repeat a web or Android journey from project creation to report. |

**Team skills for the rebuild.** A QA practitioner defines coverage, expected behavior and evidence standards. A TypeScript developer connects Electron/React, Fastify, local persistence and streaming. An automation engineer handles agent-device, agent-browser, Playwright, ADB, Appium, WebdriverIO, go-ios and WebDriverAgent. The agent integration requires subprocess management, MCP tool contracts, prompt and guide maintenance, and handling user decisions. Desktop release work includes native dependencies, platform packaging and first-run diagnostics. One person can cover multiple roles.

For exact implementation contracts, start with `packages/shared/src/index.ts` for record shapes, `packages/http-api/src/routes/` for HTTP payloads, `packages/mcp-server/src/tools.ts` for available agent actions, and `packages/ai-orchestrator/src/prompt.ts` for the nine mode briefs. These sources and their adjacent tests are the most direct way to check a rebuild against this snapshot.
