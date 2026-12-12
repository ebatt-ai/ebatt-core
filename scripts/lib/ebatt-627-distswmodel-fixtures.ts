/**
 * EBATT-627 (DISTSWMODEL) §8.A probe fixtures and goldens, split out of verify-ebatt-627-distswmodel.ts to keep it
 * under 300 lines (the ebatt-624/626 scripts/lib precedent). Part of the probe set.
 *
 * Every value here is COPIED from a test, never imported from it and never re-captured: a mismatch is drift in this
 * file (fix the copy) or a regression (fix the code), never a reason to change a golden.
 *  - The studio forms copy studio-selection-distribution.test.ts PRE_CHANGE_FORMS (Sprint 2 case 1). INITIAL_FORM is
 *    inlined because DesignFormPanel.tsx is a React module a script must not import at runtime (the
 *    ebatt-624-enclui-persist-legs.ts rule); `FormState` is imported type-only.
 *  - cabinetBody copies distribution-drawings.test.ts cabinetBody() (Sprint 4), unparsed.
 *  - The SLD inputs copy single-line-diagram-golden.test.ts INPUTS (Sprint 2 case 8).
 */
import { DEFAULT_CLEARANCES } from "../../src/lib/3d/cabinet-templates";
import { data as optimal } from "../../src/lib/3d/fixtures/optimal";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../../src/app/room-layout-3d/equipment-mode";
import type { FormState } from "../../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import type { SLDLayoutInput } from "../../src/lib/drawings/sld-layout";

/** DesignFormPanel.tsx INITIAL_FORM, copied value for value. */
export const INITIAL_FORM: FormState = {
  roomLength: "5", roomWidth: "4", roomHeight: "3", cabinetId: "",
  batteryWidth: "137", batteryDepth: "228", batteryHeight: "213", batteryCount: "8", terminalClearance: "180",
  batteryNominalVoltage: "2", batteryWeightKg: "", cabinetMode: "library",
  customCabinetWidth: "800", customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3",
  customCompartments: "1", clearancePreset: "utility_standard", sectorPreset: "balanced", designMode: "cabinet",
  rackFrameId: "", seismicRequirement: "", includeCharger: false,
  rearClearance: String(DEFAULT_CLEARANCES.rear), sideClearance: String(DEFAULT_CLEARANCES.side),
  betweenBlocks: String(DEFAULT_CLEARANCES.between_blocks), shelfThickness: String(DEFAULT_CLEARANCES.shelf_thickness),
};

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
const BAT_FORM: FormState = { ...INITIAL_FORM, ...BATTERY_FIELDS, designMode: "equipment", equipment: BAT_EQ };
const CUSTOM_600 = {
  cabinetMode: "custom", customCabinetWidth: "600", customCabinetDepth: "600", customCabinetHeight: "1200",
  customWallThickness: "3", customCompartments: "1",
} as const;
const VALID_ROOM = { roomLength: "6", roomWidth: "8", roomHeight: "3" };

/** RA-627c: the EBATT-BUGFIX-1530 batteries form and the EBATT-624 separate-enclosures form. */
export const OLD_SAVE_FORMS: Record<"batteries" | "separate", FormState> = {
  batteries: BAT_FORM,
  separate: {
    ...BAT_FORM, ...VALID_ROOM, ...CUSTOM_600, batteryCount: "16",
    equipment: { ...BAT_EQ, batteryEnclosure: "separate", enclosureCount: "3" },
  },
};

/** studio-selection-distribution.test.ts PRE_CHANGE_SHA256 (captured on 86fa1cd7, before Sprint 2's hunks). */
export const OLD_SAVE_SHA256: Record<keyof typeof OLD_SAVE_FORMS, string> = {
  batteries: "c1f75ae0f1709dcc4b794e15b2c0ca7313a13616fc9b48415627c7b70f8a6bae",
  separate: "cd4d57318e8213364b7448a2d5eb2d2d8f2ec01b503daebff7ee7ad1e6cc8ba7",
};

/** CABINET_BODY: distribution-drawings.test.ts cabinetBody(), duplicated inline on purpose (the
 *  verify-rack-drawings-runtime.ts convention). A fresh object per call, so no leg shares a mutable body. */
export const cabinetBody = (): Record<string, unknown> => ({
  systemData: optimal,
  room: { roomLengthM: 4, roomWidthM: 3,
    cabinets: [{ rackId: "R1", role: "battery", xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }], ports: [] },
  electrical: {},
  issueDate: "2026-10-07",
});

