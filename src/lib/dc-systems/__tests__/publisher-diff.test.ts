/**
 * Publisher catalogue diff tests (EBATT-671 Sprint 2, plan D1-D6): versions
 * for new / changed rows, in-place pending rewrite, range-only withdrawal and
 * the undefined ≡ NULL / market_countries equality rules. Pure module, no
 * mocks. D7 (preview hash) moved to Sprint 4 with hashPublisherDiff under the
 * plan's line-cap rule (drift item 4).
 */
import { describe, expect, it } from "vitest";
import { diffPublisherRows, type PublisherState } from "../publisher-diff";
import { parsePublisherDcSystemRow, type PublisherDcSystemRow } from "../publisher-rows";
import type { DcSystemRow } from "../types";

// Equal to liveRow()'s base row; numbers, as the form path sends them.
const BASE_ROW = {
  system_code: "PB-1",
  battery_voltage: 48,
  charger_amps: 100,
  battery_capacity_amp_hours: 200,
  charger_enclosure_height_mm: 2100,
  charger_enclosure_width_mm: 800,
  charger_enclosure_depth_mm: 800,
  charger_enclosure_description: "Floor-standing",
  battery_enclosure_height_mm: 2100,
  battery_enclosure_width_mm: 1200,
  battery_enclosure_depth_mm: 800,
  battery_enclosure_description: "Battery cabinet",
  charger_input_supply: 3,
  charger_input_mcb_poles_count: 3,
  charger_input_mcb_poles_rating: 32,
  vendor_description: "Kereru Power",
  country_of_origin: "New Zealand",
  origin_lat_lng: "1.342051, 103.942513",
  total_price: 1000,
  currency_type: "AUD",
};

const parsedRow = (overrides: Record<string, unknown> = {}): PublisherDcSystemRow => {
  const result = parsePublisherDcSystemRow({ ...BASE_ROW, ...overrides });
  if (result.errors.length > 0) throw new Error(JSON.stringify(result.errors));
  return result.rows[0];
};

const liveRow = (overrides: Partial<DcSystemRow> = {}): DcSystemRow => ({
  ...BASE_ROW,
  id: 100,
  review_status: "unreviewed",
  data_vintage: "2026",
  created_at: "2026-01-01 00:00:00",
  publisher_org_id: "org_kereru",
  manufacturer_id: null,
  version: 1,
  status: "published",
  published_at: "2026-01-01 00:00:00",
  superseded_by: null,
  weight_kg: null,
  heat_output_w: null,
  battery_chemistry: null,
  battery_model: null,
  charger_model: null,
  market_countries: null,
  price_minor: 100000,
  row_version: 1,
  ...overrides,
});

const state = (
  live: DcSystemRow[] = [],
  maxVersionByCode: Record<string, number> = {},
  hasPublication = false,
): PublisherState => ({
  live,
  maxVersionByCode: new Map(Object.entries(maxVersionByCode)),
  hasPublication,
});

