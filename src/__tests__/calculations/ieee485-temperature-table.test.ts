import { describe, it, expect, vi } from "vitest";

// `server/tables/temperature-correction-table.ts` carries `import "server-only"`,
// which throws outside a react-server condition. MUST precede the import below.
// Precedent: src/__tests__/calculations/ieee485-voltage-tables.test.ts:1-8.
vi.mock("server-only", () => ({}));

import {
  TEMPERATURE_CORRECTION_TABLE,
  TABLE_MIN_CELSIUS,
  TABLE_MAX_CELSIUS,
  TABLE_MIN_FACTOR,
  REFERENCE_CELSIUS,
} from "@/lib/calculations/server/tables/temperature-correction-table";

/**
 * EBATT-461 Sprint 1 — transcription pins for IEEE 485-2020 §6.3.2 Table 1.
 *
 * Every expected value below is typed by hand from the tracked source of record
 * (docs/references/IEEE485-SOURCES.md:83-103). No expectation is read back from
 * the module under test.
 *
 * Non-vacuity: case 1 is a positive length pin on the literal 37, so cases 2, 4
 * and 6 — which iterate the array — cannot pass on an empty or missing table.
 */
describe("EBATT-461 IEEE 485 Table 1 — transcription pins", () => {
  // Case 1. The row count is a literal. IEEE485-SOURCES.md:128-130 records that
  // the reference note itself first said 35: the left column carries 19 rows and
  // the right 18. Do not "correct" this back to 35.
  it("has exactly 37 rows", () => {
    expect(TEMPERATURE_CORRECTION_TABLE).toHaveLength(37);
  });

  // Case 2.
  it("is strictly ascending on both temperature axes, with no duplicate celsius", () => {
    for (let i = 1; i < TEMPERATURE_CORRECTION_TABLE.length; i++) {
      const prev = TEMPERATURE_CORRECTION_TABLE[i - 1];
      const curr = TEMPERATURE_CORRECTION_TABLE[i];
      expect(curr.celsius).toBeGreaterThan(prev.celsius);
      expect(curr.fahrenheit).toBeGreaterThan(prev.fahrenheit);
    }
    const celsiusValues = TEMPERATURE_CORRECTION_TABLE.map((r) => r.celsius);
    expect(new Set(celsiusValues).size).toBe(37);
  });

  // Case 3. The six anchors ADR-017 (h.1) and the program plan name.
  it("carries the six named anchors with their exact factors", () => {
    const anchors: ReadonlyArray<readonly [number, number]> = [
      [4.4, 1.3],
      [7.2, 1.25],
      [10.0, 1.19],
      [20.0, 1.056],
      [25.0, 1.0],
      [48.9, 0.86],
    ];
    for (const [celsius, factor] of anchors) {
      const row = TEMPERATURE_CORRECTION_TABLE.find(
        (r) => r.celsius === celsius,
      );
      expect(row, `no row at ${celsius} °C`).toBeDefined();
      expect(row?.factor).toBe(factor);
    }
  });

  // Case 4. The trap rows. This is the assertion that fails if anyone
  // regenerates the °C column from °F. Both halves matter: the `toBe` pins the
  // transcribed value, the `not.toBe` proves it is not derivable.
  it("pins the three rows whose celsius does not round-trip from fahrenheit", () => {
    const nonRoundTripping: ReadonlyArray<readonly [number, number]> = [
      [74, 23.4], // exact 23.3333 -> would round to 23.3
      [76, 24.5], // exact 24.4444 -> would round to 24.4
      [89, 31.6], // exact 31.6667 -> would round to 31.7
    ];
    for (const [fahrenheit, printedCelsius] of nonRoundTripping) {
      const row = TEMPERATURE_CORRECTION_TABLE.find(
        (r) => r.fahrenheit === fahrenheit,
      );
      expect(row, `no row at ${fahrenheit} °F`).toBeDefined();
      expect(row?.celsius).toBe(printedCelsius);

      const derived = Math.round((((fahrenheit - 32) * 5) / 9) * 10) / 10;
      expect(row?.celsius).not.toBe(derived);
    }
  });

  // Case 5. The bound constants are plain literals in the module; here each is
  // pinned to a hand-typed value AND tied to the row it describes.
  it("exposes bound constants that match their rows", () => {
    expect(TABLE_MIN_CELSIUS).toBe(4.4);
    expect(TABLE_MAX_CELSIUS).toBe(48.9);
    expect(TABLE_MIN_FACTOR).toBe(1.3);
    expect(REFERENCE_CELSIUS).toBe(25);

    const first = TEMPERATURE_CORRECTION_TABLE[0];
    const last =
      TEMPERATURE_CORRECTION_TABLE[TEMPERATURE_CORRECTION_TABLE.length - 1];
    const reference = TEMPERATURE_CORRECTION_TABLE.find(
      (r) => r.celsius === 25.0,
    );

    expect(first.celsius).toBe(TABLE_MIN_CELSIUS);
    expect(last.celsius).toBe(TABLE_MAX_CELSIUS);
    expect(first.factor).toBe(TABLE_MIN_FACTOR);
    expect(reference?.celsius).toBe(REFERENCE_CELSIUS);
    expect(reference?.factor).toBe(1.0);
  });

  // Case 6.
  it("has a non-increasing factor across the whole table", () => {
    for (let i = 1; i < TEMPERATURE_CORRECTION_TABLE.length; i++) {
      expect(TEMPERATURE_CORRECTION_TABLE[i].factor).toBeLessThanOrEqual(
        TEMPERATURE_CORRECTION_TABLE[i - 1].factor,
      );
    }
  });
});
