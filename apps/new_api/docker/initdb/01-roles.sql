-- Runs once, when a fresh local Postgres volume is created (docker-entrypoint-initdb.d).
-- On an existing volume run `npm run db:init:local` instead: it applies the same steps and is idempotent.
--
-- mobpilot      : owner role (POSTGRES_USER). Runs migrations and creates organization schemas.
-- mobpilot_app  : role the API connects with. Owns nothing, cannot create schemas or tables,
--                 and only receives data privileges (granted by the migration runner).
-- Local development passwords only. Never reuse them anywhere else.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mobpilot_app') THEN
    CREATE ROLE mobpilot_app LOGIN PASSWORD 'mobpilot_app_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;

SELECT 'CREATE DATABASE mobpilot_api OWNER mobpilot'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'mobpilot_api')\gexec
SELECT 'CREATE DATABASE mobpilot_api_test OWNER mobpilot'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'mobpilot_api_test')\gexec
