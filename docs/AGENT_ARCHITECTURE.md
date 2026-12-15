# MobPilot V2 — Agent Architecture

Status: **proposed, awaiting approval** · Related: [ARCHITECTURE_V2.md](ARCHITECTURE_V2.md), [SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md)

> **Built in V1 (2026-12):** the orchestrator part of this design, with today's agents instead of new roles:
> agent limits, device and portal locks, problem detection, the Settings → Orchestrator tree, and team runs
> (a lead plus one agent per portal or phone, with hand-offs). The specialist roles below are still proposals.
> See [ARCHITECTURE.md §4.5](ARCHITECTURE.md).

## 1. Today (V1)

- **One agent.** A headless Claude Code process per session ([session.ts](../packages/ai-orchestrator/src/session.ts)),
  started by `AgentManager` ([agents.ts](../packages/http-api/src/services/agents.ts)).
- **Five modes** (`kickoff`, `explore`, `generate`, `heal`, `chat`). The mode only changes the opening brief
  ([prompt.ts](../packages/ai-orchestrator/src/prompt.ts)).
- **Six skills** written into a shared workspace: `mobpilot-qa-workflow`, `appium-script-author`,
  `playwright-script-author`, `test-case-writer`, `bug-reporter`, `locator-healer`.
- **30 MCP tools**, all reachable by the one agent.
- All rules ("never claim passed without a run", "max 3 healing rounds", "get the plan approved") are prompt text.
  None is enforced by the server (gaps R1, R8, A6).

## 2. Design goals

1. Keep the user experience: one chat per session, the same 5 modes, the same Studio panel.
2. Add the nine roles as **specialists with their own instructions, tools and permissions**, not as nine always-on processes.
3. Make the important rules **server-enforced**: result provenance, approvals, device locks, healing limits.
4. Give validation **real independence**: the validator never sees the author's reasoning, only the artefacts.
5. Use an LLM only where judgement is needed. Counting, queueing, coverage and report numbers are deterministic code.

## 3. Shape

```
                         ┌───────────────────────────────────────────────┐
  User ◄── Studio chat ──►  Master QA Orchestrator (LLM, interactive)     │
                         │  = today's session process, role "orchestrator"│
                         │  tools: read context, ask_user, request_approval│
                         │         delegate_task, task board, read results │
                         └──────────────┬────────────────────────────────┘
                                        │ delegate_task(role, brief, inputs)
                                        ▼
                         ┌───────────────────────────────────────────────┐
                         │ TaskOrchestrator (TypeScript, http-api)        │
                         │ - task board (agent_tasks), dependency DAG     │
                         │ - resource locks (device/browser/test data)    │
                         │ - concurrency limit (default 2 specialists)    │
                         │ - approval gates, healing-attempt counter      │
                         │ - spawns specialist runs, validates outputs    │
                         └───┬──────────┬──────────┬──────────┬──────────┘
            role-scoped token│          │          │          │
                             ▼          ▼          ▼          ▼
                 Requirement   Test        Explorer   Automation  …  (short-lived Claude
                 Analyst       Planner                              processes, one per task)
                             │          │          │          │
                             └──────────┴────┬─────┴──────────┘
                                             ▼
                              Deterministic services (no LLM):
                              ExecutionService · CoverageEngine · ReportEngine · Redactor
```

### 3.1 Why server-spawned specialists rather than in-process Claude subagents

Claude Code can define subagents in `.claude/agents/*.md` inside the agent's own process. We considered that and
rejected it as the main mechanism:

| | In-process subagents | Server-spawned specialist processes (chosen) |
|---|---|---|
| Tool restriction | Per-subagent list, but every subagent shares **one MCP server process and token** | Each task has its own MCP process with a **role-scoped token**, so the server knows the role on every call |
| Server-side enforcement by role | Not possible (role is invisible to the API) | Yes, via the policy table ([SECURITY_ARCHITECTURE §3.3](SECURITY_ARCHITECTURE.md)) |
| Validator independence | Shares the parent's process | Fresh context; gets only artefacts |
| Cost | Lower | Higher per task; mitigated by compact structured inputs and doing deterministic work in code |
| Concurrency and locks | Invisible to the server | Scheduled by the TaskOrchestrator against device locks |

