-- C001: accounts, sessions, organizations, memberships, audit log.
-- Design: docs/SaaS/03-data-model-and-permissions.md (sections 2.1, 2.3, 2.4) and workflow 01.
-- Runs as the owner role. The API uses the non-owner role `mobpilot_app`, so RLS applies to it.

-- ---------------------------------------------------------------------------
-- Users (platform table, no RLS: only the auth module reads it, by id or email)
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id                 text PRIMARY KEY,
  idp_subject        text UNIQUE,                       -- set when a managed identity provider is added
  email              text NOT NULL,                     -- as typed (trimmed)
  email_normalized   text NOT NULL UNIQUE,              -- lower-case, used for lookups (BR-01)
  name               text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  time_zone          text NOT NULL DEFAULT 'UTC',
  email_verified_at  timestamptz,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked', 'deleted')),
  last_org_id        text,
  terms_version      text NOT NULL,
  terms_accepted_at  timestamptz NOT NULL,
  trial_used_at      timestamptz,                       -- BR-08: one free trial per user
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- Interim local identity provider (Decision D3 is still open). Replaced or kept as a fallback
-- when a managed provider is chosen. Passwords are stored only as scrypt hashes.
CREATE TABLE local_credentials (
  user_id              text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  password_hash        text NOT NULL,
  failed_count         integer NOT NULL DEFAULT 0,
  first_failed_at      timestamptz,
  locked_until         timestamptz,
  password_changed_at  timestamptz NOT NULL DEFAULT now()
);

