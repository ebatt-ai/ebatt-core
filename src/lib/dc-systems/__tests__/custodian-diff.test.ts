/**
 * EBATT-717 Sprint 3 (spec §5 cases 1–7): the pure custodian diff. No mocks, no SQLite — the module
 * compares rows in memory, so the live state and the parsed file are plain objects (plan S5: the
 * shipped schema for incoming rows, the shared row factory for live rows).
 */
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { makeDcSystemRow } from "../../../__tests__/fixtures/publisher-dc-system-row";
import { dcSystemCsvRowObject } from "../csv-import";
import { diffCustodianRows, type CustodianDiff, type CustodianRow } from "../custodian-diff";
import type { PublisherState } from "../publisher-diff";
import type { DcSystemRow } from "../types";

/** The 21 CSV columns a custodian file carries, schema-valid (charger_input_supply caps at 3). */
const CSV_BASE: Omit<z.infer<typeof dcSystemCsvRowObject>, "system_code"> = {
  battery_voltage: 48,
  charger_amps: 50,
  battery_capacity_amp_hours: 200,
  charger_enclosure_height_mm: 500,
  charger_enclosure_width_mm: 400,
  charger_enclosure_depth_mm: 200,
  charger_enclosure_description: "Wall-mounted charger enclosure",
  battery_enclosure_height_mm: 600,
  battery_enclosure_width_mm: 500,
  battery_enclosure_depth_mm: 300,
  battery_enclosure_description: "Battery enclosure",
  charger_input_supply: 1,
  charger_input_mcb_poles_count: 2,
  charger_input_mcb_poles_rating: 32,
  vendor_description: "Eaton",
  country_of_origin: "New Zealand",
  origin_lat_lng: "1.342051, 103.942513",
  total_price: 1234,
  currency_type: "USD",
  review_status: "unreviewed",
  data_vintage: "2019-2020",
};

/** One live custodian row: the factory defaults, overridden with the CSV fixture's values. */
function liveRow(overrides: Omit<Partial<DcSystemRow>, "system_code"> & { system_code: string | null }): DcSystemRow {
  return makeDcSystemRow({
    ...CSV_BASE,
    id: 1,
    version: 1,
    status: "published",
    publisher_org_id: "org_ebatt",
    ...overrides,
  });
}

/** One parsed file row (the S5 shape): schema-parsed CSV object plus the code the diff matches on. */
function custodianRow(
  overrides: Partial<z.infer<typeof dcSystemCsvRowObject>> & { system_code: string },
): CustodianRow {
  const { system_code, ...rest } = overrides;
  return { ...dcSystemCsvRowObject.parse({ ...CSV_BASE, ...rest }), system_code };
}

/** A PublisherState whose max-version map derives from `live` plus any code only in older versions. */
function stateOf(live: DcSystemRow[], older: [string, number][] = []): PublisherState {
  const max = new Map<string, number>();
  for (const row of live) {
    if (row.system_code === null) continue;
    max.set(row.system_code, Math.max(max.get(row.system_code) ?? 0, row.version));
  }
  for (const [code, version] of older) max.set(code, Math.max(max.get(code) ?? 0, version));
  return { live, maxVersionByCode: max, hasPublication: true };
}

describe("diffCustodianRows", () => {
  it("case 1: the export of three live rows fed back unchanged gives three unchanged and nothing else", () => {
    const live = [
      liveRow({ id: 11, system_code: "C-11" }),
      liveRow({ id: 12, system_code: "C-12" }),
      liveRow({ id: 13, system_code: "C-13" }),
    ];
    const diff = diffCustodianRows(live.map((row) => custodianRow({ system_code: row.system_code ?? "" })), stateOf(live));

    expect(diff.unchanged.sort()).toEqual(["C-11", "C-12", "C-13"]);
    expect(diff.new).toEqual([]);
    expect(diff.changed).toEqual([]);
    expect(diff.withdrawn).toEqual([]);
  });

  it("case 2: a changed total_price is one changed entry with fromId, the field and version + 1", () => {
    const live = [liveRow({ id: 21, version: 4, system_code: "C-21" })];
    const diff = diffCustodianRows([custodianRow({ system_code: "C-21", total_price: 9999 })], stateOf(live));

    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0].fields).toContain("total_price");
    expect(diff.changed[0].fromId).toBe(21);
    expect(diff.changed[0].version).toBe(5);
    expect(diff.new).toEqual([]);
    expect(diff.unchanged).toEqual([]);
  });

  it("case 3: each row compares against its own data_vintage (D2), not one upload-level value", () => {
    const changedLive = [liveRow({ id: 31, system_code: "C-31", data_vintage: "2019-2020" })];
    const changed = diffCustodianRows([custodianRow({ system_code: "C-31", data_vintage: "2024" })], stateOf(changedLive));
    expect(changed.changed).toHaveLength(1);
    expect(changed.changed[0].fields).toContain("data_vintage");

    const oldVintage = liveRow({ id: 32, system_code: "C-32", data_vintage: "2019-2020" });
    const newVintage = liveRow({ id: 33, system_code: "C-33", data_vintage: "2024" });
    const unchanged = diffCustodianRows(
      [custodianRow({ system_code: "C-32", data_vintage: "2019-2020" }), custodianRow({ system_code: "C-33", data_vintage: "2024" })],
      stateOf([oldVintage, newVintage]),
    );
    expect(unchanged.changed).toEqual([]);
    expect(unchanged.unchanged.sort()).toEqual(["C-32", "C-33"]);
  });

  it("case 4: a code with only older versions is new at max + 1, a never-seen code at 1", () => {
    const older = liveRow({ id: 41, system_code: "C-41", status: "superseded", version: 3 });
    const diff = diffCustodianRows(
      [custodianRow({ system_code: "C-41" }), custodianRow({ system_code: "C-FRESH" })],
      stateOf([], [["C-41", older.version]]),
    );

    expect(diff.new.map((entry) => [entry.systemCode, entry.version])).toEqual([
      ["C-41", 4],
      ["C-FRESH", 1],
    ]);
  });

  it("case 5: an absent published code is withdrawn; a NULL-code row and a non-published row never are", () => {
    const live = [
      liveRow({ id: 51, system_code: "C-GONE" }),
      liveRow({ id: 52, system_code: null }),
      liveRow({ id: 53, system_code: "C-PENDING", status: "pending_review" }),
    ];
    const diff = diffCustodianRows([], stateOf(live));

    expect(diff.withdrawn).toEqual([{ systemCode: "C-GONE", id: 51, version: 1 }]);
  });

  it("case 6: a file review_status that differs from the live row does not make it changed", () => {
    const live = [liveRow({ id: 61, system_code: "C-61", review_status: "unreviewed" })];
    const diff = diffCustodianRows([custodianRow({ system_code: "C-61", review_status: "verified" })], stateOf(live));

    expect(diff.changed).toEqual([]);
    expect(diff.unchanged).toEqual(["C-61"]);
  });

  it("case 7: vintageByCode holds each incoming code's own vintage", () => {
    const diff: CustodianDiff = diffCustodianRows(
      [custodianRow({ system_code: "C-71", data_vintage: "2019-2020" }), custodianRow({ system_code: "C-72", data_vintage: "2024" })],
      stateOf([]),
    );

    expect(diff.vintageByCode.size).toBe(2);
    expect(diff.vintageByCode.get("C-71")).toBe("2019-2020");
    expect(diff.vintageByCode.get("C-72")).toBe("2024");
  });
});
