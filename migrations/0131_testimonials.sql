-- migrations/0131_testimonials.sql
-- EBATT-961 (testimonials-2026-12, TM_S1) — the testimonial record (PRD T1).
-- Additive only, no CHECK (the 0081 house rule), no DROP and no backfill.
-- No contact column: the notice carries no words, name or address (C7).
CREATE TABLE testimonials (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  body TEXT,
  byline TEXT,
  name_style TEXT NOT NULL,
  company_permission INTEGER NOT NULL DEFAULT 0,
  features_ticked TEXT,
  features_proven TEXT,
  content_sha256 TEXT,
  consent_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted',
  submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT,
  decided_by TEXT,
  withdrawn_at TEXT,
  github_issue_number INTEGER
) STRICT;

CREATE INDEX idx_testimonials_tenant_status_decided
  ON testimonials(tenant_id, status, decided_at);

CREATE INDEX idx_testimonials_user
  ON testimonials(user_id);
