/**
 * EBATT-454 Sprint 3 (P23b3) — class-degrade disclosure REACH guard, mirroring
 * `ieee485-floor-notice-surface-guard.test.ts`.
 */
import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";

// Both engine modules `import "server-only"`; hoisted above the imports below (floor guard :48).
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import {
  CLASS_DEGRADE_NOTE,
  type EnvelopeClass,
} from "@/lib/calculations/server/tables/kt-class-envelope-resolve";
import { SUB_HOUR_FLOOR_NOTE } from "@/lib/calculations/server/tables/kt-floor-lead-acid";
import { LONG_END_CLAMP_NOTE } from "@/lib/calculations/server/tables/kt-long-end-clamp";
import type { ClassResolutionBasis } from "@/lib/calculations/shared/class-resolution";
import type { LoadStep } from "@/lib/calculations/shared/types";

const REPO_ROOT = process.cwd();
const CLASS_ENVELOPE_MODULE = "src/lib/calculations/server/tables/kt-class-envelope-resolve.ts";
const THIS_GUARD = "src/__tests__/scripts/ieee485-class-disclosure-surface-guard.test.ts";

const read = (rel: string): string => readFileSync(join(REPO_ROOT, rel), "utf8");
const countOccurrences = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1;

/** No voltage-window inputs — the "last element" assertion needs the ternary untouched (plan §2.4). */
function makeLoad(durationMinutes: number): LoadStep {
  return {
    id: 1, type: "dc", power: 0.5, current: 10.416667, startTime: 0,
    endTime: durationMinutes, duration: durationMinutes, powerFactor: 1,
    inverterEfficiency: 1, description: `Continuous ${durationMinutes} min load`,
  };
}

/** Single-period VRLA sizing at 48 V, 25 °C, 1.15 design margin, with an explicit class/basis. */
function sizeWithBasis(
  durationMinutes: number,
  cls: EnvelopeClass | undefined,
  basis: ClassResolutionBasis | undefined,
) {
  const r = calculateIEEE485BatterySize(
    [makeLoad(durationMinutes)], "vrla", 25, 1.15, 48, undefined, undefined, cls, basis,
  );
  expect(r, `engine returned null at ${durationMinutes} min`).not.toBeNull();
  return r!;
}

describe("EBATT-454 — the class-degrade note", () => {
  it("case 1: 'degraded-no-match' emits the note, LAST", () => {
    const r = sizeWithBasis(30, "unknown", "degraded-no-match");
    expect(r.complianceNotes).toContain(CLASS_DEGRADE_NOTE);
    expect(r.complianceNotes[r.complianceNotes.length - 1]).toBe(CLASS_DEGRADE_NOTE);
  });

  it("case 2: 'no-model' is byte-identical to omitting the basis argument entirely", () => {
    const explicit = sizeWithBasis(30, "unknown", "no-model");
    const omitted = calculateIEEE485BatterySize(
      [makeLoad(30)], "vrla", 25, 1.15, 48, undefined, undefined, "unknown",
    );
    expect(omitted).not.toBeNull();
    expect(explicit.complianceNotes).not.toContain(CLASS_DEGRADE_NOTE);
    expect(explicit.complianceNotes).toEqual(omitted!.complianceNotes);
  });

  it("case 3: 'inferred' (a recognised class) does not emit the note", () => {
    expect(sizeWithBasis(30, "ST", "inferred").complianceNotes).not.toContain(CLASS_DEGRADE_NOTE);
  });

  it("case 4: this guard carries no duplicated copy of the note's first clause", () => {
    // Needle is concatenated so it never appears contiguous in THIS file's own source.
    const needle = "Selected-model construction class" + " not recognised";
    expect(countOccurrences(read(THIS_GUARD), needle)).toBe(0);
  });

  it("case 5: names a coverage gap and its direction, never the number being wrong (Claim <-> Effect Parity)", () => {
    expect(CLASS_DEGRADE_NOTE).toContain("coverage gap");
    expect(CLASS_DEGRADE_NOTE).toContain("not a calculation error");
    expect(CLASS_DEGRADE_NOTE).not.toContain("incorrect");
    expect(CLASS_DEGRADE_NOTE).not.toContain("error in");
    expect(CLASS_DEGRADE_NOTE).not.toContain("wrong");
  });

  it("case 6: appends to, never displaces, the shipped floor disclosure — and stays silent past the envelope band, where the long-end clamp governs instead", () => {
    const floored = sizeWithBasis(30, "unknown", "degraded-no-match");
    expect(floored.subHourFloorApplied).toBe(true);
    expect(floored.complianceNotes).toContain(SUB_HOUR_FLOOR_NOTE);
    expect(floored.complianceNotes).toContain(CLASS_DEGRADE_NOTE);
    // Inverted by the Sprint 3 review (claim <-> effect parity): at 600 minutes
    // the envelope band (ENVELOPE_BAND_MAX_MINUTES = 480) has been exceeded, so
    // `resolveKtAt` never calls `resolveClassEnvelopeKt` — the shipped catalogue
    // table governs and only the long-end clamp fires. CLASS_DEGRADE_NOTE would
    // be a false claim here ("resolved from the aggregate envelope") if it fired,
    // since the envelope was never consulted; the engine now gates the note on
    // `subHourFloorApplied`, the same "envelope bound bit" SUB_HOUR_FLOOR_NOTE
    // uses, so it correctly stays silent.
    const clamped = sizeWithBasis(600, "unknown", "degraded-no-match");
    expect(clamped.subHourFloorApplied).toBe(false);
    expect(clamped.longEndClampApplied).toBe(true);
    expect(clamped.complianceNotes).toContain(LONG_END_CLAMP_NOTE);
    expect(clamped.complianceNotes).not.toContain(CLASS_DEGRADE_NOTE);
  });

  it("case 7: constructionClassBasis is present for all three basis values, defaulting to 'no-model'", () => {
    expect(sizeWithBasis(30, "unknown", "degraded-no-match").constructionClassBasis).toBe("degraded-no-match");
    expect(sizeWithBasis(30, "unknown", "no-model").constructionClassBasis).toBe("no-model");
    expect(sizeWithBasis(30, "ST", "inferred").constructionClassBasis).toBe("inferred");
    const omitted = calculateIEEE485BatterySize([makeLoad(30)], "vrla", 25, 1.15, 48);
    expect(omitted!.constructionClassBasis).toBe("no-model");
  });

  it("case 8: 'CLASS_DEGRADE_NOTE =' is declared exactly once in src/lib, in the class-envelope resolver", () => {
    const declaringFiles: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(join(REPO_ROOT, dir))) {
        const relPath = join(dir, entry);
        if (statSync(join(REPO_ROOT, relPath)).isDirectory()) { walk(relPath); continue; }
        if (/\.(ts|tsx)$/.test(entry) && read(relPath).includes("CLASS_DEGRADE_NOTE =")) {
          declaringFiles.push(relPath.split(sep).join("/"));
        }
      }
    };
    walk("src/lib");
    expect(declaringFiles).toEqual([CLASS_ENVELOPE_MODULE]);
  });
});
