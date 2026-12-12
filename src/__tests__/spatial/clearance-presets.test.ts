/**
 * EBATT-815 Sprint 1: the pure clearance-preset module and the studio's cited 100 mm default
 * (spec §4.1, §4.2, §4.5; plan P5 cases 1-5).
 *
 * Node env (the vitest default): this module is pure, and `INITIAL_FORM` is importable here the
 * same way studio-selection.test.ts imports it.
 */
import { describe, expect, it } from "vitest";

import {
  AISLE_DEPTH_FACTOR,
  AISLE_HELP,
  CLEARANCE_PRACTICE_NOTE,
  CLEARANCE_PRESETS,
  ENCLOSURE_VRLA_GAP_MIN_MM,
  ESCAPE_PATH_MIN_MM,
  REAR_SIDE_DEFAULT_HELP,
  STUDIO_DEFAULT_REAR_MM,
  STUDIO_DEFAULT_SIDE_MM,
  aisleWidthWarning,
  betweenBlocksWarning,
  isVrlaChemistry,
} from "@/lib/spatial/clearance-presets";
import { CLEARANCE_PRESET_KEYS } from "@/lib/project-context/schemas";
import { INITIAL_FORM } from "@/app/room-layout-3d/DesignFormPanel";

describe("EBATT-815 clearance presets", () => {
  it("should carry the practice-value note on every preset (case 1)", () => {
    for (const preset of Object.values(CLEARANCE_PRESETS)) {
      expect(preset.note).toBe(CLEARANCE_PRACTICE_NOTE);
    }
    expect(CLEARANCE_PRACTICE_NOTE.toLowerCase())
      .toContain("practice value; confirm against the manufacturer's installation manual");
  });

  it("should keep the preset key order pinned to CLEARANCE_PRESET_KEYS (case 2)", () => {
    expect(Object.keys(CLEARANCE_PRESETS)).toEqual([...CLEARANCE_PRESET_KEYS]);
  });

  it("should default rear/side to 100 mm and keep the Custom preset's other values (case 3)", () => {
    expect(STUDIO_DEFAULT_REAR_MM).toBe(100);
    expect(STUDIO_DEFAULT_SIDE_MM).toBe(100);
    expect(CLEARANCE_PRESETS.custom.rear).toBe(STUDIO_DEFAULT_REAR_MM);
    expect(CLEARANCE_PRESETS.custom.side).toBe(STUDIO_DEFAULT_SIDE_MM);
    expect(CLEARANCE_PRESETS.custom.above_terminals).toBe(180);
    expect(CLEARANCE_PRESETS.custom.between_blocks).toBe(10);
    expect(CLEARANCE_PRESETS.custom.shelf_thickness).toBe(10);
  });

  it("should make INITIAL_FORM the Custom preset at 100 mm and internally consistent (case 4)", () => {
    expect(INITIAL_FORM.clearancePreset).toBe("custom");
    expect(INITIAL_FORM.rearClearance).toBe("100");
    expect(INITIAL_FORM.sideClearance).toBe("100");
    const preset = CLEARANCE_PRESETS[INITIAL_FORM.clearancePreset];
    expect([
      INITIAL_FORM.rearClearance,
      INITIAL_FORM.sideClearance,
      INITIAL_FORM.terminalClearance,
      INITIAL_FORM.betweenBlocks,
      INITIAL_FORM.shelfThickness,
    ]).toEqual([
      String(preset.rear),
      String(preset.side),
      String(preset.above_terminals),
      String(preset.between_blocks),
      String(preset.shelf_thickness),
    ]);
  });

  it("should ship the Hoppecke Tab. 5-1 citation in the rendered string (case 5)", () => {
    expect(REAR_SIDE_DEFAULT_HELP).toContain("Hoppecke");
    expect(REAR_SIDE_DEFAULT_HELP).toContain("Tab. 5-1");
    expect(REAR_SIDE_DEFAULT_HELP).toContain("Battery to wall 100 mm");
  });

  it("should warn below 1.5 x the cell depth and stay silent at the requirement (Sprint 2 case 1)", () => {
    const warning = aisleWidthWarning(749, 500);
    expect(warning).not.toBeNull();
    expect(warning).toContain("749");
    expect(warning).toContain("750");
    expect(aisleWidthWarning(750, 500)).toBeNull();
    expect(aisleWidthWarning(760, 500)).toBeNull();
  });

  it("should name both numbers and stay silent without a usable pair (Sprint 2 case 2)", () => {
    const warning = aisleWidthWarning(700, 500);
    expect(warning).toContain("700");
    expect(warning).toContain("500");
    expect(warning).toContain("750");
    expect(warning).toContain("1.5 × cell depth");
    expect(aisleWidthWarning(700, null)).toBeNull();
    expect(aisleWidthWarning(null, 228)).toBeNull();
    expect(aisleWidthWarning(700, 0)).toBeNull();
    expect(aisleWidthWarning(700, -5)).toBeNull();
    expect(aisleWidthWarning(-1, 228)).toBeNull();
  });

  it("should make the 600 mm escape-path minimum absolute (amendment 9, T7)", () => {
    for (const warning of [aisleWidthWarning(599, null), aisleWidthWarning(599, 0)]) {
      expect(warning).not.toBeNull();
      expect(warning).toContain("600");
      expect(warning).toContain("10.4.1");
    }
    expect(aisleWidthWarning(600, null)).toBeNull();
    const warning = aisleWidthWarning(599, 228);
    expect(warning).toContain("600");
    expect(warning).toContain("10.4.1");
    expect(warning).not.toContain("1.5 × cell depth");
    expect(aisleWidthWarning(600, 228)).toBeNull();
  });

  it("should use a 1.5 cell-depth factor and pin both new minimums (Sprint 2 case 3, T9)", () => {
    expect(AISLE_DEPTH_FACTOR).toBe(1.5);
    expect(ESCAPE_PATH_MIN_MM).toBe(600);
    expect(ENCLOSURE_VRLA_GAP_MIN_MM).toBe(5);
  });

  it("should recognise only VRLA chemistry, tolerantly (T10)", () => {
    expect(isVrlaChemistry("VRLA")).toBe(true);
    expect(isVrlaChemistry("vrla")).toBe(true);
    expect(isVrlaChemistry("VLA")).toBe(false);
    expect(isVrlaChemistry("LiFePO4")).toBe(false);
    expect(isVrlaChemistry("")).toBe(false);
    expect(isVrlaChemistry(null)).toBe(false);
    expect(isVrlaChemistry(undefined)).toBe(false);
  });

  it("should warn on an enclosure-VRLA gap below 5 mm only (T11)", () => {
    const warning = betweenBlocksWarning(4, true, true);
    expect(warning).not.toBeNull();
    expect(warning).toContain("4");
    expect(warning).toContain("5 mm");
    expect(warning).toContain("10.3.1");
    expect(betweenBlocksWarning(5, true, true)).toBeNull();
    expect(betweenBlocksWarning(6, true, true)).toBeNull();
    expect(betweenBlocksWarning(4, false, true)).toBeNull();
    expect(betweenBlocksWarning(4, true, false)).toBeNull();
    expect(betweenBlocksWarning(null, true, true)).toBeNull();
    expect(betweenBlocksWarning(Number.NaN, true, true)).toBeNull();
    expect(betweenBlocksWarning(-1, true, true)).toBeNull();
  });

  it("should ship the EBATT-820 aisle help exactly, without ever saying ruling (T12)", () => {
    expect(AISLE_HELP).toBe(
      "EN 50272-2:2001 cl. 10.4.1 gives a 600 mm escape-path minimum. Hoppecke Tab. 5-1 recommends an aisle of at least " +
      "1.5 × cell depth (citing IEC 62485-2), and EN 50272-2:2001 Note 1 recommends 1.5 × cell width or 1,200 mm. " +
      "Hoppecke's 500 mm reading is unconfirmed. These are warnings only; nothing is enforced.",
    );
    expect(AISLE_HELP).toContain("1.5 × cell depth");
    expect(AISLE_HELP).toContain("500 mm");
    expect(AISLE_HELP).toContain("600 mm");
    expect(AISLE_HELP).toContain("unconfirmed");
    expect(AISLE_HELP).toContain("1,200 mm");
    expect(AISLE_HELP).toContain("nothing is enforced");
    expect(AISLE_HELP.toLowerCase()).not.toContain("ruling");
  });
});
