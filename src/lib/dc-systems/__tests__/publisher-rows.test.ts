/**
 * Publisher row contract tests (EBATT-671 Sprint 2, plan R1-R13): CSV range
 * parsing, the single-row form parser, the A5 formula guard and the shared
 * market_countries storage rule. Pure module — no mocks, no D1.
 */
import { describe, expect, it } from "vitest";
import {
  marketCountriesToDb,
  parsePublisherDcSystemCsv,
  parsePublisherDcSystemRow,
  PUBLISHER_ROW_FIELDS,
  PUBLISHER_UPLOAD_MAX_ROWS,
} from "../publisher-rows";

const FORMULA_MESSAGE =
  "must not start with =, +, -, @, tab or CR: a spreadsheet would read it as a formula";

const NUMERIC_FIELDS = new Set([
  "battery_voltage",
  "charger_amps",
  "battery_capacity_amp_hours",
  "charger_enclosure_height_mm",
  "charger_enclosure_width_mm",
  "charger_enclosure_depth_mm",
  "battery_enclosure_height_mm",
  "battery_enclosure_width_mm",
  "battery_enclosure_depth_mm",
  "charger_input_supply",
  "charger_input_mcb_poles_count",
  "charger_input_mcb_poles_rating",
  "total_price",
]);

// 19 base fields + system_code, as CSV strings.
const VALID_ROW: Record<string, string> = {
  system_code: "PB-1",
  battery_voltage: "48",
  charger_amps: "100",
  battery_capacity_amp_hours: "200",
  charger_enclosure_height_mm: "2100",
  charger_enclosure_width_mm: "800",
  charger_enclosure_depth_mm: "800",
  charger_enclosure_description: "Floor-standing",
  battery_enclosure_height_mm: "2100",
  battery_enclosure_width_mm: "1200",
  battery_enclosure_depth_mm: "800",
  battery_enclosure_description: "Battery cabinet",
  charger_input_supply: "3",
  charger_input_mcb_poles_count: "3",
  charger_input_mcb_poles_rating: "32",
  vendor_description: "Kereru Power",
  country_of_origin: "New Zealand",
  origin_lat_lng: "1.342051, 103.942513",
  total_price: "1000",
  currency_type: "AUD",
};
const HEADERS = Object.keys(VALID_ROW);

const cell = (v: string): string => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const csvOf = (headers: readonly string[], rows: readonly Record<string, string>[]): string =>
  [headers.join(","), ...rows.map((r) => headers.map((h) => cell(r[h] ?? "")).join(","))].join("\n");
const csv = (...rows: Record<string, string>[]): string => csvOf(HEADERS, rows);

const jsonRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> => {
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(VALID_ROW)) row[k] = NUMERIC_FIELDS.has(k) ? Number(v) : v;
  return { ...row, ...overrides };
};

