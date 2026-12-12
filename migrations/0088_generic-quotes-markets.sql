-- EBATT-664 (MT_P1A_S3R): generic quotes, lines and date-versioned markets (ADR-048, ADR-052).
-- Additive only: three new tables, three indexes, two seed rows. No DROP, no rebuild, no CHECK
-- (vocabularies live in src/lib/quotes/quote-types.ts; house rule of migrations 0081/0086).
-- Money is INTEGER minor units: no REAL column is created here.
-- WARNING (A2, 0087:7-10): every REFERENCES below is NO ACTION, never CASCADE or SET NULL. A
-- future quote_requests rebuild (the 0072 DROP/RENAME pattern) FAILS while any quote references
-- it, so it must copy and restore quotes, quote_lines, rfq_invitations and quote_responses
-- deliberately. quote_lines.quote_id is NO ACTION too: delete quote_lines before quotes.
-- 'q_' / 'ql_' ids come from src/lib/quotes/quote-create.ts; 'q_' also dispatches the legacy
-- GET /api/v1/quotes/{id} route before getQuoteRequestById.
-- Rates (A3, read 2026-11-07): AU GST 10% — A New Tax System (Goods and Services Tax) Act 1999
-- s 9-70, in force 1 July 2000 (s 1-2); NZ GST 15% — GST Act 1985 s 8(1), from 1 October 2010.

CREATE TABLE markets (
  market_id TEXT NOT NULL,                 -- ISO 3166-1 alpha-2, e.g. AU, NZ
  effective_from TEXT NOT NULL,            -- ISO date; the latest row <= the quote date wins
  effective_to TEXT,                       -- NULL = open-ended
  currency TEXT NOT NULL,                  -- ISO 4217 with the market's minor unit
  tax_name TEXT NOT NULL,                  -- e.g. GST
  tax_rate_bp INTEGER NOT NULL,            -- basis points: 1000 = 10.00 %
  display_tax_inclusive INTEGER NOT NULL DEFAULT 0, -- 0 = B2B exclusive, 1 = B2C inclusive
  source_url TEXT NOT NULL,                -- the page the rate was read from (ADR-052 risks)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (market_id, effective_from)
) STRICT;

CREATE TABLE quotes (
  id TEXT PRIMARY KEY,                     -- q_<uuid>; the q_ prefix dispatches the legacy GET route
  seller_org_id TEXT NOT NULL REFERENCES organisations(id),
  buyer_org_id TEXT REFERENCES organisations(id),
  rfq_id TEXT REFERENCES quote_requests(id),
  project_id TEXT REFERENCES project_contexts(id),
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft',    -- GENERIC_QUOTE_STATUSES
  firmness TEXT NOT NULL DEFAULT 'indicative', -- FIRMNESS_VALUES; cache, recomputed on read
  valid_until TEXT,
  currency TEXT NOT NULL,
  market_id TEXT NOT NULL,                 -- markets.market_id (validated in the app layer)
  tax_name TEXT NOT NULL,
  tax_rate_bp INTEGER NOT NULL,
  tax_resolved INTEGER NOT NULL DEFAULT 0,
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  importer_of_record TEXT,                 -- ISO country code of the importer; NULL = domestic
  disclose_supplier INTEGER NOT NULL DEFAULT 0,
  fx_snapshot_json TEXT,                   -- NULL in Phase 1A; one currency per quote
  issued_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE INDEX idx_gq_seller ON quotes(seller_org_id, status);
CREATE INDEX idx_gq_buyer ON quotes(buyer_org_id);
CREATE INDEX idx_gq_rfq ON quotes(rfq_id);

CREATE TABLE quote_lines (
  id TEXT PRIMARY KEY,                     -- ql_<uuid>
  quote_id TEXT NOT NULL REFERENCES quotes(id),
  line_no INTEGER NOT NULL,                -- 1-based; the {n} in the confirm path
  kind TEXT NOT NULL,                      -- QUOTE_LINE_KINDS
  description TEXT NOT NULL,
  product_id TEXT,                         -- MT-P2 catalogue; NULL in Phase 1A
  offer_id TEXT,                           -- MT-P2 offers; NULL in Phase 1A
  brand TEXT,
  model TEXT,
  supplier_org_id TEXT NOT NULL REFERENCES organisations(id),
  sourced_from_line_id TEXT REFERENCES quote_lines(id),
  authorisation_source TEXT,               -- self_declared | publisher_granted | operator_verified; NULL in Phase 1A
  quantity INTEGER NOT NULL,
  unit_price_minor INTEGER NOT NULL,
  line_total_minor INTEGER NOT NULL,
  cost_minor INTEGER,                      -- seller-only (I15)
  tax_rate_bp INTEGER NOT NULL,            -- snapshot of the market rate at creation
  taxable INTEGER NOT NULL DEFAULT 1,
  warranty_holder_org_id TEXT REFERENCES organisations(id),
  lead_time_days INTEGER,
  confirmation TEXT NOT NULL DEFAULT 'indicative', -- QUOTE_LINE_CONFIRMATIONS
  confirmed_at TEXT,
  engine_check TEXT,                       -- ENGINE_CHECKS; NULL in Phase 1A (engine-written only)
  engine_ref TEXT,
  snapshot_json TEXT NOT NULL,             -- frozen line terms (ADR-0003 generalised)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (quote_id, line_no)
) STRICT;

-- Plain INSERT (not OR IGNORE): re-applying the seed must fail on the primary key, not duplicate.
INSERT INTO markets
  (market_id, effective_from, effective_to, currency, tax_name, tax_rate_bp,
   display_tax_inclusive, source_url)
VALUES
  ('AU', '2000-07-01', NULL, 'AUD', 'GST', 1000, 0,
   'https://www.legislation.gov.au/C2004A00446/latest'),
  ('NZ', '2010-10-01', NULL, 'NZD', 'GST', 1500, 0,
   'https://www.legislation.govt.nz/act/public/1985/0141/latest/DLM81026.html');
