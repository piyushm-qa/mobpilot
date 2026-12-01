# MobPilot | Product walkthrough and rebuild guide

MobPilot is a desktop QA studio that helps a team answer **“Does this Android app or website behave the way we promised?”** A tester supplies the product, its requirements and a goal. An AI assistant reads the brief, asks about gaps, operates the product and saves work the team can inspect and repeat. The team gets test cases, runnable scripts, results and bug reports with evidence. A separate **Product insights** review answers a different question: **“Where do users struggle, and what should we improve?”**

This guide describes the MobPilot 2.0.0 desktop source in the 24 November 2026 working tree. Start with the walkthrough to explain the product to a colleague. Use the architecture, skill inventory and build instructions to implement or run it. All paths below are relative to the repository root unless marked as runtime data.

## Follow one test from requirement to evidence

Imagine a team preparing to release a shopping app. Its requirements say that an empty cart must show a message and let the customer return to shopping. Here is how that requirement moves through MobPilot. The example describes an expected workflow, not a result from an actual run.

| Stage | What the team does | What MobPilot produces |
|---|---|---|
| 1. Set up | Open the setup guide. Connect a phone or emulator for Android, or install Chromium for web. Sign in to Claude Code for agent sessions. | A readiness check that identifies missing tools or a device awaiting authorization. |
| 2. Create the project | Choose the platform and environment, enter the app package or website URL, attach the requirements and describe the goal. An Android project can also have related web URLs, such as an admin panel. | A project that keeps the target, documents, instructions and later evidence together. |
| 3. Agree on coverage | Start a kickoff in Studio. The assistant reads the requirements and asks what should happen after the customer removes the last item. The tester answers and approves the proposed module plan. | A session history and a coverage plan covering features such as Cart, Checkout and Orders. |
| 4. Explore and record | Watch the device or browser in Studio. The assistant inspects controls, removes the last item and checks the screen. The tester can reply or redirect the session. | A case such as `TC_CART_001`, with starting conditions, steps, expected outcome and an actual result once exercised. |
| 5. Make the check repeatable | Select stable cases for automation. The assistant writes editable scripts and runs them against the chosen target. | A versioned script and a run with individual results, output and available evidence. The team can run it again on the next build. |
| 6. Review a failure | If the Continue shopping button is missing, compare the screen with the requirement. If the script failed to find a button that still works, inspect its locator instead. | A product defect can become a bug with steps, expected and actual behavior and a screenshot. A broken script can enter a repair session, with an approval and rerun. |
| 7. Hand over | Review cases, evidence and run history. Export the cases or script project, generate a bug report, or file reviewed bugs to a configured tracker. | QA can repeat the check, a developer can reproduce the issue, and a release owner can see what passed, failed or remains blocked. |

**A shorter path for early planning.** If the team has only a specification, it can generate cases from the document before a device or test site is available. Those cases describe intended coverage. Execution results come later. When the specification changes, regeneration takes a snapshot, updates cases by code and lets the tester review suggested removals.

**A product manager’s path.** Start a Product insights review with a target, user roles and a focus such as “first-time shoppers finding delivery information.” The assistant walks those journeys, captures screens and saves recommendations, defect candidates and questions for the team. The report records coverage and limitations alongside priority, effort and confidence. The team can review the findings and export the report as Markdown or PDF.

## How the desktop platform fits together

```text
Tester → Electron desktop (React screens)
                    │ HTTP requests ↓        ↑ live events
                    ▼
              Local Fastify API ──────→ Project records and evidence on disk
                    │
                    ├─ Device engine → Android Debug Bridge → phone or emulator
                    ├─ Live browser → Playwright → Chromium
                    ├─ Script runners → Appium/WebdriverIO or Playwright Test
                    ├─ Build audit, reports, issue trackers and webhooks
                    │
                    └─ Agent manager → Claude Code CLI
                                          │ tool call over standard input/output
                                          ▼
                                    MobPilot MCP server
                                          │ authenticated HTTP request
                                          └────────→ same local API
```

Electron’s main process starts the API on the loopback address, normally port 8686, and chooses a free port if needed. The desktop bridge supplies the actual connection details. The renderer requests project data and subscribes to server-sent events (SSE) for live updates. Native operations such as file selection use Electron’s preload bridge. The agent uses the Model Context Protocol (MCP) adapter to reach the same services, so a case saved during a conversation appears in the project’s Test cases view.