-- Single-use email tokens. Only the SHA-256 hash of the token is stored.
CREATE TABLE email_tokens (
  id          text PRIMARY KEY,
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify_email', 'password_reset')),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_tokens_user_purpose ON email_tokens (user_id, purpose, created_at DESC);

-- Refresh-token sessions. Rotation keeps the previous hash so reuse can be detected,
-- in which case the whole family is revoked.
CREATE TABLE sessions (
  id                           text PRIMARY KEY,
  user_id                      text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id                    text NOT NULL,
  refresh_token_hash           text NOT NULL UNIQUE,
  previous_refresh_token_hash  text,
  client                       text NOT NULL CHECK (client IN ('web', 'desktop')),
  device_name                  text,
  ip                           text,
  user_agent                   text,
  created_at                   timestamptz NOT NULL DEFAULT now(),
  last_seen_at                 timestamptz NOT NULL DEFAULT now(),
  rotated_at                   timestamptz NOT NULL DEFAULT now(),
  expires_at                   timestamptz NOT NULL,   -- sliding: 30 days after last use
  absolute_expires_at          timestamptz NOT NULL,   -- hard cap: 90 days after sign-in (Decision D12)
  revoked_at                   timestamptz,
  revoked_reason               text
);
CREATE INDEX sessions_user ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_previous_hash ON sessions (previous_refresh_token_hash);

-- ---------------------------------------------------------------------------
-- Organizations and memberships (tenant data: row-level security)
-- ---------------------------------------------------------------------------
CREATE TABLE organizations (
  id                 text PRIMARY KEY,
  name               text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  slug               text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  time_zone          text NOT NULL DEFAULT 'UTC',
  status             text NOT NULL CHECK (status IN ('trial', 'active', 'past_due', 'read_only', 'suspended', 'deleted')),
  status_reason      text,
  status_changed_at  timestamptz NOT NULL DEFAULT now(),
  trial_ends_at      timestamptz,
  created_by         text NOT NULL REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organizations_created_by ON organizations (created_by, created_at DESC);

CREATE TABLE memberships (
  id          text PRIMARY KEY,
  org_id      text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('owner', 'admin', 'qa_lead', 'qa_tester', 'viewer')),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  removed_at  timestamptz,
  removed_by  text REFERENCES users(id),
  UNIQUE (org_id, user_id)
);
CREATE INDEX memberships_user ON memberships (user_id) WHERE status = 'active';
-- Exactly one active Owner per organization.
CREATE UNIQUE INDEX memberships_one_owner ON memberships (org_id) WHERE role = 'owner' AND status = 'active';

-- RLS. The API sets these per transaction:
--   app.user_id : the signed-in user (from a verified access token)
--   app.org_id  : the organization the request acts on (from the URL, so NOT trusted on its own)
-- Policies grant access by real, active membership. app.org_id alone never grants a read, so a
-- request that names another organization's id sees nothing even if application code forgets a check.
-- The API must connect as the non-owner role (mobpilot_app); RLS always applies to it.
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;

-- Membership check used by the policies. SECURITY DEFINER (runs as the table owner, which is not
-- subject to RLS here) so the memberships policy can call it without recursing into itself.
CREATE FUNCTION app_is_member(p_org_id text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (
      SELECT 1 FROM memberships
       WHERE org_id = p_org_id
         AND user_id = current_setting('app.user_id', true)
         AND status = 'active')
  $$;
REVOKE ALL ON FUNCTION app_is_member(text) FROM PUBLIC;

-- The organization being created in this transaction by this user (before its Owner membership exists).
CREATE FUNCTION app_is_creating(p_org_id text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT p_org_id = current_setting('app.org_id', true)
       AND EXISTS (SELECT 1 FROM organizations
                    WHERE id = p_org_id AND created_by = current_setting('app.user_id', true))
       AND NOT EXISTS (SELECT 1 FROM memberships WHERE org_id = p_org_id)
  $$;
REVOKE ALL ON FUNCTION app_is_creating(text) FROM PUBLIC;

CREATE POLICY memberships_select ON memberships FOR SELECT
  USING (user_id = current_setting('app.user_id', true) OR app_is_member(org_id));
-- Inserts: by a member of the organization (role rules are enforced by the API's can()),
-- or the creator adding the first Owner of the organization being created.
CREATE POLICY memberships_insert ON memberships FOR INSERT
  WITH CHECK (app_is_member(org_id)
              OR (app_is_creating(org_id) AND role = 'owner' AND user_id = current_setting('app.user_id', true)));
CREATE POLICY memberships_update ON memberships FOR UPDATE
  USING (app_is_member(org_id)) WITH CHECK (app_is_member(org_id));

CREATE POLICY organizations_select ON organizations FOR SELECT
  USING (app_is_member(id)
         OR (id = current_setting('app.org_id', true) AND created_by = current_setting('app.user_id', true)));
CREATE POLICY organizations_insert ON organizations FOR INSERT
  WITH CHECK (id = current_setting('app.org_id', true)
              AND created_by = current_setting('app.user_id', true));
CREATE POLICY organizations_update ON organizations FOR UPDATE
  USING (app_is_member(id)) WITH CHECK (app_is_member(id));

-- ---------------------------------------------------------------------------
-- Audit log: insert-only, hash-chained per organization plus one platform chain
-- ---------------------------------------------------------------------------
CREATE TABLE audit_log (
  seq            bigserial PRIMARY KEY,
  id             text NOT NULL UNIQUE,
  chain_key      text NOT NULL,                 -- 'platform' or 'org:<org_id>'
  scope          text NOT NULL CHECK (scope IN ('org', 'platform')),
  org_id         text,
  actor_user_id  text,
  actor_type     text NOT NULL CHECK (actor_type IN ('user', 'agent', 'system', 'super_admin', 'anonymous')),
  action         text NOT NULL,
  target_type    text,
  target_id      text,
  ip             text,
  details        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  prev_hash      text,
  hash           text NOT NULL,
  CHECK ((scope = 'org') = (org_id IS NOT NULL))
);
CREATE INDEX audit_log_chain ON audit_log (chain_key, seq DESC);

-- ---------------------------------------------------------------------------
-- Grants for the API role (least privilege; no DELETE on audit_log, no UPDATE either)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mobpilot_app') THEN
    GRANT USAGE ON SCHEMA public TO mobpilot_app;
    GRANT SELECT, INSERT, UPDATE ON users, local_credentials, email_tokens, sessions TO mobpilot_app;
    GRANT SELECT, INSERT, UPDATE ON organizations, memberships TO mobpilot_app;
    GRANT SELECT, INSERT ON audit_log TO mobpilot_app;
    GRANT USAGE ON SEQUENCE audit_log_seq_seq TO mobpilot_app;
    GRANT EXECUTE ON FUNCTION app_is_member(text), app_is_creating(text) TO mobpilot_app;
  END IF;
END $$;
