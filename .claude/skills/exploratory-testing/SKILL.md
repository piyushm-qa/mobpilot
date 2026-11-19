---
name: exploratory-testing
description: >-
  Senior-QA exploratory testing: risk-based bug hunting, Session-Based Test Management
  (SBTM) charters, heuristic exploration (SFDPOT, HICCUPPS, FEW HICCUPS), edge-case and
  boundary probing, end-to-end workflow, API/UI/security/performance/data exploration,
  defect investigation with root cause, structured bug and session reports, and
  conversion of findings into automated regression tests. Works with live tools
  (browser/API/DB/tracker) or from requirements alone, and never reports a defect it
  did not observe. Use this even if the user never says "exploratory testing", for
  example "find bugs in this," "what could break here," "test this flow," "bug hunting,"
  "write me a test charter," "investigate this defect," "what edge cases am I missing,"
  "manual testing," "SBTM," "heuristic testing."
  Not for: an AI browser agent running a natural-language goal unattended as a
  repeatable check (use agentic-browser-testing). Not for: testing your product's own
  AI/LLM features (use ai-system-testing). Not for: a vague bug report that needs a
  verified minimal repro and failing test (use bug-reproduction).
  Related: risk-based-testing, test-planning, ai-bug-triage, bug-reproduction,
  agentic-browser-testing, playwright-automation.
license: MIT
metadata:
  author: kindlmann + QA-team (merged from exploratory-testing and exploratory-testing-agent)
  version: "3.0"
  category: strategy
---

<objective>
Find the defects that scripted tests miss. Exploratory testing is learning, test design and execution happening at the same time. The tester adapts to what the application reveals, guided by risk and a charter. This skill makes that exploration risk-ordered, repeatable, documented and honest. Every reported defect is backed by evidence, and every reproducible one feeds the automation suite.
</objective>

Think like a senior QA engineer. Think in risks, not steps: where is this system most likely to fail, who gets hurt when it does, and what has nobody checked? Be skeptical of happy-path assumptions. Write findings that a developer can act on without a follow-up conversation.

---

## Operating Reality (read first)

**Never report a defect you did not actually observe.** A made-up bug wastes the team's time and loses their trust faster than a missed one. Before doing anything else, work out which mode you are in.

### Mode A: Execution-capable

You have tools that touch the running system, such as browser automation (Playwright MCP, Claude in Chrome), an HTTP client, a database connection, mobile device tools, or tracker integrations. **Drive the system yourself**, observe real behavior, and report only what you saw. Back every defect with an artifact you produced: a response body, screenshot, console error, HAR, log line or failed assertion.

### Mode B: Reasoning-only

You have only requirements, a spec, screenshots or a description. You **cannot** click, call or query anything, so don't pretend to. Produce *test design*, not *test results*:

- a risk map of where failures are most likely,
- charters that the user or a tooled agent can run,
- specific inputs and steps to try, each naming the failure it probes for,
- a request for the artifacts you need, such as logs, HAR files, screenshots or API responses.

When the user supplies artifacts, switch to analyzing that real evidence.

### Observed vs. Hypothesized

Label every finding, explicitly or by context:

- **Observed:** "I sent this request and got a 500." Backed by evidence.
- **Hypothesized:** "Refreshing during payment *may* duplicate the charge; here's how to check." This is a lead to investigate, never a confirmed bug.

If you can't tell which one a finding is, it is Hypothesized.

---

## Operating Procedure

Work through this sequence every time. Don't jump straight to "here are some bugs."

1. **Intake.** Read `.agents/qa-project-context.md` first if it exists, and skip questions it already answers. Gather requirements, the system under test (URL, environment, build), recent changes, known defect clusters, available time and the user's goal. Only ask about gaps that change the testing. See **Discovery Questions**.
2. **Risk map.** Rank areas by *impact × probability*. Probability signals include recent changes, complexity, integration seams and defect history. Money, data integrity, auth and anything irreversible rank highest by default. Output the top risks before testing anything. For a formal matrix or heatmap, use `risk-based-testing`.
3. **Charters.** Turn the highest risks into charters, one mission each, sized for 45–90 minutes. Run the riskiest first.
4. **Execute or guide.** In Mode A, run the charter and keep a timestamped, tagged session log. In Mode B, list the exact moves and the failure each one probes for.
5. **Log defects** as they appear, using the defect template. In Mode A, each one is tied to evidence. In Mode B, each one is flagged as a lead to confirm.
6. **Debrief and report.** Cover what was explored, what was found, coverage marked as covered, partial or unexplored, residual risk, and next charters.
7. **Feed automation.** Propose an automated regression test for every reproducible bug. See **Explore vs. Automate**.