**Live exploration and repeatable execution have separate jobs.** Android exploration uses ADB for input, screenshots, UI trees, permissions and logs. Android automation runs TypeScript specs through WebdriverIO, Appium and UiAutomator2. Web exploration uses a live Playwright browser that exposes snapshots and actions. Saved web specs run through Playwright Test. An Android project with associated web URLs can expose both sets of exploration tools, or target just the web side for a session. Each saved script uses one framework. The dedicated Twin Studio combined-run design is a roadmap item.

### Components and ownership

| Repository component | Responsibility |
|---|---|
| `apps/desktop` | Electron main process and preload, React renderer, Zustand UI state, Monaco script editor, setup wizard, packaging and bundled test runtime. Screens include Projects, Devices, Studio, Build audit, Test cases, Bugs, Scripts, Runs, Product insights and Settings. |
| `packages/shared` | TypeScript contracts for projects, sessions, events, cases, scripts, runs, bugs, audits and insights, plus common limits and redaction helpers. |
| `packages/store` | Project-scoped JSON files, event journals, document and evidence files, keyed write locks and record IDs. |
| `packages/http-api` | Fastify routes under `/api/v1`, input validation, session and run managers, human questions, SSE, evidence collection and report generation. |
| `packages/ai-orchestrator` | Builds the session brief and guidance workspace, launches or resumes Claude Code, and turns its streamed JSON output into application events. |
| `packages/mcp-server` | Registers the tools appropriate to the session and translates calls into HTTP operations scoped to the project, session and target. |
| `packages/core-engine` | Discovers Android devices and emulators, parses the Android UI hierarchy, ranks locators, sends input and captures device evidence. |
| `packages/appium-runner` | Starts Appium, sets device capabilities, materializes WebdriverIO scripts, executes them and exports runnable projects. |
| `packages/web-runner` | Owns live Chromium sessions, executes Playwright Test scripts and exports web test projects. |
| `packages/build-audit` | Inspects an APK’s packaged manifest, resources, bytecode and native libraries for reviewable findings. Build audit gives the tester evidence from the package itself. |
| `packages/integrations` | Turns a reviewed bug into an issue in Jira or ClickUp using configured credentials. |
| `packages/webhooks` | Publishes lifecycle events and delivers them to configured subscribers. |
| `packages/doctor` | Checks local prerequisites and supports setup and troubleshooting. |

### What happens when a tester starts a session

1. The UI requests a session with the project, mode, goal and optional target, device, script or failed run. The API saves the session. The opening prompt includes document references and project instructions.
2. The orchestrator prepares a managed agent directory and a session-specific MCP configuration. It starts a signed-in Claude Code CLI process with streaming JSON input and output. Project and session IDs, API connection settings and platform determine what the MCP server can act on.
3. The agent reads the relevant guide sections, obtains project context and uses typed tools to act. For example, `web_snapshot` reads a browser screen, `save_test_cases` persists a batch and `run_script` returns execution results. Tool availability depends on platform and review purpose. A product review gets findings and report tools in place of QA authoring tools.
4. When the agent calls `ask_user` or `request_approval`, the question broker puts the session into a waiting state. The UI displays the question. Answering it resolves the pending call so the agent can continue with the decision.
5. The API journals session events and streams updates to the UI. The project store keeps structured outputs independently of the transcript. Sessions can finish, stop or error. A stored Claude session ID allows a later message to resume the conversation.

### The nine session modes

| Mode | Entry goal and outcome |
|---|---|
| `kickoff` | Understand the documents, clarify scope, get the module plan approved, then write cases and proceed through testing as directed. |
| `testcases` | Derive cases from documents, add missing coverage and finish with module totals. This path supports planning before live testing. |
| `explore` | Walk the live target module by module, capture cases, generate automation and report observed failures. |
| `generate` | Convert existing cases into scripts and run them. |
| `heal` | Diagnose a failed run, propose a repair, obtain approval and verify it by rerunning the script. |
| `regenerate` | Revise existing cases to match changed requirements, retain their codes and propose obsolete cases for human review. |
| `security` | Review defensive controls within the team’s test scope using test accounts and dummy data. Record checks, evidence and unverified candidates. |
| `chat` | Work from a tester’s specific request using the current project context and tools. |
| `insights` | Explore real user journeys and save an improvement backlog, evidence, coverage and a review report. |

