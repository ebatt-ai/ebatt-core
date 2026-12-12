-- Migration 0041: manufacturer_users.account_status CHECK expansion — BUG-FIX-120.
--
-- Context:
-- EBATT-041 Sprint 3 changed registerManufacturer to INSERT new users with
-- account_status='pending', but the live manufacturer_users CHECK only
-- allowed ('active','suspended','deleted'). Every manufacturer registration
-- via POST /api/v1/manufacturer/auth/register has been failing on the D1
-- CHECK constraint and returning a generic 500.
--
-- Why this is a separate file (not a wrangler-discoverable migration):
-- The same constraints that drove 0033a / 0038a apply here. The full table
-- rebuild (CREATE _new + INSERT-SELECT + DROP + RENAME + recreate indexes)
-- only succeeds if the entire body executes inside ONE implicit transaction
-- with PRAGMA defer_foreign_keys=TRUE. Wrangler CLI splits multi-statement
-- --file= invocations across separate HTTP requests and drops PRAGMA state
-- between them. This file is therefore applied via the REST API single-POST
-- script (scripts/apply-0041-via-api.sh), exactly like 0033a and 0038a.
--
-- After successful application the apply script records this filename in
-- d1_migrations so any future `wrangler d1 migrations apply` invocation
-- skips it cleanly.
--
-- FK children referencing manufacturer_users(id) (verified 2026-05-08 via
-- live wrangler d1 execute --remote on ebatt-users-v4):
--   - manufacturer_sessions.manufacturer_user_id (NOT NULL, TEXT)
--   - quote_responses.manufacturer_user_id (nullable, TEXT)
-- Both keep resolving across DROP+RENAME because TEXT id values are
-- preserved 1:1 by INSERT-SELECT and FK validation is deferred to commit
-- by PRAGMA defer_foreign_keys=TRUE.
--
-- Rollback recipe (if mid-rebuild failure):
--   DROP TABLE IF EXISTS manufacturer_users_new;
-- then re-run the apply script.
--
-- Schema captured 2026-05-08 from live ebatt-users-v4 — 13 columns; matches
-- the post-0040 schema with 'pending' added to the account_status CHECK enum.

PRAGMA defer_foreign_keys = TRUE;

CREATE TABLE manufacturer_users_new (
  id TEXT PRIMARY KEY,
  manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
  email TEXT NOT NULL UNIQUE,
  first_name TEXT,
  last_name TEXT,
  role TEXT NOT NULL DEFAULT 'sales_rep' CHECK (role IN ('sales_rep', 'admin', 'viewer')),
  email_verified INTEGER NOT NULL DEFAULT 0,
  last_login INTEGER,
  account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'suspended', 'deleted', 'pending')),
  created_at INTEGER DEFAULT (unixepoch()),
  updated_at INTEGER DEFAULT (unixepoch()),
  verification_token TEXT,
  verification_expires INTEGER
) STRICT;

INSERT INTO manufacturer_users_new
  (id, manufacturer_id, email, first_name, last_name, role, email_verified,
   last_login, account_status, created_at, updated_at,
   verification_token, verification_expires)
SELECT
   id, manufacturer_id, email, first_name, last_name, role, email_verified,
   last_login, account_status, created_at, updated_at,
   verification_token, verification_expires
  FROM manufacturer_users;

DROP TABLE manufacturer_users;
ALTER TABLE manufacturer_users_new RENAME TO manufacturer_users;

-- Recreate non-autoindex indexes that lived on the old manufacturer_users
-- table. The PK on id and the UNIQUE on email are recreated automatically
-- by the new CREATE TABLE above.
CREATE INDEX idx_mfr_users_manufacturer ON manufacturer_users(manufacturer_id);
CREATE INDEX idx_mfr_users_email ON manufacturer_users(email);
