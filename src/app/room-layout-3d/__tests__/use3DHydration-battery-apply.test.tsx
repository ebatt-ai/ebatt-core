// @vitest-environment jsdom
/**
 * EBATT-270 Sprint 2 — use3DHydration battery form-apply.
 *
 * Sprint 1 plumbed the selected battery's snapshot into
 * hydrateRoomLayout3DFromProject (calculator-hydrate.ts). Sprint 2 applies the
 * resulting dimension/voltage fields to the design form. These tests exercise the
 * ProjectContext hydration effect via renderHook with spied setForm/setMode and a
 * real ProjectContext fixture (the real hydrate fn runs — no mock), asserting:
 *
 *   1. snapshot present  -> batteryWidth/Depth/Height + nominalVoltage applied as strings
 *   2. no snapshot       -> battery form fields untouched (INITIAL_FORM defaults preserved)
 *   3. battery-only, no room dims -> setMode("design") NOT called (mode stays dim-gated)
 *   4. partial snapshot (blockVoltageV only, dims null) -> only nominalVoltage applied
 *
 * EBATT-541 Sprint 3 adds the catalog-gated room + studio selection restore
 * (effect 2): one setForm once the catalog settles, a stale cabinet id left out,
 * a stored or held "dc" mode never overwritten, malformed/null selections giving
 * the room only, and an omitted catalog treated as loaded.
 *
 * EBATT-634 Sprint 3 (#1119) adds block-voltage provenance: a URL or prefill
 * derives the block voltage only from its own block count (marked "derived"),
 * never from the form's default count, and the project snapshot marks its value
 * "catalog".
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";

import { deriveBlockVoltage, use3DHydration } from "../use3DHydration";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import type { StudioCatalogIds } from "../studio-selection";
import type { StudioSelection } from "@/lib/project-context/schemas";
import type {
  ProjectContext,
  WorkflowStage,
  StageStatus,
  BatterySnapshot,
  SelectedBattery,
} from "@/lib/project-context/types";

/** Full BatterySnapshot fixture (mirrors the Sprint 1 hydrate test). */
function makeSnapshot(overrides: Partial<BatterySnapshot> = {}): BatterySnapshot {
  return {
    batteryId: "bat-123",
    model: "PowerBlock 12-100",
    manufacturer: "Acme",
    chemistry: "VRLA",
    blockVoltageV: 12,
    cellCount: 6,
    capacityAh: 100,
    dimensionsMm: { lengthMm: 400, widthMm: 170, heightMm: 220 },
    weightKg: 32,
    capturedAt: "2026-06-01T00:00:00Z",
    ...overrides,
  };
}

function makeProject(overrides: Partial<ProjectContext> = {}): ProjectContext {
  return {
    id: "test-id",
    userId: "u1",
    name: "Test",
    projectCode: "PRJ-FIXTURE",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    archivedAt: null,
    stage: 1 as WorkflowStage,
    stageStatuses: {
      1: "not-started", 2: "not-started", 3: "not-started", 4: "not-started",
      5: "not-started", 6: "not-started", 7: "not-started", 8: "not-started",
      9: "not-started", 10: "not-started",
    } as Record<WorkflowStage, StageStatus>,
    projectType: "battery",
    application: null,
    location: {
      country: null, region: null, lat: null, lng: null,
      altitudeM: null, seismicZone: null,
    },
    systemVoltageV: null,
    loadProfile: { presetId: null, steps: [] },
    backupTimeMinutes: null,
    temperatureRangeC: null,
    redundancy: null,
    standards: [],
    chemistryPreference: null,
    seismicZone: null,
    ieee485Result: null,
    dcSystemResult: null,
    h2VentResult: null,
    selectedBattery: {
      batteryId: null,
      userBatteryId: null,
      quantity: null,
      seriesGroups: null,
      parallelGroups: null,
    },
    shortlistBatteryIds: [],
    riskAssessment: null,
    escalationStatus: null,
    escalationId: null,
    rfqId: null,
    rfqStatus: null,
    manufacturersInvited: [],
    normalisedQuoteIds: [],
    selectedQuoteId: null,
    roomDimensions: { lengthM: null, widthM: null, heightM: null },
    cabinetPlacements: [],
    clearanceValidation: null,
    h2ZoneResult: null,
    layoutArtifacts: {},
    ventPorts: [],
    ventilationResult: null,
    sectorPreset: null,
    selectedCandidateIndex: null,
    placementOverrides: null,
    drawingSet: null,
    documentRegisterId: null,
    designPackageId: null,
    complianceChecklistItems: [],
    hybridTopology: null,
    hybridSimulationId: null,
    hybridOptimisationId: null,
    hybridSelectedDesign: null,
    primaryConversationId: null,
    pinnedArtifactIds: [],
    versionLabel: null,
    parentVersionId: null,
    ...overrides,
  };
}

