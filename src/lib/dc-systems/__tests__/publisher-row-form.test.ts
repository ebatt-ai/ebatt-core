/**
 * EBATT-680 Sprint 5: publisher-row-form mapping (spec §4.4).
 *
 * The shared factory's defaults fail the publisher schema (`charger_input_supply`
 * 230 > max 3, `data_vintage` "2026-01-01" not a year/range), so every fixture
 * here overrides both. Proves the row → form / form → row round trip the edit
 * form and RA-680h rely on, the label/order map, and that an unmodified
 * prefill diffs as `unchanged`.
 */
import { describe, expect, it } from "vitest";

import { makeDcSystemRow } from "@/__tests__/fixtures/publisher-dc-system-row";
import { diffPublisherRows } from "../publisher-diff";
import {
  marketCountriesToDb,
  parsePublisherDcSystemRow,
  PUBLISHER_ROW_FIELDS,
  type PublisherDcSystemRow,
} from "../publisher-rows";
import {
  formValuesToRow,
  PUBLISHER_ROW_FORM_ORDER,
  PUBLISHER_ROW_LABELS,
  rowToFormValues,
} from "../publisher-row-form";

const ROW = makeDcSystemRow({
  charger_input_supply: 3,
  data_vintage: "2025-2026",
  market_countries: '["AU","NZ"]',
  weight_kg: 120.5,
  battery_model: "PB-BAT-1",
});

const asRecord = (value: unknown): Record<string, unknown> =>
  value as Record<string, unknown>;

describe("publisher-row-form (EBATT-680 Sprint 5)", () => {
  it("T5.1 rowToFormValues stringifies numbers and optional nulls, and formats market_countries", () => {
    const values = rowToFormValues(ROW);
    expect(values.battery_voltage).toBe("48");
    expect(values.total_price).toBe("1234");
    expect(values.weight_kg).toBe("120.5");
    expect(values.heat_output_w).toBe("");
    expect(values.market_countries).toBe("AU; NZ");

    expect(rowToFormValues(makeDcSystemRow({ market_countries: "not json" })).market_countries).toBe("");
    expect(rowToFormValues(makeDcSystemRow({ market_countries: '{"a":1}' })).market_countries).toBe("");
    expect(rowToFormValues(makeDcSystemRow({ market_countries: null })).market_countries).toBe("");
  });

  it("T5.2 formValuesToRow emits exactly PUBLISHER_ROW_FIELDS in order, no vintage or review status", () => {
    const body = formValuesToRow(rowToFormValues(ROW));
    expect(Object.keys(body)).toEqual([...PUBLISHER_ROW_FIELDS]);
    expect(Object.keys(body)).not.toContain("data_vintage");
    expect(Object.keys(body)).not.toContain("review_status");
    for (const value of Object.values(body)) expect(typeof value).toBe("string");
  });

  it("T5.3 the unmodified round trip parses with no errors and every field equals the row", () => {
    const parsed = parsePublisherDcSystemRow(formValuesToRow(rowToFormValues(ROW)));

    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
    const parsedRow = parsed.rows[0];
    const pick = (source: unknown): Record<string, unknown> =>
      Object.fromEntries(
        PUBLISHER_ROW_FIELDS.filter((field) => field !== "market_countries").map((field) => [
          field,
          asRecord(source)[field] ?? null,
        ]),
      );
    expect(pick(parsedRow)).toEqual(pick(ROW));
    expect(parsedRow.market_countries).toEqual(["AU", "NZ"]);
    expect(marketCountriesToDb(parsedRow.market_countries)).toBe(ROW.market_countries);
  });

  it("T5.3b the unmodified prefill diffs as unchanged with nothing withdrawn", () => {
    const parsed = parsePublisherDcSystemRow(formValuesToRow(rowToFormValues(ROW)));
    const diff = diffPublisherRows(
      parsed.rows,
      {
        live: [ROW],
        maxVersionByCode: new Map([["RA680-A", 1]]),
        hasPublication: true,
      },
      { scope: "rows", dataVintage: ROW.data_vintage },
    );

    expect(diff.unchanged).toEqual(["RA680-A"]);
    expect(diff.changed).toEqual([]);
    expect(diff.withdrawn).toEqual([]);
  });

  it("T5.8 every field has a label and the form order is the schema order with system_code first", () => {
    // EBATT-725 Sprint 3: the OD-39 basis labels name the quantity they measure,
    // which necessarily reads "Capacity rating …"; the calculator-vocabulary
    // guard still applies to them, and the phrase guard to every other field.
    const BASIS_LABEL_FIELDS = new Set<string>([
      "capacity_rate_hours",
      "end_cell_voltage",
      "capacity_ref_temp_c",
    ]);
    for (const field of PUBLISHER_ROW_FIELDS) {
      const label = PUBLISHER_ROW_LABELS[field];
      expect(typeof label).toBe("string");
      expect(label.trim().length).toBeGreaterThan(0);
      expect(label).not.toMatch(/IEEE|\b485\b/i);
      if (!BASIS_LABEL_FIELDS.has(field)) expect(label).not.toMatch(/capacity\s+rating/i);
    }
    expect(PUBLISHER_ROW_LABELS.capacity_rate_hours).toBe("Capacity rating rate (h)");
    expect(PUBLISHER_ROW_LABELS.end_cell_voltage).toBe("Capacity end voltage (V per cell)");
    expect(PUBLISHER_ROW_LABELS.capacity_ref_temp_c).toBe("Capacity reference temperature (°C)");

    expect(PUBLISHER_ROW_FORM_ORDER).toHaveLength(PUBLISHER_ROW_FIELDS.length);
    expect([...PUBLISHER_ROW_FORM_ORDER].sort()).toEqual([...PUBLISHER_ROW_FIELDS].sort());
    expect(PUBLISHER_ROW_FORM_ORDER[0]).toBe("system_code");
  });

  it("T5.8 types the label map against every schema field", () => {
    const labels: Record<keyof PublisherDcSystemRow, string> = PUBLISHER_ROW_LABELS;
    expect(Object.keys(labels).sort()).toEqual([...PUBLISHER_ROW_FIELDS].sort());
  });
});