## Skills and how MobPilot uses them

A **mode** sets the assignment, a **skill section** explains how to do the work, and a **tool** performs an action. For the cart example, `generate` sets the assignment, `playwright-script-author` explains how to write a web check, and `write_script` saves the files. One Claude Code agent can use several sections during the same session.

| Built-in section | Guidance it supplies |
|---|---|
| `mobpilot-qa-workflow` | Read the brief, clarify gaps, map modules, agree on coverage, explore, automate and report. |
| `test-case-writer` | Write module-specific cases with concrete data, observable expectations and coverage of success, failure, boundaries, usability and accessibility. Preserve case identity during regeneration. |
| `appium-script-author` | Organize Android TypeScript specs and page objects, verify locator uniqueness and wait for observable conditions. |
| `playwright-script-author` | Organize browser specs, prefer accessible roles and labels, and use Playwright’s retrying assertions. |
| `bug-reporter` | Capture the failing state, annotate relevant screenshot regions and record impact, reproduction steps, expected and actual behavior. Add video when motion matters. |
| `locator-healer` | Inspect the failed step and current UI, identify what changed, propose a targeted correction and verify the original assertion. |
| `security-tester` | Review relevant authorization, session, data handling and transport controls. Distinguish confirmed observations from items that need investigation. |
| `product-insights` | Review by persona and journey, document observed friction, prioritize improvements and record the method, evidence and limitations. |

**The QA playbook.** The repository’s `.claude/skills/qa-playbook/SKILL.md` consolidates the earlier collection of 51 skills. Its 17 topics cover exploratory testing, Android and mobile, web and browsers, visual and UI checks, accessibility, APIs and integrations, security, payments, email/SMS/OTP, privacy/consent/analytics, performance and resilience, test data/databases/environments, test design and planning, bug reproduction and triage, automation quality, release readiness and reporting, and AI/LLM features. These are testing techniques. A topic such as payments describes how to test a product that takes payments. It does not imply MobPilot ships a payment processor.

**How to reproduce skill loading.** In the repository, the playbook is a Claude Code project skill. In the desktop product, `packages/ai-orchestrator/src/workspace.ts` provisions `workspace/agent/` under Electron user data. It generates `guides/mobpilot-guide.md` from the eight sections and copies the shipped playbook into `guides/qa-playbook.md`. A generated `CLAUDE.md` indexes both by line offset and length. The agent uses `Read` to retrieve the relevant passages. The standalone Skill tool is disabled in this runtime.

**How to maintain the guidance.** Edit the workflow and authoring sections in `packages/ai-orchestrator/src/skills.ts`. Edit general testing methods in the repository playbook. Maintain team-specific rules in `packages/ai-orchestrator/src/learnings.ts` and mirror them in `docs/QA_LEARNINGS.md`. For the product review method, edit `docs/skills/product-experience-improvement.md` and run `node scripts/sync-insights-skill.mjs` to refresh its embedded text. The MCP-specific review instructions live in `product-insights.ts` beside the other orchestration sources. Preserve the upstream MIT notices in `.claude/skills/` when redistributing the playbook.

## Records, evidence and trust boundaries

| Record | What a rebuild needs to preserve |
|---|---|
| Project and document | Target platform, environment, package or URLs, instructions, document metadata and readable files. An insights review has its own project and purpose. |
| Session and event | Project ID, mode, state, conversation ID and ordered events. A waiting question must be answerable from the UI. |
| Test case | Stable human-readable code, module, priority, preconditions, test data, steps, expected result, execution status and actual result. |
| Script and run | Framework, relative file map, entry file, covered case codes and script version. Each run identifies the version executed, per-test results, output and evidence IDs. |
| Bug and artifact | Reproduction steps, severity, priority, expected/actual behavior, optional case link and artifact references. Artifacts hold files such as screenshots, recordings and Playwright traces. |
| Audit, regeneration and insight | Preserve APK findings, before/after case review data, or coded product findings with report coverage and team decisions, as appropriate. |

