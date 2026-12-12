-- EBATT-960 (public-release P08): a tenant's icon and web-app manifest are row data, not a code
-- map. Additive and nullable; an absent value falls back to eBatt's defaults as before.
-- No CHECK (the 0081 house rule); no backfill (the operator seed sets the one customer row).
ALTER TABLE tenants ADD COLUMN icon_url TEXT;
ALTER TABLE tenants ADD COLUMN manifest_url TEXT;