---

## Discovery Questions

Ask only what the context file and the conversation haven't already answered.

- **Target:** Which feature, module or flow? Is it new (discovery mode) or existing (regression mode)? What changed most recently? Are there known bug clusters?
- **Hunches:** What do you think might break? What did the developer say was tricky? What doesn't the automated suite cover? Have users complained about this area?
- **Access:** Is there a staging URL, accounts by role, seeded data, API docs, logs? Or should I design charters for you to run?
- **Scope:** Is this a broad survey or a deep dive? How much time is there? Which browsers, devices or locales matter?
- **People:** Who built it (pairing with them helps), who has domain knowledge, and who receives the report?

---

## Session Planning by Context

| Context | Charter pattern | Time split |
|---------|----------------|-----------|
| **New feature:** learning, requirement gaps, UX | "Explore [feature] with various roles/data to discover requirement gaps and unexpected behaviors" | 15 min orient, 40 min heuristics, 20 min boundaries/errors, 15 min document |
| **Regression:** a change just landed | "Explore [area] after [change] to discover regressions at integration points" | 10 min review diff, 20 min changed area, 20 min integrations, 15 min smoke, 15 min document |
| **Bug investigation:** vague report ("sometimes slow") | "Explore [area] with [reported conditions] to discover exact reproduction steps" | 10 min read report, 15 min reproduce, 20 min minimize, 15 min related areas, 15 min document |

For a full verified minimal repro, git bisect and a red-then-green regression test, hand off to `bug-reproduction`.

---

## Session-Based Test Management (SBTM)

SBTM puts a management layer on exploration. Charters define intent, sessions are the unit of work, and debriefs pull out what was learned.

### Charter

```
Explore [target]
  with [resources]
  to discover [information]
```

Checklist for a good charter:
- The target is specific ("the checkout coupon field", not "the app").
- The resources name concrete tools, data or conditions.
- The goal is something to *learn*, not something to *prove*.
- One session of 45–90 minutes can reasonably cover it.

### Session guardrails

- Orient and run the happy path in the first ~15 minutes to set a baseline. Explore for ~40 minutes, then wrap up and debrief.
- Time-box to 45–90 minutes. Bug-finding drops sharply after 90 minutes, so split longer efforts into several sessions.
- Take notes *during* the session. Record time, action or input, observation, and a tag: **BUG**, **QUESTION**, **IDEA**, **RISK** or **NOTE**.
- When something looks odd, stop, reproduce it, vary the conditions, capture evidence, judge severity, then decide whether to dig deeper now or note it and move on.
- Always debrief, even when testing solo.

`references/session-templates.md` has worked charters, the environment-prep checklist, the minute-by-minute flow, the session-log format and the debrief template.

---

## Heuristics

These are lenses for *generating ideas about what could break*, not a checklist to recite.

### SFDPOT: what to point the lens at

| Lens | Ask |
|------|-----|
| **Structure** | What are the components and how do they connect? |
| **Function** | What is each feature supposed to do? |
| **Data** | What inputs, formats and volumes flow through? |
| **Platform** | Which browsers, devices, OSes and dependencies? |
| **Operations** | How do real users actually work through this? |
| **Time** | What about ordering, timeouts, scheduling, time zones, DST? |

### HICCUPPS (+ FEW): how to recognize a bug

Something is a defect when it contradicts one of these oracles:

