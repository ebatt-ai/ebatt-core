-- Migration 0033: Recipient role + email-audit column.
-- EBATT-217 Sprint 1.
--
-- Two concerns in one migration:
--
-- (A) users.role CHECK constraint expansion to include 'recipient'.
--     CHECK constraints cannot be altered in-place in SQLite, so this
--     requires a full table rebuild. The new column list is mirrored
--     EXACTLY from the live production schema (verified via
--     `npx wrangler d1 execute ebatt-users --remote --command
--      "SELECT sql FROM sqlite_master WHERE type='table' AND name='users'"`
--     on 2026-04-23). All 19 columns + types + defaults preserved.
--
-- (B) transmittal_recipients.email_provider_message_id (TEXT, NULL).
--     Owner decision G5. Resend message-id is captured here on dispatch
--     success in Sprint 4. Plain ADD COLUMN — no CHECK involved.
--
-- Rollback recipe (if mid-rebuild failure):
--   DROP TABLE IF EXISTS users_new;
-- then re-run this migration.

-- =========================================================================
-- (A) users table rebuild — adds 'recipient' to role CHECK.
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

-- =========================================================================
-- (B) transmittal_recipients.email_provider_message_id
-- =========================================================================
ALTER TABLE transmittal_recipients
  ADD COLUMN email_provider_message_id TEXT;
