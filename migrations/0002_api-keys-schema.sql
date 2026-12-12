-- API keys and usage logging for SERVER-SIDE-API spec
-- Phase 1 creates schema; Phase 2 implements API key management endpoints

-- API keys table for programmatic access
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,          -- SHA-256 hash of the full key
  key_prefix TEXT NOT NULL,               -- First 8 chars for dashboard display
  tenant_id TEXT NOT NULL DEFAULT 'default',
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,                     -- User-chosen name for the key
  permissions TEXT NOT NULL DEFAULT 'calculate',
  rate_limit_tier TEXT NOT NULL DEFAULT 'standard',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT,
  revoked_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- API usage logs for analytics and billing
CREATE TABLE IF NOT EXISTS api_usage_logs (
  id TEXT PRIMARY KEY,
  api_key_id TEXT,                        -- NULL for session-based (web) requests
  user_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  endpoint TEXT NOT NULL,                 -- e.g. '/api/v1/calculate/ieee485'
  status_code INTEGER NOT NULL,
  response_time_ms INTEGER NOT NULL,
  input_hash TEXT,                        -- Hash of input params for dedup analytics
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Indexes for common query patterns
CREATE INDEX idx_api_keys_user_id ON api_keys(user_id);
CREATE INDEX idx_api_keys_key_hash ON api_keys(key_hash);
CREATE INDEX idx_api_usage_tenant_date ON api_usage_logs(tenant_id, created_at);
CREATE INDEX idx_api_usage_key_date ON api_usage_logs(api_key_id, created_at);