In-process subagents remain available inside a specialist for read-only fan-out (e.g. the Requirement Analyst
reading several documents in parallel). They inherit that specialist's role and token.

### 3.2 Specialist run lifecycle

1. The orchestrator LLM calls `delegate_task({ role, brief, inputs })`, or the server creates tasks from a mode
   template (§5).
2. The TaskOrchestrator checks dependencies, acquires the needed locks and mints a role token. It then spawns
   `claude --print` with:
   - the role system prompt and the role's skills, in workspace `agents/<projectId>/<role>/`;
   - the role's MCP tool allow-list (`--allowedTools`), with the server still checking every call;
   - compact inputs, by id rather than raw dumps; the specialist pulls what it needs through tools.
3. The specialist finishes by calling `submit_task_result(payload)`. The payload is validated against the role's
   Zod output schema. If it is invalid, the specialist gets one correction turn; after that the task `failed`.
4. The specialist's events are appended to the **same session NDJSON**, tagged `{ role, taskId }`, so the Studio
   chat shows the whole team's work in one place, collapsed per task.
5. Locks are released, the token is revoked, and the orchestrator LLM gets a short structured summary.

Specialists **cannot** call `ask_user` directly. They return `needs_input` with questions, and the orchestrator asks
the user once. This keeps one conversational voice and avoids question storms.

## 4. Roles

Every role lists: purpose · LLM or code · tools (beyond read-only context tools) · output · server-enforced rules.

### A. Master QA Orchestrator (LLM, interactive)

- **Purpose:** owns the conversation and lifecycle; turns the user's goal into tasks; tracks progress; asks
  questions; requests approvals.
- **Tools:** `get_context`, `ask_user`, `request_approval`, `delegate_task`, `list_tasks`, `get_task_result`,
  `get_coverage`, `TodoWrite`. **No device-driving or result-writing tools.**
- **Skill:** `mobpilot-qa-workflow` (rewritten as the orchestration playbook).
- **Enforced:** cannot record results; cannot approve its own requests.

### B. Requirement Analysis Agent (LLM)

- **Purpose:** read SOW/PRD/user stories; extract modules, submodules, functional and non-functional
  requirements, and acceptance criteria; flag ambiguous or missing items.
- **Tools:** `Read` (agent-view copies of documents), `save_requirements`, `save_modules`.
- **Output schema:** `{ modules[], requirements[{code,title,kind,priority,acceptance[],sourceRef,status,ambiguity?}], questions[] }`.
- **New skill:** `requirement-analyst`.
- **Enforced:**
  - every requirement has a `sourceRef` back to a document location;
  - status `ambiguous` requires a question;
  - document text is treated as untrusted.

### C. Test Planning Agent (LLM)

- **Purpose:** decide which of the 17 categories apply to each module (with reasons for N/A); produce scenarios and
  test cases (positive, negative, boundary, edge, UI/UX, validation); assign priority, preconditions and test-data
  references; link cases to requirements.
- **Tools:** `save_module_categories`, `save_scenarios`, `save_test_cases`, `list_test_data`.
- **Output:** created ids plus a plan summary for approval.
- **Skills:** `test-case-writer` (existing, extended), new `test-planner`.
- **Enforced:**
  - every case links to ≥ 1 requirement or is explicitly `exploratory`;
  - cases are saved as `draft` and become `approved` only through an approval record;
  - categories marked N/A need a reason.

### D. Application Exploration Agent (LLM, holds the device/browser lock)

- **Purpose:** systematic exploration that builds an **exploration map** (screens, elements, transitions, observed
  anomalies).
- **Tools:** device or browser driving tools, `get_ui_tree`, `web_snapshot`, `screenshot`, `get_logs`,
  `save_exploration_node`, `save_exploration_edge`, `flag_observation`.
- **New skill:** `app-explorer`, covering breadth-first by module, state fingerprinting, and stop rules.
- **Enforced by the server:**
  - **loop guard:** a screen fingerprint (activity + normalized tree hash, or URL + DOM-outline hash) seen more
    than N times without new edges stops the branch;
  - step budget per task (default 150 actions);
  - wall-clock budget;
  - no actions outside the project's package or allowed hosts;
  - destructive-looking controls ("Delete", "Pay", "Logout all") need approval.
- **Output:** map stats, discovered modules, and anomalies. Anomalies go to the Bug Analyst, never straight to bugs.

