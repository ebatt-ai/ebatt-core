/**
 * EBATT-413 guard: the paid IEEE 485 PDF must not print arithmetic the code
 * does not perform.
 *
 * Four statements in the report described calculations that exist nowhere:
 *
 *   1. §1.1 printed `Kt = 1 - 0.0043 × (25°C - T)`, a fabricated linear
 *      coefficient that agreed with the engine only at 25°C and had the
 *      OPPOSITE sign below it: the string claimed capacity shrinks while the
 *      engine grows required capacity by up to 82% at -20°C.
 *
 *      EBATT-461 Sprint 4a SUPERSEDED the fix, not the finding. EBATT-413
 *      replaced that string with a transcription of the closed form the engine
 *      evaluated at the time; EBATT-461 Sprint 3 retired the closed form
 *      itself, so `getTemperatureFactor` (`engine-ieee485.ts:245-251` — NOT
 *      `:30-36`, which is an import block and never held the function) now
 *      delegates to `evaluateTemperatureCorrection` and reads the transcribed
 *      IEEE 485-2020 Table 1. §1.1 therefore describes a table LOOKUP, and the
 *      retired closed form joins the needle list below rather than being
 *      asserted as the expected text.
 *   2. §1.1's note branched on `Kt >= 1`. The factor is never below 1, so the
 *      else branch was unreachable and the report printed "no capacity derating
 *      required" in precisely the cases where derating HAD been applied.
 *   3. §1.2 was titled "Peukert Number Temperature Adjustment" and claimed "The
 *      Peukert exponent is adjusted for temperature effects". No such
 *      adjustment exists; the value is the chemistry's published exponent.
 *   4. §1.3 printed `TRF = e^(-0.005 × |T - 25|)`. `tempRateFactor` is a
 *      hardcoded 1.0 with no computation behind it anywhere in the repo, so the
 *      whole subsection was deleted rather than relabelled.
 *
 * Why static source text rather than a render assertion: this was true when
 * written and is no longer. `@react-pdf` documents ARE renderable to
 * inspectable text under `src/__tests__/reports/pdf-render-harness.ts`
 * (`renderText`, added by EBATT-429), and `IEEE485PDFReport` is rendered
 * through it by `ieee485-report-pagination.test.ts:45-46`. The rendered-text
 * claim assertion now exists at
 * `src/__tests__/reports/ieee485-pdf-claim-content.test.ts` (EBATT-436).
 * THIS file remains static-source on purpose — it pins retired ARITHMETIC out
 * of the source, including from comments a render can never observe.
 *
 * Static-source only: `readFileSync` + regex, no compiler API — the same
 * convention as `src/__tests__/types/single-declaration-guard.test.ts` and the
 * guards in `src/__tests__/scripts/`.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// EBATT-461 Sprint 4a: the `TEMPERATURE_CONSTANTS` import and the
// `vi.mock("server-only")` that existed solely to let it resolve are both gone.
// They served the retired assertion that the PDF's printed coefficient matched
// the engine's; the PDF no longer prints a coefficient. This file has no other
// `@/lib` import, so the mock became dead code with them.

const ROOT = process.cwd();

/**
 * The two producers of these claims, as literal paths.
 *
 * DO NOT widen this to a glob. `LegacyIEEE485SizingCalculator.tsx` holds the
 * same retired strings at :1465, :1781 and :1794-1795 — an explicit non-touch
 * surface for this spec (Legacy is the P02/P06 parity reference).
 * `CosmicIEEE485SizingCalculator.tsx` no longer prints "Adjusted Peukert N":
 * EBATT-458 Sprint 2 retired it, and its absence is now positively asserted at
 * `ieee485-reference-only-parameters.test.ts:93-94`. A repo-wide scan fails on
 * day one and tells you nothing about the files this guard exists to protect.
 */
const PDF_REPORT = "src/components/tools/IEEE485PDFReport.tsx";
const PACKAGE_COMPILER = "src/lib/design-package/compiler.tsx";

function readOrFail(rel: string): string {
  const path = join(ROOT, rel);
  expect(existsSync(path), `${rel} is missing`).toBe(true);
  return readFileSync(path, "utf-8");
}

