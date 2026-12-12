-- Migration 0040: Hybrid Vendor Portal Phase 2a — backend tables (EBATT-228a Sprint 1).
--
-- Adds three tables that extend the existing manufacturer portal (EBATT-041)
-- with vendor product listings, vendor service offerings, and a lead inbox.
-- Backend only — REST API + UI + admin approval queue ship in EBATT-228b.
--
-- Schema deviations from PRD §5 (intentional, documented in EBATT-228a §6.2):
--   1. manufacturer_id and vendor_id use INTEGER (matches manufacturers.id INTEGER PK
--      from migrations/0003_battery-tables.sql:9). PRD §5 has TEXT — incorrect.
--   2. vendor_listings.category enum drops 'service' (services live in vendor_services).
--   3. vendor_listings + vendor_services gain a `status` column for the admin approval
--      gate (PRD §11 #4 — cold-start spam defence).
--   4. vendor_leads splits PRD §5's location_json into location_summary_json (vendor-visible)
--      and contact_details_json (credit-gated; populated by EBATT-229's unlock flow).
--
-- Rollback recipe (if mid-migration failure):
--   DROP TABLE IF EXISTS vendor_leads;
--   DROP TABLE IF EXISTS vendor_services;
--   DROP TABLE IF EXISTS vendor_listings;
-- then re-run this migration.

PRAGMA defer_foreign_keys = TRUE;

CREATE TABLE vendor_listings (
  id TEXT PRIMARY KEY,
  manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
  category TEXT NOT NULL CHECK (category IN (
    'solar_pv', 'battery', 'inverter', 'generator'
  )),
  product_name TEXT NOT NULL,
  brand TEXT,
  model TEXT,
  specifications_json TEXT NOT NULL,
  price_amount REAL,
  price_currency TEXT NOT NULL DEFAULT 'AUD',
  price_type TEXT NOT NULL DEFAULT 'unit'
    CHECK (price_type IN ('unit', 'per_kwh', 'per_kw')),
  moq INTEGER NOT NULL DEFAULT 1,
  lead_time_days INTEGER,
  warranty_years INTEGER,
  country_code TEXT,
  region_code TEXT,
  service_area_json TEXT,
  certifications_json TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'rejected')),
  available INTEGER NOT NULL DEFAULT 1
    CHECK (available IN (0, 1)),
  rejection_reason TEXT,
  listed_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER,
  deleted_at INTEGER
) STRICT;

CREATE INDEX idx_vendor_listings_lookup
  ON vendor_listings (country_code, region_code, category, status)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_vendor_listings_manufacturer
  ON vendor_listings (manufacturer_id)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_vendor_listings_pending
  ON vendor_listings (listed_at)
  WHERE status = 'pending' AND deleted_at IS NULL;

CREATE TABLE vendor_services (
  id TEXT PRIMARY KEY,
  manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
  service_type TEXT NOT NULL CHECK (service_type IN (
    'design', 'installation', 'commissioning', 'maintenance', 'warranty'
  )),
  description TEXT,
  pricing_model TEXT NOT NULL CHECK (pricing_model IN (
    'hourly', 'fixed', 'per_kw', 'quote_required'
  )),
  price_amount REAL,
  price_currency TEXT NOT NULL DEFAULT 'AUD',
  country_code TEXT,
  region_code TEXT,
  service_area_json TEXT NOT NULL,
  certifications_json TEXT,
  min_system_size_kw REAL,
  max_system_size_kw REAL,
  response_time_hours INTEGER,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'rejected')),
  available INTEGER NOT NULL DEFAULT 1
    CHECK (available IN (0, 1)),
  rejection_reason TEXT,
  listed_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  deleted_at INTEGER
) STRICT;

CREATE INDEX idx_vendor_services_lookup
  ON vendor_services (country_code, region_code, service_type, status)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_vendor_services_manufacturer
  ON vendor_services (manufacturer_id)
  WHERE deleted_at IS NULL;

CREATE TABLE vendor_leads (
  id TEXT PRIMARY KEY,
  vendor_id INTEGER NOT NULL REFERENCES manufacturers(id),
  user_id TEXT,
  trigger_type TEXT NOT NULL CHECK (trigger_type IN (
    'calculator_match', 'quote_request', 'ai_inquiry'
  )),
  system_spec_json TEXT NOT NULL,
  location_summary_json TEXT NOT NULL,
  contact_details_json TEXT,
  contact_preference TEXT
    CHECK (contact_preference IN ('email', 'phone', 'either') OR contact_preference IS NULL),
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'viewed', 'contacted', 'converted', 'declined')),
  unlocked_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  viewed_at INTEGER,
  contacted_at INTEGER
) STRICT;

CREATE INDEX idx_vendor_leads_vendor
  ON vendor_leads (vendor_id, status, created_at);
