-- Migration 0056: cal.com booking columns on expert_requests (EBATT-283 S1).
-- Additive only. Does NOT edit 0038. STRICT table → one ADD COLUMN per statement.
ALTER TABLE expert_requests ADD COLUMN calcom_booking_uid TEXT;
ALTER TABLE expert_requests ADD COLUMN scheduled_at INTEGER;
ALTER TABLE expert_requests ADD COLUMN booking_status TEXT;
CREATE INDEX idx_expert_requests_booking_uid
  ON expert_requests(calcom_booking_uid)
  WHERE calcom_booking_uid IS NOT NULL;
