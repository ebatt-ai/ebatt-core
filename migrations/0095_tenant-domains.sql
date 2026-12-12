-- EBATT-682 (MT-P1B-S4, ADR-060): every host a tenant answers on. tenants.domain stays the
-- denormalised primary and keeps resolving; this table adds aliases. Additive: no tenants row changes.
CREATE TABLE tenant_domains (
  host TEXT PRIMARY KEY CHECK (host = lower(host) AND host <> ''),
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- At most one primary per tenant; the backfill and the switch scripts keep it exactly one.
CREATE UNIQUE INDEX idx_tenant_domains_one_primary ON tenant_domains (tenant_id) WHERE is_primary = 1;
CREATE INDEX idx_tenant_domains_tenant ON tenant_domains (tenant_id);
INSERT INTO tenant_domains (host, tenant_id, is_primary) SELECT lower(domain), id, 1 FROM tenants;
