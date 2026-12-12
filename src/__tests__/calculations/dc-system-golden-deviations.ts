/**
 * EBATT-462 Sprint 2 (spec §4.5) — the enumerated, cited divergences between the
 * 430-row historical port (docs/dc-systems/golden_calculations.csv) and the engine
 * after the temperature table is corrected.
 *
 * WHY A REGISTRY AND NOT A RE-PIN. The golden CSV is byte-immutable evidence of what
 * was ported from the ethos battery_calculator (spec §10); the divergences go here, in
 * a file that forces every one of them to name its authority. Silently re-pinning the
 * CSV — or silently skipping columns in the replay — converts a detected regression
 * into an accepted one, which is precisely what dc-system-characterization.test.ts:9-12
 * exists to prevent.
 *
 * It has no `.test.` suffix, so vitest's default include does not collect it as a suite
 * (vitest.config.ts sets no `include`); precedent: ieee485-section-walk-fixtures.ts and
 * Sprint 1's dc-system-table1-derivation.ts. It imports nothing from src/lib, so it
 * needs no `vi.mock("server-only")` of its own.
 */

/** One deliberate divergence from the 430-row historical port. */
export interface GoldenTemperatureDeviation {
  /** The `input_battery_temperature_degrees_celsius` value this row keys on. */
  readonly degreesC: number;
  /**
   * What golden_calculations.csv stores (the inherited Django output), NOMINALLY.
   * DOCUMENTATION ONLY — never compare this to the CSV with toBe/===: the extract
   * carries Django float noise (-5 stores 1.37000000000000011). Any assertion tying
   * it to a stored cell must go through sig4()/toPrecision(4).
   */
  readonly storedFactor: number;
  /** What the engine returns after EBATT-462. */
  readonly correctedFactor: number;
  /** The authority. Never a bare "fixed" — characterization.test.ts:9-12. */
  readonly ruling: string;
  /** Source line for `correctedFactor`, in docs/references/IEEE485-SOURCES.md. */
  readonly sourceLine: string;
  /** Rows at this temperature in the tracked CSV, counted 2026-09-02. */
  readonly fixtureCount: number;
  /** Stored columns expected to move. All other columns must still match. */
  readonly deviatingColumns: readonly string[];
}

/**
 * The three columns that move whenever the temperature factor moves: the factor itself,
 * the capacity it multiplies (engine.ts:56-59), and the charger rating derived from that
 * capacity (engine.ts:61-62). The other five stored columns — battery_aging_factor (a
 * constant), capacity_rating_factor (duration only), total_load (loads only),
 * design_energy_demand (loads + growth + margin) and continuous_load_current
 * (powerWatts / V) — contain no temperature term and must STILL match on every row.
 */
export const TEMPERATURE_DEVIATING_COLUMNS = [
  "battery_temperature_correction_factor",
  "optimum_battery_capacity",
  "optimum_charger_continuous_rating",
] as const;

const CLAMP_RULING =
  "ADR-018 ruling (k) extended to the DCSC by the owner's Option B ruling 2026-09-02: " +
  "below Table 1's 4.4 °C floor IEEE 485-2020 §6.3.2 licenses no extrapolation and defers " +
  "to the battery manufacturer, so the factor is clamped to the floor value and is NOT an " +
  "IEEE 485 conformant number. The disclosure that says so lands in Sprint 3.";

const TABLE1_RULING =
  "ADR-017 :132-136 (the DCSC temperature table ruled wrong against IEEE 485-2020 Table 1) " +
  "+ the owner's Option B ruling 2026-09-02, which widened the correction from the single " +
  "20 °C row to all six rows at or below 20 °C — the narrower scope is provably non-monotone " +
  "(spec §2.5).";

/**
 * EBATT-489's authority. Kept SEPARATE from TABLE1_RULING deliberately: that constant
 * records the ≤20 °C ALIGNMENT to Table 1, which is the OPPOSITE ruling from this one.
 * Reusing it for the two warm rows would licence them under a claim that contradicts them.
 */
const HOLD_ABOVE_25_RULING =
  "Owner ruling 2026-09-12 (EBATT-489): the DCSC HOLDS the temperature factor at 1.0 " +
  "above 25 °C, on IEEE 485-2020 §6.3.2 (IEEE485-SOURCES.md:141-145). This is NOT an " +
  "alignment to Table 1 — Table 1's warm-side values (0.956 / 0.930) are a LARGER credit " +
  "than the ones this replaces, so aligning would move the DCSC further from the ruling. " +
  "After this spec the warm side still diverges from Table 1, conservatively instead of " +
  "permissively.";

/**
 * Eight rows, 167 of 430 fixtures (38.8 %). SEVEN RISE; -5 °C FALLS 5.11 % on 100 fixtures
 * (23.3 % of the corpus) — the one row in this registry that REDUCES conservatism, at the
 * coldest supported operating point. It is stated here rather than buried because the
 * severity argument for this whole programme is undersizing. Its safety control is the
 * sub-floor disclosure, which shipped in EBATT-462 Sprint 3.
 *
 * The last two rows (30 °C, 35 °C) are EBATT-489's: 37 further fixtures whose warm-side
 * credit is withdrawn, which is also a RISE — removing a credit raises the requirement.
 *
 * `fixtureCount` was recounted against the tracked CSV on 2026-09-02, again by the
 * EBATT-462 builder, and again by the EBATT-489 builder before the two warm rows were
 * added (430 rows total; 100/2/6/5/4/13 + 8/29 moving = 167).
 */
