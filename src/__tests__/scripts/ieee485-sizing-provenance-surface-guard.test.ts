/**
 * EBATT-456 (P24) Sprint 4 — sizing-provenance label REACH guard, mirroring
 * `ieee485-class-disclosure-surface-guard.test.ts`.
 *
 * WHAT THIS FENCES. Two things: (1) reach — the label stays wired into all
 * four customer-facing surfaces and is declared exactly once under
 * `src/lib/`; (2) copy byte-exactness — no surface retypes an arm's copy
 * literal instead of indexing `SIZING_PROVENANCE_COPY`.
 *
 * P10 BOUNDARY. This guard asserts only the sizing-provenance label's reach
 * and copy parity. The generalised every-displayed-parameter-is-engine-read
 * assertion belongs to P10 and is not built here.
 */
import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";

// The engine module `import`s "server-only"; hoisted above the import below.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import {
  SIZING_PROVENANCE_COPY,
  SIZING_PROVENANCE_HEADING,
} from "@/lib/calculations/shared/sizing-provenance";
import type { SizingProvenance } from "@/lib/calculations/shared/sizing-provenance";
import type { DatasheetCurve } from "@/lib/calculations/server/tables/kt-datasheet-derive";
import { LONG_END_CLAMP_NOTE } from "@/lib/calculations/server/tables/kt-long-end-clamp";
import type { LoadStep } from "@/lib/calculations/shared/types";

const REPO_ROOT = process.cwd();

const read = (rel: string): string => readFileSync(join(REPO_ROOT, rel), "utf8");

const LABEL_MODULE = "src/lib/calculations/shared/sizing-provenance.ts";

// The same set as ieee485-floor-notice-surface-guard.test.ts:150-155, not a new one.
const RENDERING_CONSUMERS = [
  "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
  "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
  "src/components/tools/IEEE485PDFReport.tsx",
  "src/components/tools/IEEE485ComplianceCert.tsx",
];

function makeLoad(durationMinutes: number, powerKw = 0.5): LoadStep {
  return {
    id: 1, type: "dc", power: powerKw, current: powerKw * 1000 / 48, startTime: 0,
    endTime: durationMinutes, duration: durationMinutes, powerFactor: 1,
    inverterEfficiency: 1, description: `Continuous ${durationMinutes} min load`,
  };
}

/** Recursively collect `.ts`/`.tsx` file paths (repo-relative) under `dir`. */
function walkSourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(REPO_ROOT, dir))) {
    const relPath = `${dir}/${entry}`;
    const full = join(REPO_ROOT, relPath);
    if (statSync(full).isDirectory()) {
      walkSourceFiles(relPath, found);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      found.push(relPath.split(sep).join("/"));
    }
  }
  return found;
}

