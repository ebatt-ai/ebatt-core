-- Migration 0114: interview consent notice-given details (EBATT-852, programme consent-v2-2026-12
-- item C5). SPEC §6. Additive only: two nullable columns, no rebuild, no backfill, no CHECK
-- (migrations/0081:4 house rule). Existing and self-consent rows read NULL.
ALTER TABLE interview_consents ADD COLUMN notice_given_method TEXT;
ALTER TABLE interview_consents ADD COLUMN notice_given_at TEXT;