describe("parsePublisherDcSystemCsv (EBATT-671 Sprint 2)", () => {
  it("R1 parses a 3-row native CSV to 3 rows with no errors", () => {
    const result = parsePublisherDcSystemCsv(
      csv(
        { ...VALID_ROW, system_code: "PB-A" },
        { ...VALID_ROW, system_code: "PB-B" },
        { ...VALID_ROW, system_code: "PB-C" },
      ),
    );
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(3);
    expect(result.totalRows).toBe(3);
    expect(result.rows.map((r) => r.system_code)).toEqual(["PB-A", "PB-B", "PB-C"]);
    expect(result.rows[0].currency_type).toBe("AUD");
  });

  it("R2 refuses a header without system_code as a single file-level error", () => {
    const result = parsePublisherDcSystemCsv(
      csvOf(
        HEADERS.filter((h) => h !== "system_code"),
        [VALID_ROW],
      ),
    );
    expect(result.rows).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ row: 0, field: "file" });
    expect(result.errors[0].message).toContain("system_code");
  });

  it("R3 refuses data_vintage and review_status columns, including upper-case REVIEW_STATUS", () => {
    const vintage = parsePublisherDcSystemCsv(
      csvOf([...HEADERS, "data_vintage"], [{ ...VALID_ROW, data_vintage: "2024" }]),
    );
    expect(vintage.rows).toEqual([]);
    expect(vintage.errors[0]).toMatchObject({ row: 0, field: "file" });
    expect(vintage.errors[0].message).toContain("data_vintage");

    const review = parsePublisherDcSystemCsv(
      csvOf([...HEADERS, "REVIEW_STATUS"], [{ ...VALID_ROW, REVIEW_STATUS: "unreviewed" }]),
    );
    expect(review.rows).toEqual([]);
    expect(review.errors[0]).toMatchObject({ row: 0, field: "file" });
    expect(review.errors[0].message).toContain("review_status");
  });

  it("R4 refuses a duplicate header, and a duplicate system_code on the later row", () => {
    const duplicateHeader = parsePublisherDcSystemCsv(
      csvOf([...HEADERS, "system_code"], [{ ...VALID_ROW, system_code: "PB-1" }]),
    );
    expect(duplicateHeader.rows).toEqual([]);
    expect(duplicateHeader.errors[0]).toMatchObject({ row: 0, field: "file" });
    expect(duplicateHeader.errors[0].message).toContain("duplicate header");

    const duplicateCode = parsePublisherDcSystemCsv(
      csv(
        { ...VALID_ROW, system_code: "PB-A" },
        { ...VALID_ROW, system_code: "PB-B" },
        { ...VALID_ROW, system_code: "PB-A" },
      ),
    );
    expect(duplicateCode.rows.map((r) => r.system_code)).toEqual(["PB-A", "PB-B"]);
    expect(duplicateCode.errors).toHaveLength(1);
    expect(duplicateCode.errors[0]).toMatchObject({ row: 3, field: "system_code" });
    expect(duplicateCode.errors[0].message).toContain("first on row 1");
  });

  it("R5 refuses 501 data rows and accepts 500", () => {
    const many = (n: number): Record<string, string>[] =>
      Array.from({ length: n }, (_, i) => ({ ...VALID_ROW, system_code: `PB-${i + 1}` }));
    const over = parsePublisherDcSystemCsv(csv(...many(PUBLISHER_UPLOAD_MAX_ROWS + 1)));
    expect(over.rows).toEqual([]);
    expect(over.errors[0]).toMatchObject({ row: 0, field: "file" });
    expect(over.errors[0].message).toContain("PUBLISHER_UPLOAD_MAX_ROWS");
    expect(over.totalRows).toBe(PUBLISHER_UPLOAD_MAX_ROWS + 1);

    const atCap = parsePublisherDcSystemCsv(csv(...many(PUBLISHER_UPLOAD_MAX_ROWS)));
    expect(atCap.errors).toEqual([]);
    expect(atCap.rows).toHaveLength(PUBLISHER_UPLOAD_MAX_ROWS);
  });

  it("R6 reports an empty charger_amps cell instead of coercing it to 0", () => {
    const result = parsePublisherDcSystemCsv(csv({ ...VALID_ROW, charger_amps: "" }));
    expect(result.rows).toEqual([]);
    expect(result.errors.map((e) => e.field)).toContain("charger_amps");
    expect(result.rows.some((r) => r.charger_amps === 0)).toBe(false);
  });

  it("R7 normalises market_countries and refuses a non-alpha-2 code", () => {
    const normalised = parsePublisherDcSystemCsv(
      csvOf([...HEADERS, "market_countries"], [{ ...VALID_ROW, market_countries: "nz; AU;NZ" }]),
    );
    expect(normalised.errors).toEqual([]);
    expect(normalised.rows[0].market_countries).toEqual(["AU", "NZ"]);

    const bad = parsePublisherDcSystemCsv(
      csvOf([...HEADERS, "market_countries"], [{ ...VALID_ROW, market_countries: "NZL" }]),
    );
    expect(bad.rows).toEqual([]);
    expect(bad.errors.map((e) => e.field)).toContain("market_countries");
  });

  it("R8 refuses non-object form rows and accepts an object with numbers", () => {
    for (const bad of [null, [], "x"]) {
      const result = parsePublisherDcSystemRow(bad);
      expect(result.rows).toEqual([]);
      expect(result.errors[0]).toMatchObject({ row: 0, field: "file" });
    }
    const valid = parsePublisherDcSystemRow(jsonRow());
    expect(valid.errors).toEqual([]);
    expect(valid.rows).toHaveLength(1);
    expect(valid.rows[0].battery_voltage).toBe(48);
  });

  it("R9 refuses formula-leading free text and allows a negative latitude", () => {
    const cases: [string, string][] = [
      ["vendor_description", "=HYPERLINK(1)"],
      ["charger_enclosure_description", "@x"],
      ["country_of_origin", "-NZ"],
      ["battery_model", "+1"],
    ];
    for (const [field, value] of cases) {
      const headers = HEADERS.includes(field) ? HEADERS : [...HEADERS, field];
      const result = parsePublisherDcSystemCsv(csvOf(headers, [{ ...VALID_ROW, [field]: value }]));
      expect(result.rows).toEqual([]);
      expect(result.errors.some((e) => e.field === field && e.message === FORMULA_MESSAGE)).toBe(true);
    }

    const jsonTab = parsePublisherDcSystemRow(jsonRow({ vendor_description: "\tX" }));
    expect(jsonTab.rows).toEqual([]);
    expect(jsonTab.errors.some((e) => e.field === "vendor_description" && e.message === FORMULA_MESSAGE)).toBe(true);

    const negativeLat = parsePublisherDcSystemRow(jsonRow({ origin_lat_lng: "-36.85, 174.76" }));
    expect(negativeLat.errors).toEqual([]);
    expect(negativeLat.rows).toHaveLength(1);
  });

  it("R10 refuses forbidden form keys and non-string/number values; null means absent", () => {
    const vintage = parsePublisherDcSystemRow(jsonRow({ data_vintage: "2024" }));
    expect(vintage.rows).toEqual([]);
    expect(vintage.errors[0]).toMatchObject({ row: 0, field: "file" });
    expect(vintage.errors[0].message).toContain("data_vintage");

    const boolean = parsePublisherDcSystemRow(jsonRow({ charger_amps: true }));
    expect(boolean.rows).toEqual([]);
    expect(boolean.errors).toContainEqual({
      row: 1,
      field: "charger_amps",
      message: "must be a string or a number",
    });

    const nullWeight = parsePublisherDcSystemRow(jsonRow({ weight_kg: null }));
    expect(nullWeight.errors).toEqual([]);
    expect(nullWeight.rows).toHaveLength(1);
    expect(nullWeight.rows[0].weight_kg).toBeUndefined();
  });

  it("R11 refuses an 18-column ethos-style header (no battery_voltage)", () => {
    const headers = Array.from({ length: 18 }, (_, i) => `col${i + 1}`);
    const result = parsePublisherDcSystemCsv(csvOf(headers, [{}]));
    expect(result.rows).toEqual([]);
    expect(result.errors[0]).toMatchObject({ row: 0, field: "file" });
    expect(result.errors[0].message).toContain("missing required column");
  });
});

describe("marketCountriesToDb (EBATT-671 Sprint 2)", () => {
  it("R12 maps absent and empty lists to NULL and stores sorted JSON text", () => {
    expect(marketCountriesToDb(undefined)).toBeNull();
    expect(marketCountriesToDb([])).toBeNull();
    expect(marketCountriesToDb(["AU", "NZ"])).toBe('["AU","NZ"]');
  });
});

describe("PUBLISHER_ROW_FIELDS (EBATT-671 Sprint 2)", () => {
  it("R13 is schema order without the upload-level columns", () => {
    expect(PUBLISHER_ROW_FIELDS).not.toContain("review_status");
    expect(PUBLISHER_ROW_FIELDS).not.toContain("data_vintage");
    expect(PUBLISHER_ROW_FIELDS).toContain("system_code");
    expect(PUBLISHER_ROW_FIELDS).toContain("market_countries");
  });
});
