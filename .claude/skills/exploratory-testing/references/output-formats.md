# Output Formats

Templates for exploratory-testing deliverables. Use **YAML** for anything a person reads. Use **JSON** only when a machine consumes the output, such as a tracker API. Don't mix formats within one deliverable. The defect template and the Observed/Hypothesized rules are in `SKILL.md`.

## Risk Map (step 2: produce before testing)

```yaml
risk_map:
  - area: Payment processing
    impact: High
    probability: Medium
    priority: Critical
    why: Handles money; recently refactored; irreversible on failure
  - area: Email verification
    impact: Medium
    probability: High
    priority: High
    why: New third-party integration; blocks account activation
```

## Charter

```yaml
charter:
  id: ET-001
  module: User registration
  mission: >
    Explore registration with invalid, boundary and unexpected input
    to discover validation, session and verification failures.
  focus:
    - Input validation
    - Session handling
    - Email verification
    - Authorization
  resources: [staging URL, 3 test accounts by role, Unicode/long-string data set]
  duration_minutes: 60
  mode: A                     # A = executed with live tools | B = probes for someone else to run
```

In Mode B, add the probe list:

```yaml
probes:
  - move: Submit the form 5x rapidly
    probes_for: Duplicate account creation / missing idempotency
  - move: Let the session expire on step 2, then submit
    probes_for: Data loss or unhandled 401 mid-flow
```

## Session Report

```yaml
session_report:
  id: ET-001
  charter: Registration with invalid and unexpected input
  mode: A
  build: 4.12.0
  duration_minutes: 90        # planned 60 → actual 90
  coverage:
    covered: [Input validation, Email verification]
    partial: [Session handling]
    unexplored: [Concurrent registrations]
  coverage_estimate: 75%      # tester's judgment of the charter, not a tool metric
  defects:
    critical: 1
    major: 2
    minor: 2
  questions_for_product: 1
  residual_risk: >
    Concurrent-registration race conditions were not exercised.
  recommendations:
    - Make the registration submit handler idempotent
    - Tighten server-side input validation
  next_charters:
    - Explore registration with two parallel sessions on one email to discover race conditions
  automation_candidates:
    - ET-001-D1 → E2E regression test
```

## Tracker Payload (JSON, only when pushing to Jira/GitHub)

```json
{
  "title": "Duplicate payment processed after browser refresh",
  "severity": "critical",
  "status": "observed",
  "labels": ["exploratory", "payments", "regression-risk"],
  "evidence": ["checkout-double-charge.png", "payment-refresh.har"]
}
```

## qa_finding Envelope (for multi-skill or orchestrated runs)

When findings are merged and deduplicated across several QA skills or agents (for example by `ai-bug-triage`), each defect also carries:

```yaml
qa_finding:
  id: QF-001
  source: exploratory-testing
  status: Observed            # Observed | Hypothesized
  confidence: High            # High | Medium | Low
  severity: Critical
  evidence: [checkout-double-charge.png, payment-refresh.har]
  handoff_to: ai-bug-triage   # or security-testing / performance-testing for specialist depth
```