function withBattery(snapshot: BatterySnapshot | null, batteryId = "bat-123"): SelectedBattery {
  return {
    batteryId,
    userBatteryId: null,
    quantity: null,
    seriesGroups: null,
    parallelGroups: null,
    snapshot,
  };
}

/** Applies every captured setForm updater, in order, onto `from`. */
function mergeCalls(setForm: ReturnType<typeof vi.fn>, from: FormState): FormState {
  let merged: FormState = { ...from };
  for (const call of setForm.mock.calls) {
    const updater = call[0] as React.SetStateAction<FormState>;
    merged = typeof updater === "function" ? updater(merged) : updater;
  }
  return merged;
}

interface HydrateOptions {
  /** EBATT-541: passed through only when the key is present (omitted ⇒ pre-EBATT-541 call shape). */
  catalog?: StudioCatalogIds | null;
  /** The form the updaters are merged onto (default INITIAL_FORM). */
  prev?: FormState;
}

/**
 * Renders the hook against `project` and returns the merged form FormState
 * (INITIAL_FORM with all captured setForm updates applied) plus the spies.
 * setForm receives an updater `(prev) => ({...prev, ...updates})`; applying it to
 * INITIAL_FORM reproduces exactly the form the user would see post-hydration.
 * `rerender({ catalog })` re-runs the hook with a new catalog (EBATT-541 case 2).
 */
function hydrate(project: ProjectContext | null, opts: HydrateOptions = {}) {
  const setForm = vi.fn();
  const setMode = vi.fn();
  const setHydratedBattery = vi.fn();
  const withCatalog = "catalog" in opts;

  const { result, rerender } = renderHook(
    (p: { catalog?: StudioCatalogIds | null }) =>
      use3DHydration({
        project,
        form: INITIAL_FORM,
        setForm: setForm as unknown as React.Dispatch<React.SetStateAction<FormState>>,
        setMode: setMode as unknown as React.Dispatch<React.SetStateAction<"fixtures" | "design">>,
        setHydratedBattery,
        ...(withCatalog ? { catalog: p.catalog } : {}),
      }),
    { initialProps: { catalog: opts.catalog } },
  );

  const merged = mergeCalls(setForm, opts.prev ?? INITIAL_FORM);
  return { merged, setForm, setMode, setHydratedBattery, result, rerender };
}

/** EBATT-541: the #1141 J5 selection (XL Outdoor 44U + Data Centre), as Sprint 1 case 2. */
const J5: StudioSelection = {
  designMode: "cabinet",
  cabinetMode: "library",
  cabinetId: "cab-telecom-xl",
  clearancePreset: "data_centre",
  clearancesMm: { aboveTerminals: 300, rear: 50, side: 50, betweenBlocks: 15, shelfThickness: 10 },
  customCabinetMm: null,
  includeCharger: false,
  rackFrameId: null,
  seismicRequirement: null,
};

const CATALOG: StudioCatalogIds = { enclosed: ["cab-telecom-xl", "cab-a"], rackFrames: [] };
const ROOM = { lengthM: 6, widthM: 8, heightM: 3 };