describe("EBATT-456 (P24) Sprint 4 — the sizing-provenance label's reach", () => {
  it.each(RENDERING_CONSUMERS)(
    "case 1: %s references SIZING_PROVENANCE_COPY",
    (file) => {
      expect(
        read(file).includes("SIZING_PROVENANCE_COPY"),
        `${file} does not reference SIZING_PROVENANCE_COPY — has the sizing-provenance label been dropped from this surface?`,
      ).toBe(true);
    },
  );

  it("case 2: no consumer duplicates any arm's copy", () => {
    // Contiguous fragments built by concatenation, so this guard's own
    // source is not a byte-for-byte carrier of the copy (plan §2.4/F2).
    const FRAGMENTS: Readonly<Record<SizingProvenance, string>> = {
      "datasheet-measured": "Datasheet-derived " + "— the capacity",
      "envelope-estimate": "conservative catalogue" + "-wide envelope",
      "catalogue-table": "shipped per-chemistry" + " catalogue table",
      "out-of-scope-chemistry": "Outside IEEE 485 scope " + "— this chemistry",
    };

    // Positive control FIRST — the anti-vacuity half. If a future copy edit
    // breaks a fragment, this fails loudly instead of the negative half
    // below silently passing forever.
    const labelSource = read(LABEL_MODULE);
    for (const [arm, fragment] of Object.entries(FRAGMENTS)) {
      expect(
        labelSource.includes(fragment),
        `${LABEL_MODULE} no longer contains the "${arm}" fragment "${fragment}" — update this guard's fragment before trusting the negative check below`,
      ).toBe(true);
    }

    // Then the negative half: no rendering surface retypes the copy.
    for (const consumer of RENDERING_CONSUMERS) {
      const consumerSource = read(consumer);
      for (const [arm, fragment] of Object.entries(FRAGMENTS)) {
        expect(
          consumerSource.includes(fragment),
          `${consumer} retypes the "${arm}" copy fragment "${fragment}" instead of indexing SIZING_PROVENANCE_COPY`,
        ).toBe(false);
      }
    }
  });

  it("case 3: the copy map and heading are each declared exactly once, under src/lib", () => {
    const files = walkSourceFiles("src/lib");
    const copyDeclarations = files.filter((f) =>
      /\bexport const SIZING_PROVENANCE_COPY\b/.test(read(f)),
    );
    expect(copyDeclarations).toEqual([LABEL_MODULE]);

    const headingDeclarations = files.filter((f) =>
      /\bexport const SIZING_PROVENANCE_HEADING\b/.test(read(f)),
    );
    expect(headingDeclarations).toEqual([LABEL_MODULE]);
    // Import to keep the heading symbol live in this guard's dependency graph.
    expect(SIZING_PROVENANCE_HEADING).toBe("Rating-factor source");
  });

  it("case 4: only datasheet-measured claims IEEE 485 sizing (ADR-016 (g.3)) — duplicated deliberately from the Sprint 1 unit case; this guard is the file a copy-change reviewer is pointed at", () => {
    const needle = "IEEE 485" + " sizing";
    expect(SIZING_PROVENANCE_COPY["datasheet-measured"]).toContain(needle);
    expect(SIZING_PROVENANCE_COPY["envelope-estimate"]).not.toContain(needle);
    expect(SIZING_PROVENANCE_COPY["catalogue-table"]).not.toContain(needle);
    expect(SIZING_PROVENANCE_COPY["out-of-scope-chemistry"]).not.toContain(needle);
  });

  it("case 5: the out-of-scope arm carries no conformance claim, and the engine selects it for both out-of-scope chemistries (ADR-016 (j.ii))", () => {
    expect(SIZING_PROVENANCE_COPY["out-of-scope-chemistry"]).not.toContain("IEEE 485 sizing");
    expect(SIZING_PROVENANCE_COPY["out-of-scope-chemistry"]).not.toContain("conforms");

    const lithium = calculateIEEE485BatterySize([makeLoad(480)], "lithium", 25, 1.15, 48);
    const nicad = calculateIEEE485BatterySize([makeLoad(480)], "nicad", 25, 1.15, 48);
    expect(lithium, "engine returned null for lithium at 480 min").not.toBeNull();
    expect(nicad, "engine returned null for nicad at 480 min").not.toBeNull();
    expect(lithium!.sizingProvenance).toBe("out-of-scope-chemistry");
    expect(nicad!.sizingProvenance).toBe("out-of-scope-chemistry");
  });

  it("case 6: the two governed tiers are distinguishable", () => {
    // Bound BELOW the shipped table at 120 min (0.7 < 0.908) so the
    // datasheet tier bites. Shape copied from
    // ieee485-datasheet-precedence.test.ts:57-63.
    const CURVE_BITES: DatasheetCurve = {
      endVoltageVpc: 1.85,
      anchorMinutes: 480,
      fractions: { 90: 0.6, 120: 0.7, 480: 1 },
      measuredRange: { minMinutes: 90, maxMinutes: 480 },
      pointCount: 3,
    };

    const datasheetGoverned = calculateIEEE485BatterySize(
      [makeLoad(120)], "vrla", 25, 1.15, 48, undefined, undefined, undefined, "no-model", CURVE_BITES,
    );
    const envelopeGoverned = calculateIEEE485BatterySize(
      [makeLoad(30)], "vrla", 25, 1.15, 48,
    );
    expect(datasheetGoverned, "engine returned null for the datasheet-governed leg").not.toBeNull();
    expect(envelopeGoverned, "engine returned null for the envelope-governed leg").not.toBeNull();
    expect(datasheetGoverned!.sizingProvenance).toBe("datasheet-measured");
    expect(envelopeGoverned!.sizingProvenance).toBe("envelope-estimate");
    expect(datasheetGoverned!.sizingProvenance).not.toBe(envelopeGoverned!.sizingProvenance);
  });

  it("case 7: the label does not collapse P22's long-end clamp signal", () => {
    // Past the envelope band (ENVELOPE_BAND_MAX_MINUTES = 480,
    // kt-class-envelope-resolve.ts:76-77) the envelope is never consulted,
    // so the shipped table governs and "envelope-estimate" here would be a
    // false claim.
    const r = calculateIEEE485BatterySize([makeLoad(600)], "vrla", 25, 1.15, 48);
    expect(r, "engine returned null at 600 min").not.toBeNull();
    expect(r!.longEndClampApplied).toBe(true);
    expect(r!.complianceNotes).toContain(LONG_END_CLAMP_NOTE);
    expect(r!.sizingProvenance).toBe("catalogue-table");
  });

  it("case 8: non-vacuity — the src/lib walk actually scans files", () => {
    expect(
      walkSourceFiles("src/lib").length,
      "the src/lib walk found no .ts/.tsx files — this guard is scanning nothing",
    ).toBeGreaterThan(50);
  });
});
