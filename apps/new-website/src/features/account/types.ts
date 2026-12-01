/**
 * Shapes the account UI works with. They are the narrow, camelCase views the data layer builds
 * from the API's DTOs: only what the page shows crosses to the browser
 * (server-client-boundary.md:217-231).
 */
export const MEMBERSHIP_ROLES = ["owner", "admin", "qa_lead", "qa_tester", "viewer"] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export const ORGANIZATION_STATUSES = ["trial", "active", "past_due", "read_only", "suspended", "deleted"] as const;
export type OrganizationStatus = (typeof ORGANIZATION_STATUSES)[number];

export const PROVISIONING_STATUSES = ["pending", "running", "ready", "failed"] as const;
export type ProvisioningStatus = (typeof PROVISIONING_STATUSES)[number];

export type AccountUser = {
  firstName: string;
  lastName: string | null;
  email: string;
  emailVerified: boolean;
  /** ISO timestamp. */
  memberSince: string;
};

export type OrganizationSummary = {
  uuid: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  trialDaysLeft: number | null;
  role: MembershipRole;
  provisioningStatus: ProvisioningStatus;
};
