# MobPilot

MobPilot is a desktop QA studio for mobile apps and websites. A tester gives it the product, its requirements and a goal. An AI agent (Claude Code, or Codex if you prefer) reads the brief, asks about anything unclear, drives the product on a real device or in a browser, and saves work the team can check and repeat: test cases, runnable scripts, run results and bug reports with screenshots.

It tests:

- **Android apps** on phones and emulators
- **iOS apps** on an iPhone connected to a Windows PC by USB. No Mac is needed to explore the app, write cases, file bugs or audit the build.
- **Websites** in Chromium

The desktop app runs on Windows 10/11 and on Ubuntu or Debian (64-bit).

## What it does

| Feature | What you get |
|---|---|
| Test cases from requirements | The agent reads your documents, proposes case titles for you to approve, then writes each case with preconditions, test data, steps and the expected result. |
| Live exploration | Watch the device or browser in Studio while the agent works through the product module by module. Answer its questions or redirect it at any point. |
| Automation | Approved cases become editable scripts: Appium/WebdriverIO specs for Android, Playwright Test specs for the web. Each run keeps per-test results and evidence. |
| Bug reports | Failures become bugs with reproduction steps, expected and actual behaviour, annotated screenshots, and video when motion matters. Reviewed bugs can be filed in Jira or ClickUp. |
| Script repair | When a script fails because the UI changed, the agent finds the broken step, proposes a fix, asks for approval and reruns the script. |
| Retests and regression | Retest bugs the developers marked as fixed, or run a regression pass: open bugs first, then scripts, then cases by priority. Anything not reached is reported as not run. |
| Build audit | Inspect an APK (manifest, resources, bytecode, native libraries) or an IPA (Info.plist, provisioning profile, entitlements, privacy manifest) for findings backed by the package itself. |
| Product insights | A UX review that walks real user journeys and produces a prioritised improvement report with evidence, exportable as Markdown or PDF. |
| Parallel testing | A project with several surfaces, such as a user portal and an admin panel, can run one agent per surface at the same time. |
| Memory | Agents keep rules and facts between sessions in a local SQLite database, so an instruction given once keeps applying. |

