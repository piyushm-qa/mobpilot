// Shapes the admin API returns (supabase/functions/api/services/adminUsers.ts, releases.ts).

export type UserStatus = 'active' | 'pending' | 'unconfirmed' | 'waiting' | 'email_not_sent' | 'access_off' | 'disabled';

export interface AdminUser {
  uuid: string;
  first_name: string;
  last_name: string | null;
  name: string;
  email: string;
  phone: string | null;
  team: string | null;
  job_title: string | null;
  status: UserStatus;
  temp_password_expired: boolean;
  desktop_access: boolean;
  email_verified: boolean;
  roles: string[];
  is_admin: boolean;
  invite_status: 'queued' | 'sent' | 'failed' | null;
  invited_at: string | null;
  last_sign_in_at: string | null;
  last_seen_at: string | null;
  device_name: string | null;
  client_platform: string | null;
  client_version: string | null;
  /** Their organization and role in it; null for MobPilot staff and people not approved yet. */
  organization: { uuid: string; name: string; role: OrgRole; status: OrgStatus } | null;
  /** The organization name they gave when asking for a free trial. */
  signup_org_name: string | null;
  created_at: string;
}

export type OrgStatus = 'trial' | 'active' | 'suspended';
export type OrgRole = 'owner' | 'admin' | 'member';

export interface Organization {
  uuid: string;
  name: string;
  slug: string;
  status: OrgStatus;
  status_reason: string | null;
  status_changed_at: string;
  trial_ends_at: string | null;
  /** Rounded up: 1 on the last day, 0 or less once the trial ended. Null when not on trial. */
  trial_days_left: number | null;
  owner: { uuid: string; name: string; email: string } | null;
  users: number;
  projects: number;
  file_bytes: number;
  created_at: string;
}

export interface OrganizationPage {
  organizations: Organization[];
  pagination: { page: number; limit: number; total: number; pages: number };
}

export interface UserSessionRow {
  uuid: string;
  device_name: string | null;
  client_platform: string | null;
  client_version: string | null;
  signed_in_at: string | null;
  last_seen_at: string | null;
  ended_at: string | null;
  ended_reason: string | null;
}

export interface Page<T> {
  users: T[];
  pagination: { page: number; limit: number; total: number; pages: number };
}

export interface Me {
  user: AdminUser;
  must_change_password: boolean;
  is_super_admin: boolean;
  permissions: string[];
}

export type ReleaseStatus = 'draft' | 'published' | 'withdrawn';

export interface Release {
  uuid: string;
  platform: 'win32' | 'linux';
  arch: 'x64' | 'arm64';
  kind: 'nsis' | 'deb';
  version: string;
  update_type: 'optional' | 'required';
  status: ReleaseStatus;
  is_latest: boolean;
  notes: string | null;
  file_name: string;
  size_bytes: number;
  sha512: string;
  key_id: string;
  uploaded: boolean;
  file_available: boolean;
  created_at: string;
  published_at: string | null;
  withdrawn_at: string | null;
  created_by: string | null;
  published_by: string | null;
}

export interface ReleaseList {
  enabled: boolean;
  /** Where installers go: this server's disk, or Vercel Blob (the cloud server). */
  storage?: 'disk' | 'blob';
  max_size_bytes: number;
  releases: Release[];
  clients: { platform: string; version: string | null; people: number }[];
}
