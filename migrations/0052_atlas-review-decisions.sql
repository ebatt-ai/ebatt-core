-- migrations/0052_atlas-review-decisions.sql
-- EBATT-242 Sprint 1: append-only Atlas manufacturer review/approval audit log.
--
-- Records every super_admin Approve/Reject decision over an Atlas
-- `under_review` manufacturer (who/when/why), driving the review queue's
-- latest-decision visibility filter (listManufacturersForReview hides a
-- manufacturer whose LATEST decision is 'reject'). This table is append-only:
-- rows are never updated or deleted, so re-surfacing a rejected manufacturer
-- happens by inserting a newer 'approve' decision, not by mutating history.
--
-- eBatt D1 never writes atlas_stage itself (kb-writer.ts INSERT OR REPLACE on a
-- fixed column list owns atlas_manufacturers; the atlas reactor flips the stage
-- via the EBATT-236 /kb receiver). Approval here drives the shipped atlas
-- promote() core, not a direct stage UPDATE — this table only records the
-- decision and the snapshotted signals at decision time.
--
-- manufacturer_id is FK -> atlas_manufacturers (EBATT-236). decided_at is TEXT
-- ISO-8601 (matching the atlas_* convention). composite_at_decision is REAL NULL
-- (set from promote()'s returned composite on approve, null on reject). decision
-- is pinned to {approve,reject} by CHECK. No FK pragma toggle (D1 enforces FKs by
-- default at apply). Forward-only; no down-migration (repo convention).

CREATE TABLE atlas_review_decisions (
  decision_id TEXT PRIMARY KEY,
  manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers(manufacturer_id),
  reviewer_user_id TEXT NOT NULL,
  reviewer_email TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approve','reject')),
  reason TEXT,
  source_balance_at_decision INTEGER NOT NULL CHECK (source_balance_at_decision IN (0,1)),
  composite_at_decision REAL,
  decided_at TEXT NOT NULL
);
CREATE INDEX idx_atlas_review_decisions_mfr_decided ON atlas_review_decisions(manufacturer_id, decided_at);
