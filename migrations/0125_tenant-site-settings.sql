-- BS_S1 (OD-48, programme branded-site-2026-12): per-site settings for a branded site.
-- NULL = today's behaviour on every site. JSON text validated in code
-- (src/lib/tenant/site-settings.ts); no CHECK, no backfill (the 0081 house rule).
ALTER TABLE tenants ADD COLUMN site_settings TEXT;
