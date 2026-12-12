/**
 * EBATT-241 Sprint 1 — D1 queries for the manufacturer-tier curation overlay.
 *
 * Raw SQL with parameter binding (no ORM), mirroring the repo's other
 * *-queries.ts modules. This overlay is ebatt-owned: written only here (via the
 * Sprint-2 admin endpoint) and read by the EBATT-239 reader (Sprint 3). Atlas
 * never writes it, so it survives the atlas INSERT OR REPLACE emit on
 * atlas_manufacturers.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ManufacturerCurationRow } from "./manufacturer-curation-types";

/**
 * Read the curation row for a manufacturer. Returns null when no row exists
 * (the un-curated default — the reader maps that to a 0.0 tier component).
 * Parameterized SELECT; no string interpolation.
 */
export async function getManufacturerCuration(
  db: D1Database,
  manufacturerId: string,
): Promise<ManufacturerCurationRow | null> {
  const row = await db
    .prepare(
      `SELECT manufacturer_id, tier, tier_set_by, tier_rationale, updated_at
       FROM atlas_manufacturer_curation
       WHERE manufacturer_id = ?`,
    )
    .bind(manufacturerId)
    .first<ManufacturerCurationRow>();

  return row ?? null;
}

/**
 * Upsert a manufacturer's curated tier, or clear it with tier=null (the row
 * persists with tier NULL — it is not deleted, so the audit trail and any future
 * re-tiering keep the same created_at). Tier is the engine's 1..4 allowlist rank.
 *
 * INSERT ... ON CONFLICT(manufacturer_id) DO UPDATE: created_at is set once on
 * insert and preserved on update; updated_at advances on every write. All values
 * are bound (no interpolation).
 */
export async function setManufacturerTier(
  db: D1Database,
  manufacturerId: string,
  tier: number | null,
  opts: { setBy: string; rationale?: string | null },
): Promise<void> {
  const now = new Date().toISOString();
  const rationale = opts.rationale ?? null;

  await db
    .prepare(
      `INSERT INTO atlas_manufacturer_curation
         (manufacturer_id, tier, tier_set_by, tier_rationale, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(manufacturer_id) DO UPDATE SET
         tier = excluded.tier,
         tier_set_by = excluded.tier_set_by,
         tier_rationale = excluded.tier_rationale,
         updated_at = excluded.updated_at`,
    )
    .bind(manufacturerId, tier, opts.setBy, rationale, now, now)
    .run();
}