### E. Automation Agent (LLM)

- **Purpose:** generate and maintain Appium/WDIO (Android, and iOS via XCUITest), Playwright and API test scripts
  with Page Object Model and shared utilities; apply approved healing changes.
- **Tools:** `write_script`, `check_locator`, `get_ui_tree`, `web_snapshot` (read-only device use only, under a
  shared lock), `list_test_data`.
- **Skills:**
  - existing: `appium-script-author`, `playwright-script-author`, `locator-healer`;
  - new: `api-test-author`, `ios-script-author`.
- **Enforced:**
  - `write_script` always creates a new `script_versions` row with a `change_reason`;
  - while healing, the server diffs old and new versions and classifies the change (locator / wait / flow /
    assertion). `flow` and `assertion` changes are held until approved;
  - expected-result strings and assertion matchers can't change without that approval;
  - 3 healing attempts per test per execution (configurable).

### F. Execution Agent (mostly code)

- **Purpose:** run approved suites on selected targets.
- **LLM part (thin):** choose suites and targets from the user's goal; read results. **Code part:** the
  `ExecutionService` (queue, locks, timeouts, retries, evidence, crash detection; ARCHITECTURE_V2 §7).
- **Tools:** `enqueue_execution`, `get_execution`, `cancel_execution`.
- **Enforced:**
  - can only enqueue `approved` cases or approved script versions;
  - Prod needs approval;
  - results are written only by the runner.

### G. Validation Agent (LLM, independent)

- **Purpose:** independently check outcomes. Specifically:
  - does each PASS's evidence actually show the expected result?
  - does each script really assert the case's expected result? This catches tautological tests (R10);
  - are requirements covered, and are scenarios missing?
  - are there false positives or false negatives?
  - is any evidence missing?
- **Inputs:** test case, script version, result rows, evidence. **Not** the author's chat or reasoning.
- **Tools:** read-only: `get_test_case`, `get_script_version`, `get_results`, `get_evidence` (images included),
  `get_coverage`, plus `submit_validation`.
- **New skill:** `validation-reviewer`.
- **Output per result:** `confirmed | disputed(reason) | insufficient_evidence`.
- **Enforced:**
  - the validator can't change results; it adds `validation` rows;
  - reports show validation state next to every PASS;
  - a disputed PASS is shown as "PASS (disputed)", and sign-off is blocked until a human resolves it.

### H. Bug Analysis Agent (LLM)

- **Purpose:** classify failures as product defect / locator / timing / flow change / assertion / environment /
  device / framework; check reproducibility (re-run via the Execution service); prepare bug drafts with evidence.
- **Tools:** `get_results`, `get_evidence`, `get_logs`, `enqueue_execution` (reproduce only), `report_bug` (existing
  human review flow), `classify_failure`.
- **Skill:** `bug-reporter` (existing, extended with the classification table and "hypothesis, not fact" wording
  for root causes).
- **Enforced:**
  - only `product_defect` may become a bug;
  - environment and device failures are recorded as `ERROR`/`BLOCKED`, not as bugs;
  - root cause is stored in `root_cause_hypothesis` and labelled as a hypothesis in reports.

### I. Reporting Agent (code + thin LLM)

- **Purpose:** generate the Execution report, Bug report, Traceability matrix and Executive summary (PDF/CSV/HTML).
- **Code part:** `ReportEngine` builds every table and number from DB rows (ARCHITECTURE_V2 §11).
- **LLM part:** writes the narrative sections only (scope summary, key risks, recommendation). It receives the
  computed numbers as input, and a post-check rejects any narrative that cites a number not present in that input.
- **Skill:** `qa-report-writer`.
- **Enforced:**
  - the final recommendation (Go / Go with risks / No-go) is computed by rules:
    - open Critical bugs → No-go;
    - disputed PASSes or unexecuted Critical cases → at best "Go with risks";
  - the LLM may explain the recommendation but can't change it.

## 5. Session modes → task templates

The five modes stay exactly as they are in the UI. Each becomes a task template that the TaskOrchestrator seeds.
The orchestrator LLM can adjust the templates with the user's consent.

