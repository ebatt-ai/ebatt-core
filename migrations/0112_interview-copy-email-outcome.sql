-- Migration 0112: interview copy-email send outcome (EBATT-851, programme consent-v2-2026-12 item C3).
-- SPEC §6. Additive only: three nullable columns on interview_responses, no rebuild, no CHECK
-- (migrations/0081:4 house rule). The copy@1 email is sent once per submit; the completed screen
-- reads these columns through GET /me (Claim <-> Effect).
ALTER TABLE interview_responses ADD COLUMN copy_email_status TEXT;
ALTER TABLE interview_responses ADD COLUMN copy_email_address TEXT;
ALTER TABLE interview_responses ADD COLUMN copy_email_at TEXT;