/** The retired claims, as they appeared in the shipped report. */
const RETIRED_CLAIMS: Array<{ needle: string; why: string }> = [
  { needle: "0.0043", why: "§1.1's fabricated linear coefficient" },
  { needle: "e^(-0.005", why: "§1.3's fabricated exponential TRF formula" },
  { needle: "Temperature Rate Factor", why: "§1.3's heading — the whole subsection is gone" },
  { needle: "Adjusted Peukert N", why: "§1.2 claimed a temperature adjustment that does not exist" },
  { needle: "adjusted for temperature effects", why: "§1.2's lead-in, same false claim" },
  { needle: "no capacity derating required", why: "§1.1's unreachable-branch note" },
  // EBATT-461 Sprint 4a. The closed form EBATT-413 transcribed here in good
  // faith: correct against the engine of the day, retired by Sprint 3 when
  // `getTemperatureFactor` became a Table 1 lookup. Printing it in a paid
  // report is now the same class of false claim as the four above, so it is
  // pinned OUT rather than pinned in. ADR-017 (h.1).
  {
    needle: "1 - 0.01",
    why: "§1.1's retired closed-form coefficient — the engine reads Table 1 (EBATT-461)",
  },
  {
    needle: "1 / (1 -",
    why: "§1.1's retired closed-form reciprocal — the engine reads Table 1 (EBATT-461)",
  },
];

const pdfReport = readOrFail(PDF_REPORT);
const compiler = readOrFail(PACKAGE_COMPILER);

