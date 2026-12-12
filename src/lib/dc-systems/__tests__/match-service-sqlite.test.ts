/**
 * Real-SQLite tests for runStandardSystemMatch (EBATT-686 Sprint 3, plan cases 7–10 incl. A2):
 * the market, published and active-org filters on the real 0090 schema, the OD-37 rule on the row
 * (every market, every publisher), no D1 statement for a project without a requirement, and
 * OD-37 on the comparator (A2). Runs on
 * `node:sqlite` through `openSqlite` with the parent tables, 0063 and 0090 extracted from the
 * migrations themselves (the market-queries-sqlite.test.ts pattern). The only mock is `server-only`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { ratingBasisAlters } from "../../../__tests__/products/sqlite-harness";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ProjectContext } from "@/lib/project-context/types";

vi.mock("server-only", () => ({}));

import { runStandardSystemMatch } from "../match-service";

type Row = Record<string, unknown>;

const OPERATOR = "org_ebatt";
const KERERU = "org_kereru";
const SUSPENDED = "org_suspended";
const NOW = new Date("2026-11-10T00:00:00Z");

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

/** The `CREATE TABLE …` block starting at `marker`, through its terminator. */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((t) => source.indexOf(t, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

const usersDdl = extractDdl("0038a_users-role-expert-rebuild.sql", "CREATE TABLE users_new (").replace(
  "users_new",
  "users",
);
const organisationsDdl = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE organisations (");
const manufacturersDdl = extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers (");
const manufacturersAlters = [
  ...(read("0069_manufacturer-vendor-type.sql").match(/ALTER TABLE manufacturers[\s\S]+?;/) ?? []),
  ...(read("0086_organisations-memberships.sql").match(/ALTER TABLE manufacturers[^;]+;/g) ?? []),
];

const emptyMeta = (changes = 0) => ({
  duration: 0,
  size_after: 0,
  rows_read: 0,
  rows_written: changes,
  last_row_id: 0,
  changes,
});

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

/** D1Database over the same handle; `prepared` counts every statement the service issues. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    prepared += 1;
    const widened = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const readRows = (): Row[] => widened.all(...args).map((row) => ({ ...row }));
    const statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      all: async () => ({ results: readRows(), success: true, meta: emptyMeta() }),
      first: async () => readRows()[0] ?? null,
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
}

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

let db: SqliteDb;
let d1: D1Database;
let prepared = 0;

function setup(): void {
  db = openSqlite(":memory:");
  d1 = adapter(db);
  prepared = 0;
  db.exec(usersDdl);
  db.exec(organisationsDdl);
  db.exec(manufacturersDdl);
  for (const alter of manufacturersAlters) db.exec(alter);
  db.exec(read("0063_dc-systems-catalog.sql"));
  db.exec(read("0090_dc-systems-publisher-owned.sql"));
  // 0105's ALTERs only; its triggers read catalogue_reviews.
  for (const alter of ratingBasisAlters()) db.exec(alter);
  db.exec(`
    INSERT INTO organisations (id, slug, kind, name, status) VALUES
      ('${OPERATOR}', 'ebatt', 'operator', 'eBatt.ai', 'active'),
      ('${KERERU}', 'kereru', 'business', 'Kereru Power', 'active'),
      ('${SUSPENDED}', 'suspended', 'business', 'Suspended Co', 'suspended');
  `);
}

afterEach(() => {
  db.close();
});

interface InsertOpts {
  id: number;
  publisherOrg: string;
  market: string | null;
  status?: string;
  vintage?: string;
  /** OD-39 basis columns; omitted → NULL, as every seeded row. */
  basis?: { rate: number; ecv: number; temp: number };
}

/** A 48 V / 700 Ah / 55 A row priced 9000 USD — inside [600, 750] Ah and [50, 62.5] A. */
function insertRow(opts: InsertOpts): void {
  const basis = opts.basis ?? null;
  db.exec(`
    INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage,
      publisher_org_id, version, status, market_countries,
      capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c)
    VALUES (${opts.id}, 48, 55, 700, 2100, 800, 800, 'C', 2100, 1200, 800, 'B', 3, 3, 32,
      'Vendor', 'New Zealand', '1.342051, 103.942513', 9000, 'USD', 'unreviewed',
      ${lit(opts.vintage ?? "2025")}, ${lit(opts.publisherOrg)}, 1, ${lit(opts.status ?? "published")},
      ${opts.market === null ? "NULL" : lit(opts.market)},
      ${basis === null ? "NULL" : basis.rate}, ${basis === null ? "NULL" : basis.ecv},
      ${basis === null ? "NULL" : basis.temp});
  `);
}

interface PickOpts {
  publisherOrgId: string;
  dataVintage: string;
}

/** A DCSC snapshot needing 48 V / 600 Ah / 50 A, optionally with a 10000 USD pick (id 990001). */
function dcsc(pick: PickOpts | null): Record<string, unknown> {
  return {
    requirement: { optimumBatteryCapacityAh: 600, optimumChargerContinuousRatingA: 50 },
    input: { nominalBatteryVoltage: 48 },
    cheapest:
      pick === null
        ? null
        : {
            system: {
              id: 990001,
              batteryVoltage: 48,
              totalPrice: 10000,
              currencyType: "USD",
              chargerEnclosureHeightMm: 2100,
              chargerEnclosureWidthMm: 800,
              chargerEnclosureDepthMm: 800,
              batteryEnclosureHeightMm: 2100,
              batteryEnclosureWidthMm: 1200,
              batteryEnclosureDepthMm: 800,
            },
            publisherName: "Pick Publisher",
            ...pick,
          },
    smallest: null,
  };
}

function project(
  dcSystemResult: Record<string, unknown> | null,
  country: string | null = "NZ",
): ProjectContext {
  return {
    id: "pc-686",
    dcSystemResult,
    ieee485Result: null,
    systemVoltageV: null,
    location: { country, region: null, lat: null, lng: null, altitudeM: null, seismicZone: null },
    roomDimensions: { lengthM: null, widthM: null, heightM: null },
    dcOrigin: null,
  } as unknown as ProjectContext;
}

/** The IEEE 485 project with an EBATT-724 basis: 48 V, 600 Ah need at {8, 1.8, 25}. */
function ieeeProject(): ProjectContext {
  return {
    ...project(null),
    ieee485Result: {
      requiredCellCapacity: 600,
      capacityRatingBasis: {
        rateHours: 8,
        refTempC: 25,
        endCellVoltage: 1.8,
        endVoltageAppliedToCapacity: false,
      },
    },
    systemVoltageV: 48,
  } as unknown as ProjectContext;
}

describe("EBATT-686 runStandardSystemMatch on real SQLite", () => {
  beforeEach(setup);

  it("(7) should keep only the published, active-org row whose market is open to NZ", async () => {
    insertRow({ id: 701, publisherOrg: KERERU, market: null });
    insertRow({ id: 702, publisherOrg: KERERU, market: '["AU"]' });
    insertRow({ id: 703, publisherOrg: KERERU, market: null, status: "withdrawn" });
    insertRow({ id: 704, publisherOrg: SUSPENDED, market: null });

    const result = await runStandardSystemMatch(d1, project(dcsc(null)), NOW);

    expect(result.reason).toBe("matched");
    expect(result.market).toBe("NZ");
    expect(result.totalMatches).toBe(0);
    expect(result.totalNoCommonBasis).toBe(1);
    expect(result.noCommonBasis.map((m) => m.standardSystemId)).toEqual([701]);
  });

  it("(8) should withhold an aged custodian row's price in a market with no competing publisher", async () => {
    insertRow({ id: 801, publisherOrg: OPERATOR, market: null, vintage: "2019-2020" });
    insertRow({ id: 802, publisherOrg: KERERU, market: '["NZ"]' });

    const result = await runStandardSystemMatch(
      d1,
      project(dcsc({ publisherOrgId: KERERU, dataVintage: "2025" })),
      NOW,
    );

    const custodian = result.noCommonBasis.find((m) => m.standardSystemId === 801)!;
    const kereru = result.noCommonBasis.find((m) => m.standardSystemId === 802)!;
    expect(result.totalMatches).toBe(0);
    expect(custodian.price).toBeNull();
    expect(custodian).not.toHaveProperty("priceComparison");
    expect(kereru.price).toEqual({ amount: 9000, currency: "USD" });

    // OD-37/DV-5: no publisher lists AU, so the aged custodian is still withheld (802 is filtered out).
    const noListing = await runStandardSystemMatch(
      d1,
      project(dcsc({ publisherOrgId: KERERU, dataVintage: "2025" }), "AU"),
      NOW,
    );
    expect(noListing.totalMatches).toBe(0);
    expect(noListing.totalNoCommonBasis).toBe(1);
    expect(noListing.noCommonBasis.map((m) => m.standardSystemId)).toEqual([801]);
    expect(noListing.noCommonBasis[0].price).toBeNull();
    expect(noListing.noCommonBasis[0]).not.toHaveProperty("priceComparison");
  });

  it("(11) with a market issues exactly one D1 statement (the prefilter)", async () => {
    insertRow({ id: 803, publisherOrg: KERERU, market: null });
    await runStandardSystemMatch(d1, project(dcsc(null)), NOW);
    expect(prepared).toBe(1);
  });

  it("(9) should return no_requirement without issuing any D1 statement", async () => {
    const result = await runStandardSystemMatch(d1, project(null), NOW);

    expect(result).toEqual({
      projectId: "pc-686",
      reason: "no_requirement",
      requirement: null,
      market: "NZ",
      totalMatches: 0,
      matches: [],
      totalNoCommonBasis: 0,
      noCommonBasis: [],
    });
    expect(prepared).toBe(0);
  });

  it("(13) should carry an IEEE 485 basis from the stored result through real SQL (EBATT-729)", async () => {
    insertRow({ id: 7291, publisherOrg: KERERU, market: null });

    const result = await runStandardSystemMatch(d1, ieeeProject(), NOW);

    expect(result.requirement).toMatchObject({
      source: "ieee485",
      ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 },
      capacityComputedAtEndVoltage: false,
      anyPeriodAtEndVoltage: false,
    });
    // DV-3: the row states no basis, so it is listed, never claimed as a match.
    expect(result.totalMatches).toBe(0);
    expect(result.totalNoCommonBasis).toBe(1);
    expect(result.noCommonBasis.map((m) => m.standardSystemId)).toEqual([7291]);
    expect(result.noCommonBasis[0].basisMatch).toBe("not_stated");
  });

  it("(14) should partition same, different and unstated bases from real SQL (EBATT-729 DV-3)", async () => {
    insertRow({ id: 7292, publisherOrg: KERERU, market: null, basis: { rate: 8, ecv: 1.8, temp: 25 } });
    insertRow({ id: 7293, publisherOrg: KERERU, market: null, basis: { rate: 10, ecv: 1.8, temp: 20 } });
    insertRow({ id: 7294, publisherOrg: KERERU, market: null });

    const result = await runStandardSystemMatch(d1, ieeeProject(), NOW);

    expect(result.matches.map((m) => m.standardSystemId)).toEqual([7292]);
    expect(result.matches[0].basisMatch).toBe("same_basis");
    expect(result.matches[0].ratingBasis).toEqual({ rateHours: 8, endCellVoltage: 1.8, refTempC: 25 });
    expect(result.totalMatches).toBe(1);
    expect(result.noCommonBasis.map((m) => m.standardSystemId)).toEqual([7293, 7294]);
    expect(result.noCommonBasis.map((m) => m.basisMatch)).toEqual(["different_basis", "not_stated"]);
    expect(result.totalNoCommonBasis).toBe(2);
  });

  it("(10) should withhold an aged custodian pick's price from every comparison (A2)", async () => {
    insertRow({ id: 801, publisherOrg: OPERATOR, market: null, vintage: "2019-2020" });
    insertRow({ id: 802, publisherOrg: KERERU, market: '["NZ"]' });

    const withheld = await runStandardSystemMatch(
      d1,
      project(dcsc({ publisherOrgId: OPERATOR, dataVintage: "2019-2020" })),
      NOW,
    );
    expect(withheld.totalMatches).toBe(0);
    expect(withheld.noCommonBasis.length).toBe(2);
    for (const match of withheld.noCommonBasis) expect(match).not.toHaveProperty("priceComparison");

    const control = await runStandardSystemMatch(
      d1,
      project(dcsc({ publisherOrgId: KERERU, dataVintage: "2025" })),
      NOW,
    );
    expect(control.totalMatches).toBe(0);
    const kereru = control.noCommonBasis.find((m) => m.standardSystemId === 802)!;
    expect(kereru.priceComparison).toEqual({
      currency: "USD",
      projectPrice: 10000,
      matchPrice: 9000,
      lower: true,
    });

    // OD-37/DV-5: with no market at all, the aged project pick still gives no price to compare.
    const noMarket = await runStandardSystemMatch(
      d1,
      project(dcsc({ publisherOrgId: OPERATOR, dataVintage: "2019-2020" }), null),
      NOW,
    );
    expect(noMarket.market).toBeNull();
    expect(noMarket.totalMatches).toBe(0);
    expect(noMarket.noCommonBasis.map((m) => m.standardSystemId).sort()).toEqual([801, 802]);
    const agedMatch = noMarket.noCommonBasis.find((m) => m.standardSystemId === 801)!;
    expect(agedMatch.price).toBeNull();
    for (const match of noMarket.noCommonBasis) expect(match).not.toHaveProperty("priceComparison");
  });
});