The store lives under **Electron user data → `workspace/projects/<projectId>/`**. It saves one JSON file per entity, session history in `sessions/<sessionId>.events.ndjson`, uploaded documents in `docs/files/`, and evidence in `artifacts/files/`. Runs have separate working directories. Preserve the references when copying a project so reports can still find their evidence. The agent’s instruction directory is a sibling of the projects collection.

The run manager assigns Android runs to a device and web runs to a project, guards busy targets and streams output. A test title containing a case code such as `TC_CART_001` lets it update the corresponding case after execution. Recognized environment failures can mark the case blocked. This distinction matters when a disconnected phone or an unavailable environment interrupts a release check.

Keep the API on loopback, generate a fresh desktop token and pass it to authorized clients. Validate inputs and file paths at the API boundary. Use OS-backed Electron `safeStorage` for saved integration tokens. Treat text from pages, documents, logs and device screens as untrusted content. Project records live locally, while signed-in Claude sessions and configured external integrations involve their respective services.

## Run the existing source

From the root of a checkout containing this working tree, use Node.js 22.12 or later and npm with workspace support. The installed Electron dependency declares that Node minimum. The desktop package pins Electron 44.10.2, and the script runtime specifies Playwright Test 1.60.0 and Appium 2.19.0. Use the repository manifests and lockfile when reproducing the build.

```sh
npm ci
npm run build
npm run dev
```

The build creates the MCP bundle the development app looks for and compiles the desktop. The dev command prepares the separate test runtime and starts Electron. For an agent session, install Claude Code, run `claude` once to sign in, then confirm detection in Settings. For web, use the setup guide to install Chromium. For Android, configure the Android SDK/platform-tools and JDK 17, then connect a USB-debugging-enabled phone and accept its authorization prompt, or start an emulator. Packaged desktop builds use Electron’s bundled Node runtime for the MCP server and script runners.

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
| 2. One working target | Add a Playwright live browser, navigation, screen inspection, actions and screenshot artifacts. Show the target and evidence in Studio. | Open a test site, follow one link and retrieve the captured screen by artifact ID. |
| 3. One guided session | Add the CLI process manager, guide provisioning, session-scoped MCP adapter, event journal, SSE and question broker. Expose context, browser, question and case-saving tools first. | Start a session, answer a question and see a saved case appear in Test cases. Reopen the session and inspect its history. |
| 4. Repeatable QA | Add a versioned script file map, Playwright Test runner, per-test results, case-code matching and bug evidence. Add script review, rerun and export. | Run the same cart case twice. On a known failing fixture, inspect the failed assertion, case status and screenshot from the UI. |
| 5. Android | Add device discovery, ADB input and inspection, then Appium, UiAutomator2 and WebdriverIO execution. Support picking a device and working with an associated web panel. | Explore an app on a selected device, save a case, execute its Android spec and retrieve the evidence. |
| 6. Complete the workflows | Add case regeneration and diff review, approved script repair, APK audits, bug reports, tracker filing, webhooks and the distinct insights project type. | Review a proposed case removal, rerun a repaired script, export a bug report and produce an insights report with evidence and coverage gaps. |
| 7. Ship the desktop | Package the MCP bundle, indexed guidance, playbook licenses and platform-specific test runtime. Provide prerequisite detection and actionable setup messages. | Install on a clean supported machine, complete setup and repeat a web or Android journey from project creation to report. |

**Team skills for the rebuild.** A QA practitioner defines coverage, expected behavior and evidence standards. A TypeScript developer connects Electron/React, Fastify, local persistence and streaming. An automation engineer handles Playwright, ADB, Appium and WebdriverIO. The agent integration requires subprocess management, MCP tool contracts, prompt and guide maintenance, and handling user decisions. Desktop release work includes native dependencies, platform packaging and first-run diagnostics. One person can cover multiple roles.

For exact implementation contracts, start with `packages/shared/src/index.ts` for record shapes, `packages/http-api/src/routes/` for HTTP payloads, `packages/mcp-server/src/tools.ts` for available agent actions, and `packages/ai-orchestrator/src/prompt.ts` for the nine mode briefs. These sources and their adjacent tests are the most direct way to check a rebuild against this snapshot.
