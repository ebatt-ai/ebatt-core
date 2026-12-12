-- DSC-PW-S1 (EBATT-585): tenant branding + catalogue scope (ADR-026). Additive only.
-- NULL brand columns = today's eBatt UI. The catalog_scope default equals today's
-- power_components visibility (global rows + the caller tenant's).
-- No CHECK (house rule): CATALOG_SCOPES in src/lib/api/tenant.ts owns the vocabulary
-- and maps unknown values to 'tenant_plus_global'.
ALTER TABLE tenants ADD COLUMN logo_url TEXT;
ALTER TABLE tenants ADD COLUMN primary_color_hex TEXT;
ALTER TABLE tenants ADD COLUMN product_name TEXT;
ALTER TABLE tenants ADD COLUMN catalog_scope TEXT NOT NULL DEFAULT 'tenant_plus_global';
