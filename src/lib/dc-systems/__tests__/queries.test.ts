/**
 * Tests for the dc_systems queries library (EBATT-304 Sprint 3, spec
 * §5-Sprint-3 cases 1–6, incl. the Sprint-1-deferred parseOriginLatLng /
 * mapDcSystemRowToCatalogInput cases 4–5).
 *
 * The only mocked seam is D1Database, and — unlike the stateful cabinets
 * mock (import-export.test.ts) — it is a plain RECORDER (plan D2): the three
 * functions under test are stateless SQL emitters, so prepare() records the
 * SQL, bind() captures args per statement, batch() records the statement
 * array, and all()/first() return canned values. No in-memory store.
 */
import { describe, it, expect } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { DcSystemRow } from "../types";
import {
  DC_SYSTEM_STATUSES,
  mapDcSystemRowToCatalogInput,
  parseOriginLatLng,
  ratingBasisOf,
} from "../types";
import {
  countDcSystems,
  INSERT_COLS,
  INSERT_FIELD_ORDER,
  prefilterCandidateDcSystems,
  toBindValues,
  type DcSystemInsertRow,
} from "../queries";

interface RecordedStatement {
  sql: string;
  binds: unknown[];
}

function createRecorderDb(
  opts: { firstResult?: Record<string, unknown> } = {},
): { db: D1Database; prepared: RecordedStatement[]; batches: RecordedStatement[][] } {
  const prepared: RecordedStatement[] = [];
  const batches: RecordedStatement[][] = [];
  function prepare(sql: string): { record: RecordedStatement } {
    const record: RecordedStatement = { sql, binds: [] };
    prepared.push(record);
    const stmt = {
      record,
      bind(...args: unknown[]) {
        record.binds = args;
        return stmt;
      },
      async all(): Promise<{ results: unknown[]; success: boolean }> {
        return { results: [], success: true };
      },
      async first(): Promise<Record<string, unknown> | null> {
        return opts.firstResult ?? null;
      },
    };
    return stmt;
  }
  const db = {
    prepare,
    async batch(statements: { record: RecordedStatement }[]): Promise<unknown[]> {
      batches.push(statements.map((s) => s.record));
      return [];
    },
  };
  return { db: db as unknown as D1Database, prepared, batches };
}

/** Real catalog values (Eltek row 12622 shape, §2.1) — 24 insert columns, of which the three
 *  OD-39 basis keys are optional and absent here. */
function makeInsertRow(overrides: Partial<DcSystemInsertRow> = {}): DcSystemInsertRow {
  return {
    battery_voltage: 108,
    charger_amps: 126,
    battery_capacity_amp_hours: 750,
    charger_enclosure_height_mm: 2100,
    charger_enclosure_width_mm: 600,
    charger_enclosure_depth_mm: 600,
    charger_enclosure_description: "Floor-standing - IP 42-44",
    battery_enclosure_height_mm: 2100,
    battery_enclosure_width_mm: 1200,
    battery_enclosure_depth_mm: 800,
    battery_enclosure_description: "Floor-standing - IP 42-44",
    charger_input_supply: 3,
    charger_input_mcb_poles_count: 3,
    charger_input_mcb_poles_rating: 32,
    vendor_description: "Eltek",
    country_of_origin: "Singapore",
    origin_lat_lng: "1.342051, 103.942513",
    total_price: 26578.05,
    currency_type: "USD",
    review_status: "unreviewed",
    data_vintage: "2019-2020",
    ...overrides,
  };
}

