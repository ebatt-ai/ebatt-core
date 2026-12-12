/**
 * Custodian import orchestration tests (EBATT-717 Sprint 4): spec §5-Sprint-4
 * cases 4–6. The only mocked seam is applyCustodianDiff (the D1 write);
 * parseDcSystemCsv, loadCustodianState and diffCustodianRows run REAL — never
 * mock the unit under test. The fake database answers loadCustodianState's two
 * reads (`{results: live}` / `{results: maxVersions}`) and records every batch,
 * so "a preview writes nothing" is asserted as two reads and no apply call.
 */
import { describe, it, expect, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { makeDcSystemRow } from "../../../__tests__/fixtures/publisher-dc-system-row";
import { diffCustodianRows } from "../custodian-diff";
import { applyCustodianDiff } from "../custodian-queries";
import { custodianRowsToCsv } from "../custodian-read";
import { parseDcSystemCsv } from "../csv-import";
import { importDcSystems } from "../import-export";
import type { DcSystemRow } from "../types";

vi.mock("../custodian-queries", async () => ({
  ...(await vi.importActual<typeof import("../custodian-queries")>("../custodian-queries")),
  applyCustodianDiff: vi.fn(),
}));

const mockApply = vi.mocked(applyCustodianDiff);

interface RecordedStatement {
  sql: string;
  binds: unknown[];
}

/** Two state reads (live rows, max version per code), then nothing else. */
function createStateDb(
  live: DcSystemRow[],
  maxVersions: { system_code: string; max_version: number }[] = [],
): { db: D1Database; batches: RecordedStatement[][] } {
  const batches: RecordedStatement[][] = [];
  function prepare(sql: string): { record: RecordedStatement } {
    const record: RecordedStatement = { sql, binds: [] };
    const stmt = {
      record,
      bind(...args: unknown[]) {
        record.binds = args;
        return stmt;
      },
    };
    return stmt;
  }
  const db = {
    prepare,
    async batch(statements: { record: RecordedStatement }[]): Promise<unknown[]> {
      batches.push(statements.map((s) => s.record));
      return [{ results: live }, { results: maxVersions }];
    },
  };
  return { db: db as unknown as D1Database, batches };
}

/** Native CSV values (real catalog-shaped Eltek row). origin_lat_lng is quoted —
 *  it embeds a comma; review_status is omitted (schema default "unreviewed"). */
const NATIVE_COLS = [
  "system_code",
  "battery_voltage", "charger_amps", "battery_capacity_amp_hours",
  "charger_enclosure_height_mm", "charger_enclosure_width_mm",
  "charger_enclosure_depth_mm", "charger_enclosure_description",
  "battery_enclosure_height_mm", "battery_enclosure_width_mm",
  "battery_enclosure_depth_mm", "battery_enclosure_description",
  "charger_input_supply", "charger_input_mcb_poles_count",
  "charger_input_mcb_poles_rating", "vendor_description", "country_of_origin",
  "total_price", "currency_type", "origin_lat_lng", "data_vintage",
];

function makeNativeValues(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    system_code: "EBATT-DCSC-10775",
    battery_voltage: "108", charger_amps: "126", battery_capacity_amp_hours: "750",
    charger_enclosure_height_mm: "2100", charger_enclosure_width_mm: "600",
    charger_enclosure_depth_mm: "600", charger_enclosure_description: "Floor-standing - IP 42-44",
    battery_enclosure_height_mm: "2100", battery_enclosure_width_mm: "1200",
    battery_enclosure_depth_mm: "800", battery_enclosure_description: "Floor-standing - IP 42-44",
    charger_input_supply: "3", charger_input_mcb_poles_count: "3",
    charger_input_mcb_poles_rating: "32", vendor_description: "Eltek",
    country_of_origin: "Singapore", total_price: "26578.05", currency_type: "USD",
    origin_lat_lng: '"1.342051, 103.942513"', data_vintage: "2019-2020",
    ...overrides,
  };
}

