-- migrations/0049_atlas-manufacturer-curation.sql
-- EBATT-241 Sprint 1: operator-curated manufacturer tier (ebatt-owned overlay).
--
-- A standalone curation table for the Atlas confidence model's manufacturer_tier
-- component (atlas engine weight 0.15; value = 100 - (tier-1)*25, tier 1=best).
-- Tier is human-curated allowlist trust data owned by core ebatt, NOT a column on
-- atlas_manufacturers: kb-writer.ts uses INSERT OR REPLACE on a fixed column list
-- (kb-writer.ts:37), so any extra column there is erased on the next atlas emit.
-- This overlay is written only by the Sprint-2 admin endpoint and read by the
-- EBATT-239 reader (Sprint 3); atlas never writes it.
--
-- manufacturer_id is PK and FK -> atlas_manufacturers (EBATT-236). tier is
-- nullable: a null/absent tier scores 0.0 (un-curated != tier-1). The CHECK pins
-- non-null tiers to the engine's 1..4 range. created_at/updated_at are TEXT
-- ISO-8601 (matching the atlas_* convention), both NOT NULL. No FK pragma toggle
-- (D1 enforces FKs by default at apply).

CREATE TABLE atlas_manufacturer_curation (
  manufacturer_id TEXT PRIMARY KEY REFERENCES atlas_manufacturers(manufacturer_id),
  tier INTEGER CHECK (tier IS NULL OR (tier BETWEEN 1 AND 4)),
  tier_set_by TEXT,
  tier_rationale TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_atlas_manufacturer_curation_tier ON atlas_manufacturer_curation(tier);