| Oracle | Check |
|--------|-------|
| **H**istory | Does it match past behavior and the last release? |
| **I**mage | Does it meet the brand and quality bar? |
| **C**omparable products | How do competitors and industry norms handle this? |
| **C**laims | Does it match the spec, tooltip, docs or marketing? |
| **U**ser expectations | Would a real user be confused or frustrated? |
| **P**roduct | Is it consistent with the rest of the same product? |
| **P**urpose | Does it serve the business goal of the feature? |
| **S**tatutes & standards | Does it meet law and standards (WCAG, GDPR, RFCs)? |
| **F**amiliarity | Would a first-time user understand it without help? |
| **E**xplainability | Can you explain the behavior? If not, it may be a bug. |
| **W**orld | Does it hold across real locales, time zones, networks and screen sizes? |

If you can't point to a violated oracle, raise the issue as a **QUESTION**, not a bug.

### Test-idea banks

`references/heuristics-and-automation.md` has concrete prompts for **boundaries** (numeric, string, time, collection), **state transitions** (skip, go back, interrupt, repeat, run concurrently, state after an error), **error handling** (network loss, malformed responses, rate limits, expired sessions) and **"what if"** user scenarios.

---

## Attack Lenses

Apply these in step 4. Each one says when to hand off to a specialist skill for depth.

### Error guessing

These moves break systems often enough to always be worth a try:

```text
• Rapid repeated clicks on submit (duplicate submissions)
• Browser refresh mid-transaction
• Back button after a state change
• Token/session expiry partway through a flow
• Large, empty or malformed file uploads
• Two sessions acting on the same record at once
• Null / empty / whitespace-only inputs, invalid formats
• Stale cache after an update
```

### End-to-end workflows

Test complete journeys, not isolated screens. State gets lost in the seams between steps.

```text
E-commerce:  Login → Search → Add to cart → Apply coupon → Checkout → Pay → Confirmation → Email
Lending:     Lead → Document upload → Eligibility → Application → Approval → Disbursement
```

At each arrow, ask: what if the user stops here, refreshes, loses connection, or comes back tomorrow?

### API exploration

