-- Migration 0069: manufacturers.vendor_type — vendor taxonomy (EBATT-325 / P15).
-- Additive NOT NULL column with a constant DEFAULT; no table rebuild.
-- The column is genuinely new: manufacturers carried only
-- id,name,country,website_url,created_at through 0003 (verified).
-- Applies AFTER 0068 (EBATT-324 / P13 doc_register rebuild).
--   battery   = battery vendor (default; every pre-existing manufacturer)
--   dc_system = DC-system / charger vendor
--   both      = supplies both
ALTER TABLE manufacturers
  ADD COLUMN vendor_type TEXT NOT NULL DEFAULT 'battery'
    CHECK (vendor_type IN ('battery', 'dc_system', 'both'));
