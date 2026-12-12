-- Migration 0033a: users.role CHECK expansion — Part A recovery (EBATT-217 Sprint 2 Phase 0).
--
-- Context:
-- Migration 0033 Part A (the users-table rebuild that adds 'recipient' to the
-- role CHECK constraint) was attempted by the Sprint 1 Deployer via
-- `wrangler d1 execute --file=...` and blocked at the DROP TABLE users step
-- because D1 enforces foreign-key integrity across 13 child tables that
-- reference users(id). The wrangler CLI splits a multi-statement --file=
-- invocation into separate HTTP requests; PRAGMA state (including
-- defer_foreign_keys) does NOT persist between those requests, so the
-- CREATE → INSERT → DROP → RENAME pattern fails regardless of any PRAGMA
-- prefix when issued via the CLI.
--
-- Workaround (Phase 0 primary path):
-- POST this entire file as a SINGLE multi-statement query body to the D1
-- REST API at
--   https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/d1/database/{DB}/query
-- using scripts/apply-0033a-via-api.sh. When the API receives a multi-
-- statement body in a single POST, all statements execute within one
-- implicit D1 transaction, and the leading PRAGMA defer_foreign_keys=TRUE
-- is honoured for the duration — deferring FK enforcement until the
-- implicit COMMIT at the end of the request, by which point users_new has
-- been renamed to users and every child-table FK still resolves correctly.
--
-- This file is intentionally NOT registered under the wrangler auto-
-- discovery migrations set. It is applied once, out of band, by
-- scripts/apply-0033a-via-api.sh. After successful application, the
-- Deployer records a row in d1_migrations noting manual application.
--
-- Part B of migration 0033 (transmittal_recipients.email_provider_message_id)
-- is ALREADY APPLIED to remote D1 (Sprint 1 Deployer). Do NOT re-run it here.
--
-- Rollback recipe (if mid-rebuild failure):
--   DROP TABLE IF EXISTS users_new;
-- then re-run this script.

-- =========================================================================
-- Defer FK enforcement for the duration of the implicit transaction.
-- D1 supports this PRAGMA per Cloudflare D1 docs. It is the ONLY PRAGMA
-- path to rebuild an FK-referenced parent table on D1:
--   - PRAGMA foreign_keys = OFF             → silently ignored by D1.
--   - PRAGMA writable_schema = ON           → rejected with SQLITE_AUTH.
--   - PRAGMA defer_foreign_keys = TRUE      → honoured within one txn.
-- =========================================================================
PRAGMA defer_foreign_keys = TRUE;

-- =========================================================================
-- users table rebuild — adds 'recipient' to role CHECK.
-- Column list mirrors live production schema captured 2026-04-23 (identical
-- to migrations/0033_recipient-role-and-email-audit.sql lines 26–46).
-- =========================================================================

CREATE TABLE users_new (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  email_verified BOOLEAN DEFAULT FALSE,
  email_domain TEXT NOT NULL,
  domain_type TEXT NOT NULL CHECK (domain_type IN ('business', 'personal', 'disposable')),
  signup_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_login DATETIME,
  verification_token TEXT,
  verification_expires DATETIME,
  company_name TEXT,
  first_name TEXT,
  last_name TEXT,
  signup_ip TEXT,
  last_login_ip TEXT,
  account_status TEXT DEFAULT 'active' CHECK (account_status IN ('active', 'suspended', 'deleted')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin', 'super_admin', 'recipient'))
);

INSERT INTO users_new
  (id, email, email_verified, email_domain, domain_type, signup_date,
   last_login, verification_token, verification_expires, company_name,
   first_name, last_name, signup_ip, last_login_ip, account_status,
   created_at, updated_at, tenant_id, role)
SELECT
   id, email, email_verified, email_domain, domain_type, signup_date,
   last_login, verification_token, verification_expires, company_name,
   first_name, last_name, signup_ip, last_login_ip, account_status,
   created_at, updated_at, tenant_id, role
  FROM users;

DROP TABLE users;
ALTER TABLE users_new RENAME TO users;

-- Recreate every non-autoindex previously on users (autoindexes for PK on
-- id and UNIQUE on email are recreated automatically by the new CREATE
-- TABLE above).
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_verification_token ON users(verification_token);
CREATE INDEX idx_users_tenant ON users(tenant_id);
CREATE INDEX idx_users_tenant_email ON users(tenant_id, email);
