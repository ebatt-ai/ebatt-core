-- scripts/fixtures/test-tenant.sql
-- EBATT-922: the fictional tenant every test and e2e fixture names.
-- Additive and idempotent. LOCAL D1 ONLY, applied AFTER all migrations:
--   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
-- It never deletes or updates a row it does not own, and never runs against production.

INSERT INTO organisations (id, slug, kind, name)
VALUES ('org_kereru', 'kereru', 'business', 'Kereru Power')
ON CONFLICT(id) DO UPDATE SET slug = excluded.slug, kind = excluded.kind, name = excluded.name;

INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, logo_url, primary_color_hex, product_name, catalog_scope,
   owner_org_id, icon_url, manifest_url)
VALUES
  ('kereru', 'Kereru Power', 'kereru.example', 'Kereru Power',
   'Kereru Power <reports@ebatt.ai>', 'sales@kereru.example',
   'https://kereru.example', 'kereru.example', 'Kereru', 'kereru.example',
   '/tenants/kereru/logo.svg', '#2f6f5e', 'Kereru Power Standby DC Power System Configurator',
   'tenant_plus_global', 'org_kereru',
   '/tenants/kereru/icon.svg', '/tenants/kereru/manifest.json')
ON CONFLICT(id) DO UPDATE SET
  name = excluded.name, domain = excluded.domain, display_name = excluded.display_name,
  from_email = excluded.from_email, reply_to_email = excluded.reply_to_email,
  cors_origin = excluded.cors_origin, cookie_domain = excluded.cookie_domain,
  stripe_product_prefix = excluded.stripe_product_prefix, source_site = excluded.source_site,
  logo_url = excluded.logo_url, primary_color_hex = excluded.primary_color_hex,
  product_name = excluded.product_name, catalog_scope = excluded.catalog_scope,
  owner_org_id = excluded.owner_org_id, icon_url = excluded.icon_url,
  manifest_url = excluded.manifest_url, is_active = 1;

INSERT INTO capability_grants (org_id, capability, status, granted_by) VALUES
  ('org_kereru', 'C1', 'active', 'fixture:test-tenant'),
  ('org_kereru', 'C2', 'active', 'fixture:test-tenant'),
  ('org_kereru', 'C3', 'active', 'fixture:test-tenant'),
  ('org_kereru', 'C5', 'active', 'fixture:test-tenant'),
  ('org_kereru', 'C6', 'active', 'fixture:test-tenant')
ON CONFLICT(org_id, capability) DO UPDATE SET status = excluded.status, granted_by = excluded.granted_by;

INSERT INTO tenant_domains (host, tenant_id, is_primary) VALUES
  ('kereru.example', 'kereru', 1),
  ('kr.example', 'kereru', 0)
ON CONFLICT(host) DO UPDATE SET tenant_id = excluded.tenant_id, is_primary = excluded.is_primary;
