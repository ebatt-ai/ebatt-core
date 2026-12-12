/**
 * IEEE 485-2020 §6.3.2 Table 1 — cell size correction factors for temperature,
 * for vented and VRLA cells of nominal 1.215 s.g. rated at 25 °C.
 *
 * TRANSCRIBED, NEVER COMPUTED. The table was authored in Fahrenheit — the °F
 * column holds the round numbers (40, 45, 50 …) and the °C column is rounded
 * from it. Three °C values do not round-trip from their °F row: 74 -> 23.4
 * (exact 23.3333), 76 -> 24.5 (exact 24.4444), 89 -> 31.6 (exact 31.6667).
 * Two round up where they should round down and one rounds down where it should
 * round up, so no rounding rule reproduces the column: generating it would key
 * three rows differently from the standard.
 *
 * The table ENDS at 4.4 °C and 48.9 °C. §6.3.2 licenses interpolation only
 * within that range and defers outside it to the manufacturer, so no
 * extrapolated value may be produced and nothing outside 4.4–48.9 °C may be
 * labelled IEEE 485.
 *
 * Source of record: docs/references/IEEE485-SOURCES.md:83-103.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

export interface TemperatureCorrectionRow {
  /** Degrees Celsius, exactly as the standard prints it. */
  readonly celsius: number;
  /** Degrees Fahrenheit — the axis the table was authored on. */
  readonly fahrenheit: number;
  /** Cell size correction factor, three decimals as printed. */
  readonly factor: number;
}

/**
 * All 37 rows, ascending by temperature.
 *
 * 37 rows, not 35: the standard prints the table in two columns carrying 19 and
 * 18 rows respectively (IEEE485-SOURCES.md:128-130). Do not sort, dedupe or
 * "tidy" — the rows are already ascending and each °C value is transcribed.
 */
export const TEMPERATURE_CORRECTION_TABLE: readonly TemperatureCorrectionRow[] =
  [
    { celsius: 4.4, fahrenheit: 40, factor: 1.3 },
    { celsius: 7.2, fahrenheit: 45, factor: 1.25 },
    { celsius: 10.0, fahrenheit: 50, factor: 1.19 },
    { celsius: 12.8, fahrenheit: 55, factor: 1.15 },
    { celsius: 15.6, fahrenheit: 60, factor: 1.11 },
    { celsius: 18.3, fahrenheit: 65, factor: 1.08 },
    { celsius: 18.9, fahrenheit: 66, factor: 1.072 },
    { celsius: 19.4, fahrenheit: 67, factor: 1.064 },
    { celsius: 20.0, fahrenheit: 68, factor: 1.056 },
    { celsius: 20.6, fahrenheit: 69, factor: 1.048 },
    { celsius: 21.1, fahrenheit: 70, factor: 1.04 },
    { celsius: 21.7, fahrenheit: 71, factor: 1.034 },
    { celsius: 22.2, fahrenheit: 72, factor: 1.029 },
    { celsius: 22.8, fahrenheit: 73, factor: 1.023 },
    // °F 74: exact °C is 23.3333; the standard prints 23.4. Transcribed.
    { celsius: 23.4, fahrenheit: 74, factor: 1.017 },
    { celsius: 23.9, fahrenheit: 75, factor: 1.011 },
    // °F 76: exact °C is 24.4444; the standard prints 24.5. Transcribed.
    { celsius: 24.5, fahrenheit: 76, factor: 1.006 },
    { celsius: 25.0, fahrenheit: 77, factor: 1.0 },
    { celsius: 25.6, fahrenheit: 78, factor: 0.994 },
    { celsius: 26.1, fahrenheit: 79, factor: 0.987 },
    { celsius: 26.7, fahrenheit: 80, factor: 0.98 },
    { celsius: 27.2, fahrenheit: 81, factor: 0.976 },
    { celsius: 27.8, fahrenheit: 82, factor: 0.972 },
    { celsius: 28.3, fahrenheit: 83, factor: 0.968 },
    { celsius: 28.9, fahrenheit: 84, factor: 0.964 },
    { celsius: 29.4, fahrenheit: 85, factor: 0.96 },
    { celsius: 30.0, fahrenheit: 86, factor: 0.956 },
    { celsius: 30.6, fahrenheit: 87, factor: 0.952 },
    { celsius: 31.1, fahrenheit: 88, factor: 0.948 },
    // °F 89: exact °C is 31.6667; the standard prints 31.6. Transcribed.
    { celsius: 31.6, fahrenheit: 89, factor: 0.944 },
    { celsius: 32.2, fahrenheit: 90, factor: 0.94 },
    { celsius: 35.0, fahrenheit: 95, factor: 0.93 },
    { celsius: 37.8, fahrenheit: 100, factor: 0.91 },
    { celsius: 40.6, fahrenheit: 105, factor: 0.89 },
    { celsius: 43.3, fahrenheit: 110, factor: 0.88 },
    { celsius: 46.1, fahrenheit: 115, factor: 0.87 },
    { celsius: 48.9, fahrenheit: 120, factor: 0.86 },
  ];

/**
 * 4.4 — the coldest tabulated row. Below this the standard has no value.
 *
 * This and the three constants below are deliberately plain literals rather
 * than reads off TEMPERATURE_CORRECTION_TABLE: deriving them would make the
 * bounds test vacuous, since it asserts each constant equals its row's field.
 */
export const TABLE_MIN_CELSIUS: number = 4.4;

/** 48.9 — the warmest tabulated row. */
export const TABLE_MAX_CELSIUS: number = 48.9;

/** 1.300 — the factor at TABLE_MIN_CELSIUS, and the clamp value per ADR-018 (k). */
export const TABLE_MIN_FACTOR: number = 1.3;

/** 25 — the reference temperature; the row where the factor is exactly 1.000. */
export const REFERENCE_CELSIUS: number = 25;
