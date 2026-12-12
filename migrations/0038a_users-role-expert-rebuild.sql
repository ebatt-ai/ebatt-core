-- Migration 0038a: users.role CHECK expansion — Part A of EBATT-225 (Expert Support Surface).
--
-- Context:
-- EBATT-225 §6 amendment (added 2026-05-04 post-EBATT-221-deploy) instructs the
-- Builder that the doc_register CHECK extension previously called for as Part D
-- of migration 0038 is ALREADY APPLIED on prod via the 2026-05-04 export →
-- edit → import D1 swap to ebatt-users-v3. Parts A, B, C remain required:
--   - Part A: users.role CHECK extended to add 'expert'             ← THIS FILE
--   - Part B: threads.thread_type CHECK extended with EXPERT_CONSULT (in 0038)
--   - Part C: expert_requests table created (in 0038)
--
-- Why this is a separate file:
-- The users-table rebuild requires the same REST-API path that EBATT-217 used
-- for migration 0033a (the 'recipient' role addition). Wrangler CLI splits
-- multi-statement --file= invocations across separate HTTP requests, dropping
-- PRAGMA state between them. PRAGMA defer_foreign_keys=TRUE is the only PRAGMA
-- D1 honours and only within ONE HTTP POST. users has 13 FK-referencing child
-- tables (verified 2026-04-23) so a CREATE _new + INSERT-SELECT + DROP +
-- RENAME can ONLY succeed if the entire body executes in one implicit
-- transaction.
--
-- Apply via: scripts/apply-0038a-via-api.sh (modeled on apply-0033a-via-api.sh).
--
-- This file is intentionally NOT registered under wrangler auto-discovery.
-- It is applied once, out of band. After successful application, the script
-- records a row in d1_migrations.
--
-- Rollback recipe (if mid-rebuild failure):
--   DROP TABLE IF EXISTS users_new;
-- then re-run the apply script.
--
-- Schema captured 2026-05-04 from live ebatt-users-v3 — 19 columns; matches
-- the post-0033a schema with 'expert' added to the role CHECK enum.

PRAGMA defer_foreign_keys = TRUE;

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
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin', 'super_admin', 'recipient', 'expert'))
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

-- Recreate non-autoindex indexes that lived on the old users table.
-- The PK on id and the UNIQUE on email are recreated automatically by the
-- new CREATE TABLE above.
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_verification_token ON users(verification_token);
CREATE INDEX idx_users_tenant ON users(tenant_id);
CREATE INDEX idx_users_tenant_email ON users(tenant_id, email);