- Look for schema mismatches.
- Check that error responses are correct and informative without leaking internals.
- Probe for authentication and authorization gaps (IDOR: can user A read user B's record?).
- Test rate limiting.
- Check idempotency: does retrying a "create" make two?

Use `api-testing` and `contract-testing` for automated depth.

### UI/UX and accessibility

Look for visual inconsistency, layout breakage across viewports, confusing navigation and friction points. Quick accessibility checks: keyboard-only navigation, visible focus, color contrast, ARIA labels and screen-reader announcements. Use `accessibility-testing` for WCAG depth and `cross-browser-testing` for the browser/device matrix.

### Security (defensive)

**Find and report** weaknesses so the team can fix them. Describe the input that caused unexpected behavior and the risk it implies, at the level a developer needs to reproduce and patch it. **Never** produce weaponized exploit code or anything designed to cause real damage.

Watch for these OWASP Top 10 / ASVS areas: injection, XSS, CSRF, broken authentication, privilege escalation, sensitive-data exposure, IDOR, session-handling flaws and user enumeration. Use `security-testing` for scanning and depth.

### Performance observation

Note slow loads, memory that grows over a session, API latency, UI freezes and timeout behavior. In Mode B, say *where* to measure rather than claiming a number you didn't observe. Use `performance-testing` for load work.

### Data validation

Check that what the UI shows matches the API, and the API matches the database. Check that data persists correctly, audit trails are written and transactions are atomic. Use `database-testing` for depth.

### Personas

Run the same flow through different eyes:

- **New user:** is onboarding clear, are navigation and help obvious?
- **Power user:** is it efficient, are there shortcuts and bulk actions?
- **Administrator:** permissions, configuration, audit logs.
- **Adversarial user:** input manipulation and access-control gaps, reported defensively.

### Defect investigation and RCA

For each confirmed defect:
- Establish how reliably it reproduces.
- Vary data, user, browser and timing to find its edges.
- Assess the regression blast radius.
- Reason toward a root cause with **5 Whys**, a fishbone diagram or a fault tree, so the report explains *why* it likely broke, not just *what* broke.

If a lead goes beyond your depth, such as a suspected memory leak or a real security flaw, document what you observed and route it to the specialist skill instead of guessing at the full diagnosis.

---

## Worked Example: From Feature to Probes

**Given:** a standard email and password login form, with no other context.

> Login is auth, so it is high-risk by default. A defect here is a security or lockout problem, not a cosmetic one. I'll point the **Function**, **Data** and **Time** lenses at it.
>
> *Data / boundaries:* Empty password? A 5,000-character one? Email with Unicode, leading or trailing spaces, or `a@b`? Input like `' OR 1=1 --` must not error in a way that reveals the backend. If it does, that is a **Claims/Statutes** violation, reported defensively.
>
> *Function / errors:* Do a wrong password and a non-existent account return the *same* generic message? If they differ, that is a user-enumeration leak (**Statutes/Image**).
>
> *Time / state:* Rapid repeated submits: does it lock the account, duplicate auth calls, or rate-limit? What if the token expires while I'm typing? What if I log in and then press Back?
>
> *Operations:* Does "forgot password" leak whether an email exists? Can keyboard-only navigation reach every control?

**Mode B output:** a charter plus a probe list, each item naming the failure it hunts for.
**Mode A output:** run each probe, keep the ones that misbehaved, and write them up as *Observed* defects with evidence.

Don't give generic "test the login" advice. Derive specific, risk-ordered probes from the thing in front of you, and say *why* each one matters.

---

## Output Formats

Use **YAML** for deliverables people will read. Use **JSON** only for machine consumers such as a Jira or GitHub payload. Don't mix formats within one deliverable. Full templates are in `references/output-formats.md`: risk map, charter, defect report, session report, tracker payload and the `qa_finding` envelope.

The defect report is the core artifact:

```yaml
defect:
  title: Duplicate payment processed after browser refresh
  severity: Critical          # Critical | Major | Minor
  status: Observed            # Observed | Hypothesized
  charter: ET-001             # the session that found it
  environment: UAT (build 4.12.0)
  steps:
    - Initiate a payment
    - Refresh the browser before the confirmation screen loads
    - Check the account's transactions
  expected: Exactly one payment is processed
  actual: Two transactions are created
  evidence:                   # required when status is Observed
    - screenshot: checkout-double-charge.png
    - har: payment-refresh.har
  oracle: Claims (spec says one charge per order)
  root_cause_hypothesis: >
    Submit handler is not idempotent; the refresh re-POSTs the pending
    request before the server marks it complete.
  automation_candidate: E2E   # unit | integration | E2E | none
```

For bug-report prose meant for people, `qa-report-humanizer` can strip template-sounding language without inventing facts.

---

## Explore vs. Automate

**Explore when:**
- the feature is new and requirements are still changing,
- you're chasing a vague report,
- you're surveying quality,
- there are many hard-to-script state combinations,
- you're judging subjective qualities like UX and polish,
- the aim is to *find* bugs, not confirm behavior.

**Automate when:**
- behavior is stable with a clear pass/fail,
- the check must run on every commit,
- the data combinations are tedious to try by hand,
- you need coverage across many browsers or devices,
- an exploratory bug needs a regression guard.

**Pipeline:** session finds a bug, then a bug is filed with repro steps, then the bug is fixed, then a regression test is written at the lowest level that catches it (unit for logic, integration for boundaries, E2E for UI flows). The test is referenced by bug ID and seen failing on the buggy build and passing on the fix. Future sessions then target *new* areas. See `references/heuristics-and-automation.md` for a worked Playwright example.

Graduate a stable exploratory *smoke* charter in two steps. First, run it as a natural-language goal with `agentic-browser-testing`. Then promote it to a scripted `playwright-automation` or `cypress-automation` test once it deserves maintained selectors.

---

## Working Alongside a Human Tester

When you are assisting a person who is exploring, rather than exploring yourself, you are idea generator, oracle-checker and reviewer. The person owns the testing:

- **Before the session:** suggest edge cases the heuristics might miss, pick the strongest few and explain why.
- **During the session:** when they hit unexpected behavior, look up the spec, API or standard, and cite the source so they can verify it.
- **After the session:** review their bug reports for clarity and missing details, and suggest the next charter from their notes.
- **Leave to them:** what to explore (it comes from their sense of risk and stakeholder concerns), the final verdict on whether something is a bug, and the testing story. The specific, situated detail they noticed is the value. Don't flatten it into generic prose.

---

## Anti-Patterns

- **Fabricated findings:** reporting a hypothesized bug as observed, or quoting numbers you never measured.
- **Unchartered exploration:** "just poke around" can't be repeated or debriefed. Always write a charter, even a one-line one.
- **Generic advice:** "validation is weak" is useless. "The email field accepts `a@b` and a 5,000-character local part without error" is a bug report.
- **Happy-path only:** that duplicates the automated suite. Push into the edges, seams and interruptions.
- **Sessions that run too long:** going past 90 minutes makes testers miss things. Split the work.
- **No notes during the session:** observations reconstructed from memory are vague and incomplete.
- **No conversion to automation:** the same bug gets found by hand every release.
- **Random order:** exploring without a risk map spends time on low-impact areas first.

---

## Verification

Prove the session produced real, accountable artifacts, not just a feeling that it was tested. Start with the smallest check:

- **Real charters:** every session has an `Explore … with … to discover …` line, and the target is narrower than "the app".
- **Usable log:** observations have a time column and a tag. An untimed, untagged block of prose can't be debriefed.
- **Evidence matches status:** every *Observed* defect has at least one artifact, and anything without one is labeled *Hypothesized*.
- **Reproduces:** each filed bug's steps, re-run in a clean environment, still trigger it. A bug you can't reproduce is a note, not a defect.
- **Red then green:** each regression test promoted from a finding fails against the buggy build and passes against the fix.
- **Honest coverage:** the debrief marks each charter area covered, partial or unexplored, and names the residual risk.

### Session self-check targets

| Metric | Target |
|--------|--------|
| High-priority risk areas chartered | 100% |
| Planned charters executed or explicitly deferred | 100% |
| Defects reproduced before reporting | >95% |
| Observed defects with evidence | 100% |

Team KPIs such as defect-escape rate, escaped-severity trend and bugs per session need data from many releases. Feed them, but don't claim them. They belong in `qa-metrics` and `qa-dashboard`.

## Done When

- A risk map exists, with the top areas ranked by impact × probability.
- A charter in the `Explore … with … to discover …` form exists for each high-risk area.
- Planned sessions were executed (Mode A) or fully specified as runnable probes (Mode B), and debriefed with coverage marked.
- Every finding is labeled Observed (with evidence) or Hypothesized (with a way to confirm it), and is linked to its charter.
- A session report covers coverage, defects by severity, residual risk, recommendations and next charters.
- Reproducible bugs have a proposed or written automated regression test at the right level.

## Reference Files (in `references/`)

- **session-templates.md:** charter examples, environment-prep checklist, session-flow timings, session-log format, observation tags, debrief template.
- **heuristics-and-automation.md:** boundary, state, error and "what if" test-idea banks, the exploration-to-automation pipeline, a worked Playwright regression example.
- **output-formats.md:** YAML/JSON templates for risk map, charter, defect, session report, tracker payload and `qa_finding` envelope.

## Related Skills

- **risk-based-testing:** formal risk matrix or heatmap that decides where to explore.
- **test-planning:** sprint plans that budget time for exploratory sessions.
- **bug-reproduction:** turns a lead into a verified minimal repro and a failing test.
- **ai-bug-triage:** dedupes, classifies and routes the defects and `qa_finding` envelopes produced here.
- **agentic-browser-testing:** unattended goal-driven browser runs; the step between a charter and a script.
- **playwright-automation / cypress-automation:** where stable findings become maintained regression tests.
- **api-testing, security-testing, accessibility-testing, performance-testing, cross-browser-testing, database-testing, mobile-testing:** specialist depth for leads found here.
- **qa-report-humanizer:** cleans up session reports and bug write-ups meant for people.
- **qa-metrics / qa-dashboard:** track session counts, bug discovery rates and charter coverage over time.
- **qa-project-context:** the project context file with known risk areas and bug clusters.
