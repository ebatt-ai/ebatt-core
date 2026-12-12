-- Migration 0111: interview retention anchor (EBATT-846, programme consent-v2-2026-12 item C4).
-- SPEC §6. Additive only: one nullable column, no rebuild, no CHECK (migrations/0081:4 house rule).
-- The backfill is best effort: updated_at is the last edit, not necessarily the close instant.
ALTER TABLE interview_cohorts ADD COLUMN closed_at TEXT;
UPDATE interview_cohorts SET closed_at = updated_at
 WHERE status = 'closed' AND closed_at IS NULL;
