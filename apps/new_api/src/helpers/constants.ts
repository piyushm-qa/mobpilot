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
 * web_bff = request body, held by the website's Next.js server for the browser (apps/new-website);
 * admin_web = the admin panel's own httpOnly cookie (mp_admin_rt), admins only, this PC only.
 */
export const SESSION_CLIENTS = ["web", "desktop", "web_bff", "admin_web"] as const;
export type SessionClient = (typeof SESSION_CLIENTS)[number];
/** Clients that receive and present the refresh token in the body instead of the cookie. */
export const BODY_CHANNEL_CLIENTS = ["desktop", "web_bff"] as const;
export type BodyChannelClient = (typeof BODY_CHANNEL_CLIENTS)[number];

/** Whether the last invite mail (temporary password) went out. */
export const INVITE_STATUSES = ["queued", "sent", "failed"] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

/** Platforms the desktop app reports at sign-in and in the update check. */
export const CLIENT_PLATFORMS = ["win32", "linux", "darwin"] as const;
export type ClientPlatform = (typeof CLIENT_PLATFORMS)[number];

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

/** Desktop releases (app_releases, migration 20261216000002). */
export const RELEASE_PLATFORMS = ["win32", "linux"] as const;
export type ReleasePlatform = (typeof RELEASE_PLATFORMS)[number];
export const RELEASE_ARCHES = ["x64", "arm64"] as const;
export type ReleaseArch = (typeof RELEASE_ARCHES)[number];
/** Installer kind per platform: the Windows NSIS setup, the Ubuntu .deb. */
export const RELEASE_KINDS = { win32: "nsis", linux: "deb" } as const;
export type ReleaseKind = (typeof RELEASE_KINDS)[ReleasePlatform];
export const RELEASE_UPDATE_TYPES = ["optional", "required"] as const;
export type ReleaseUpdateType = (typeof RELEASE_UPDATE_TYPES)[number];
export const RELEASE_STATUSES = ["draft", "published", "withdrawn"] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];