function nativeCsv(rows: Record<string, string>[]): string {
  return [
    NATIVE_COLS.join(","),
    ...rows.map((r) => NATIVE_COLS.map((c) => r[c]).join(",")),
  ].join("\n");
}

/** Same native builder, plus the optional review_status column (EBATT-704). */
const STATUS_COLS = [...NATIVE_COLS, "review_status"];

function nativeCsvWithStatus(rows: Record<string, string>[]): string {
  return [
    STATUS_COLS.join(","),
    ...rows.map((r) => STATUS_COLS.map((c) => r[c] ?? "").join(",")),
  ].join("\n");
}

/** A live custodian row whose compared fields equal makeNativeValues' base. */
function liveFrom(overrides: Partial<DcSystemRow> & { system_code: string }): DcSystemRow {
  return makeDcSystemRow({
    id: 1,
    version: 1,
    status: "published",
    publisher_org_id: "org_ebatt",
    battery_voltage: 108, charger_amps: 126, battery_capacity_amp_hours: 750,
    charger_enclosure_height_mm: 2100, charger_enclosure_width_mm: 600,
    charger_enclosure_depth_mm: 600, charger_enclosure_description: "Floor-standing - IP 42-44",
    battery_enclosure_height_mm: 2100, battery_enclosure_width_mm: 1200,
    battery_enclosure_depth_mm: 800, battery_enclosure_description: "Floor-standing - IP 42-44",
    charger_input_supply: 3, charger_input_mcb_poles_count: 3,
    charger_input_mcb_poles_rating: 32, vendor_description: "Eltek",
    country_of_origin: "Singapore", total_price: 26578.05, currency_type: "USD",
    origin_lat_lng: "1.342051, 103.942513", review_status: "unreviewed",
    data_vintage: "2019-2020",
    ...overrides,
  });
}

const THREE_STATE_ROWS: DcSystemRow[] = [
  liveFrom({ id: 10, system_code: "C-UNCHANGED" }),
  liveFrom({ id: 11, system_code: "C-CHANGED", total_price: 1 }),
  liveFrom({ id: 12, system_code: "C-GONE" }),
];

const THREE_ROW_CSV = nativeCsv([
  makeNativeValues({ system_code: "C-UNCHANGED" }),
  makeNativeValues({ system_code: "C-CHANGED" }),
  makeNativeValues({ system_code: "C-NEW" }),
]);

