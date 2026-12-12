-- Migration 0057: transmittals.superseded_at (EBATT-289 / program ebatt-220-revival P01;
-- ported from EBATT-220 Sprint 6 reference tag ebatt-220-reference migration 0037).
--
-- Spec deviation (KEEP): the EBATT-220 spec's SQL targeted transmittals.ack_status
-- and transmittals.created_at, but neither column exists in the production schema
-- (verified migrations/0020). ack_status lives on transmittal_acks per-recipient;
-- transmittals carries issued_at. The sweep cron filters on issued_at + a NOT EXISTS
-- subquery against transmittal_recipients LEFT JOIN transmittal_acks. The partial
-- index below targets the same predicate space.

ALTER TABLE transmittals
  ADD COLUMN superseded_at INTEGER NULL;

CREATE INDEX IF NOT EXISTS idx_transmittals_pending_response
  ON transmittals(issued_at)
  WHERE superseded_at IS NULL;
