/**
 * DISTSWMODEL (EBATT-627) Sprint 2, cases 1-7: the DC distribution topology in a studio selection.
 * Case 1 digests captured on 86fa1cd7 (Sprint 1 merged; studio and drawing code unchanged), before
 * studio-selection.ts and project-context/schemas.ts were edited. Method: ran case 1 alone with a
 * deliberately wrong expected value and copied each received sha256 from the failure (the EBATT-599
 * precedent, project-equipment-rack.test.ts:88-90). Never re-capture: a changed digest means a selection
 * without a topology moved bytes. Fixtures are copied, not imported from sibling tests.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { TWO_STRING_TWO_BUS } from "@/lib/distribution/fixtures/two-string-two-bus";
import { removeFeeder } from "@/lib/distribution/topology-edit";
import { distributionTopologySchema, type DistributionTopology } from "@/lib/distribution/topology-schema";
import { ProjectContextPatchSchema, studioSelectionSchema } from "@/lib/project-context/schemas";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../equipment-mode";
import type { LayoutCandidate } from "@/lib/spatial/types";
import { buildSaveNowPatch, buildStudioSelection } from "../studio-selection";
import {
  carryDistribution, storedDistributionOf, TOPOLOGY_SAVE_TEXT, topologySavePatch,
} from "../studio-selection-distribution";

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Copied from studio-selection-racks.test.ts (the EBATT-608 EQ fixture and the RA-606 block). */
const EQ: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, rectificationKw: "6", voltageDc: "48",
  moduleComponentId: "eltek-flatpack2-48-2000-he", subrackComponentId: "eltek-flatpack2-shelf-1u-4pos",
  panelQuantities: { "generic-meter-panel-1u": "1", "generic-mccb-panel-2u-125a": "0", "x-blank": " " },
  templatePreference: "telecom-standard",
};
const BATTERY_FIELDS = {
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220",
  batteryCount: "4", batteryNominalVoltage: "12", batteryWeightKg: "30",
};
const BAT_EQ: EquipmentFormState = { ...EQ, batteriesInCabinet: true, batteryChemistry: "VRLA" };
// EBATT-815: the studio default preset is now "custom"; pin this fixture to the preset it was captured with.
const BAT_FORM: FormState = {
  ...INITIAL_FORM, ...BATTERY_FIELDS, designMode: "equipment", clearancePreset: "utility_standard", equipment: BAT_EQ,
};
const CUSTOM_600 = {
  cabinetMode: "custom", customCabinetWidth: "600", customCabinetDepth: "600", customCabinetHeight: "1200",
  customWallThickness: "3", customCompartments: "1",
} as const;
const VALID_ROOM = { roomLength: "6", roomWidth: "8", roomHeight: "3" };

/** The five pre-EBATT-627 forms whose selection bytes this sprint must not move.
 *  EBATT-815: the studio default preset is now "custom"; the two INITIAL_FORM-derived fixtures are pinned
 *  to the preset they were captured with so the digests below stay byte-identical. */
const PRE_CHANGE_FORMS: Record<string, FormState> = {
  cabinet: { ...INITIAL_FORM, clearancePreset: "utility_standard" },
  rack: { ...INITIAL_FORM, clearancePreset: "utility_standard", designMode: "rack", rackFrameId: "cab-sub-cd-rack-3t1r", seismicRequirement: "UBC Zone 2" },
  batteries: BAT_FORM,
  separate: {
    ...BAT_FORM, ...VALID_ROOM, ...CUSTOM_600, batteryCount: "16",
    equipment: { ...BAT_EQ, batteryEnclosure: "separate", enclosureCount: "3" },
  },
  racks: {
    ...BAT_FORM, equipment: { ...BAT_EQ, batteryEnclosure: "racks" },
    rackFrameId: "cab-sub-cd-rack-3t1r", seismicRequirement: "UBC Zone 2",
  },
};
/** A deep copy with every plain object's keys in reverse order (arrays keep their element order). */
function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reverseKeys(v)]));
  }
  return value;
}

const PRE_CHANGE_SHA256: Record<keyof typeof PRE_CHANGE_FORMS, string> = {
  cabinet: "836121ab953f76a8bf7dc4d6fd5aee1d85c7d7d58f614dcdca5f3abf2d14d35a",
  rack: "3a9f4075bbd034d01bff21a5ec42adcef0563606f0636312e3afb34a2ffe08a6",
  batteries: "c1f75ae0f1709dcc4b794e15b2c0ca7313a13616fc9b48415627c7b70f8a6bae",
  separate: "cd4d57318e8213364b7448a2d5eb2d2d8f2ec01b503daebff7ee7ad1e6cc8ba7",
  racks: "def4742e85f8df2676744a1fce831d20c4978ac28908c3bc5e70a3647963fd94",
};

