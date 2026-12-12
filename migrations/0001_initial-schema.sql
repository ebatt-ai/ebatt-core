-- eBatt.ai Credit-Start Freemium Model Database Schema
-- Generated: 2026-02-12
-- For CloudFlare D1 Database

-- Users table for authentication and tracking
CREATE TABLE users (
  id TEXT PRIMARY KEY, -- UUID format
  email TEXT UNIQUE NOT NULL,
  email_verified BOOLEAN DEFAULT FALSE,
  email_domain TEXT NOT NULL, -- extracted from email for classification
  domain_type TEXT NOT NULL CHECK (domain_type IN ('business', 'personal', 'disposable')),
  signup_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_login DATETIME,
  verification_token TEXT, -- for email verification magic links
  verification_expires DATETIME,
  -- Business intelligence fields
  company_name TEXT,
  first_name TEXT,
  last_name TEXT,
  -- Tracking fields
  signup_ip TEXT,
  last_login_ip TEXT,
  account_status TEXT DEFAULT 'active' CHECK (account_status IN ('active', 'suspended', 'deleted')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Credits table for tracking user credit balances
CREATE TABLE credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credit_type TEXT NOT NULL CHECK (credit_type IN ('signup_bonus', 'purchased', 'promotional')),
  credits_granted INTEGER NOT NULL DEFAULT 0,
  credits_used INTEGER NOT NULL DEFAULT 0,
  credits_remaining INTEGER NOT NULL DEFAULT 0,
  -- Credit lifecycle
  granted_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  expiry_date DATETIME, -- 30 days from signup for free credits
  expires BOOLEAN DEFAULT TRUE,
  -- Purchase tracking (for purchased credits)
  stripe_session_id TEXT, -- if credits were purchased
  stripe_price_id TEXT,   -- which credit pack was purchased
  purchase_amount INTEGER, -- amount paid in cents
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- PDF downloads table for usage tracking and analytics
CREATE TABLE pdf_downloads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL, -- allow anonymous downloads for Draft PDFs
  calculator_type TEXT NOT NULL CHECK (calculator_type IN ('ieee485', 'hydrogen-venting')),
  pdf_tier TEXT NOT NULL CHECK (pdf_tier IN ('draft', 'submission')),
  -- PDF metadata
  calculation_hash TEXT NOT NULL, -- hash of input parameters for deduplication
  download_timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
  user_agent TEXT,
  download_ip TEXT,
  -- Credit tracking
  credits_deducted INTEGER DEFAULT 0, -- 0 for Draft, 1 for Submission
  credit_transaction_id INTEGER REFERENCES credits(id),
  -- File tracking
  file_size_bytes INTEGER,
  generation_time_ms INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- User sessions for CloudFlare Workers session management
CREATE TABLE user_sessions (
  id TEXT PRIMARY KEY, -- session token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  last_accessed DATETIME DEFAULT CURRENT_TIMESTAMP,
  user_agent TEXT,
  ip_address TEXT,
  is_active BOOLEAN DEFAULT TRUE
);

-- Rate limiting table for abuse prevention
CREATE TABLE rate_limits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  identifier TEXT NOT NULL, -- IP address or user_id
  limit_type TEXT NOT NULL CHECK (limit_type IN ('pdf_download', 'signup', 'verification')),
  count INTEGER DEFAULT 1,
  window_start DATETIME DEFAULT CURRENT_TIMESTAMP,
  window_duration_minutes INTEGER NOT NULL DEFAULT 60,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for performance
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_verification_token ON users(verification_token);
CREATE INDEX idx_credits_user_id ON credits(user_id);
CREATE INDEX idx_credits_expiry ON credits(expiry_date);
CREATE INDEX idx_pdf_downloads_user_id ON pdf_downloads(user_id);
CREATE INDEX idx_pdf_downloads_timestamp ON pdf_downloads(download_timestamp);
CREATE INDEX idx_user_sessions_user_id ON user_sessions(user_id);
CREATE INDEX idx_user_sessions_expires ON user_sessions(expires_at);
CREATE INDEX idx_rate_limits_identifier ON rate_limits(identifier, limit_type);
CREATE INDEX idx_rate_limits_window ON rate_limits(window_start);

-- Initial trigger for updating credit balances
CREATE TRIGGER update_credits_remaining
AFTER INSERT ON pdf_downloads
WHEN NEW.credits_deducted > 0
BEGIN
  UPDATE credits
  SET credits_used = credits_used + NEW.credits_deducted,
      credits_remaining = credits_remaining - NEW.credits_deducted,
      updated_at = CURRENT_TIMESTAMP
  WHERE id = NEW.credit_transaction_id;
END;

-- Trigger for updating user updated_at timestamps
CREATE TRIGGER update_users_timestamp
AFTER UPDATE ON users
BEGIN
  UPDATE users SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;

CREATE TRIGGER update_credits_timestamp
AFTER UPDATE ON credits
BEGIN
  UPDATE credits SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;