export const GOLDEN_TEMPERATURE_DEVIATIONS: readonly GoldenTemperatureDeviation[] = [
  {
    degreesC: -5,
    storedFactor: 1.37,
    correctedFactor: 1.3,
    ruling: CLAMP_RULING,
    sourceLine: "IEEE485-SOURCES.md:85 — 4.4 °C | 40 °F | 1.300, Table 1's floor row",
    fixtureCount: 100,
    deviatingColumns: TEMPERATURE_DEVIATING_COLUMNS,
  },
  {
    degreesC: 0,
    storedFactor: 1.28,
    correctedFactor: 1.3,
    ruling: CLAMP_RULING,
    sourceLine: "IEEE485-SOURCES.md:85 — 4.4 °C | 40 °F | 1.300, Table 1's floor row",
    fixtureCount: 2,
    deviatingColumns: TEMPERATURE_DEVIATING_COLUMNS,
  },
  {
    degreesC: 5,
    storedFactor: 1.19,
    correctedFactor: 1.29,
    ruling: TABLE1_RULING,
    sourceLine:
      "IEEE485-SOURCES.md:85/:86 — interpolated on the °C axis between 4.4 → 1.300 and " +
      "7.2 → 1.250: 1.2892857142857144, rounded to 2 dp per :64-65",
    fixtureCount: 6,
    deviatingColumns: TEMPERATURE_DEVIATING_COLUMNS,
  },
  {
    degreesC: 10,
    storedFactor: 1.12,
    correctedFactor: 1.19,
    ruling: TABLE1_RULING,
    sourceLine: "IEEE485-SOURCES.md:87 — 10.0 °C | 50 °F | 1.190, a printed row",
    fixtureCount: 5,
    deviatingColumns: TEMPERATURE_DEVIATING_COLUMNS,
  },
  {
    degreesC: 15,
    storedFactor: 1.03,
    correctedFactor: 1.12,
    ruling: TABLE1_RULING,
    sourceLine:
      "IEEE485-SOURCES.md:88/:89 — interpolated on the °C axis between 12.8 → 1.150 and " +
      "15.6 → 1.110: 1.1185714285714285, rounded to 2 dp per :64-65",
    fixtureCount: 4,
    deviatingColumns: TEMPERATURE_DEVIATING_COLUMNS,
  },
  {
    degreesC: 20,
    storedFactor: 1.0,
    correctedFactor: 1.056,
    ruling:
      TABLE1_RULING +
      " Ships at printed precision 1.056, NOT rounded to 1.06 (spec §5.0-E / D7(a)): " +
      ":64-65 scopes the two-decimal rounding to interpolated values, and 20.0 °C is printed.",
    sourceLine: "IEEE485-SOURCES.md:93 — 20.0 °C | 68 °F | 1.056, the row ADR-017 named",
    fixtureCount: 13,
    deviatingColumns: TEMPERATURE_DEVIATING_COLUMNS,
  },
  {
    degreesC: 30,
    storedFactor: 0.97,
    correctedFactor: 1.0,
    ruling: HOLD_ABOVE_25_RULING,
    sourceLine:
      "IEEE485-SOURCES.md:141-145 — IEEE 485-2020 §6.3.2: above rated temperature it is " +
      '"a conservative practice to select a cell size to match the required capacity at ' +
      'the standard temperature". NOT a Table 1 row: Table 1 gives 0.956 at 30 °C (:92), ' +
      "a LARGER credit than the 0.97 this replaces.",
    fixtureCount: 8,
    deviatingColumns: TEMPERATURE_DEVIATING_COLUMNS,
  },
  {
    degreesC: 35,
    storedFactor: 0.95,
    correctedFactor: 1.0,
    ruling: HOLD_ABOVE_25_RULING,
    sourceLine:
      "IEEE485-SOURCES.md:141-145 — §6.3.2, as at 30 °C. NOT a Table 1 row: Table 1 gives " +
      "0.930 at 35 °C (:97).",
    fixtureCount: 29,
    deviatingColumns: TEMPERATURE_DEVIATING_COLUMNS,
  },
];

/**
 * Counted against the tracked CSV on 2026-09-02 by csv.DictReader, and re-counted by the
 * builder before every commit that moves it. A change here that is NOT accompanied by a
 * registry change means the CSV moved — which spec §10 forbids.
 * These two constants are what make the T3 divergence branch non-vacuous: without the
 * first, a branch bug that marks EVERY row deviating would pass silently.
 *
 * EBATT-489 raised the first from 130 to 167: the two warm rows add 8 fixtures at 30 °C
 * and 29 at 35 °C. Re-derived on the live CSV before the change, reproducing the published
 * 430 / 130 / 62 / 168 / 24 control first.
 */
export const EXPECTED_DEVIATING_ROW_COUNT = 167;
export const EXPECTED_TOTAL_ROW_COUNT = 430;
