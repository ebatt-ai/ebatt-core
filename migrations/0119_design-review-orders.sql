-- migrations/0119_design-review-orders.sql
-- EBATT-882 (programme commercial-rulings-2026-12, CM_S2). Additive only, no CHECK
-- (the 0081 house rule), no rebuild and no backfill. The invoice for a review is issued
-- outside the platform; no column records a payment, a fee or a commission.
CREATE TABLE design_review_orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  org_id TEXT,
  project_context_id TEXT,
  scope TEXT NOT NULL,                 -- 'single_system' | 'by_quote'
  price_minor INTEGER,                 -- NULL when the offer carried no price
  currency TEXT NOT NULL,              -- 'USD'
  status TEXT NOT NULL,                -- requested | accepted | in_review | delivered | cancelled
  terms_version TEXT NOT NULL,
  terms_accepted_at TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE INDEX idx_design_review_orders_user
  ON design_review_orders(user_id, created_at DESC);
