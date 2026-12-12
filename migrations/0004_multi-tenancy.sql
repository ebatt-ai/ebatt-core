-- SYSTEM-008 Multi-Tenancy Foundation
-- Generated: 2026-02-24
-- Adds tenant isolation layer to eBatt.ai for multi-domain hosting

-- Tenants registry
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  domain TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  from_email TEXT NOT NULL,
  reply_to_email TEXT NOT NULL,
  cors_origin TEXT NOT NULL,
  cookie_domain TEXT NOT NULL,
  stripe_product_prefix TEXT NOT NULL,
  source_site TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Seed default tenant (eBatt.ai)
INSERT INTO tenants (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain, stripe_product_prefix, source_site)
VALUES ('ebatt', 'eBatt.ai', 'ebatt.ai', 'eBatt.ai', 'eBatt.ai <reports@ebatt.ai>', 'support@ebatt.ai', 'https://ebatt.ai', 'ebatt.ai', 'eBatt.ai', 'ebatt.ai');

-- Seed ethospower tenant
INSERT INTO tenants (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain, stripe_product_prefix, source_site)
VALUES ('ethospower', 'ethosPower', 'ethospower.ai', 'ethosPower.ai', 'ethosPower.ai <reports@ethospower.ai>', 'support@ethospower.ai', 'https://ethospower.ai', 'ethospower.ai', 'ethosPower.ai', 'ethospower.ai');

-- Add tenant_id to user-facing tables (DEFAULT for backward compatibility)
-- Note: REFERENCES omitted — D1 may not support it on ALTER TABLE ADD COLUMN.
-- App-level validation ensures tenant_id points to a valid tenant.
ALTER TABLE users ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt';
ALTER TABLE user_sessions ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt';
ALTER TABLE credits ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt';
ALTER TABLE pdf_downloads ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt';
ALTER TABLE rate_limits ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt';

-- Update existing api_keys/api_usage_logs from 'default' to 'ebatt'
UPDATE api_keys SET tenant_id = 'ebatt' WHERE tenant_id = 'default';
UPDATE api_usage_logs SET tenant_id = 'ebatt' WHERE tenant_id = 'default';

-- Indexes for tenant-scoped queries
CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);
CREATE INDEX IF NOT EXISTS idx_users_tenant_email ON users(tenant_id, email);
CREATE INDEX IF NOT EXISTS idx_sessions_tenant ON user_sessions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_credits_tenant ON credits(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_downloads_tenant ON pdf_downloads(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_rate_limits_tenant ON rate_limits(tenant_id, identifier);
