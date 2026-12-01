# Workflow 00: Whole-system flow

One diagram of how MobPilot SaaS works end to end: sign-up, sign-in on the web and the desktop, what the
Owner and Admins do, QA work and sync on the desktop, the web portal and clients, billing, the Super Admin
console and releases. Each box summarises a step from the workflow named in its group title; the detail,
error flows and business rules are in that workflow.

Status: proposal, like the workflows it summarises. When a workflow changes, update this diagram too.

```mermaid
flowchart TD
  subgraph SU["Sign-up and 14-day trial · WF01"]
    V0(["Visitor opens the website"])
    S1["Start free trial<br/>name, work email, password, accept terms"]
    S2["Cloud API creates the account<br/>and emails a verification link, valid 24 h"]
    S3{"Email<br/>verified?"}
    S4["Signed in to the web portal"]
    S5["Create organization<br/>name, logo, time zone"]
    S6["Organization starts in trial for 14 days<br/>creator becomes Owner, Free Trial plan"]
    V0 --> S1 --> S2 --> S3
    S3 -- "no: resend after 60 s" --> S2
    S3 -- yes --> S4 --> S5 --> S6
  end

  subgraph SI["Sign in · WF01, WF03"]
    R0(["Returning user"])
    R1{"Web or<br/>desktop?"}
    RW["Portal sign-in<br/>password and MFA at the identity provider"]
    RD1["Desktop: Sign in with your browser<br/>PKCE, callback on 127.0.0.1"]
    RD2["Browser asks: Allow MobPilot desktop<br/>on this device?"]
    RD3["Access token 15 min, refresh token 30 days<br/>refresh token encrypted on disk"]
    R2["Pick the organization"]
    RD4["Desktop gets a signed licence<br/>renewed with each token refresh, works 7 days offline"]
    R0 --> R1
    R1 -- web --> RW --> R2
    R1 -- desktop --> RD1 --> RD2 --> RD3 --> R2
    R2 -- desktop --> RD4
  end

  subgraph ADM["Owner and Admin run the organization · WF02, WF05"]
    D0["Organization dashboard<br/>pass rate, coverage, open bugs per project"]
    I1["Invite people<br/>email, role, projects; seat limit checked"]
    I2["Invitation email, valid 7 days"]
    I3{"Invitee has<br/>an account?"}
    I4["Sign up with the invited email<br/>verified by the invitation, no trial"]
    I5["Sign in and click Join"]
    I6["Member added with role and project access"]
    M1["Change role, remove a member,<br/>transfer ownership: Owner only"]
    M2["Removed member: web access ends at once,<br/>desktop locks within 15 min"]
    M3["Settings: integrations, audit log, deleted items,<br/>AI usage, support access, data export"]
    D0 --> I1 --> I2 --> I3
    I3 -- no --> I4 --> I6
    I3 -- yes --> I5 --> I6
    D0 --> M1 --> M2
    D0 --> M3
  end

  subgraph QA["QA work on the desktop · WF04, WF07"]
    Q0["Open a project on the desktop<br/>QA Lead, QA Tester, Admin, Owner"]
    QM["Local project from before sign-in?<br/>One-time move into the organization"]
    Q1["Start an agent session"]
    Q2{"Org active, role allowed,<br/>AI allowance left,<br/>session limit not reached?"}
    QX["Blocked with the reason<br/>for example AI allowance used up"]
    Q3["Gateway token, 60 min<br/>Claude Code runs through the AI gateway"]
    Q4["Gateway meters AI units<br/>warns at 80% and 100%"]
    Q5["Test cases, runs and bugs saved locally<br/>SQLite row plus outbox entry"]
    Q6["Sync push 2 s after the last save<br/>cloud assigns a revision"]
    Q7{"Same field changed<br/>by someone else?"}
    Q8["Sync issues: keep mine,<br/>keep theirs, or edit and save"]
    Q9["Other desktops pull the change<br/>visible within 30 s"]
    Q10["Evidence uploaded to S3<br/>pre-signed URL, SHA-256 checked"]
    Q0 -.-> QM
    Q0 --> Q1 --> Q2
    Q2 -- no --> QX
    Q2 -- yes --> Q3 --> Q4
    Q3 --> Q5 --> Q6 --> Q7
    Q7 -- yes --> Q8 --> Q6
    Q7 -- no --> Q9
    Q5 --> Q10
  end

  subgraph WP["Web portal, reports and clients · WF05"]
    P1["Synced data in the portal<br/>coverage, test cases, runs, bugs, evidence"]
    P2["Create a report<br/>execution, coverage or bug report"]
    P3["Report worker freezes a data snapshot<br/>and renders the PDF, under 60 s"]
    P4{"Share how?"}
    P5["Publish to the project's Viewers"]
    P6["Share link<br/>expiry 1 h to 90 days, optional password"]
    C1["Viewer / Client signs in<br/>sees only invited projects and allowed sections"]
    C2["Link visitor without an account<br/>read-only, stops when revoked"]
    P1 --> P2 --> P3 --> P4
    P4 -- publish --> P5 --> C1
    P4 -- link --> P6 --> C2
  end

  subgraph BL["Subscription and billing · WF06"]
    B0["Hourly job: trial reminders<br/>at 7, 3 and 1 days left"]
    B1{"Plan bought before<br/>the trial ends?"}
    B2["Organization becomes read_only<br/>view and export only, no data deleted"]
    B3["Owner: Settings > Billing<br/>plan, monthly or yearly, seats, billing profile"]
    B4{"Billing country<br/>India?"}
    B5["Razorpay: INR, UPI, cards,<br/>net banking, GST invoice"]
    B6["Stripe: USD, cards"]
    B7["Provider webhook confirms payment<br/>the redirect alone never activates"]
    B8["Organization active<br/>plan limits applied, AI allowance reset, invoice emailed"]
    B9{"Renewal paid?"}
    B10["past_due: 7-day grace<br/>work continues, invites blocked"]
    B0 --> B1
    B1 -- no --> B2 --> B3
    B1 -- yes --> B3
    B3 --> B4
    B4 -- yes --> B5 --> B7
    B4 -- no --> B6 --> B7
    B7 --> B8 --> B9
    B9 -- yes --> B8
    B9 -- no --> B10
    B10 -- "paid within 7 days" --> B8
    B10 -- "grace ended" --> B2
  end

  subgraph SA["MobPilot Super Admin · WF08"]
    A1["Staff console on its own domain<br/>MFA and allowed IP only"]
    A2["Find the organization<br/>metadata only, no project content"]
    A3["Request support access<br/>scope, 1 to 72 h, reason, ticket"]
    A4{"Owner or Admin<br/>approves in the portal?"}
    A5["Read-only access, every view audited<br/>members see a support banner"]
    A6["Grant expires or is revoked<br/>access summary emailed"]
    A8["No access to content"]
    A7["Suspend or reactivate, extend trial, change plan,<br/>plan catalogue, app versions, incidents"]
    A1 --> A2 --> A3 --> A4
    A4 -- yes --> A5 --> A6
    A4 -- no --> A8
    A1 --> A7
  end

  subgraph RL["Release and updates · WF09"]
    X1["Merge request pipeline<br/>lint, tests, tenant isolation, sync, scans"]
    X2["Merge to main, deploy to dev"]
    X3["Cloud tag: staging, QA sign-off,<br/>production after tech lead approval"]
    X4["Desktop tag: signed build, 3 days on beta,<br/>stable at 10%, 50%, 100%"]
    X5["Desktop auto-updates<br/>below min_supported must update"]
    X1 --> X2 --> X3
    X2 --> X4 --> X5
  end

  S6 --> D0
  S6 --> B0
  R2 -- web --> D0
  RD4 --> Q0
  Q6 --> P1
  Q10 --> P1
  C1 ~~~ A1
  C2 ~~~ X1

  classDef user stroke-width:1.5px
  classDef admin stroke-width:1.5px
  classDef qa stroke-width:1.5px
  classDef client stroke-width:1.5px
  classDef system stroke-width:1px
  classDef staff stroke-width:1.5px
  classDef decision stroke-width:1.5px
  class V0,S1,S4,S5,R0,RW,RD1,RD2,R2,I4,I5 user
  class D0,I1,M1,M3,B3 admin
  class Q0,QM,Q1,Q5,Q8,P1,P2,P5,P6 qa
  class C1,C2 client
  class S2,S6,RD3,RD4,I2,I6,M2,QX,Q3,Q4,Q6,Q9,Q10,P3,B0,B2,B5,B6,B7,B8,B10,A6,X2,X5 system
  class A1,A2,A3,A5,A7,A8,X1,X3,X4 staff
  class S3,R1,I3,Q2,Q7,P4,B1,B4,B9,A4 decision
```

## Organization status

Every flow above checks the organization status. The full state diagrams are in
[workflow 01 section 7.2](01-signup-organization-trial.md#72-organization-status) and
[workflow 06 section 7](06-subscription-and-billing.md#7-states).

| Status | How it is reached | What members can do |
|---|---|---|
| `trial` | Organization created (first trial for this user) | Everything, within the Free Trial limits |
| `active` | Payment confirmed by the provider webhook | Everything, within the plan limits |
| `past_due` | Renewal payment failed | Work continues for 7 days; inviting is blocked |
| `read_only` | Trial ended, grace ended or plan cancelled | Sign in, view, search, export. No edits, agent sessions, runs, uploads or invites. The Owner can still pay |
| `suspended` | Super Admin (abuse, legal) | Notice only; share links and Viewer access stop |
| `deleted` | Owner deletes, or the retention period ends | Nothing |

## Change log

| Date | Change |
|---|---|
| 2026-11-27 | First version, summarising workflows 01 to 09 |
