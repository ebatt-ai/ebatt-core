/**
 * EBATT-763 (#924) / ADR-016 (j.ii): `lithium` and `nicad` results carry no
 * IEEE 485 method or clause attribution in `complianceNotes`; `vrla` and `vla`
 * stay byte-identical to `main`.
 *
 * Expected literals are RETYPED, not imported, wherever they pin engine output
 * (EBATT-424 A7; `ieee485-characterization.test.ts` `KT_PREFIX` docblock): an
 * assertion compared against its own source proves nothing. The scope-module
 * cases import the functions under test, and retype the strings they pin.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. MUST precede the engine import.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import {
  GENERIC_ESTIMATE_LABEL,
  clauseCite,
  isIeee485Scoped,
  outOfScopeChemistryNotes,
} from "@/lib/calculations/shared/ieee485-chemistry-scope";
import * as scopeModule from "@/lib/calculations/shared/ieee485-chemistry-scope";
import type {
  IEEE485BatteryType,
  IEEE485Result,
  LoadStep,
} from "@/lib/calculations/shared/types";

const SYSTEM_VOLTAGE = 48;
const OUT_OF_SCOPE: readonly IEEE485BatteryType[] = ["lithium", "nicad"];
const IN_SCOPE: readonly IEEE485BatteryType[] = ["vrla", "vla"];
const ATTRIBUTION = /IEEE Std 485|§\s*\d/;

function makeLoad(durationMinutes: number): LoadStep {
  return {
    id: 1,
    type: "dc",
    power: 0.5,
    current: 10.416667,
    startTime: 0,
    endTime: durationMinutes,
    duration: durationMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Continuous ${durationMinutes} min load`,
  };
}

function sizeResult(
  chemistry: IEEE485BatteryType,
  durationMinutes: number,
  temperature: number,
  margin = 1.15,
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    [makeLoad(durationMinutes)],
    chemistry,
    temperature,
    margin,
    SYSTEM_VOLTAGE,
  );
  expect(
    r,
    `engine returned null for ${chemistry} @ ${durationMinutes} min, ${temperature} °C`,
  ).not.toBeNull();
  return r!;
}

function size(
  chemistry: IEEE485BatteryType,
  durationMinutes: number,
  temperature: number,
  margin = 1.15,
): string[] {
  return sizeResult(chemistry, durationMinutes, temperature, margin).complianceNotes;
}

describe("EBATT-763 out-of-scope chemistries carry no IEEE 485 attribution", () => {
  // EBATT-912 Sprint 3: lithium is sized by LFP-1 and emits no compliance notes
  // at all, so the generic-label and temperature-note arms are nicad-only.
  const ENGINE_OUT_OF_SCOPE: readonly IEEE485BatteryType[] = ["nicad"];
  it.each(ENGINE_OUT_OF_SCOPE)(
    "should lead with the generic label and cite no IEEE 485 clause for %s at 480 min, 30 °C",
    (chemistry) => {
      const notes = size(chemistry, 480, 30);
      // Non-vacuity first: an empty array would pass every absence check below.
      expect(notes.length).toBeGreaterThan(0);
      expect(notes[0]).toBe(
        "Generic estimate, not IEEE 485 and not manufacturer data",
      );
      for (const note of notes) {
        expect(note).not.toMatch(/IEEE Std 485/);
        expect(note).not.toMatch(/§\s*\d/);
      }
    },
  );

  it.each(ENGINE_OUT_OF_SCOPE)(
    "should emit no derating temperature note at 25 or 30 °C and an uncited one at -10 °C for %s",
    (chemistry) => {
      // EBATT-964 Sprint 5: a NiCd result has no temperature note at or above the
      // 20 °C rating basis — no derating factor is applied there. The old
      // lead-acid-table note at 30 °C is gone.
      for (const temperature of [25, 30]) {
        expect(
          size(chemistry, 480, temperature).some((n) =>
            n.startsWith("Temperature correction factor"),
          ),
          `${chemistry} @ ${temperature} °C must carry no derating note`,
        ).toBe(false);
      }

      const cold = size(chemistry, 480, -10);
      const tempNote = cold.find((n) =>
        n.startsWith("Temperature correction factor"),
      );
      expect(tempNote, `no temperature note for ${chemistry} @ -10 °C`).toBe(
        "Temperature correction factor 1.250 applied.",
      );
      expect(tempNote).not.toMatch(ATTRIBUTION);
    },
  );

  it("should emit no IEEE 485 notes for lithium and carry the LFP-1 block", () => {
    const r = sizeResult("lithium", 480, 30);
    expect(r.complianceNotes).toEqual([]);
    expect(r.lithiumSizing).toBeDefined();
    expect(r.lithiumSizing!.methodVersion).toBe("LFP-2");
  });

  it("should keep the precision path of the margin note on the out-of-scope arm", () => {
    const notes = size("nicad", 30, 25, 1.125);
    expect(notes).toContain("Design margin of 12.5% applied.");
    expect(notes.join("\n")).not.toMatch(ATTRIBUTION);
  });
});

describe("EBATT-763 in-scope chemistries are byte-identical to main", () => {
  const METHOD = "Method: IEEE Std 485-2020 §6 duty-cycle method.";
  // EBATT-782: both cases are 480 min at 30 °C, so the generic table governs.
  const KT =
    "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the generic per-chemistry table, whose source is not recorded";
  const EXPECTED: ReadonlyArray<[IEEE485BatteryType, readonly string[]]> = [
    [
      "vrla",
      [
        METHOD,
        `${KT} (VRLA).`,
        "Design margin of 15% applied per §6.3.3.",
        "Temperature correction factor 1.000 applied per §6.3.2.",
      ],
    ],
    [
      "vla",
      [
        METHOD,
        `${KT} (VLA (Flooded)).`,
        "Design margin of 15% applied per §6.3.3.",
        "Temperature correction factor 1.000 applied per §6.3.2.",
      ],
    ],
  ];

  it.each(EXPECTED)(
    "should return the main notes array exactly for %s at 480 min, 30 °C",
    (chemistry, expected) => {
      expect(size(chemistry, 480, 30)).toEqual(expected);
    },
  );
});

describe("EBATT-763 scope module", () => {
  it.each(IN_SCOPE)("should report %s as IEEE 485 scoped", (chemistry) => {
    expect(isIeee485Scoped(chemistry)).toBe(true);
  });

  it.each(OUT_OF_SCOPE)("should report %s as outside IEEE 485", (chemistry) => {
    expect(isIeee485Scoped(chemistry)).toBe(false);
  });

  it("should append a clause cite only for a scoped chemistry", () => {
    expect(clauseCite(true, "§6.3.3")).toBe(" per §6.3.3");
    expect(clauseCite(false, "§6.3.3")).toBe("");
  });

  it("should hold the owner's label byte-for-byte with no trailing full stop", () => {
    expect(GENERIC_ESTIMATE_LABEL).toBe(
      "Generic estimate, not IEEE 485 and not manufacturer data",
    );
    expect(GENERIC_ESTIMATE_LABEL.endsWith(".")).toBe(false);
  });

  it("should return one label for every out-of-scope chemistry", () => {
    // EBATT-993: NiCd carries its own IEEE 1115 block (EBATT-964), so the
    // fallback no longer emits a second, "not implemented" note for it.
    expect(outOfScopeChemistryNotes("nicad")).toEqual([
      "Generic estimate, not IEEE 485 and not manufacturer data",
    ]);
    expect(outOfScopeChemistryNotes("lithium")).toEqual([
      "Generic estimate, not IEEE 485 and not manufacturer data",
    ]);
  });

  it("should carry no does-not-implement string anywhere in the module", () => {
    const strings = Object.values(scopeModule).filter(
      (value): value is string => typeof value === "string",
    );
    expect(strings.length, "the module exported no strings — scan is vacuous")
      .toBeGreaterThan(0);
    expect(strings.join(" ")).not.toContain("does not implement");
  });
});
