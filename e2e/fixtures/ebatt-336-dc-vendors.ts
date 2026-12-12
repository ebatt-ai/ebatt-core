/**
 * EBATT-648 (BF11_1, #1734): the vendor fixture and the D1-backed vendor-type
 * assertion for Case B of e2e/ebatt-336-dcsc-to-rfq.runtime.spec.ts.
 *
 * ManufacturerMatch (generated/types.ts) carries no vendor type, and owner
 * decision D4 keeps it that way, so each match's manufacturers.vendor_type is
 * read from the preview's local D1 by manufacturerId through the shared
 * node:sqlite handle. With no local D1 the handle throws, naming the directory:
 * this check fails rather than skips (plan DP3).
 *
 * The three fixture vendors differ ONLY in vendor_type, and Case B's quote sets
 * no other match criterion, so the route's scope filter is the only thing that
 * keeps the battery vendor out. Ids are distinct from RA-646's 964601-964603.
 */
import { expect } from "@playwright/test";
// Relative import: Playwright does not honour the tsconfig "@/" alias here.
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";

export const DC_VENDOR_FIXTURE = {
  batteryId: 933601,
  dcSystemId: 933602,
  bothId: 933603,
} as const;

const FIXTURE_IDS = Object.values(DC_VENDOR_FIXTURE).join(",");
const NAME_PREFIX = "EBATT-336 ";
const ALLOWED_VENDOR_TYPES: ReadonlySet<string> = new Set(["dc_system", "both"]);
const BODY_EXCERPT_CHARS = 300;

/** Deletes the fixture vendors, profiles first (manufacturer_profiles.manufacturer_id FK). */
export function cleanupDcVendorFixture(): void {
  runSqlite(`DELETE FROM manufacturer_profiles WHERE manufacturer_id IN
  (SELECT id FROM manufacturers WHERE id IN (${FIXTURE_IDS}) OR name LIKE '${NAME_PREFIX}%');
DELETE FROM manufacturers WHERE id IN (${FIXTURE_IDS}) OR name LIKE '${NAME_PREFIX}%';`);
}

/** Seeds one active, RFQ-accepting vendor per vendor_type, after clearing any leftover. */
export function seedDcVendorFixture(): void {
  cleanupDcVendorFixture();
  const { batteryId, dcSystemId, bothId } = DC_VENDOR_FIXTURE;
  runSqlite(`INSERT INTO manufacturers (id, name, country, vendor_type) VALUES
  (${batteryId}, '${NAME_PREFIX}battery vendor', 'XX', 'battery'),
  (${dcSystemId}, '${NAME_PREFIX}dc_system vendor', 'XX', 'dc_system'),
  (${bothId}, '${NAME_PREFIX}both vendor', 'XX', 'both');
INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status) VALUES
  (${batteryId}, 1, 'active'),
  (${dcSystemId}, 1, 'active'),
  (${bothId}, 1, 'active');`);
}

/** The manufacturerId of every match in a POST …/match response body. */
function matchedIds(body: unknown): number[] {
  const result = (body as { result?: unknown } | null)?.result;
  const raw = (result as { matches?: unknown } | null)?.matches ?? result;
  if (!Array.isArray(raw)) {
    throw new Error(
      `match response has no matches array: ${JSON.stringify(body).slice(0, BODY_EXCERPT_CHARS)}`,
    );
  }
  return raw.map((m) => Number((m as { manufacturerId?: unknown }).manufacturerId));
}

/** manufacturers.vendor_type by id, from the local D1; an id absent there is absent here. */
function vendorTypesById(ids: readonly number[]): Map<number, string> {
  if (!ids.every((id) => Number.isSafeInteger(id))) {
    throw new Error(`refusing a non-integer manufacturerId: ${JSON.stringify(ids)}`);
  }
  if (ids.length === 0) return new Map();
  const rows = runSqlite(
    `SELECT id, vendor_type FROM manufacturers WHERE id IN (${ids.join(",")})`,
  );
  return new Map(rows.map((row) => [Number(row.id), String(row.vendor_type)]));
}

/**
 * A dcsc_configurator match set is non-empty, every vendor in it is dc_system
 * or both (read from D1), and it contains both in-scope fixture vendors.
 */
export function expectDcScopedMatches(body: unknown): void {
  const ids = matchedIds(body);
  expect(
    ids.length,
    "a dcsc_configurator RFQ must match at least one vendor (the seeded dc_system/both fixture is eligible)",
  ).toBeGreaterThanOrEqual(1);
  const types = vendorTypesById(ids);
  for (const id of ids) {
    const vt = types.get(id);
    expect(
      vt !== undefined && ALLOWED_VENDOR_TYPES.has(vt),
      `a dcsc_configurator RFQ must only match dc_system/both vendors; manufacturer ${id} has vendor_type=${vt ?? "(absent from the local D1)"}`,
    ).toBe(true);
  }
  const hint = "is the preview reading this checkout's local D1?";
  expect(ids, `the seeded dc_system vendor must match (${hint})`).toContain(DC_VENDOR_FIXTURE.dcSystemId);
  expect(ids, `the seeded both vendor must match (${hint})`).toContain(DC_VENDOR_FIXTURE.bothId);
}
