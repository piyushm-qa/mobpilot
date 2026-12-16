/**
 * The signed-in account on req.user, set by middlewares/memberAuth.ts (MobPilot accounts) or
 * middlewares/auth.ts (admin panel). Ids are strings: Postgres BIGINTs come back as strings.
 */
export interface RequestUserType {
  id: string;
  uuid: string;
  email: string;
  first_name: string;
  last_name: string | null;
  email_verified: boolean;
  is_active: boolean;
  is_verified: boolean;
  is_suspended: boolean;
  /** True while the password is a temporary one. */
  must_change_password: boolean;
  session_id: string;
  session_uuid: string;
  session_client: string;
  /** Platform role keys (admin panel); empty for member requests. */
  roles: string[];
  /** Admin panel only: `<module>.<action>` permission keys. */
  permissions?: Set<string>;
  is_super_admin?: boolean;
}
