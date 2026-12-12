-- migrations/0126_engineering-charges.sql
-- EBATT-894 (programme engineering-charge-2026-12, NR_S1): a branded-site vendor's engineering
-- charge for a firm price. Additive only: three new tables, no CHECK (the 0081 house rule), no
-- DROP, no rebuild, no backfill. eBatt is not a party: no column records a payment taken by
-- eBatt, a fee or a commission (OD-5, ADR-053 rule 4). Vocabularies: engineering-charge/types.ts.
-- WARNING (the 0087 A6 note): engineering_charges.rfq_id is NO ACTION. A future quote_requests
-- rebuild fails while a charge references it; such a rebuild must copy and restore these rows.

CREATE TABLE engineering_charges (
  id TEXT PRIMARY KEY,                    -- ec_<uuid>
  rfq_id TEXT NOT NULL REFERENCES quote_requests(id),
  site_id TEXT NOT NULL REFERENCES tenants(id),
  vendor_org_id TEXT NOT NULL REFERENCES organisations(id),
  buyer_org_id TEXT NOT NULL REFERENCES organisations(id),
  buyer_user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL,                   -- ENGINEERING_CHARGE_STATUSES
  buyer_note TEXT,                        -- buyer's optional note, <= 1000 chars in the app
  amount_minor INTEGER,                   -- the vendor's current offer; NULL until offered
  currency TEXT,                          -- ISO 4217, one of PRICE_CURRENCIES; NULL until offered
  vendor_terms TEXT,                      -- vendor text shown to the buyer, <= 1000 chars
  waiver_basis TEXT,                      -- WAIVER_BASES; vendor-only
  waiver_note TEXT,                       -- vendor-only, <= 1000 chars
  accepted_amount_minor INTEGER,          -- exactly what the buyer accepted
  accepted_currency TEXT,
  accepted_wording_version TEXT,          -- ENGINEERING_CHARGE_WORDING_VERSION shown at acceptance
  accepted_at TEXT,
  buyer_contact_email TEXT,               -- copied at acceptance, with consent
  contact_consent_version TEXT,
  received_amount_minor INTEGER,          -- the vendor's record of receipt: the accepted amount
  received_currency TEXT,
  received_at TEXT,
  delivered_quote_id TEXT REFERENCES quotes(id),
  credited_amount_minor INTEGER,          -- the credit line on the delivered quote; NULL when waived
  credited_currency TEXT,
  closed_note TEXT,                       -- vendor's note when it closes without a firm quote
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX idx_engineering_charges_rfq ON engineering_charges(rfq_id);
CREATE INDEX idx_engineering_charges_vendor ON engineering_charges(vendor_org_id, status);
-- One open charge per RFQ and vendor; OPEN_CHARGE_STATUSES in types.ts is this list.
CREATE UNIQUE INDEX idx_engineering_charges_open
  ON engineering_charges(rfq_id, vendor_org_id)
  WHERE status IN ('requested', 'offered', 'accepted', 'received', 'waived');

-- Who did what and when. No waiver basis, no note and no email address (R11).
CREATE TABLE engineering_charge_events (
  id TEXT PRIMARY KEY,
  charge_id TEXT NOT NULL REFERENCES engineering_charges(id),
  event TEXT NOT NULL,                    -- ENGINEERING_CHARGE_EVENTS
  actor_side TEXT NOT NULL,               -- 'buyer' | 'vendor'
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  amount_minor INTEGER,                   -- the amount in force after the event, when there is one
  currency TEXT,
  notice_status TEXT,                     -- NULL | 'sent' | 'skipped' | 'failed' (NR_S5)
  at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX idx_engineering_charge_events_charge ON engineering_charge_events(charge_id, at);

-- The vendor's optional default (NR_S2). A table, not a site_settings key: site_settings is
-- operator data cached in KV for an hour, and the vendor edits its default itself.
CREATE TABLE engineering_charge_defaults (
  site_id TEXT PRIMARY KEY REFERENCES tenants(id),
  vendor_org_id TEXT NOT NULL REFERENCES organisations(id),
  amount_minor INTEGER,
  currency TEXT,
  vendor_terms TEXT,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
) STRICT;