describe("EBATT-627 distribution in the stored selection", () => {
  it.each(Object.keys(PRE_CHANGE_FORMS))("should keep the pre-change bytes of the %s form (case 1)", async (name) => {
    const sel = buildStudioSelection(PRE_CHANGE_FORMS[name], DEFAULT_CLEARANCES);
    expect(sel).not.toBeNull();
    expect(await sha256Hex(JSON.stringify(sel))).toBe(PRE_CHANGE_SHA256[name]);
  });

  it("should pin five distinct digests (case 1)", () => {
    expect(new Set(Object.values(PRE_CHANGE_SHA256)).size).toBe(Object.keys(PRE_CHANGE_FORMS).length);
  });

  const sel = buildStudioSelection({ ...INITIAL_FORM, distribution: TWO_STRING_TWO_BUS }, DEFAULT_CLEARANCES);

  it("should store the topology as the last key and round-trip the PATCH schema byte-equal (case 2)", () => {
    expect(sel).not.toBeNull();
    expect(Object.keys(sel ?? {}).at(-1)).toBe("distribution");
    const parsed = ProjectContextPatchSchema.parse({ studioSelection: sel });
    expect(JSON.stringify(parsed.studioSelection)).toBe(JSON.stringify(sel));
  });

  it("should read the topology back on reopen, and undefined without one (case 3)", () => {
    expect(storedDistributionOf(JSON.parse(JSON.stringify(sel)))).toEqual(TWO_STRING_TWO_BUS);
    expect(storedDistributionOf(buildStudioSelection(INITIAL_FORM, DEFAULT_CLEARANCES))).toBeUndefined();
    expect(storedDistributionOf(null)).toBeUndefined();
    expect(storedDistributionOf("x")).toBeUndefined();
  });

  it("should store no key for a null topology (case 4)", () => {
    const built = buildStudioSelection({ ...INITIAL_FORM, distribution: null }, DEFAULT_CLEARANCES);
    expect(built).not.toBeNull();
    expect("distribution" in (built ?? {})).toBe(false);
    expect(JSON.stringify(built)).toBe(JSON.stringify(buildStudioSelection(INITIAL_FORM, DEFAULT_CLEARANCES)));
  });

  it("should return a null selection for an invalid topology (case 5)", () => {
    const [first, ...rest] = TWO_STRING_TWO_BUS.strings;
    const invalid: DistributionTopology = { ...TWO_STRING_TWO_BUS, strings: [{ ...first, bus: "B9" }, ...rest] };
    expect(buildStudioSelection({ ...INITIAL_FORM, distribution: invalid }, DEFAULT_CLEARANCES)).toBeNull();
  });

  it("should store a key-shuffled topology in schema key order (case 6)", () => {
    const shuffled = reverseKeys(TWO_STRING_TWO_BUS) as DistributionTopology;
    expect(JSON.stringify(shuffled)).not.toBe(JSON.stringify(TWO_STRING_TWO_BUS));
    const built = buildStudioSelection({ ...INITIAL_FORM, distribution: shuffled }, DEFAULT_CLEARANCES);
    expect(JSON.stringify(built)).toBe(JSON.stringify(sel));
  });

  it("should still reject an unknown top-level key (case 7)", () => {
    expect(studioSelectionSchema.safeParse({ ...sel, unknownKey: 1 }).success).toBe(false);
  });

  /** One drawn candidate, copied from the candidate() shape in scene-golden-inputs.ts (one rack). */
  const C: LayoutCandidate = {
    id: "c1", arrangement: "LINEAR", positions: [{ x: 1.5, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
    rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
    scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1, composite: 0.78 },
    effectiveRackWidth: 1, effectiveRackDepth: 0.6, violations: [], isValid: true,
  };
  const DRAWN = { result: { candidates: [C] }, selectedIndex: 0 };
  const plain = buildSaveNowPatch(DRAWN, INITIAL_FORM, DEFAULT_CLEARANCES, {});
  const carried = carryDistribution(plain ?? {}, TWO_STRING_TWO_BUS);

  it("should carry the topology byte-equal to a selection built with it (case 8)", () => {
    const withTopology = buildSaveNowPatch(
      DRAWN, { ...INITIAL_FORM, distribution: TWO_STRING_TWO_BUS }, DEFAULT_CLEARANCES, {},
    );
    expect(plain?.studioSelection).not.toBeNull();
    expect(JSON.stringify(carried)).toBe(JSON.stringify(withTopology));
  });

  it("should return the same patch for a null topology without the key, or without a selection (case 9)", () => {
    for (const p of [plain ?? {}, { sectorPreset: null }, { studioSelection: null }]) {
      expect(carryDistribution(p, null)).toBe(p);
    }
  });

  it("should remove the key for a null topology and keep every other key and its order (case 10)", () => {
    const out = carryDistribution(carried, null).studioSelection as Record<string, unknown>;
    expect("distribution" in out).toBe(false);
    const { distribution: _dropped, ...expected } = carried.studioSelection as Record<string, unknown>;
    expect(JSON.stringify(out)).toBe(JSON.stringify(expected));
  });

  it("should carry a key-shuffled topology in schema key order (case 11)", () => {
    const shuffled = reverseKeys(TWO_STRING_TWO_BUS) as DistributionTopology;
    expect(JSON.stringify(carryDistribution(plain ?? {}, shuffled))).toBe(JSON.stringify(carried));
  });

  it("should replace only the topology when saving a topology over a stored selection (case 12)", () => {
    const t2 = removeFeeder(TWO_STRING_TWO_BUS, "F3");
    expect(distributionTopologySchema.safeParse(t2).success).toBe(true);
    const stored = JSON.parse(JSON.stringify(sel)) as Record<string, unknown>;
    const out = topologySavePatch(stored, t2)?.studioSelection as Record<string, unknown>;
    const { distribution: outTopology, ...outRest } = out;
    const { distribution: _old, ...storedRest } = stored;
    expect(JSON.stringify(outRest)).toBe(JSON.stringify(storedRest));
    expect(outTopology).toEqual(t2);
  });

  it.each([null, {}, { designMode: "x" }])("should return null for a base that fails the schema: %j (case 13)", (base) => {
    expect(topologySavePatch(base, TWO_STRING_TWO_BUS)).toBeNull();
  });

  it("should keep every save text free of digits and rating claims (case 14)", () => {
    for (const text of Object.values(TOPOLOGY_SAVE_TEXT)) {
      expect(text).not.toMatch(/\d/);
      expect(text).not.toMatch(/coordinated|compliant/i);
    }
  });
});