/** distribution-drawings.test.ts CABINET_OUTPUT_SHA256: the composer's normalised cabinet output. Captured
 *  @ 1eed183a before the S-03 hunk; re-pinned by EBATT-749 (DOOR label moved into the swing, the only delta);
 *  re-pinned by EBATT-751 (vent bbox growth absent here, `ports: []`; viewports, scales, 10 mm frame, 190 pt
 *  strip, schedules column); re-pinned by EBATT-752 (views with vertical dimensions drop by the 2.475 pt tick
 *  reach); re-pinned by EBATT-753 (every view 5 mm inside the frame and above the strip); re-pinned by
 *  EBATT-758 (the 3D-01 sheet is no longer composed without a snapshot); re-pinned by EBATT-759 (S-02 BOM rows
 *  cover the header's five columns with spans on the payload and floor-loading rows, S-01 carries bomTitle);
 *  re-pinned by EBATT-BUGFIX-2373 (GA-plan cabinets, tags, hatches and y ticks mirrored north-up); re-pinned by
 *  EBATT-780 (CLEARANCE hatches clipped to the room, less every footprint, one per piece); re-pinned by
 *  EBATT-800 (no invented door: the corner-door ROOM polyline and its DOOR label leave every ga-plan);
 *  EBATT-806 (the 9.87 pt figure and the 14.8699 pt tier move every viewport and scaleNotation). */
export const CABINET_OUTPUT_SHA256 = "47d75a70c518ac5ab33d46e507439144b1bb6e070958b558aa1525eb006b9583";
/** The value before EBATT-800, recovered by distribution-drawings.test.ts's invented-door revert. Unused by legs. */
export const PRE_EBATT_800_CABINET_OUTPUT_SHA256 = "95522fbd5440b8ae7378ba7f1ff549d188a04d249555287c9d33ff24dea90e60";
/** The value before EBATT-780, recovered by distribution-drawings.test.ts's hatch-clip revert. Unused by legs. */
export const PRE_EBATT_780_CABINET_OUTPUT_SHA256 = "76c98f79a06b585c710ebbd575b97bc3e0ad4e682deffd7c52660fb6d88d3485";
/** The value before EBATT-BUGFIX-2373, recovered by distribution-drawings.test.ts's plan-mirror revert. Unused by legs. */
export const PRE_EBATT_BUGFIX_2373_CABINET_OUTPUT_SHA256 = "0c254d1906acc8f17a74c4b2ff87d02d3a9323067af38762a86714d058a71772";

/** single-line-diagram-golden.test.ts INPUTS. */
export const SLD_INPUTS: Record<string, SLDLayoutInput> = {
  vrla125: {
    systemVoltage: 125, batteryType: "vrla", cellsInSeries: 60,
    stringCapacity: 1250, requiredCellCapacity: 1147, peakCurrent: 850, avgCurrent: 425,
  },
  lithium48: {
    systemVoltage: 48, batteryType: "lithium", cellsInSeries: 24,
    stringCapacity: 200, requiredCellCapacity: 180, peakCurrent: 120, avgCurrent: 60,
  },
  vla250: {
    systemVoltage: 250, batteryType: "vla", cellsInSeries: 120,
    stringCapacity: 2000, requiredCellCapacity: 1800, peakCurrent: 1500, avgCurrent: 700,
  },
  vrla12NoPeak: {
    systemVoltage: 12, batteryType: "vrla", cellsInSeries: 6,
    stringCapacity: 100, requiredCellCapacity: 90, peakCurrent: 0, avgCurrent: 5,
  },
};

/** single-line-diagram-golden.test.ts GOLDEN_SHA256 (captured on 86fa1cd7). */
export const SLD_GOLDEN_SHA256: Record<keyof typeof SLD_INPUTS, string> = {
  vrla125: "db4751236c338b8cf791facd7dbafa5ddd5d74c96c4d33cb924ae6fb58197df2",
  lithium48: "6824ba62702090d181047dfe0bbaa0eae00ae4bc2edc834da6137d0e7b3cba2b",
  vla250: "e6acb74f245071124ff0460782e7685b29f1013bd95485c5536c384a0d4c0124",
  vrla12NoPeak: "461d36f87c0e440c4af4ffcfea73ccca820ef6389b020567f19458f81de0b6e5",
};
