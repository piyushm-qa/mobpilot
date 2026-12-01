-- Runs once, when the local Postgres volume is first created.
-- mobpilot      : owner role, used only to run migrations.
-- mobpilot_app  : role the API connects with. It is NOT the table owner and has no BYPASSRLS,
--                 so row-level security policies always apply to it.
CREATE ROLE mobpilot_app LOGIN PASSWORD 'mobpilot_app_dev' NOSUPERUSER NOBYPASSRLS;

-- Separate database for automated tests.
CREATE DATABASE mobpilot_cloud_test OWNER mobpilot;