Each session runs in one of twelve modes: `kickoff`, `testcases`, `explore`, `generate`, `heal`, `regenerate`, `cleanup`, `security`, `retest`, `regression`, `chat` and `insights`. The [product guide](MOBPILOT_GUIDE.md#the-twelve-session-modes) explains what each one does.

## How it works

```text
Tester → Electron desktop app (React)
              │ HTTP requests ↓   ↑ live events (SSE)
              ▼
        Local Fastify API (loopback only) ──→ project records and evidence on disk
              │
              ├─ Device engine ─┬→ agent-device / ADB → Android phone or emulator
              │                 └→ go-ios + WebDriverAgent → iPhone over USB
              ├─ Live browser → agent-browser / Playwright → Chromium
              ├─ Script runners → Appium/WebdriverIO, Playwright Test
              ├─ Build audit, reports, Jira/ClickUp, webhooks
              │
              └─ Agent manager → Claude Code CLI or Codex (app-server)
                                    │ MCP over stdio
                                    ▼
                              MobPilot MCP server ──→ same local API
```

The Electron main process starts the API on the loopback address, on port 8686 unless that port is taken. Agents act only through MobPilot's MCP tools, which make authenticated calls to the same API, so a test case saved during a conversation appears straight away on the Test cases page. Project data stays on the tester's computer.

## Repository layout

The repository is an npm workspaces monorepo.

| Path | What it is |
|---|---|
| `apps/desktop` | The Electron app: main process, preload bridge, React screens (Projects, Devices, Studio, Test cases, Bugs, Scripts, Runs, Build audit, Product insights, Settings), the updater and packaging. |
| `apps/admin` | The admin panel (React, Vite, Tailwind): who may use the app, organizations and publishing updates. Served at `/admin` alongside the website. |
| `apps/website` | The website (static HTML on Vercel): landing, sign-up, sign-in, account and download pages. |
| `apps/new-website` | An earlier Next.js version of the website, kept for reference and not deployed. |
| `packages/shared` | TypeScript contracts for every record (projects, sessions, cases, scripts, runs, bugs, audits, insights) and redaction helpers. |
| `packages/store` | Project-scoped JSON storage, event journals, documents and evidence files. |
| `packages/http-api` | Fastify routes under `/api/v1`, the session and run managers, the question broker, live events and reports. |
| `packages/ai-orchestrator` | Builds each session's brief and guidance, starts or resumes Claude Code or Codex, and turns their output into app events. |
| `packages/mcp-server` | The tools agents use, mapped onto the local API for one project and session. |
| `packages/core-engine` | Android and iPhone discovery, UI tree parsing, locator ranking, input and device evidence. |
| `packages/appium-runner` | Runs and exports Appium/WebdriverIO projects. |
| `packages/web-runner` | Live Chromium sessions, Playwright Test runs and exports. |
| `packages/build-audit` | APK and IPA inspection. |
| `packages/memory` | Agent memory in SQLite with full-text search, through Node's built-in `node:sqlite`. |
| `packages/integrations` | Filing bugs in Jira and ClickUp. |
| `packages/webhooks` | Lifecycle events delivered to configured subscribers. |
| `packages/doctor` | Prerequisite checks for setup and troubleshooting. |
| `packages/ui` | Design system components and tokens shared by the desktop app and the admin panel. |
| `packages/project-views` | Read-only views of synced projects (cases, bugs, scripts, runs, files) for the admin panel. |
| `supabase/` | The server: the `api` edge function, database migrations, scripts and tests. |
| `deploy/vercel/` | Builds and deploys the website and admin panel to Vercel. |
| `docs/`, `docs-site/` | Architecture, install and server guides, and a Docusaurus documentation site. |
| `MobPilot-Design-System/` | Brand assets, tokens and design guidelines. |
| `.claude/skills/qa-playbook/` | The QA playbook the agents read: 18 testing topics, from exploratory and accessibility testing to payments and release readiness. |

## Getting started

### Requirements

- Node.js 22.12 or later, with npm
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code), signed in: run `claude` once. Codex is optional: install it and run `codex login` to run agents on OpenAI models.
- For Android: Android SDK platform-tools (adb) and JDK 17, plus a phone with USB debugging turned on, or an emulator
- For websites: Playwright's Chromium, which the in-app setup guide installs
- For an iPhone: the Apple Devices app from the Microsoft Store (or iTunes), and a development certificate and provisioning profile from your developer. See [Test on an iPhone](MOBPILOT_GUIDE.md#test-on-an-iphone).

### Run the desktop app from source

```sh
npm ci
npm run build   # builds the MCP server bundle and the desktop app
npm run dev     # prepares the test runtime and starts Electron
```

On its first run, `npm run dev` also installs the bundled test runtime (Appium and Playwright Test), go-ios and the voice input tools. The setup guide in the app then shows anything still missing, such as adb or a device waiting for authorization.

In development the sign-in gate is off. Set `MOBPILOT_SIGN_IN=1` to turn it on.

### Commands

| Task | Command |
|---|---|
| Type-check the workspace | `npm run typecheck` |
| Unit and component tests (Vitest) | `npm test` |
| Desktop end-to-end tests | `npm -w mobpilot-desktop run test:e2e` |
| Server API tests (needs a local Supabase stack, see below) | `npm run test:api` |
| Server unit tests (Deno) | `npm run test:unit` |
| Admin panel dev server | `npm run dev:admin` |
| Windows installer (x64) | `npm -w mobpilot-desktop run release:win` |
| Linux .deb package | `npm -w mobpilot-desktop run release:linux` |

Release builds need `MOBPILOT_SERVER_URL`, `MOBPILOT_PERMIT_KEYS` and `MOBPILOT_RELEASE_KEYS`, and stop if any of them is missing. The server tests need Docker Desktop for `npx supabase start`; [docs/CLOUD_SERVER.md](docs/CLOUD_SERVER.md#10-local-development-and-tests) has the steps.

## Server, sign-in and updates

The packaged app opens only for people an admin has added. Accounts, the admin panel and updates run on Supabase (the `api` edge function in `supabase/functions/api`, Postgres, Auth and scheduled jobs), with the website and admin panel hosted on Vercel.

- The app signs in from Electron's main process. Tokens never reach the window, the agents or the logs, and the session file is encrypted with Electron's `safeStorage`.
- A short Ed25519 permit signed by the server lets the app start offline for up to 7 days.
- An update installs only if its manifest is signed by a release key built into the app, its size and SHA-512 match, and it is newer than the running version.

[docs/CLOUD_SERVER.md](docs/CLOUD_SERVER.md) covers set-up, deployment and publishing updates.

## Privacy and security

- Project data (documents, cases, evidence, recordings and agent memory) is stored locally, in Electron's user data folder.
- What an agent reads, including screens, documents and test accounts, goes to the AI provider running it: Anthropic for Claude Code, OpenAI for Codex.
- The local API listens on loopback only and requires a token. Saved integration tokens are encrypted with `safeStorage`.
- Agents treat text from pages, documents, logs and device screens as untrusted input. Memory masks passwords, one-time codes, card numbers and keys before saving anything.
- Use test accounts and dummy data on the products you test.

## Documentation

| Document | Covers |
|---|---|
| [MOBPILOT_GUIDE.md](MOBPILOT_GUIDE.md) | Product walkthrough, architecture, session modes, skills, iPhone testing and how to rebuild the platform |
| [docs/INSTALL.md](docs/INSTALL.md) | Installing the packaged app and first-run set-up |
| [docs/CLOUD_SERVER.md](docs/CLOUD_SERVER.md) | The server, admin panel, publishing updates and deployment |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Detailed architecture of the desktop app and agent |
| [docs/SECURITY_ARCHITECTURE.md](docs/SECURITY_ARCHITECTURE.md) | Threat model and proposed security controls |
| [docs/QA_LEARNINGS.md](docs/QA_LEARNINGS.md) | Testing rules from the QA team that every agent session follows |
| [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) | How the design system is applied in code |

## License

This repository has no license file yet, so all rights are reserved: you can read the code here, but copying, changing or redistributing it needs permission. The QA playbook in `.claude/skills/` includes MIT-licensed material, with its notices in `.claude/skills/LICENSE-*.txt`. Bundled fonts carry their own licenses.