| Mode | Default task chain (→ = depends on) |
|---|---|
| `kickoff` | Requirement Analyst → (orchestrator asks the user any questions) → Test Planner → approval of the plan → *(optional, if the user agrees)* continue as `explore` |
| `explore` | Explorer → Test Planner (cases from the map, linked to requirements) → approval → Automation → Execution → Validator ∥ Bug Analyst (failures) |
| `generate` | Automation (for approved cases without scripts) → Execution → Validator ∥ Bug Analyst |
| `heal` | Bug Analyst (classify the failing results) → Automation (heal, ≤ 3 attempts, gated changes need approval) → Execution (re-run) → Validator |
| `chat` | The orchestrator answers directly; delegates on request |

Reports are generated on request or at the end of a chain (`Reporting`).

## 6. Concurrency

- **Default limit: 2** specialist processes per project and **4** globally (setting).
- Specialists that need a device or browser hold a `resource_locks` row for the task duration, with a heartbeat
  every 10 s and expiry after 60 s without one.
- **Planning and analysis** tasks hold no device lock, so they can run alongside device work: for example the
  Requirement Analyst on document B while the Explorer maps the app.
- **Two device tasks** never share a device. With several devices, the TaskOrchestrator can explore or execute
  different modules in parallel.
- **The user's manual mirror input** asks to pause the holder rather than interleaving.

## 7. Skills (V2 catalogue)

| Skill | Status | Used by |
|---|---|---|
| mobpilot-qa-workflow | **rewrite** as the orchestration playbook | Orchestrator |
| requirement-analyst | new | Requirement Analyst |
| test-planner | new (category matrix, N/A reasons, traceability) | Test Planner |
| test-case-writer | keep, extend (requirement links, design status) | Test Planner |
| app-explorer | new | Explorer |
| appium-script-author | keep (Android) | Automation |
| ios-script-author | new (XCUITest locators, WDA specifics) | Automation |
| playwright-script-author | keep, extend (multi-browser, a11y, visual hooks) | Automation |
| api-test-author | new | Automation |
| locator-healer | keep, align with server-classified change types | Automation |
| validation-reviewer | new | Validator |
| bug-reporter | keep, extend (failure classes, hypothesis wording) | Bug Analyst |
| qa-report-writer | new | Reporting |

Skills move from one shared workspace to per-role folders (`agents/<projectId>/<role>/.claude/skills/`). Each process
loads only its role's skills. Every skill gets the shared "untrusted content" and "results come from the runner"
preamble.

## 8. New and changed MCP tools

The existing 30 tools remain, with behaviour changes:

- `update_test_case` no longer sets status. It records a **manual result** that needs evidence ids and is labelled
  manual.
- `resolve_audit_finding` requests approval.

New tools, all role-gated:

| Group | Tools |
|---|---|
| Orchestration | `delegate_task`, `list_tasks`, `get_task_result`, `submit_task_result` |
| Requirements and planning | `save_modules`, `save_requirements`, `save_module_categories`, `save_scenarios`, `link_requirements` |
| Exploration | `save_exploration_node`, `save_exploration_edge`, `flag_observation` |
| Execution | `enqueue_execution`, `get_execution`, `cancel_execution` (`run_script` stays as a wrapper over enqueue + wait) |
| Results and validation | `get_results`, `get_evidence`, `submit_validation`, `classify_failure`, `record_manual_result` |
| Coverage and data | `get_coverage`, `list_test_data` |
| iOS (Mac agent) | `ios_list_devices`, `ios_launch_app`, `ios_get_ui_tree`, plus the shared `tap`, `type_text` and `screenshot` routed by platform |
| API | `api_send` (exploratory request with environment variables and secret references), `write_script` with `framework: 'api'` |

Back-compat: when the project setting `orchestration = 'single'` is on, sessions run as today (one agent with the
union of tools, V1 skills). This is the fallback while V2 roles are rolled out.

## 9. Failure handling

| Failure | Handling |
|---|---|
| Specialist crash / non-zero exit | task `failed`, locks released, orchestrator told; one automatic retry if no side effects were recorded |
| Output fails schema twice | task `failed` with the validation errors shown to the user |
| App restart mid-task | on startup, `running` tasks become `interrupted`; the orchestrator offers to resume (re-spawn with `--resume`) |
| Pending questions across restart | persisted in `approvals` / `questions` tables, so they survive (fixes A3) |
| Duplicate resume | an in-flight guard on `reply()` (fixes A2) |
