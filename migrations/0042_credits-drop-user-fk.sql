-- Migration 0042: drop credits.user_id FK to users(id).
--
-- Context:
-- BUG-FIX #186 (ebatt-ai/ebatt#186). EBATT-232 deploy revealed that the
-- vendor-credit subsystem (EBATT-229a `unlockVendorLead` + EBATT-232 starter
-- grant) is non-functional in production because D1 enforces
-- `PRAGMA foreign_keys=1` and no `users` row exists with id matching
-- `String(manufacturerId)`. The "single-resolver" design comment at
-- `src/lib/vendor-listings/leads-write-queries.ts:94-99` documents the
-- convention but the schema doesn't permit it.
--
-- Why this migration is more involved than the standard table rebuild:
-- `pdf_downloads.credit_transaction_id REFERENCES credits(id)` has 42 of 60
-- non-null FK rows in production. Even with `PRAGMA defer_foreign_keys=TRUE`,
-- D1 returns opaque 7500 ("internal error; reference = e_cxGqYy_*") when the
-- migration body tries to DROP TABLE credits in one HTTP POST. This is the
-- same failure family that BUG-FIX-120 documented and worked around with a
-- double-rebuild of `manufacturer_sessions`. The clean workaround for our
-- case is to temporarily NULL out the 42 FK pointers in `pdf_downloads`,
-- DROP the credits table cleanly, RENAME credits_new in its place, then
-- restore the FK pointers. Because `INSERT INTO credits_new SELECT * FROM
-- credits` preserves `id` values verbatim, the restored
-- `credit_transaction_id` values still resolve to the same logical credit
-- rows in the rebuilt table.
--
-- Why this is its own file applied out-of-band:
-- Same constraints as 0033a and 0038a — the rebuild + NULL/restore dance
-- must execute as one HTTP POST so D1 honours
-- `PRAGMA defer_foreign_keys=TRUE`. Wrangler CLI splits multi-statement
-- `--file=` across HTTP requests, dropping PRAGMA state between statements.
-- Apply via: scripts/apply-0042-via-api.sh
--
-- This file is intentionally NOT auto-discovered. After successful apply,
-- the script records a row in `d1_migrations`.
--
-- Production data audit (pre-apply, 2026-05-11):
--   credits row count: 10
--   credits indexes: 3 (idx_credits_user_id, idx_credits_expiry, idx_credits_tenant)
--   credits triggers: 1 (update_credits_timestamp AFTER UPDATE)
--   cross-table triggers referencing credits: 1 (update_credits_remaining on pdf_downloads)
--   pdf_downloads rows with non-null credit_transaction_id: 42 of 60
--
-- Rollback recipe (mid-rebuild failure):
--   DROP TABLE IF EXISTS credits_new;
--   DROP TABLE IF EXISTS _pdfd_credit_link_backup;
--   -- If pdf_downloads.credit_transaction_id was already NULL'd, restore from
--   -- a fresh point-in-time read via `wrangler d1 time-travel`.
-- then re-run the apply script.

PRAGMA defer_foreign_keys = TRUE;

-- ─── Step 1: drop the cross-table trigger that references credits ──────────
-- D1 validates trigger bodies during schema ops; without this DROP, the
-- later `DROP TABLE credits` returns SQLITE_ERROR ("no such table: main.credits").
DROP TRIGGER update_credits_remaining;

-- ─── Step 2: snapshot pdf_downloads.credit_transaction_id values ───────────
CREATE TABLE _pdfd_credit_link_backup (
  pdf_download_id INTEGER PRIMARY KEY,
  credit_transaction_id INTEGER NOT NULL
);

INSERT INTO _pdfd_credit_link_backup (pdf_download_id, credit_transaction_id)
SELECT id, credit_transaction_id FROM pdf_downloads WHERE credit_transaction_id IS NOT NULL;

-- ─── Step 3: NULL out the FK pointers so DROP TABLE credits is clean ───────
UPDATE pdf_downloads SET credit_transaction_id = NULL;

-- ─── Step 4: rebuild credits without the user_id FK ────────────────────────
CREATE TABLE credits_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  credit_type TEXT NOT NULL CHECK (credit_type IN ('signup_bonus', 'purchased', 'promotional')),
  credits_granted INTEGER NOT NULL DEFAULT 0,
  credits_used INTEGER NOT NULL DEFAULT 0,
  credits_remaining INTEGER NOT NULL DEFAULT 0,
  granted_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  expiry_date DATETIME,
  expires BOOLEAN DEFAULT TRUE,
  stripe_session_id TEXT,
  stripe_price_id TEXT,
  purchase_amount INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt'
);

INSERT INTO credits_new (
  id, user_id, credit_type, credits_granted, credits_used, credits_remaining,
  granted_date, expiry_date, expires, stripe_session_id, stripe_price_id,
  purchase_amount, created_at, updated_at, tenant_id
)
SELECT
  id, user_id, credit_type, credits_granted, credits_used, credits_remaining,
  granted_date, expiry_date, expires, stripe_session_id, stripe_price_id,
  purchase_amount, created_at, updated_at, tenant_id
FROM credits;

DROP TABLE credits;

ALTER TABLE credits_new RENAME TO credits;

-- ─── Step 5: recreate indexes ─────────────────────────────────────────────
CREATE INDEX idx_credits_user_id ON credits(user_id);
CREATE INDEX idx_credits_expiry ON credits(expiry_date);
CREATE INDEX idx_credits_tenant ON credits(tenant_id, user_id);

-- ─── Step 6: recreate triggers ────────────────────────────────────────────
CREATE TRIGGER update_credits_timestamp
AFTER UPDATE ON credits
BEGIN
  UPDATE credits SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;

CREATE TRIGGER update_credits_remaining
AFTER INSERT ON pdf_downloads
WHEN NEW.credits_deducted > 0
BEGIN
  UPDATE credits
  SET credits_used = credits_used + NEW.credits_deducted,
      credits_remaining = credits_remaining - NEW.credits_deducted,
      updated_at = CURRENT_TIMESTAMP
  WHERE id = NEW.credit_transaction_id;
END;

-- ─── Step 7: restore pdf_downloads.credit_transaction_id values ────────────
UPDATE pdf_downloads
SET credit_transaction_id = (
  SELECT credit_transaction_id FROM _pdfd_credit_link_backup
  WHERE _pdfd_credit_link_backup.pdf_download_id = pdf_downloads.id
)
WHERE EXISTS (
  SELECT 1 FROM _pdfd_credit_link_backup
  WHERE _pdfd_credit_link_backup.pdf_download_id = pdf_downloads.id
);

-- ─── Step 8: cleanup the backup table ──────────────────────────────────────
DROP TABLE _pdfd_credit_link_backup;