describe("EBATT-413 — the IEEE 485 PDF prints no arithmetic the code does not perform", () => {
  it("reads both producers non-vacuously", () => {
    // A path typo would make every sweep below pass while proving nothing.
    expect(pdfReport.length, `${PDF_REPORT} read empty`).toBeGreaterThan(1000);
    expect(compiler.length, `${PACKAGE_COMPILER} read empty`).toBeGreaterThan(1000);
    expect(pdfReport, "sanity: §1 heading missing — did the file move?").toContain(
      "1. Temperature Correction Factors",
    );
  });

  it.each(RETIRED_CLAIMS)(
    "no longer contains $needle ($why)",
    ({ needle, why }) => {
      expect(
        pdfReport.includes(needle),
        `${PDF_REPORT} still contains "${needle}" — ${why}. ` +
          "This string describes a calculation the engine does not perform (EBATT-413).",
      ).toBe(false);
    },
  );

  it("describes the IEEE 485 Table 1 lookup the engine actually performs", () => {
    // EBATT-461 Sprint 4a. §1.1 is prose now, not arithmetic: there is no
    // coefficient left to compare against TEMPERATURE_CONSTANTS, because the
    // engine reads the transcribed table. What a paid report must state instead
    // is the METHOD — which table, how it interpolates, where the table stops,
    // and what the value is scoped to.
    //
    // Scoped to the §1.1 SLICE, with JSX comments stripped, for two reasons.
    // "Table 1" and "manufacturer" both occur elsewhere in a 1000-line report,
    // so a whole-file `toContain` would pass while §1.1 said nothing; and
    // stripping the comments makes this a pin on the copy the customer READS
    // rather than on a code comment that happens to mention the table. Slice
    // pattern: `ieee485-standard-attribution-guard.test.ts:287-293`.
    const start = pdfReport.indexOf(
      "1.1 Temperature Correction Factor (K_temp)",
    );
    const end = pdfReport.indexOf("1.2 Peukert Number (n)");
    expect(
      start,
      "§1.1's heading is gone — did the subsection move or get renamed?",
    ).toBeGreaterThan(-1);
    expect(
      end,
      "§1.2's heading is gone, so the slice below would run to end-of-file and " +
        "these assertions would silently widen to the whole report",
    ).toBeGreaterThan(start);
    const section = pdfReport
      .slice(start, end)
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
    expect(
      section.length,
      "§1.1 is comment-only after stripping — nothing renders to the customer",
    ).toBeGreaterThan(200);

    const REQUIRED_CLAIMS: Array<{ needle: string; why: string }> = [
      {
        needle: "Table 1",
        why: "the factor is a Table 1 lookup; the report must name the table it reads",
      },
      {
        needle: "interpolated linearly",
        why: "the engine interpolates linearly between adjacent rows (temperature-correction.ts:136-146), and §6.3.2 licenses only that",
      },
      {
        needle: "4.4",
        why: "the table's cold floor. Below it the factor is CLAMPED to 1.300 and is NOT an IEEE 485 value (ADR-018 (k)) — removing this disclosure is the defect, not a tidy-up",
      },
      {
        needle: "1.215",
        why: "Table 1 is scoped to cells of nominal 1.215 s.g.; without the scope the factor is over-claimed",
      },
      {
        needle: "manufacturer",
        why: "§6.3.2 defers out-of-range and cell-specific values to the manufacturer",
      },
    ];
    for (const { needle, why } of REQUIRED_CLAIMS) {
      expect(
        section.includes(needle),
        `§1.1 of ${PDF_REPORT} must state "${needle}" — ${why}.`,
      ).toBe(true);
    }

    // EBATT-461 Sprint 4a, review round 2. The needles above are satisfied by
    // ANY §1.1 copy naming the table — INCLUDING copy that names it on the
    // CLAMPED path, where `evaluateTemperatureCorrection` returns
    // `TABLE_MIN_FACTOR` with `outsideStandard: true` at
    // `temperature-correction.ts:117-123`, before the table scan at `:126-147`
    // is reached. A `< 25` two-way branch therefore satisfies every needle
    // above while telling a customer at 0 °C that the clamped 1.300 was read
    // from Table 1 and interpolated. Pin the GATE, not just the sentences.
    // Engine precedent: `engine-ieee485.ts:603` gates its own §6.3.2
    // attribution on `!temperatureVerdict?.outsideStandard`.
    const lead = section.match(
      /batterySpecs\.temperature < 4\.4\s*\?\s*`([^`]*)`\s*:\s*batterySpecs\.temperature < 25\s*\?\s*`([^`]*)`\s*:\s*`([^`]*)`/,
    );
    expect(
      lead,
      "§1.1's lead sentence must branch THREE ways — `< 4.4` (clamped), then " +
        "`< 25` (tabulated), then the warm case. A two-way `< 25` branch " +
        "attributes the clamped 1.300 to a Table 1 lookup the engine never performs",
    ).not.toBeNull();
    const [, clamped = "", tabulated = "", warm = ""] = lead ?? [];
    for (const banned of ["Table 1", "interpolat", "read from"]) {
      expect(
        clamped.includes(banned),
        `§1.1's below-4.4 °C branch must not say "${banned}" — no table row is ` +
          "read and nothing is interpolated on the clamped path (ADR-018 (k))",
      ).toBe(false);
    }
    expect(tabulated, "the 4.4-25 °C branch must name the table").toContain(
      "Table 1",
    );
    expect(
      tabulated,
      "the 4.4-25 °C branch must state the interpolation the engine performs",
    ).toContain("interpolated linearly");
    expect(warm, "the warm branch must keep its flat-1.0 statement").toContain(
      "1.0 at or above the 25",
    );

    // The clause is reached by SYMBOL, not retyped — the same single-sourcing
    // rule as the {REFERENCE_ONLY_NOTE} pin below (EBATT-436/458).
    expect(section).toContain("IEEE485_TEMPERATURE_CLAUSE");
    expect(
      section,
      "§1.1 must not retype the clause literal — it is IEEE485_TEMPERATURE_CLAUSE " +
        "(constants-public.ts:305), already imported at IEEE485PDFReport.tsx:30",
    ).not.toContain("§6.3.2");

    // And the symbol: §3 (:548/:557) already calls this value K_temp, while `Kt`
    // names a DIFFERENT quantity in the §4 duty-cycle worksheet (getKtFactor, a
    // duration-keyed divisor). §1.1 uses K_temp so the document is consistent.
    expect(pdfReport).toContain("1.1 Temperature Correction Factor (K_temp)");
  });

  it("branches §1.1's note on `> 1`, so neither branch is unreachable", () => {
    expect(
      pdfReport,
      "the note must branch on `Kt > 1` (below reference) — `>= 1` made the else " +
        "branch unreachable, which is the defect EBATT-413 removes",
    ).toContain("calculations.temperatureFactors.Kt > 1");
    expect(pdfReport).not.toContain("calculations.temperatureFactors.Kt >= 1");
  });

  it("presents §1.2 as the chemistry's published exponent, unconditionally", () => {
    expect(pdfReport).toContain("1.2 Peukert Number (n)");
    // EBATT-458 (P10) Sprint 4: the disclosure sentence is now single-sourced
    // from REFERENCE_ONLY_NOTE rather than a retyped literal, so this file's
    // source text carries the symbol reference, not the sentence itself. The
    // sentence's actual content is pinned in
    // ieee485-reference-only-parameters.test.ts, which reads the constant.
    expect(pdfReport).toContain("{REFERENCE_ONLY_NOTE}");
    // The old note branched on `adjustedPeukertN > 1.2`. No chemistry reaches
    // 1.2 (max is vrla 1.15), so that branch was dead too — a second instance of
    // the same defect. It must not come back.
    expect(
      pdfReport,
      "§1.2's note must be unconditional — `adjustedPeukertN > 1.2` is unreachable " +
        "for every chemistry in BATTERY_SPECS_DISPLAY",
    ).not.toContain("adjustedPeukertN > 1.2");
  });

  it("marks the System Configuration maxDOD entry as checked-not-sized", () => {
    // Non-vacuity first: the entry itself must still be rendered, or an
    // absence-free assertion over a deleted section proves nothing.
    expect(pdfReport).toContain("Maximum Depth of Discharge");
    // Reached by symbol, not a retyped literal — same rule Sprint 3 pinned
    // for the calculators (ieee485-reference-only-parameters.test.ts:198).
    expect(pdfReport).toContain("{CHECKED_NOT_SIZED_NOTE}");
    expect(pdfReport).toMatch(
      /from\s+["']@\/lib\/calculations\/shared\/reference-only-parameters["']/,
    );
  });

  it("detects the retired strings when they ARE present (self-test)", () => {
    // Proves the matcher works, rather than that a file happens to be clean.
    // Every needle in RETIRED_CLAIMS appears here, so a typo in ANY of them
    // reddens this case instead of silently disarming its sweep.
    const fixture = `
      <Text style={styles.formula}>
        Kt = 1 - 0.0043 × (25°C - 0°C)
      </Text>
      <Text style={styles.subheading}>1.3 Temperature Rate Factor (TRF)</Text>
      <Text>TRF = e^(-0.005 × |T - 25|)</Text>
      <Text>The Peukert exponent is adjusted for temperature effects.</Text>
      <Text>Adjusted Peukert N = 1.2000</Text>
      <Text>Temperature at or above reference - no capacity derating required.</Text>
      <Text style={styles.formula}>K_temp = 1 / (1 - 0.01 × (25°C - 0°C))</Text>
    `;
    const hits = RETIRED_CLAIMS.filter(({ needle }) => fixture.includes(needle)).map(
      (c) => c.needle,
    );
    expect(
      hits,
      "the guard failed to detect claims it is supposed to catch — the needles are wrong",
    ).toEqual(RETIRED_CLAIMS.map((c) => c.needle));
  });

  it("sources the design-package Peukert number from the chemistry table", () => {
    expect(
      compiler.includes("adjustedPeukertN: 1.2"),
      `${PACKAGE_COMPILER} still hardcodes 1.2, which matches no chemistry in ` +
        "BATTERY_SPECS_DISPLAY (vrla 1.15, vla 1.12, lithium 1.05, nicad 1.08)",
    ).toBe(false);
    expect(compiler).toContain("BATTERY_SPECS_DISPLAY");
    expect(compiler).toContain("peukertN");
  });

  it("keeps tempRateFactor declared in the shared types (deliberate retention)", () => {
    // EBATT-413 §2.7: the field is declared or assigned in eight places across
    // three type declarations, and IEEE485ComplianceCert.tsx:22 reuses the shape
    // wholesale. Removing it is a nine-file change for zero user-visible
    // benefit — the false CLAIM is gone once §1.3 stops rendering. This case
    // exists so the next reader knows the retention is deliberate, not a missed
    // cleanup.
    const generated = readOrFail("src/generated/types.ts");
    expect(
      generated,
      "tempRateFactor must remain declared — EBATT-413 removes the §1.3 RENDER, " +
        "not the field (spec §2.7)",
    ).toContain("tempRateFactor");
    // ...and the PDF must no longer render it.
    expect(pdfReport).not.toContain("temperatureFactors.tempRateFactor");
  });
});
