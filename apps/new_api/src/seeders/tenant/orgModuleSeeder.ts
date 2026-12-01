import { db } from "../../models";
import type { OrgModuleAttributes } from "../../models/tenant/OrgModule";
import { SeedOptions, upsertByKey } from "../helpers";

/**
 * Organization permission modules. Source: docs/SaaS/03-data-model-and-permissions.md §5.1-5.2.
 * Platform-owned reference data: upserted on `key` in every organization schema.
 */
export const orgModules: Partial<OrgModuleAttributes>[] = [
  { key: "organization", name: "Organization", description: "Settings, ownership, export and deletion", module_order: 1 },
  { key: "members", name: "Members", description: "Invitations, roles and removal", module_order: 2 },
  { key: "integrations", name: "Integrations", description: "Jira / ClickUp connections", module_order: 3 },
  { key: "billing", name: "Billing and usage", description: "Subscription, invoices, AI usage", module_order: 4 },
  { key: "projects", name: "Projects", description: "Projects, members, requirements, coverage", module_order: 5 },
  { key: "test_cases", name: "Test cases", description: "Writing, approving and deleting test cases", module_order: 6 },
  { key: "runs", name: "Test runs", description: "Running tests and agent sessions", module_order: 7 },
  { key: "bugs", name: "Bugs", description: "Reporting, triage and filing to trackers", module_order: 8 },
  { key: "reports", name: "Reports", description: "Reports, releases, share links and evidence", module_order: 9 },
].map((m) => ({ ...m, is_active: true }));

export const seedOrgModules = (opts: SeedOptions) =>
  upsertByKey<OrgModuleAttributes>(db.tenant.OrgModule, orgModules, "key", opts);
