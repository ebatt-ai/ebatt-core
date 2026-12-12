-- Migration 0098: organisation overlays on the product registry (EBATT-688, MT-P2-S2).
-- ADR-046 decision 4; columns from docs/multi-tenancy/02-DOMAIN-MODEL.md:46; plan mt-p2 rev 1 D1.
-- Additive only: one CREATE TABLE and one index. No DROP, no ALTER, no rebuild (0043 lesson),
-- no CHECK (0081:4): the flags are 0/1 integers named by ORG_OVERLAY_FLAGS in
-- src/lib/products/overlays.ts. No backfill: an empty table reproduces every tenant's
-- catalog_scope result (src/lib/components/visibility.ts, the compatibility mapping).
-- Org-owned (ADR-049): listed in ORG_OWNED_TABLES, every read names org_overlays.org_id.

CREATE TABLE org_overlays (
  org_id TEXT NOT NULL REFERENCES organisations(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  enabled INTEGER NOT NULL DEFAULT 0,               -- 1 = shown on the org's sites under tenant_only
  recommended INTEGER NOT NULL DEFAULT 0,           -- stored; no reader in EBATT-688
  default_for_category INTEGER NOT NULL DEFAULT 0,  -- stored; no reader in EBATT-688
  hidden INTEGER NOT NULL DEFAULT 0,                -- 1 = omitted on the org's sites; wins over enabled
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (org_id, product_id)
);
CREATE INDEX idx_org_overlays_product ON org_overlays(product_id);
