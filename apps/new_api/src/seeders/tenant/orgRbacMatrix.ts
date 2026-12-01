import type { MembershipRole, RolePermissionScope } from "../../helpers/constants";

/**
 * The organization permission matrix, transcribed from docs/SaaS/03-data-model-and-permissions.md
 * §5.1 (organization) and §5.2 (projects and testing).
 *
 *   all     ✅ allowed everywhere in the organization
 *   project ⚪ only on projects the member belongs to
 *   own     only the member's own items ("Own usage", "own session")
 *   shared  only items shared with them (Viewer / Client)
 *
 * A role that is not listed for a permission does not have it (❌). Rules that are not a matrix
 * cell, such as "an Admin cannot change the Owner", are enforced in the services.
 */
type Grants = Partial<Record<MembershipRole, RolePermissionScope>>;

export interface OrgPermissionDef {
  key: string;
  module: string;
  name: string;
  grants: Grants;
}

const ownerAdmin: Grants = { owner: "all", admin: "all" };
const leadProject: Grants = { ...ownerAdmin, qa_lead: "project" };
const testerProject: Grants = { ...leadProject, qa_tester: "project" };
const viewerShared: Grants = { ...testerProject, viewer: "shared" };

export const ORG_PERMISSIONS: OrgPermissionDef[] = [
  // §5.1 Organization
  { key: "organization.view_settings", module: "organization", name: "View organization settings", grants: { owner: "all", admin: "all", qa_lead: "all", qa_tester: "all" } },
  { key: "organization.edit_settings", module: "organization", name: "Edit organization name, logo, time zone", grants: ownerAdmin },
  { key: "organization.transfer_ownership", module: "organization", name: "Transfer ownership", grants: { owner: "all" } },
  { key: "organization.view_audit_log", module: "organization", name: "View audit log", grants: ownerAdmin },
  { key: "organization.export_data", module: "organization", name: "Export all organization data", grants: { owner: "all" } },
  { key: "organization.delete", module: "organization", name: "Delete organization", grants: { owner: "all" } },
  { key: "organization.grant_support_access", module: "organization", name: "Grant support access to MobPilot", grants: ownerAdmin },
  { key: "members.invite", module: "members", name: "Invite members", grants: ownerAdmin },
  { key: "members.invite_client", module: "members", name: "Invite Viewer / Client to a project", grants: leadProject },
  { key: "members.manage", module: "members", name: "Change roles, remove members", grants: ownerAdmin },
  { key: "integrations.manage", module: "integrations", name: "Manage Jira / ClickUp connections", grants: ownerAdmin },
  { key: "billing.view", module: "billing", name: "View subscription and invoices", grants: ownerAdmin },
  { key: "billing.manage", module: "billing", name: "Change plan, payment method, cancel", grants: { owner: "all" } },
  { key: "billing.buy_usage_packs", module: "billing", name: "Buy AI usage packs", grants: ownerAdmin },
  { key: "billing.view_ai_usage", module: "billing", name: "View AI usage", grants: { ...leadProject, qa_tester: "own" } },
  // §5.2 Projects and testing
  { key: "projects.create", module: "projects", name: "Create project", grants: { owner: "all", admin: "all", qa_lead: "all" } },
  { key: "projects.manage_members", module: "projects", name: "Add or remove project members", grants: leadProject },
  { key: "projects.archive", module: "projects", name: "Archive or delete project", grants: ownerAdmin },
  { key: "projects.upload_requirements", module: "projects", name: "Upload requirements documents", grants: testerProject },
  { key: "projects.approve_coverage", module: "projects", name: "Approve coverage plan", grants: leadProject },
  { key: "test_cases.edit", module: "test_cases", name: "Create and edit test cases", grants: testerProject },
  { key: "test_cases.approve", module: "test_cases", name: "Approve test cases", grants: leadProject },
  { key: "test_cases.delete", module: "test_cases", name: "Delete test cases", grants: leadProject },
  { key: "runs.execute", module: "runs", name: "Run tests and agent sessions (desktop)", grants: testerProject },
  { key: "runs.approve_risky_actions", module: "runs", name: "Approve risky agent actions", grants: { ...leadProject, qa_tester: "own" } },
  { key: "bugs.edit", module: "bugs", name: "Report and edit bugs", grants: testerProject },
  { key: "bugs.triage", module: "bugs", name: "Confirm bug or mark \"Not a bug\"", grants: testerProject },
  { key: "bugs.file_external", module: "bugs", name: "File bugs to Jira / ClickUp", grants: testerProject },
  { key: "reports.create", module: "reports", name: "Create reports", grants: testerProject },
  { key: "reports.approve_release", module: "reports", name: "Approve release (sign-off)", grants: leadProject },
  { key: "reports.create_share_links", module: "reports", name: "Create share links", grants: leadProject },
  { key: "reports.view", module: "reports", name: "View dashboards, test cases, bugs, reports", grants: viewerShared },
  { key: "reports.download_evidence", module: "reports", name: "Download evidence", grants: viewerShared },
  { key: "reports.comment", module: "reports", name: "Comment on bugs and reports", grants: viewerShared },
];

export const ORG_ROLES: Array<{ key: MembershipRole; name: string; description: string }> = [
  { key: "owner", name: "Owner", description: "Full control, including billing, deletion and ownership transfer. Exactly one per organization" },
  { key: "admin", name: "Admin", description: "Manages members, roles, projects and integrations. No billing changes, cannot delete the organization" },
  { key: "qa_lead", name: "QA Lead", description: "Plans testing, approves coverage and test cases, runs and reviews executions, approves releases" },
  { key: "qa_tester", name: "QA Tester", description: "Runs tests, writes test cases and scripts, reports bugs, creates reports" },
  { key: "viewer", name: "Viewer / Client", description: "Read-only access to shared projects, dashboards and reports" },
];
