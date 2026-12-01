import "server-only";
import type { AccountUser, OrganizationSummary } from "../types";

/** The API's DTOs (apps/new_api: authService toUserDto, organizationService OrganizationDto). */
export type UserDto = {
  uuid: string;
  email: string;
  first_name: string;
  last_name: string | null;
  name: string;
  time_zone: string;
  email_verified: boolean;
  last_organization_uuid: string | null;
  created_at: string;
};

export type OrganizationDto = {
  uuid: string;
  name: string;
  slug: string;
  time_zone: string;
  status: OrganizationSummary["status"];
  trial_ends_at: string | null;
  trial_days_left: number | null;
  role: OrganizationSummary["role"];
  provisioning_status: OrganizationSummary["provisioningStatus"];
  created_at: string;
};

export const toAccountUser = (dto: UserDto): AccountUser => ({
  firstName: dto.first_name,
  lastName: dto.last_name,
  email: dto.email,
  emailVerified: dto.email_verified,
  memberSince: dto.created_at,
});

export const toOrganizationSummary = (dto: OrganizationDto): OrganizationSummary => ({
  uuid: dto.uuid,
  name: dto.name,
  slug: dto.slug,
  status: dto.status,
  trialDaysLeft: dto.trial_days_left,
  role: dto.role,
  provisioningStatus: dto.provisioning_status,
});
