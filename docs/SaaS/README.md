# MobPilot SaaS documents

This folder holds the detailed scope of work and the workflows for turning MobPilot into a SaaS product. Start with the scope of work, then read the workflow for the area you are working on.

The business plan and the email sent to management are in [../SAAS.md](../SAAS.md).

## Core documents

| File | What it covers | Read it if you are |
|---|---|---|
| [01-scope-of-work.md](01-scope-of-work.md) | Objectives, in scope and out of scope, deliverables, phases S0 to S5 and exit criteria, team, assumptions, dependencies, decisions, sign-off, change control, risks | Everyone |
| [02-target-architecture.md](02-target-architecture.md) | Components, cloud stack, AI gateway, environments, data flows, non-functional targets | Developers, DevOps |
| [03-data-model-and-permissions.md](03-data-model-and-permissions.md) | Tenancy model, cloud tables, sync columns, roles, full permission matrix | Developers, QA |
| [04-delivery-plan.md](04-delivery-plan.md) | Tasks per phase with owner, size and dependencies, milestones, RACI, definition of done | Product, team leads |
| [05-security-and-compliance.md](05-security-and-compliance.md) | Threat model, security requirements, DPDP and GDPR, data handling | Developers, QA, management |
| [06-qa-and-test-plan.md](06-qa-and-test-plan.md) | Test strategy, levels, environments, quality gates, entry and exit criteria per phase | QA, developers |

## Workflows

Each workflow has the same sections: purpose, actors, preconditions, main flow with a diagram, error flows, business rules, states, proposed API endpoints, data touched, emails, security checks, acceptance criteria and open questions.

| File | Workflow |
|---|---|
| [workflows/00-system-flow.md](workflows/00-system-flow.md) | One diagram of the whole system, linking workflows 01 to 09 |
| [workflows/01-signup-organization-trial.md](workflows/01-signup-organization-trial.md) | Sign-up, verification, organization, 14-day trial |
| [workflows/02-team-invites-and-roles.md](workflows/02-team-invites-and-roles.md) | Invitations, roles, project access, ownership transfer |
| [workflows/03-desktop-sign-in-and-licensing.md](workflows/03-desktop-sign-in-and-licensing.md) | Desktop sign-in, organization switcher, licence and offline mode |
| [workflows/04-cloud-sync-and-migration.md](workflows/04-cloud-sync-and-migration.md) | Local-first sync, conflicts, evidence upload, moving local projects to the cloud |
| [workflows/05-web-portal-and-client-sharing.md](workflows/05-web-portal-and-client-sharing.md) | Web portal, reports, sharing with clients |
| [workflows/06-subscription-and-billing.md](workflows/06-subscription-and-billing.md) | Plans, checkout, invoices, renewals, failed payments, limits |
| [workflows/07-ai-gateway-and-usage.md](workflows/07-ai-gateway-and-usage.md) | AI gateway, usage metering, allowances, usage packs |
| [workflows/08-super-admin-and-support.md](workflows/08-super-admin-and-support.md) | Super Admin console, support access, platform health |
| [workflows/09-release-and-deployment.md](workflows/09-release-and-deployment.md) | CI/CD, environments, desktop releases, auto-update, monitoring |
| [workflows/10-implementation-phases.md](workflows/10-implementation-phases.md) | How we build it: phase-by-phase steps, code locations, repo layout, spikes, what starts this week |

## Conventions

- **Phases:** SaaS phases are S0 to S5. The existing roadmap phases are written as "Roadmap 1.x" to avoid confusion.
- **Status:** everything here is a proposal until the product owner signs it off. Decisions are tracked in [01-scope-of-work.md section 12](01-scope-of-work.md#12-decisions-needed).
- **Ids:** acceptance criteria use `WFnn-AC-xx`, security requirements `SEC-xx`, tasks `Sn-xx`. Tests reference these ids.
- **Changes:** follow the change control in [01-scope-of-work.md section 14](01-scope-of-work.md#14-change-control) and add a line to the change log of the file you change.