describe("dc_systems queries (EBATT-304 Sprint 3)", () => {
  it("prefilterCandidateDcSystems emits the engine-predicate mirror SQL with bindings in order", async () => {
    const { db, prepared } = createRecorderDb();
    await prefilterCandidateDcSystems(db, {
      nominalBatteryVoltage: 108,
      optimumChargerContinuousRatingA: 116.437,
      optimumBatteryCapacityAh: 701.406,
    });
    expect(prepared).toHaveLength(1);
    expect(prepared[0].sql).toBe(
      "SELECT d.*, o.name AS publisher_name, m.name AS brand_name FROM dc_systems d " +
        "JOIN organisations o ON o.id = d.publisher_org_id " +
        "LEFT JOIN manufacturers m ON m.id = d.manufacturer_id " +
        "WHERE d.status = 'published' AND o.status = 'active' AND d.battery_voltage = ? " +
        "AND d.charger_amps >= ? AND d.battery_capacity_amp_hours >= ?",
    );
    expect(prepared[0].binds).toEqual([108, 116.437, 701.406]);
  });

  it("prefilterCandidateDcSystems with a country appends the market clause and binds it last (EBATT-678)", async () => {
    const { db, prepared } = createRecorderDb();
    await prefilterCandidateDcSystems(
      db,
      {
        nominalBatteryVoltage: 108,
        optimumChargerContinuousRatingA: 116.437,
        optimumBatteryCapacityAh: 701.406,
      },
      "NZ",
    );
    expect(prepared).toHaveLength(1);
    expect(prepared[0].sql).toBe(
      "SELECT d.*, o.name AS publisher_name, m.name AS brand_name FROM dc_systems d " +
        "JOIN organisations o ON o.id = d.publisher_org_id " +
        "LEFT JOIN manufacturers m ON m.id = d.manufacturer_id " +
        "WHERE d.status = 'published' AND o.status = 'active' AND d.battery_voltage = ? " +
        "AND d.charger_amps >= ? AND d.battery_capacity_amp_hours >= ?" +
        " AND (d.market_countries IS NULL OR EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(d.market_countries) THEN d.market_countries ELSE '[]' END) j WHERE j.value = ?))",
    );
    expect(prepared[0].binds).toEqual([108, 116.437, 701.406, "NZ"]);
  });

  it("parseOriginLatLng parses both real catalog origins and returns null on malformed input", () => {
    expect(parseOriginLatLng("1.342051, 103.942513")).toEqual({
      latitudeDeg: 1.342051,
      longitudeDeg: 103.942513,
    });
    expect(parseOriginLatLng("-33.921010, 151.184037")).toEqual({
      latitudeDeg: -33.92101,
      longitudeDeg: 151.184037,
    });
    expect(parseOriginLatLng("")).toBeNull();
    expect(parseOriginLatLng("1.0")).toBeNull();
    expect(parseOriginLatLng("a, b")).toBeNull();
    expect(parseOriginLatLng("1.0, ")).toBeNull();
  });

  it("mapDcSystemRowToCatalogInput maps a full row onto all 21 engine fields; malformed origin maps to null", () => {
    const row: DcSystemRow = {
      id: 12622,
      ...makeInsertRow(),
      created_at: "2026-07-08 00:00:00",
      publisher_org_id: "org_ebatt",
      manufacturer_id: 15,
      system_code: null,
      version: 1,
      status: "published",
      published_at: "2026-07-08 00:00:00",
      superseded_by: null,
      weight_kg: null,
      heat_output_w: null,
      battery_chemistry: null,
      battery_model: null,
      charger_model: null,
      market_countries: null,
      price_minor: 2657805,
      row_version: 1,
    };
    expect(mapDcSystemRowToCatalogInput(row)).toEqual({
      id: 12622,
      batteryVoltage: 108,
      chargerAmps: 126,
      batteryCapacityAmpHours: 750,
      chargerEnclosureHeightMm: 2100,
      chargerEnclosureWidthMm: 600,
      chargerEnclosureDepthMm: 600,
      chargerEnclosureDescription: "Floor-standing - IP 42-44",
      batteryEnclosureHeightMm: 2100,
      batteryEnclosureWidthMm: 1200,
      batteryEnclosureDepthMm: 800,
      batteryEnclosureDescription: "Floor-standing - IP 42-44",
      chargerInputSupply: 3,
      chargerInputMcbPolesCount: 3,
      chargerInputMcbPolesRating: 32,
      vendorDescription: "Eltek",
      countryOfOrigin: "Singapore",
      originLatitudeDeg: 1.342051,
      originLongitudeDeg: 103.942513,
      totalPrice: 26578.05,
      currencyType: "USD",
    });
    expect(
      mapDcSystemRowToCatalogInput({ ...row, origin_lat_lng: "not-a-coord" }),
    ).toBeNull();
  });

  it("DC_SYSTEM_STATUSES lists the ADR-054 lifecycle in order and includes the only recommended state", () => {
    expect(DC_SYSTEM_STATUSES).toEqual([
      "draft",
      "pending_review",
      "published",
      "superseded",
      "withdrawn",
    ]);
    expect(DC_SYSTEM_STATUSES).toContain("published");
  });

  it("toBindValues returns 24 values in INSERT_FIELD_ORDER order, binding an absent basis as null (EBATT-725)", () => {
    const withoutBasis = makeInsertRow();
    const binds = toBindValues(withoutBasis);
    expect(binds).toHaveLength(24);
    expect(binds).toHaveLength(INSERT_FIELD_ORDER.length);
    expect(binds.slice(0, 21)).toEqual(INSERT_FIELD_ORDER.slice(0, 21).map((key) => withoutBasis[key]));
    expect(binds.slice(21)).toEqual([null, null, null]);

    const stated = toBindValues(
      makeInsertRow({ capacity_rate_hours: 8, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 }),
    );
    expect(stated.slice(21)).toEqual([8, 1.8, 25]);
    expect(stated.every((value) => value !== undefined)).toBe(true);
  });

  it("INSERT_COLS split on ', ' equals INSERT_FIELD_ORDER, the same 24 names in the same order (EBATT-725)", () => {
    const columns = INSERT_COLS.split(", ");
    expect(columns).toHaveLength(24);
    expect(columns).toEqual([...INSERT_FIELD_ORDER]);
  });

  it("ratingBasisOf returns the payload object only when all three columns are numbers (EBATT-725)", () => {
    expect(ratingBasisOf({ capacity_rate_hours: 8, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 })).toEqual({
      rateHours: 8,
      endCellVoltage: 1.8,
      refTempC: 25,
    });
    expect(ratingBasisOf({ capacity_rate_hours: null, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 })).toBeNull();
    expect(ratingBasisOf({ capacity_rate_hours: 8, end_cell_voltage: null, capacity_ref_temp_c: 25 })).toBeNull();
    expect(ratingBasisOf({ capacity_rate_hours: 8, end_cell_voltage: 1.8, capacity_ref_temp_c: null })).toBeNull();
    expect(ratingBasisOf({})).toBeNull();
  });

  it("countDcSystems returns the mocked count via SELECT COUNT(*), and 0 when the query returns null", async () => {
    const { db, prepared } = createRecorderDb({ firstResult: { count: 2183 } });
    await expect(countDcSystems(db)).resolves.toBe(2183);
    expect(prepared[0].sql).toBe("SELECT COUNT(*) AS count FROM dc_systems");
    const empty = createRecorderDb();
    await expect(countDcSystems(empty.db)).resolves.toBe(0);
  });
});