/** The room + J5 selection fields every successful restore produces. */
function expectJ5Restored(form: FormState): void {
  expect(form.roomLength).toBe("6");
  expect(form.roomWidth).toBe("8");
  expect(form.roomHeight).toBe("3");
  expect(form.cabinetId).toBe("cab-telecom-xl");
  expect(form.cabinetMode).toBe("library");
  expect(form.designMode).toBe("cabinet");
  expect(form.clearancePreset).toBe("data_centre");
  expect(form.terminalClearance).toBe("300");
  expect(form.rearClearance).toBe("50");
  expect(form.sideClearance).toBe("50");
  expect(form.betweenBlocks).toBe("15");
  expect(form.shelfThickness).toBe("10");
}

describe("use3DHydration — EBATT-270 Sprint 2 battery form-apply", () => {
  it("applies width/depth/height/nominalVoltage as strings when a snapshot is present", () => {
    const project = makeProject({
      selectedBattery: withBattery(makeSnapshot()),
    });
    const { merged } = hydrate(project);

    // dimensionsMm: { lengthMm: 400, widthMm: 170, heightMm: 220 }
    // axis map: widthMm->batteryWidth, lengthMm->batteryDepth, heightMm->batteryHeight
    expect(merged.batteryWidth).toBe("170");
    expect(merged.batteryDepth).toBe("400");
    expect(merged.batteryHeight).toBe("220");
    expect(merged.batteryNominalVoltage).toBe("12");
  });

  it("leaves battery form fields at INITIAL_FORM defaults when there is no snapshot", () => {
    const project = makeProject({
      selectedBattery: withBattery(null),
    });
    const { merged } = hydrate(project);

    expect(merged.batteryWidth).toBe(INITIAL_FORM.batteryWidth);
    expect(merged.batteryDepth).toBe(INITIAL_FORM.batteryDepth);
    expect(merged.batteryHeight).toBe(INITIAL_FORM.batteryHeight);
    expect(merged.batteryNominalVoltage).toBe(INITIAL_FORM.batteryNominalVoltage);
  });

  it("leaves battery form fields untouched and does not switch mode when project is null", () => {
    const { merged, setForm, setMode } = hydrate(null);

    expect(setForm).not.toHaveBeenCalled();
    expect(setMode).not.toHaveBeenCalled();
    expect(merged).toEqual(INITIAL_FORM);
  });

  it("does NOT call setMode('design') for a battery-only snapshot with null room dims", () => {
    const project = makeProject({
      roomDimensions: { lengthM: null, widthM: null, heightM: null },
      selectedBattery: withBattery(makeSnapshot()),
    });
    const { setMode } = hydrate(project);

    expect(setMode).not.toHaveBeenCalled();
  });

  it("applies only nominalVoltage for a partial snapshot (blockVoltageV, dims null)", () => {
    // Legacy/partial rows may carry no dimensionsMm; hydrate guards with `?? null`.
    const partial = makeSnapshot({
      dimensionsMm: null as unknown as BatterySnapshot["dimensionsMm"],
      blockVoltageV: 48,
    });
    const project = makeProject({
      selectedBattery: withBattery(partial),
    });
    const { merged } = hydrate(project);

    expect(merged.batteryNominalVoltage).toBe("48");
    // Dimension fields stay at INITIAL_FORM defaults (no snapshot dims to apply).
    expect(merged.batteryWidth).toBe(INITIAL_FORM.batteryWidth);
    expect(merged.batteryDepth).toBe(INITIAL_FORM.batteryDepth);
    expect(merged.batteryHeight).toBe(INITIAL_FORM.batteryHeight);
  });

  // EBATT-270 Sprint 3: the hydrated battery identity is surfaced for the picker card.
  it("calls setHydratedBattery once with the 5 display fields + dims/voltage when a snapshot is present", () => {
    const project = makeProject({
      selectedBattery: withBattery(makeSnapshot()),
    });
    const { setHydratedBattery } = hydrate(project);

    expect(setHydratedBattery).toHaveBeenCalledTimes(1);
    expect(setHydratedBattery).toHaveBeenCalledWith({
      model: "PowerBlock 12-100",
      manufacturer: "Acme",
      chemistry: "VRLA",
      capacityAh: 100,
      weightKg: 32,
      // axis map: widthMm->widthMm, lengthMm->depthMm, heightMm->heightMm
      widthMm: 170,
      depthMm: 400,
      heightMm: 220,
      nominalVoltageV: 12,
    });
  });

  it("does NOT call setHydratedBattery when there is no snapshot", () => {
    const project = makeProject({
      selectedBattery: withBattery(null),
    });
    const { setHydratedBattery } = hydrate(project);

    expect(setHydratedBattery).not.toHaveBeenCalled();
  });
});

