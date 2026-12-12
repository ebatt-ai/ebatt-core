-- Migration 0099: organisations' commercial terms on registry products (EBATT-689, MT-P2-S3).
-- ADR-046 decision 3 (an offer points at a registry product and never changes engineering values)
-- and decision 6 (search-before-create matches on normalised model numbers); ADR-052 decision 1
-- (integer minor units, never REAL); ADR-049 rule 2 (offers is org-owned, see the org predicate in
-- src/lib/products/offer-queries.ts, Sprint 2).
-- Additive only: one ALTER TABLE ... ADD COLUMN, one CREATE TABLE, two indexes, three INSERT ...
-- SELECT backfills. No DROP, no CHECK (0081:4 house rule), no REAL, no table rebuild (0043 lesson).
-- Money: amount × 100 through SQLite ROUND, half away from zero on the IEEE-754 product, exact for
-- amounts with two decimals or fewer (Operator amendment A5).
-- products.status (S-1): 'active' | 'pending' — src/lib/products/types.ts PRODUCT_STATUSES. Every
-- existing product is active. A pending product is org_private, owned by the offering org, T0, and has
-- no spec pointer (S-3).
-- vendor_listings stays live and its readers are unchanged; this migration only reads it once.
-- The BEGIN/END block is idempotent — every INSERT ends ON CONFLICT DO NOTHING — so replaying it
-- changes no row count (src/__tests__/migrations/0099-offers.test.ts, O12).

ALTER TABLE products ADD COLUMN status TEXT NOT NULL DEFAULT 'active';  -- PRODUCT_STATUSES: active | pending

