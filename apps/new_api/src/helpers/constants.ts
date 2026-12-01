/**
 * Allowed values of CHECK-constrained columns. One list feeds the model validation, the Joi
 * schemas and the API docs, and matches the CHECK constraints in the migrations, so the API
 * allow-list and the database cannot drift (.claude/docs/database-conventions.md:188-192).
 * Kept here, not in the model files: those export their factory through module.exports.
 */

export const EMAIL_TOKEN_PURPOSES = ["verify_email", "password_reset"] as const;
export type EmailTokenPurpose = (typeof EMAIL_TOKEN_PURPOSES)[number];

/**
 * How a session holds its refresh token, pinned for the session's whole life:
 * web = httpOnly cookie in the browser; desktop = request body (the desktop app's keychain);
 * web_bff = request body, held by the website's Next.js server for the browser (apps/new-website).
 */
export const SESSION_CLIENTS = ["web", "desktop", "web_bff"] as const;
export type SessionClient = (typeof SESSION_CLIENTS)[number];
/** Clients that receive and present the refresh token in the body instead of the cookie. */
export const BODY_CHANNEL_CLIENTS = ["desktop", "web_bff"] as const;
export type BodyChannelClient = (typeof BODY_CHANNEL_CLIENTS)[number];

export const ORGANIZATION_STATUSES = ["trial", "active", "past_due", "read_only", "suspended", "deleted"] as const;
export type OrganizationStatus = (typeof ORGANIZATION_STATUSES)[number];

export const PROVISIONING_STATUSES = ["pending", "running", "ready", "failed"] as const;
export type ProvisioningStatus = (typeof PROVISIONING_STATUSES)[number];

export const MEMBERSHIP_ROLES = ["owner", "admin", "qa_lead", "qa_tester", "viewer"] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export const MEMBERSHIP_STATUSES = ["active", "removed"] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const AUDIT_ACTOR_TYPES = ["user", "agent", "system", "super_admin", "anonymous"] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

/** Scope of an organization permission (docs/SaaS/03 §5): everywhere, own projects, own items, shared items. */
export const ROLE_PERMISSION_SCOPES = ["all", "project", "own", "shared"] as const;
export type RolePermissionScope = (typeof ROLE_PERMISSION_SCOPES)[number];
