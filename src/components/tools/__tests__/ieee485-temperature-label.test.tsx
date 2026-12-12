/**
 * EBATT-496 — `Kt` means ONE thing per screen.
 *
 * IEEE Std 485-2020 §6.4.3 defines `Kt` as the CAPACITY RATING factor, a
 * function of discharge duration. Temperature is a separate correction
 * (§6.3.2 + Table 1, docs/references/IEEE485-SOURCES.md:60).
 *
 * The application rendered `calculationDetails.temperatureFactors.Kt` — the
 * TEMPERATURE CORRECTION factor, 1.0000 at 25 °C — under the label
 * "Temperature Factor (Kt)", directly above a duty-cycle worksheet whose `Kt`
 * column holds the real capacity rating factor (0.488 for a 60-minute section).
 * Two different quantities, one symbol, both on screen at once.
 *
 * Static-source only: `readFileSync` + regex, no JSX evaluation. This is the
 * family convention (`ieee485-methodology-claims-guard.test.ts:48-51`,
 * `ieee485-ui-body-contract-guard.test.ts:23-27`) and it is the right trade
 * here — both calculators are ~2,000-line stateful components whose temperature
 * tile only renders after a full calculation. Render-level proof of these
 * strings is the non-blocking Playwright lane
 * (`e2e/ebatt-496-demo-labels.runtime.spec.ts`) plus the spec §8.C human check.
 *
 * The compliance certificate's two label sites are asserted at value level in
 * `src/__tests__/compliance-cert-ieee485.test.ts` (system-params `rows[6]`,
 * assumptions `rows[5]`); this file pins the shared constant they both read.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { IEEE485_KT_BASIS_LABEL } from "@/lib/calculations/shared/constants-public";
import { KT_HOURS_HEADER } from "@/lib/calculations/shared/kt-hours";

const COSMIC_FILE = join(
  process.cwd(),
  "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
);
const LEGACY_FILE = join(
  process.cwd(),
  "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
);
// EBATT-930 Sprint 1: the temperature tile was extracted from the Cosmic
// calculator into this shared component, so the Cosmic screen's label now lives
// there. Read it alongside the calculator so the pin follows the copy.
const TILES_FILE = join(
  process.cwd(),
  "src/components/tools/IEEE485ResultTiles.tsx",
);

const cosmic = readFileSync(COSMIC_FILE, "utf8");
const legacy = readFileSync(LEGACY_FILE, "utf8");
const tiles = readFileSync(TILES_FILE, "utf8");

describe("EBATT-496 — the temperature tile no longer claims the symbol Kt", () => {
  it.each([
    // Cosmic renders the tile via IEEE485ResultTiles, so read both sources.
    ["Cosmic", cosmic + "\n" + tiles],
    ["Legacy", legacy],
  ])("%s panel labels the tile 'Temperature correction factor'", (_name, src) => {
    expect(src).toContain("Temperature correction factor");
    expect(src).toContain("Capacity correction for cell temperature");
  });

  it.each([
    ["Cosmic", cosmic],
    ["Result tiles", tiles],
    ["Legacy", legacy],
  ])("%s panel no longer renders the old mislabel", (_name, src) => {
    expect(src).not.toContain("Temperature Factor (Kt)");
    expect(src).not.toContain("Capacity derating for temperature");
  });

  // The whole point of the fix: `Kt` survives where it is CORRECT. Removing the
  // worksheet column header would be an over-correction, so assert it stands.
  // EBATT-788 (OD-2): the column now prints K_t in hours under "Kt (h)", from
  // the shared constant, and the bare `Kt` header is gone.
  it("keeps the duty-cycle worksheet's Kt (h) column header (the real Kt)", () => {
    expect(cosmic).toContain(">{KT_HOURS_HEADER}</th>");
    expect(KT_HOURS_HEADER).toBe("Kt (h)");
    expect(cosmic).not.toMatch(/>\s*Kt\s*</);
  });

  // LegacyIEEE485SizingCalculator.tsx:1947 — "Where Kt (h) is the Capacity
  // Rating Factor per IEEE Std 485-2020 …, K_temp is temperature correction".
  // Correct as written, and pinned by ieee485-design-margin.test.tsx:194.
  it("keeps the legacy methodology sentence attributing Kt to the capacity rating factor", () => {
    expect(legacy).toContain("Capacity Rating Factor per IEEE Std 485-2020");
  });
});

describe("EBATT-496 — the certificate's shared Kt-row label", () => {
  it("names the temperature correction and cites §6.3.2, not §6.4.3", () => {
    expect(IEEE485_KT_BASIS_LABEL).toContain("Temperature Correction Factor");
    expect(IEEE485_KT_BASIS_LABEL).toContain("§6.3.2");
  });

  it("does not attach the symbol Kt or the capacity-rating clause to a temperature factor", () => {
    expect(IEEE485_KT_BASIS_LABEL).not.toContain("§6.4.3");
    expect(IEEE485_KT_BASIS_LABEL).not.toContain("Kt");
  });
});

/* ─── Regression guard: no component prints a phase count as a voltage ─── */

/**
 * Spec §8 asks that the voltage-suffix string (`" V"` followed by `" supply"`)
 * be absent from `src/components/`. Note that this comment deliberately does
 * NOT spell that string out — see trap 2.
 *
 * TWO traps, both deliberately defused below:
 *
 *  1. SELF-MATCH — this guard lives in `src/components/tools/__tests__/`, so a
 *     naive scan of `src/components/` reads THIS file and matches its own
 *     needle, making the guard pass or fail on itself. `__tests__` directories
 *     are therefore excluded from the walk.
 *  2. LITERAL SELF-MATCH — belt and braces for the day someone drops the
 *     `__tests__` exclusion: the needle is assembled by concatenation and is
 *     never written verbatim anywhere in this file, so the guard still cannot
 *     indict itself. (Verified: with the exclusion removed and the literal
 *     present in prose, this file WAS the sole offender.)
 */
const NEEDLE = " V" + " supply";

function collectComponentSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__") continue; // trap 1
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectComponentSources(full, out);
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("EBATT-496 — regression guard", () => {
  it("no component renders a bare voltage suffix on the input-supply row", () => {
    const offenders = collectComponentSources(join(process.cwd(), "src/components"))
      .filter((file) => readFileSync(file, "utf8").includes(NEEDLE))
      .map((file) => file.replace(process.cwd() + "/", ""));

    expect(
      offenders,
      `chargerInputSupply is a phase/pole count, not a voltage (EBATT-496). ` +
        `Offending file(s): ${offenders.join(", ")}`,
    ).toEqual([]);
  });
});