CREATE TABLE offers (
  id TEXT PRIMARY KEY,                               -- 'ofr_vl_' || vendor_listings.id (backfill) | 'ofr_' || uuid
  org_id TEXT REFERENCES organisations(id),          -- offering org; NULL only on a backfilled org-less listing (S-5)
  product_id TEXT NOT NULL REFERENCES products(id),
  own_sku TEXT,
  price_minor INTEGER,                               -- ISO 4217 minor units; NULL = no price stated
  currency TEXT NOT NULL,                            -- OFFER_CURRENCIES
  price_basis TEXT NOT NULL DEFAULT 'unit',          -- PRICE_BASES: unit | per_kwh | per_kw
  moq INTEGER NOT NULL DEFAULT 1,
  valid_from TEXT,                                   -- ISO-8601 UTC
  valid_until TEXT,                                  -- ISO-8601 UTC
  stock_qty INTEGER,
  stock_as_of TEXT,                                  -- ISO-8601 UTC; stock_qty is served only with it (S-11)
  lead_time_days INTEGER,
  territories_json TEXT,                             -- JSON [{"country":"AU","region":null}]; stored, not enforced (mt-p3)
  visibility TEXT NOT NULL DEFAULT 'public',         -- OFFER_VISIBILITIES: public | on_request | price_list
  status TEXT NOT NULL DEFAULT 'active',             -- OFFER_STATUSES: pending | active | rejected | withdrawn
  source TEXT NOT NULL DEFAULT 'manual',             -- OFFER_SOURCES: manual | vendor_listing
  source_listing_id TEXT UNIQUE,                     -- vendor_listings.id; no FK, the legacy table may be retired later
  created_by_user_id TEXT,                           -- users.id; no FK (users was rebuilt in 0038a)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_offers_product ON offers(product_id, status);
CREATE INDEX idx_offers_org ON offers(org_id);

-- BEGIN offers-backfill (idempotent; replay-safe: every INSERT is ON CONFLICT DO NOTHING)
-- 1. Pending brands (S-8): a listing brand with no brand of the same normalised name.
INSERT INTO brands (id, name, status)
SELECT 'brd_n_' || lower(replace(replace(replace(replace(replace(trim(vl.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')), MIN(trim(vl.brand)), 'pending'
FROM vendor_listings vl
WHERE vl.deleted_at IS NULL AND lower(replace(replace(replace(replace(replace(trim(vl.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) <> ''
  AND NOT EXISTS (SELECT 1 FROM brands br WHERE lower(replace(replace(replace(replace(replace(trim(br.name), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) = lower(replace(replace(replace(replace(replace(trim(vl.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')))
GROUP BY lower(replace(replace(replace(replace(replace(trim(vl.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', ''))
ON CONFLICT DO NOTHING;

-- 2. Pending products (S-1, S-3, S-7): one per unmatched group, keyed on the group's lowest listing id.
INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table, spec_id,
  visibility, owner_org_id, trust_tier, review_status, data_vintage, source_citation, status)
SELECT 'prd_vl_' || vl.id,
  (SELECT MIN(br.id) FROM brands br WHERE lower(replace(replace(replace(replace(replace(trim(br.name), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) = lower(replace(replace(replace(replace(replace(trim(vl.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', ''))),
  vl.model, lower(replace(replace(replace(replace(replace(trim(vl.model), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')), vl.category, vl.product_name, NULL, NULL,
  'org_private', m.org_id, 'T0', NULL, NULL, NULL, 'pending'
FROM vendor_listings vl LEFT JOIN manufacturers m ON m.id = vl.manufacturer_id
WHERE vl.deleted_at IS NULL
  AND (SELECT p.id FROM products p JOIN brands br ON br.id = p.brand_id
    WHERE lower(replace(replace(replace(replace(replace(trim(br.name), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) = lower(replace(replace(replace(replace(replace(trim(vl.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) AND p.model_number_norm = lower(replace(replace(replace(replace(replace(trim(vl.model), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) AND p.category = vl.category
      AND p.status = 'active' AND p.spec_table IS NOT 'dc_systems'
      AND (p.visibility = 'public' OR (p.visibility = 'org_private' AND p.owner_org_id = m.org_id))
      AND NOT (p.spec_table = 'batteries' AND EXISTS (SELECT 1 FROM batteries b
        WHERE b.id = CAST(p.spec_id AS INTEGER) AND b.deactivated_at IS NOT NULL))
    ORDER BY p.visibility = 'public' DESC, p.id LIMIT 1) IS NULL
  AND NOT EXISTS (SELECT 1 FROM vendor_listings v2 LEFT JOIN manufacturers m2 ON m2.id = v2.manufacturer_id
    WHERE v2.deleted_at IS NULL AND v2.id < vl.id AND m2.org_id IS m.org_id AND v2.category = vl.category
      AND lower(replace(replace(replace(replace(replace(trim(v2.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) = lower(replace(replace(replace(replace(replace(trim(vl.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) AND lower(replace(replace(replace(replace(replace(trim(v2.model), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) = lower(replace(replace(replace(replace(replace(trim(vl.model), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')))
ON CONFLICT DO NOTHING;

-- 3. One offer per non-deleted listing (S-4, S-5). Money: the 0090:36 precedent.
INSERT INTO offers (id, org_id, product_id, price_minor, currency, price_basis, moq, valid_until,
  lead_time_days, territories_json, visibility, status, source, source_listing_id, created_at, updated_at)
SELECT 'ofr_vl_' || vl.id, m.org_id,
  COALESCE((SELECT p.id FROM products p JOIN brands br ON br.id = p.brand_id
    WHERE lower(replace(replace(replace(replace(replace(trim(br.name), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) = lower(replace(replace(replace(replace(replace(trim(vl.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) AND p.model_number_norm = lower(replace(replace(replace(replace(replace(trim(vl.model), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) AND p.category = vl.category
      AND p.status = 'active' AND p.spec_table IS NOT 'dc_systems'
      AND (p.visibility = 'public' OR (p.visibility = 'org_private' AND p.owner_org_id = m.org_id))
      AND NOT (p.spec_table = 'batteries' AND EXISTS (SELECT 1 FROM batteries b
        WHERE b.id = CAST(p.spec_id AS INTEGER) AND b.deactivated_at IS NOT NULL))
    ORDER BY p.visibility = 'public' DESC, p.id LIMIT 1), 'prd_vl_' || (SELECT MIN(v2.id) FROM vendor_listings v2
    LEFT JOIN manufacturers m2 ON m2.id = v2.manufacturer_id
    WHERE v2.deleted_at IS NULL AND (v2.id = vl.id OR (m2.org_id IS m.org_id AND v2.category = vl.category
      AND lower(replace(replace(replace(replace(replace(trim(v2.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) = lower(replace(replace(replace(replace(replace(trim(vl.brand), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) AND lower(replace(replace(replace(replace(replace(trim(v2.model), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')) = lower(replace(replace(replace(replace(replace(trim(vl.model), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')))))),
  CAST(ROUND(vl.price_amount * 100) AS INTEGER), vl.price_currency, vl.price_type, vl.moq,
  CASE WHEN vl.expires_at IS NULL THEN NULL ELSE strftime('%Y-%m-%dT%H:%M:%SZ', vl.expires_at, 'unixepoch') END,
  vl.lead_time_days,
  CASE WHEN vl.country_code IS NULL THEN NULL
       ELSE json_array(json_object('country', vl.country_code, 'region', vl.region_code)) END,
  'public',
  CASE WHEN vl.status = 'active' AND vl.available = 1 THEN 'active'
       WHEN vl.status = 'active' THEN 'withdrawn' ELSE vl.status END,
  'vendor_listing', vl.id,
  datetime(vl.listed_at, 'unixepoch'), datetime(vl.updated_at, 'unixepoch')
FROM vendor_listings vl LEFT JOIN manufacturers m ON m.id = vl.manufacturer_id
WHERE vl.deleted_at IS NULL
ON CONFLICT DO NOTHING;
-- END offers-backfill
