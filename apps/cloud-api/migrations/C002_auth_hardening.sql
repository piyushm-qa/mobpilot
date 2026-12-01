-- C002: fixes from the security review of the first auth slice (30 Nov 2026).
--  * Sign-in throttling per account AND client IP, plus an account-wide ceiling, so a stranger cannot
--    lock a user out from another network (review finding 3). Replaces the counters in local_credentials.
--  * Cooldown for the "account already exists" email (finding 5).
--  * Tighter RLS: only Owners and Admins may add or change memberships or edit the organization,
--    and a creator sees an organization only while it is being created (finding 7).

CREATE TABLE login_throttle (
  user_id          text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip               text NOT NULL,
  failed_count     integer NOT NULL DEFAULT 0,
  first_failed_at  timestamptz,
  locked_until     timestamptz,
  PRIMARY KEY (user_id, ip)
);

ALTER TABLE local_credentials DROP COLUMN failed_count;
ALTER TABLE local_credentials DROP COLUMN first_failed_at;
ALTER TABLE local_credentials DROP COLUMN locked_until;

ALTER TABLE users ADD COLUMN signup_notice_at timestamptz;

-- Role of the signed-in user in an organization (NULL when not an active member).
CREATE FUNCTION app_member_role(p_org_id text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT role FROM memberships
     WHERE org_id = p_org_id
       AND user_id = current_setting('app.user_id', true)
       AND status = 'active'
  $$;
REVOKE ALL ON FUNCTION app_member_role(text) FROM PUBLIC;

DROP POLICY memberships_insert ON memberships;
DROP POLICY memberships_update ON memberships;
DROP POLICY organizations_select ON organizations;
DROP POLICY organizations_update ON organizations;

CREATE POLICY memberships_insert ON memberships FOR INSERT
  WITH CHECK (app_member_role(org_id) IN ('owner', 'admin')
              OR (app_is_creating(org_id) AND role = 'owner' AND user_id = current_setting('app.user_id', true)));
CREATE POLICY memberships_update ON memberships FOR UPDATE
  USING (app_member_role(org_id) IN ('owner', 'admin'))
  WITH CHECK (app_member_role(org_id) IN ('owner', 'admin'));

CREATE POLICY organizations_select ON organizations FOR SELECT
  USING (app_is_member(id) OR app_is_creating(id));
CREATE POLICY organizations_update ON organizations FOR UPDATE
  USING (app_member_role(id) IN ('owner', 'admin'))
  WITH CHECK (app_member_role(id) IN ('owner', 'admin'));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mobpilot_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON login_throttle TO mobpilot_app;
    GRANT EXECUTE ON FUNCTION app_member_role(text) TO mobpilot_app;
  END IF;
END $$;
