-- Migration 0115: terms acceptance at sign-up (EBATT-871, programme legal-pages-2026-12,
-- item P02). SPEC §6. Additive only: two nullable columns, no rebuild, no backfill, no
-- CHECK, no DEFAULT (the 0081 additive-migration house rule). Existing rows read NULL (OD-L3).
--
-- Applied by the operator at the deploy gate: migrations/ is a frozen path.

ALTER TABLE users ADD COLUMN terms_version TEXT;
ALTER TABLE users ADD COLUMN terms_accepted_at TEXT;