describe("use3DHydration — EBATT-541 Sprint 3 studio selection restore", () => {
  it("case 1: applies the room and the saved selection in one setForm once the catalog is loaded", () => {
    const project = makeProject({ roomDimensions: ROOM, studioSelection: J5 });
    const { merged, setForm, setMode, result } = hydrate(project, { catalog: CATALOG });

    expectJ5Restored(merged);
    expect(setMode).toHaveBeenCalledWith("design");
    expect(result.current.studioRestored).toBe(true);
    // One render: a single updater carries both the room and the cabinet.
    const oneCall = setForm.mock.calls
      .map((c) => (c[0] as (prev: FormState) => FormState)(INITIAL_FORM))
      .find((f) => f.roomLength === "6" && f.cabinetId === "cab-telecom-xl");
    expect(oneCall).toBeDefined();
  });

  it("case 2: waits for the catalog, then applies once and never again", () => {
    const project = makeProject({
      roomDimensions: ROOM,
      studioSelection: J5,
      selectedBattery: withBattery(makeSnapshot()),
    });
    const { merged, setForm, setMode, result, rerender } = hydrate(project, { catalog: null });

    expect(merged.roomLength).toBe(INITIAL_FORM.roomLength);
    expect(merged.cabinetId).toBe("");
    expect(merged.clearancePreset).toBe("custom");
    // Effect 1 (battery fields) is not gated on the catalog.
    expect(merged.batteryWidth).toBe("170");
    expect(setMode).not.toHaveBeenCalled();
    expect(result.current.studioRestored).toBe(false);

    rerender({ catalog: CATALOG });
    expectJ5Restored(mergeCalls(setForm, INITIAL_FORM));
    expect(result.current.studioRestored).toBe(true);

    const callsAfterRestore = setForm.mock.calls.length;
    rerender({ catalog: { enclosed: ["cab-a"], rackFrames: [] } });
    expect(setForm.mock.calls.length).toBe(callsAfterRestore);
  });

  it("case 3: leaves out a saved cabinet id that is no longer in the catalog", () => {
    const project = makeProject({
      roomDimensions: ROOM,
      studioSelection: { ...J5, cabinetId: "cab-gone" },
    });
    const { merged } = hydrate(project, { catalog: CATALOG });

    expect(merged.cabinetId).toBe("");
    expect(merged.clearancePreset).toBe("data_centre");
    expect(merged.terminalClearance).toBe("300");
    expect(merged.roomLength).toBe("6");
  });

  it.each([
    { label: "a stored dc mode is not restored", stored: "dc" as const, prevMode: "cabinet" as const, expected: "cabinet" },
    { label: "a held dc form is not overwritten", stored: "rack" as const, prevMode: "dc" as const, expected: "dc" },
  ])("case 4: $label", ({ stored, prevMode, expected }) => {
    const project = makeProject({
      roomDimensions: ROOM,
      studioSelection: { ...J5, designMode: stored },
    });
    const { merged } = hydrate(project, {
      catalog: CATALOG,
      prev: { ...INITIAL_FORM, designMode: prevMode },
    });

    expect(merged.designMode).toBe(expected);
    expect(merged.clearancePreset).toBe("data_centre");
  });

  it.each([
    { label: "malformed", stored: { designMode: "x" } },
    { label: "null", stored: null },
  ])("case 5: a $label selection applies the room only", ({ stored }) => {
    const project = makeProject({
      roomDimensions: ROOM,
      studioSelection: stored as unknown as StudioSelection | null,
    });
    const { merged, result } = hydrate(project, { catalog: CATALOG });

    expect(merged.roomLength).toBe("6");
    expect(merged.cabinetId).toBe("");
    expect(merged.clearancePreset).toBe("custom");
    expect(merged.terminalClearance).toBe("180");
    expect(merged.designMode).toBe("cabinet");
    expect(result.current.studioRestored).toBe(true);
  });

  it("case 6: an omitted catalog (pre-EBATT-541 call shape) applies on the first render", () => {
    const project = makeProject({ roomDimensions: ROOM, studioSelection: J5 });
    const { merged, result } = hydrate(project);

    expectJ5Restored(merged);
    expect(result.current.studioRestored).toBe(true);
  });
});