describe("diffPublisherRows (EBATT-671 Sprint 2)", () => {
  it("D1 reports 3 new rows at version 1 against an empty state", () => {
    const diff = diffPublisherRows(
      [parsedRow({ system_code: "PB-A" }), parsedRow({ system_code: "PB-B" }), parsedRow({ system_code: "PB-C" })],
      state(),
      { scope: "rows", dataVintage: "2026" },
    );
    expect(diff.new.map((entry) => entry.systemCode)).toEqual(["PB-A", "PB-B", "PB-C"]);
    expect(diff.new.map((entry) => entry.version)).toEqual([1, 1, 1]);
    expect(diff.changed).toEqual([]);
    expect(diff.unchanged).toEqual([]);
    expect(diff.withdrawn).toEqual([]);
  });

  it("D2 versions a changed published row as max + 1 and lists the differing fields", () => {
    const diff = diffPublisherRows(
      [parsedRow({ battery_capacity_amp_hours: 250 })],
      state([liveRow()], { "PB-1": 1 }),
      { scope: "rows", dataVintage: "2026" },
    );
    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0]).toMatchObject({
      systemCode: "PB-1",
      fromId: 100,
      fromVersion: 1,
      fromStatus: "published",
      version: 2,
      fields: ["battery_capacity_amp_hours"],
    });

    const vintageOnly = diffPublisherRows([parsedRow()], state([liveRow()], { "PB-1": 1 }), {
      scope: "rows",
      dataVintage: "2025",
    });
    expect(vintageOnly.changed[0].fields).toEqual(["data_vintage"]);
    expect(vintageOnly.changed[0].version).toBe(2);
  });

  it("D3 rewrites a changed pending_review row in place (version unchanged)", () => {
    const pending = liveRow({ status: "pending_review", published_at: null });
    const diff = diffPublisherRows([parsedRow({ battery_capacity_amp_hours: 250 })], state([pending], { "PB-1": 1 }), {
      scope: "rows",
      dataVintage: "2026",
    });
    expect(diff.changed[0]).toMatchObject({ fromStatus: "pending_review", fromVersion: 1, version: 1 });
  });

  it("D4 brings a previously withdrawn code back as a new version above its history", () => {
    const diff = diffPublisherRows([parsedRow({ system_code: "PB-9" })], state([], { "PB-9": 2 }), {
      scope: "rows",
      dataVintage: "2026",
    });
    expect(diff.new).toHaveLength(1);
    expect(diff.new[0]).toMatchObject({ systemCode: "PB-9", version: 3 });
  });

  it("D5 withdraws absent live codes only for the range scope", () => {
    const liveA = liveRow({ id: 100, system_code: "PB-A" });
    const liveB = liveRow({ id: 101, system_code: "PB-B" });
    const incoming = [parsedRow({ system_code: "PB-A" })];

    const range = diffPublisherRows(incoming, state([liveA, liveB], { "PB-A": 1, "PB-B": 1 }), {
      scope: "range",
      dataVintage: "2026",
    });
    expect(range.withdrawn).toEqual([{ systemCode: "PB-B", id: 101, version: 1 }]);
    expect(range.unchanged).toEqual(["PB-A"]);

    const rows = diffPublisherRows(incoming, state([liveA, liveB], { "PB-A": 1, "PB-B": 1 }), {
      scope: "rows",
      dataVintage: "2026",
    });
    expect(rows.withdrawn).toEqual([]);
  });

  it("D6 treats undefined as NULL and compares market_countries through the storage rule", () => {
    const noWeight = diffPublisherRows([parsedRow()], state([liveRow({ weight_kg: null })], { "PB-1": 1 }), {
      scope: "rows",
      dataVintage: "2026",
    });
    expect(noWeight.unchanged).toEqual(["PB-1"]);

    const stored = '["AU","NZ"]';
    const sameCountries = diffPublisherRows(
      [parsedRow({ market_countries: "AU;NZ" })],
      state([liveRow({ market_countries: stored })], { "PB-1": 1 }),
      { scope: "rows", dataVintage: "2026" },
    );
    expect(sameCountries.unchanged).toEqual(["PB-1"]);

    const differentCountries = diffPublisherRows(
      [parsedRow({ market_countries: "NZ" })],
      state([liveRow({ market_countries: stored })], { "PB-1": 1 }),
      { scope: "rows", dataVintage: "2026" },
    );
    expect(differentCountries.changed[0].fields).toEqual(["market_countries"]);

    const absentCountries = diffPublisherRows(
      [parsedRow()],
      state([liveRow({ market_countries: null })], { "PB-1": 1 }),
      { scope: "rows", dataVintage: "2026" },
    );
    expect(absentCountries.unchanged).toEqual(["PB-1"]);
  });
});

describe("diffPublisherRows rating basis (EBATT-725 Sprint 3)", () => {
  const basisLive = (): DcSystemRow =>
    liveRow({ capacity_rate_hours: 8, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 });

  it("treats an absent basis and a NULL column as unchanged", () => {
    const diff = diffPublisherRows([parsedRow()], state([liveRow()], { "PB-1": 1 }), {
      scope: "rows",
      dataVintage: "2026",
    });
    expect(diff.unchanged).toEqual(["PB-1"]);
    expect(diff.changed).toEqual([]);
  });

  it("lists the three basis fields when a fully stated basis meets NULL columns", () => {
    const diff = diffPublisherRows(
      [parsedRow({ capacity_rate_hours: "8", end_cell_voltage: "1.80", capacity_ref_temp_c: "25" })],
      state([liveRow()], { "PB-1": 1 }),
      { scope: "rows", dataVintage: "2026" },
    );
    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0].fields).toEqual([
      "capacity_rate_hours",
      "end_cell_voltage",
      "capacity_ref_temp_c",
    ]);
  });

  it("names only the field that differs from a stored basis", () => {
    const diff = diffPublisherRows(
      [
        parsedRow({
          capacity_rate_hours: "10",
          end_cell_voltage: "1.80",
          capacity_ref_temp_c: "25",
        }),
      ],
      state([basisLive()], { "PB-1": 1 }),
      { scope: "rows", dataVintage: "2026" },
    );
    expect(diff.changed[0].fields).toEqual(["capacity_rate_hours"]);
  });

  it("rounds before comparing: 24.96 °C against a stored 25 is unchanged", () => {
    const diff = diffPublisherRows(
      [
        parsedRow({
          capacity_rate_hours: "8",
          end_cell_voltage: "1.80",
          capacity_ref_temp_c: "24.96",
        }),
      ],
      state([basisLive()], { "PB-1": 1 }),
      { scope: "rows", dataVintage: "2026" },
    );
    expect(diff.unchanged).toEqual(["PB-1"]);
    expect(diff.changed).toEqual([]);
  });
});
