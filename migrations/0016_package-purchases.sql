-- Migration 0016: Package purchases tracking table
-- EBATT-053 Sprint 1: Design package payment gate
-- Tracks which users have purchased design packages (credit or Stripe checkout)

CREATE TABLE IF NOT EXISTS package_purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  purchase_type TEXT NOT NULL DEFAULT 'credits'
    CHECK (purchase_type IN ('credits', 'stripe_checkout')),
  credits_deducted INTEGER NOT NULL DEFAULT 0,
  stripe_session_id TEXT,
  amount_cents INTEGER,
  purchased_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX idx_package_purchases_user ON package_purchases(user_id);
CREATE INDEX idx_package_purchases_workflow ON package_purchases(workflow_id);
CREATE UNIQUE INDEX idx_package_purchases_stripe ON package_purchases(stripe_session_id)
  WHERE stripe_session_id IS NOT NULL;