describe("use3DHydration — EBATT-634 block-voltage provenance", () => {
  const PREFILL_KEY = "ebatt:layout-prefill";

  // Required: the null-project case above asserts setForm is never called, so no
  // query string or prefill may outlive a case here.
  afterEach(() => {
    window.history.replaceState({}, "", "/");
    sessionStorage.clear();
  });

  it("case 1: should derive the block voltage from the URL's own count and mark it derived", () => {
    window.history.replaceState({}, "", "/design-studio?systemVoltage=108&batteryCount=18");
    const { merged, setMode } = hydrate(null);

    expect(merged.batteryNominalVoltage).toBe("6");
    expect(merged.batteryCount).toBe("18");
    expect(merged.batteryVoltageSource).toEqual({ kind: "derived", systemVoltageV: 108, blockCount: 18 });
    expect(setMode).toHaveBeenCalledWith("design");
  });

  it("case 2: should keep the default voltage, not divide by the form's default count, when the URL names no count", () => {
    window.history.replaceState({}, "", "/design-studio?systemVoltage=108");
    const { merged, setMode } = hydrate(null);

    expect(merged.batteryNominalVoltage).toBe(INITIAL_FORM.batteryNominalVoltage); // "2", not "13.5"
    expect(merged.batteryVoltageSource).toBeUndefined();
    expect(setMode).toHaveBeenCalledWith("design");
  });

  it("case 3: should derive the block voltage from the prefill's own count and consume the prefill", () => {
    sessionStorage.setItem(PREFILL_KEY, JSON.stringify({ systemVoltage: 48, batteryCount: 4, savedAt: Date.now() }));
    const { merged } = hydrate(null);

    expect(merged.batteryNominalVoltage).toBe("12");
    expect(merged.batteryVoltageSource).toEqual({ kind: "derived", systemVoltageV: 48, blockCount: 4 });
    expect(sessionStorage.getItem(PREFILL_KEY)).toBeNull();
  });

  it("case 4: should keep the default voltage when the prefill names no count, still opening design view", () => {
    sessionStorage.setItem(PREFILL_KEY, JSON.stringify({ systemVoltage: 48, savedAt: Date.now() }));
    const { merged, setMode } = hydrate(null);

    expect(merged.batteryNominalVoltage).toBe(INITIAL_FORM.batteryNominalVoltage);
    expect(merged.batteryVoltageSource).toBeUndefined();
    expect(setMode).toHaveBeenCalledWith("design");
  });

  it("case 5: should mark a project snapshot's block voltage as catalogue data", () => {
    const { merged } = hydrate(makeProject({ selectedBattery: withBattery(makeSnapshot()) }));

    expect(merged.batteryNominalVoltage).toBe("12");
    expect(merged.batteryVoltageSource).toEqual({ kind: "catalog", catalogV: 12 });
  });

  it.each(["0", "-3", "abc", undefined])("case 6: should derive nothing when the count is %s", (count) => {
    expect(deriveBlockVoltage(108, count)).toBeNull();
  });

  it("case 6b: should derive nothing from a non-finite system voltage, and not round a real quotient", () => {
    expect(deriveBlockVoltage(Infinity, "4")).toBeNull();
    expect(deriveBlockVoltage(Number.NaN, "4")).toBeNull();
    expect(deriveBlockVoltage(110, "8")).toEqual({
      batteryNominalVoltage: "13.75",
      batteryVoltageSource: { kind: "derived", systemVoltageV: 110, blockCount: 8 },
    });
  });
});
