/**
 * EBATT-254 Sprint 4 — Atlas include-if-available resolver.
 *
 * Resolves whether the Atlas KB holds the selected battery's manufacturer
 * certificate/datasheet documents, returning a `ManufacturerDocEntry[]`.
 *
 * HARD CONTRACT: `resolveManufacturerDocs` NEVER throws. Any miss, null
 * battery, or DB error degrades gracefully to all-unavailable entries carrying
 * the transparent "platform-generated equivalent" note (spec §4.4).
 *
 * Schema notes (verified against live migrations 0045/0046/0053):
 *  - The catalog→Atlas join is by manufacturer name string (no FK exists);
 *    a non-match is a correct degrade-to-unavailable outcome, not an error.
 *  - `atlas_certificates.document_url` is the only document pointer in Atlas.
 *  - `atlas_products` carries NO datasheet/document column, so datasheets are
 *    ALWAYS unavailable by design.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatterySnapshot } from "@/lib/project-context/types";

export type ManufacturerDocKind = "datasheet" | "certificate";

export interface ManufacturerDocEntry {
  kind: ManufacturerDocKind;
  /** True only when a fetchable artifact (R2 key or URL) was resolved. */
  available: boolean;
  label: string;
  /** R2 key when stored in PROJECT_DOCS/DATASHEET_STORAGE, else the source URL. */
  source:
    | { kind: "r2"; bucket: "DATASHEET_STORAGE" | "PROJECT_DOCS"; key: string }
    | { kind: "url"; url: string }
    | null;
  /** Transparent line shown when `available` is false. */
  note: string | null;
}

const UNAVAILABLE_NOTE =
  "not available from manufacturer — platform-generated equivalent included";

/** Both entries unavailable — the guaranteed degradation result. */
function allUnavailable(): ManufacturerDocEntry[] {
  return [
    {
      kind: "certificate",
      available: false,
      label: "Manufacturer certificate",
      source: null,
      note: UNAVAILABLE_NOTE,
    },
    {
      kind: "datasheet",
      available: false,
      label: "Manufacturer datasheet",
      source: null,
      note: UNAVAILABLE_NOTE,
    },
  ];
}

/**
 * Resolve manufacturer datasheet/certificate availability for the selected
 * battery. NEVER throws — DB/lookup failure degrades to all-unavailable.
 */
export async function resolveManufacturerDocs(
  db: D1Database,
  battery: BatterySnapshot | null,
): Promise<ManufacturerDocEntry[]> {
  // Datasheet is always unavailable (atlas_products has no document column);
  // it is appended after the certificate to keep deterministic order.
  const datasheet: ManufacturerDocEntry = {
    kind: "datasheet",
    available: false,
    label: "Manufacturer datasheet",
    source: null,
    note: UNAVAILABLE_NOTE,
  };

  // Single top-level try/catch: ANY error → all-unavailable, never throws.
  try {
    if (battery === null) return allUnavailable();

    // 1. Name-match the catalog manufacturer against atlas_manufacturers.
    //    Exact match first; fallback F1 (LOWER(TRIM)) is intentionally NOT
    //    applied unless an exact match is observed to miss real Atlas rows.
    const mfr = await db
      .prepare(
        `SELECT manufacturer_id FROM atlas_manufacturers WHERE name = ?`,
      )
      .bind(battery.manufacturer)
      .first<{ manufacturer_id: string }>();

    const certificate: ManufacturerDocEntry = {
      kind: "certificate",
      available: false,
      label: "Manufacturer certificate",
      source: null,
      note: UNAVAILABLE_NOTE,
    };

    if (mfr?.manufacturer_id) {
      // 2. Certificate projection — mirrors review-queries.ts:179-187.
      const certRes = await db
        .prepare(
          `SELECT document_url FROM atlas_certificates
            WHERE manufacturer_id = ? AND document_url IS NOT NULL
            ORDER BY issued_date DESC`,
        )
        .bind(mfr.manufacturer_id)
        .all<{ document_url: string | null }>();

      const rows = certRes.results ?? [];
      const docUrl = rows
        .map((r) => r.document_url)
        .find((u): u is string => typeof u === "string" && u.length > 0);

      if (docUrl) {
        // Classify source: an http(s) value is a URL; anything else is treated
        // as an R2 key. Bucket is ASSUMED DATASHEET_STORAGE — the schema does
        // not encode the bucket (risk R-2; surfaces only at Sprint 5 fetch).
        certificate.available = true;
        certificate.note = null;
        certificate.source = docUrl.startsWith("http")
          ? { kind: "url", url: docUrl }
          : { kind: "r2", bucket: "DATASHEET_STORAGE", key: docUrl };
      }
    }

    // Deterministic order: [certificate, datasheet].
    return [certificate, datasheet];
  } catch {
    return allUnavailable();
  }
}