describe("importDcSystems (EBATT-717 Sprint 4)", () => {
  it("case 5: a preview returns the real diff counts, applied: false, complete: false (A8), and only the two state reads", async () => {
    mockApply.mockClear();
    const { db, batches } = createStateDb(THREE_STATE_ROWS, [{ system_code: "C-CHANGED", max_version: 2 }]);
    const outcome = await importDcSystems(db, "user-1", THREE_ROW_CSV, { preview: true });

    expect(outcome).toEqual({
      kind: "preview",
      result: {
        type: "dc_systems", format: "native", totalRows: 3,
        inserted: 2, superseded: 1, withdrawn: 1, unchanged: 1,
        applied: false, complete: false, errors: [], ignoredReviewStatus: 0,
      },
    });
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(2);
    expect(batches[0].map((s) => s.sql.trim().split(" ")[0])).toEqual(["SELECT", "SELECT"]);
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("case 6: an apply returns applyCustodianDiff's counts with applied: true and the diff's unchanged count", async () => {
    mockApply.mockReset();
    mockApply.mockResolvedValue({
      kind: "applied",
      result: { inserted: 2, superseded: 1, withdrawn: 1, complete: true },
    });
    const { db } = createStateDb(THREE_STATE_ROWS);
    const outcome = await importDcSystems(db, "user-7", THREE_ROW_CSV, { preview: false });

    expect(outcome).toEqual({
      kind: "applied",
      result: {
        type: "dc_systems", format: "native", totalRows: 3,
        inserted: 2, superseded: 1, withdrawn: 1, unchanged: 1,
        applied: true, complete: true, errors: [], ignoredReviewStatus: 0,
      },
    });
    expect(mockApply).toHaveBeenCalledTimes(1);
    expect(mockApply.mock.calls[0][1]).toBe("user-7");
  });

  it("case 6: a forbidden and a conflict outcome pass through unchanged", async () => {
    mockApply.mockReset();
    const { db } = createStateDb([]);
    for (const kind of ["forbidden", "conflict"] as const) {
      mockApply.mockResolvedValueOnce({ kind });
      const outcome = await importDcSystems(db, "user-2", nativeCsv([makeNativeValues()]), { preview: false });
      expect(outcome).toEqual({ kind });
    }
  });

  it("case 1: a code-less file is invalid with NO_SYSTEM_CODE_MESSAGE and no state read", async () => {
    const { db, batches } = createStateDb([]);
    const outcome = await importDcSystems(db, "user-3", "battery_voltage,charger_amps\n108,126", { preview: false });
    expect(outcome).toEqual({
      kind: "invalid",
      result: {
        type: "dc_systems", format: "unknown", totalRows: 1,
        inserted: 0, superseded: 0, withdrawn: 0, unchanged: 0,
        applied: false, complete: false, ignoredReviewStatus: 0,
        errors: [{ row: 0, field: "file", message: expect.stringContaining("system_code") }],
      },
    });
    expect(batches).toHaveLength(0);
  });

  it("case 2: one bad row is invalid, carries exactly that row's error, and reads no state", async () => {
    const { db, batches } = createStateDb([]);
    const csv = nativeCsv([
      makeNativeValues(),
      makeNativeValues({ system_code: "C-BAD", currency_type: "EUR" }),
    ]);
    const outcome = await importDcSystems(db, "user-4", csv, { preview: false });
    expect(outcome.kind).toBe("invalid");
    if (outcome.kind !== "invalid") throw new Error("unreachable");
    expect(outcome.result.applied).toBe(false);
    expect(outcome.result.complete).toBe(false);
    expect(outcome.result.errors).toHaveLength(1);
    expect(outcome.result.errors[0]).toMatchObject({ row: 2, field: "currency_type" });
    expect(batches).toHaveLength(0);
  });

  it("keeps the 'No valid rows' and empty-body refusals as invalid outcomes", async () => {
    const { db, batches } = createStateDb([]);
    const headerOnly = await importDcSystems(db, "user-5", NATIVE_COLS.join(","), { preview: false });
    expect(headerOnly).toEqual({
      kind: "invalid",
      result: {
        type: "dc_systems", format: "native", totalRows: 0,
        inserted: 0, superseded: 0, withdrawn: 0, unchanged: 0,
        applied: false, complete: false, ignoredReviewStatus: 0,
        errors: [{ row: 0, field: "file", message: "No valid rows — nothing imported" }],
      },
    });
    for (const empty of ["", "   \n  "]) {
      const outcome = await importDcSystems(db, "user-6", empty, { preview: false });
      expect(outcome.kind).toBe("invalid");
      if (outcome.kind !== "invalid") throw new Error("unreachable");
      expect(outcome.result.format).toBe("unknown");
      // A11(1): the file-level refusal is reported on row 0, field "file".
      expect(outcome.result.errors[0]).toMatchObject({
        row: 0,
        field: "file",
        message: "empty CSV: no header row",
      });
    }
    expect(batches).toHaveLength(0);
  });

  it("A11(2): options.dataVintage reaches the row the import inserts", async () => {
    mockApply.mockReset();
    mockApply.mockResolvedValue({
      kind: "applied",
      result: { inserted: 2, superseded: 0, withdrawn: 0, complete: true },
    });
    const { db } = createStateDb([]);
    const csv = nativeCsv([
      makeNativeValues({ system_code: "C-VINT-1", data_vintage: "" }),
      makeNativeValues({ system_code: "C-VINT-2", data_vintage: "" }),
    ]);
    const outcome = await importDcSystems(db, "user-8", csv, { dataVintage: "2024", preview: false });
    expect(outcome.kind).toBe("applied");
    if (outcome.kind !== "applied") throw new Error("unreachable");
    const diff = mockApply.mock.calls[0][2];
    expect(diff.new.map((entry) => entry.systemCode).sort()).toEqual(["C-VINT-1", "C-VINT-2"]);
    // The vintage the applier copies into the inserted row's data_vintage
    // (custodian-queries.ts insertPlans → vintageOf(diff, code)) — the value the
    // physical column will hold, asserted on the diff entry, never a bind index.
    expect(diff.vintageByCode.get("C-VINT-1")).toBe("2024");
    expect(diff.vintageByCode.get("C-VINT-2")).toBe("2024");
    expect(outcome.result.unchanged).toBe(0);
  });

  it("A11(3): a flagged file row is written unreviewed and counted as ignored", async () => {
    mockApply.mockReset();
    mockApply.mockResolvedValue({
      kind: "applied",
      result: { inserted: 1, superseded: 0, withdrawn: 0, complete: true },
    });
    const { db } = createStateDb([]);
    // Distinct system_code per case: the fixtures must not collide.
    const csv = nativeCsvWithStatus([
      makeNativeValues({ system_code: "C-STATUS-1", review_status: "flagged" }),
    ]);
    const outcome = await importDcSystems(db, "user-9", csv, { preview: false });
    expect(outcome.kind).toBe("applied");
    if (outcome.kind !== "applied") throw new Error("unreachable");
    expect(outcome.result.ignoredReviewStatus).toBe(1);
  });

  it("A11(4): a refused file reports 0 ignored, applied: false, and reads no state", async () => {
    mockApply.mockReset();
    const { db, batches } = createStateDb([]);
    const csv = nativeCsvWithStatus([
      makeNativeValues({ system_code: "C-STATUS-2", review_status: "verified" }),
      makeNativeValues({ system_code: "C-STATUS-3", currency_type: "EUR" }),
    ]);
    const outcome = await importDcSystems(db, "user-10", csv, { preview: false });
    expect(outcome.kind).toBe("invalid");
    if (outcome.kind !== "invalid") throw new Error("unreachable");
    expect(outcome.result.ignoredReviewStatus).toBe(0);
    expect(outcome.result.applied).toBe(false);
    expect(batches).toHaveLength(0);
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("case 4: the export of three rows (one negative latitude) parses back and diffs to all unchanged", () => {
    const rows: DcSystemRow[] = [
      makeDcSystemRow({ id: 1, system_code: "RT-1", charger_input_supply: 3, data_vintage: "2026" }),
      makeDcSystemRow({
        id: 2, system_code: "RT-2", charger_input_supply: 3, data_vintage: "2026",
        origin_lat_lng: "-1.342051, 103.942513",
      }),
      makeDcSystemRow({ id: 3, system_code: "RT-3", charger_input_supply: 3, data_vintage: "2026", total_price: 999 }),
    ];
    const parsed = parseDcSystemCsv(custodianRowsToCsv(rows), {});
    expect(parsed.errors).toEqual([]);
    expect(parsed.valid).toHaveLength(3);
    expect(parsed.valid[1].origin_lat_lng).toBe("-1.342051, 103.942513");

    const state = {
      live: rows,
      maxVersionByCode: new Map(rows.map((row) => [row.system_code as string, row.version])),
      hasPublication: true,
    };
    const diff = diffCustodianRows(parsed.valid, state);
    expect(diff.unchanged.sort()).toEqual(["RT-1", "RT-2", "RT-3"]);
    expect(diff.new).toEqual([]);
    expect(diff.changed).toEqual([]);
    expect(diff.withdrawn).toEqual([]);
  });
});
