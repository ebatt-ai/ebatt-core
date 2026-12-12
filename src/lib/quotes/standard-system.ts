/**
 * EBATT-679 (MT-C1-S4B): resolve the standard system a quote request names. Published rows of an
 * active publisher only; the version comes from the row, never from the request (dc_systems ids are
 * per version, ADR-054). The `organisations` join mirrors the catalogue's own visibility rule
 * (src/lib/dc-systems/queries.ts prefilterCandidateDcSystems) so a hidden row cannot be confirmed.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { StandardSystemRef } from "./queries";

/** The only source type whose RFQ may name a standard system today (DCSC). */
export const STANDARD_SYSTEM_SOURCE_TYPE = "dcsc_configurator";

const PUBLISHED_STANDARD_SYSTEM_SQL = `SELECT d.id, d.version FROM dc_systems d
  JOIN organisations o ON o.id = d.publisher_org_id AND o.status = 'active'
 WHERE d.id = ?1 AND d.status = 'published'`;

interface PublishedRow {
  id: number;
  version: number;
}

/** The published row's id and version, or null when it is unknown, withdrawn, superseded,
 *  pending, or its publisher organisation is not active. */
export async function resolvePublishedStandardSystem(
  db: D1Database,
  id: number,
): Promise<StandardSystemRef | null> {
  const row = await db.prepare(PUBLISHED_STANDARD_SYSTEM_SQL).bind(id).first<PublishedRow>();
  return row ? { id: row.id, version: row.version } : null;
}
