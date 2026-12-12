-- Migration 0072: quote_requests source_type-CHECK codification (EBATT-336 / P16).
--
-- Committed migration 0009 restricts source_type to four values
-- ('ieee485_calculator','h2_venting_calculator','ai_design','manual'), but prod
-- pre-baked 'hybrid_calculator' (request-quote wired in hybrid-calculator/*)
-- straight into the live DB out-of-band and skipped the committed CHECK rebuild,
-- so a DB rebuilt from migrations already rejects it today. Rather than chase
-- prod with an ever-growing superset CHECK, we drop the CHECK and enforce the
-- vocabulary in the app layer (z.enum(QUOTE_SOURCE_TYPES) in
-- createQuoteRequestSchema, src/lib/quotes/schemas.ts — the single validation
-- point for the POST /api/v1/quotes path), exactly as migration 0068 did for
-- doc_register.doc_type. After this, adding a source type is an enum edit — no
-- migration — which is what unblocks 'dcsc_configurator' (EBATT-336).
--
-- The rebuilt table reproduces migration 0009's quote_requests (0009…:65-94)
-- verbatim EXCEPT the source_type CHECK is removed, PLUS the two post-0009
-- appended columns and the 0028 project link:
--   accepted_response_id TEXT REFERENCES quote_responses(id)   (0012)
--   accepted_at INTEGER                                        (0012)
--   project_id TEXT REFERENCES project_contexts(id)            (0028)
-- Same STRICT, the retained chemistry/delivery_region/urgency/status CHECKs, and
-- all five committed indexes. No migration after 0028 adds a quote_requests
-- column (verified via `grep 'ALTER TABLE quote_requests ADD COLUMN'`), so the
-- 27-column INSERT..SELECT copy loses nothing.
--
-- quote_requests has THREE committed FK CHILDREN surviving to HEAD (verified via
-- `grep 'REFERENCES quote_requests' migrations/`); defer_foreign_keys lets the
-- DROP/RENAME complete under an FK-enabled session:
--   1. quote_request_manufacturers.quote_request_id  (0009…:103)
--   2. quote_responses.quote_request_id              (0009…:120)
--   3. rfq_schedule_documents.quote_request_id       (0071…:11)
-- Plus a forward self-referential FK on this table itself:
--   quote_requests.accepted_response_id → quote_responses(id) (0012) — the new
--   table declares it, and defer_foreign_keys covers it across the DROP..RENAME.
--
-- Rollback (mid-rebuild failure): DROP TABLE IF EXISTS quote_requests_new; re-run.
-- The old quote_requests is untouched until the DROP..;RENAME pair, so a failed
-- rebuild leaves live data intact.
--
-- Deploy note: as with 0068, a live-prod `wrangler d1 migrations apply --remote`
-- may throw D1 error 7500 because wrangler splits statements across separate HTTP
-- requests and drops defer_foreign_keys between them while live FK-child rows
-- exist. If that fires, fall back to a single-transaction 0072a applied via a
-- scripts/apply-0072a-via-api.sh modeled on scripts/apply-0068a-via-api.sh.

PRAGMA defer_foreign_keys = TRUE;

CREATE TABLE quote_requests_new (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    source_type TEXT NOT NULL,                 -- CHECK removed; app-layer enforced (z.enum(QUOTE_SOURCE_TYPES))
    source_data_json TEXT,
    chemistry TEXT CHECK (chemistry IN ('VRLA', 'LiFePO4', 'NiCd', 'VLA', 'any')),
    system_voltage INTEGER,
    min_capacity_ah REAL,
    quantity INTEGER NOT NULL DEFAULT 1,
    cells_per_string INTEGER,
    application_type TEXT,
    delivery_region TEXT
        CHECK (delivery_region IN ('north_america', 'europe', 'asia_pacific', 'middle_east', 'latin_america', 'africa')),
    delivery_country TEXT,
    delivery_city TEXT,
    required_by_date TEXT,
    urgency TEXT NOT NULL DEFAULT 'standard'
        CHECK (urgency IN ('urgent', 'standard', 'flexible')),
    requirements_text TEXT,
    design_constraints_json TEXT,
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'submitted', 'sent', 'responses_received', 'completed', 'expired', 'cancelled')),
    sent_at INTEGER,
    expires_at INTEGER,
    response_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch()),
    accepted_response_id TEXT REFERENCES quote_responses(id),   -- 0012 forward self-ref; defer_foreign_keys covers it
    accepted_at INTEGER,                                        -- 0012
    project_id TEXT REFERENCES project_contexts(id)             -- 0028
) STRICT;

INSERT INTO quote_requests_new
  (id, user_id, title, source_type, source_data_json, chemistry, system_voltage,
   min_capacity_ah, quantity, cells_per_string, application_type, delivery_region,
   delivery_country, delivery_city, required_by_date, urgency, requirements_text,
   design_constraints_json, status, sent_at, expires_at, response_count,
   created_at, updated_at, accepted_response_id, accepted_at, project_id)
SELECT
   id, user_id, title, source_type, source_data_json, chemistry, system_voltage,
   min_capacity_ah, quantity, cells_per_string, application_type, delivery_region,
   delivery_country, delivery_city, required_by_date, urgency, requirements_text,
   design_constraints_json, status, sent_at, expires_at, response_count,
   created_at, updated_at, accepted_response_id, accepted_at, project_id
  FROM quote_requests;

DROP TABLE quote_requests;
ALTER TABLE quote_requests_new RENAME TO quote_requests;

-- Recreate all five committed indexes (0009 ×4 + 0028 partial ×1).
CREATE INDEX idx_quotes_user ON quote_requests(user_id);
CREATE INDEX idx_quotes_status ON quote_requests(status);
CREATE INDEX idx_quotes_chemistry ON quote_requests(chemistry);
CREATE INDEX idx_quotes_created ON quote_requests(created_at);
CREATE INDEX IF NOT EXISTS idx_quote_requests_project
  ON quote_requests(project_id, created_at DESC)
  WHERE project_id IS NOT NULL;
