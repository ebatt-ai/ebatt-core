// @vitest-environment jsdom
/**
 * EBATT-329 Sprint 1 — Cosmic H₂ calculator ProjectContext write-back +
 * Request-quote parity (transcribed from the IEEE 485 sibling).
 *
 * Mock scaffold copied from h2-save-chip.test.tsx (which already mocks both
 * useProjectContext and useActiveProject), extended with:
 *   - a STABLE apiResult reference (hoisted) so the write-back ref-guard can be
 *     exercised across re-renders (the real hook holds apiResult in state),
 *   - patchContext / advanceStage spies on the useProjectContext mock,
 *   - a `throws` toggle so the no-provider path can be driven,
 *   - a global fetch mock for the Request-quote POST.
 *
 * Cases (spec §5 Sprint 1 / plan Phase 4):
 *   1. Active project + apiResult → patchContext fires exactly once with a patch
 *      carrying h2VentResult and no stageStatuses; advanceStage(4).
 *   2. Re-render with the SAME apiResult object → write-back does NOT re-fire.
 *   3. No provider (useProjectContext throws, useActiveProject→null) → the
 *      component renders results without throwing; no patchContext call.
 *   4. After apiResult, "Request quote" is visible; clicking it POSTs
 *      /api/v1/quotes with a body whose parsed sourceDataJson.calculationType
 *      === "h2_venting".
 *
 * EBATT-543 Sprint 2 (pre-fill from the project, D-3/D-5/D-9). The scaffold adds
 * hoisted setter spies, a `hookOverrides` spread last into the hook mock and an
 * `authMock.isAuthenticated` toggle; the defaults reproduce cases 1-4 unchanged.
 *   5. Signed in, not interacted, project with an IEEE result and a room → the
 *      held values are set, setHasUserInteracted(true), and the
 *      h2-prefill-source note names the IEEE 485 result and the room.
 *   6. Same, but the user already interacted → no setter, no note.
 *   7. Same, but signed out → no setter, no note.
 *   8. A pre-filled open whose values equal the form, then a result → no
 *      patchContext and no advanceStage (opening never writes, D-5).
 *   9. Continuing 8: the user changes an input and a new result arrives →
 *      patchContext once and advanceStage(4) once.
 *
 * EBATT-543 Sprint 3 (D-1, D-6, D-7). Case 1 now expects h2VentResult to carry
 * the form as `inputs`.
 *  10. After a pre-filled open the user changes the room length → the written
 *      patch carries roomDimensions and h2VentResult.inputs.
 *  11. Only a non-room input changes → h2VentResult.inputs, no roomDimensions.
 *  12. A pre-filled open with no change, then Save → patchContext once with
 *      h2VentResult.inputs, and saveDraft against the active project.
 *  13. Save with no active project (attach path) → no patchContext call.
 *
 * EBATT-783 Sprint 2 (tests 18–19). Case 4 also asserts the body has no projectId.
 *  14. Active project → the "Request quote" POST body carries projectId, chemistry
 *      VRLA (the mock's batteryType) and neither minCapacityAh nor systemVoltage
 *      (amendment 2: an H2 RFQ carries chemistry only).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { H2VentingCalculatorState } from "@/hooks/useH2VentingCalculatorState";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// Fast, deterministic stand-ins for the lazy PDF pipeline.
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () => Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/HydrogenVentingPDFReport", () => ({
  HydrogenReport: () => null,
}));

// ── Stable apiResult reference so the write-back ref-guard (keyed to object
//    identity) is exercisable across re-renders. ──
const apiResultMock = vi.hoisted(() => ({
  value: { calculationType: "h2_venting", ventilationFlow: 12.345 } as unknown,
}));

// ── EBATT-543: overrides spread last into the hook mock, and setter spies that
//    survive re-renders (the mock otherwise builds fresh vi.fn()s every render). ──
const hookOverrides = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const PREFILL_SETTERS = vi.hoisted(() => [
  "setBatteryType", "setChargingMethod", "setNumCells", "setBatteryCapacity",
  "setDilutionFactor", "setLength", "setWidth", "setHeight", "setVentilationType",
  "setFanFlowMargin", "setFansInParallel", "setFanRedundancy", "setHeightDifference",
  "setUseStackEffect", "setDeltaT", "setAmbientTemp", "setAltitude", "setHasUserInteracted",
] as const);
const setterSpies = vi.hoisted(
  () => Object.fromEntries(PREFILL_SETTERS.map((name) => [name, vi.fn()])) as Record<
    (typeof PREFILL_SETTERS)[number],
    ReturnType<typeof vi.fn>
  >,
);
const authMock = vi.hoisted(() => ({ isAuthenticated: false }));

// ── Calculator-state hook (shape copied from h2-save-chip.test) ──
const baseResults = vi.hoisted(() => ({
  roomVolume: "60.0",
  hydrogenProduction: "0.001234",
  naturalVentFlow: "12.345",
  forcedVentFlow: "0.000",
  naturalAirChanges: "0.2100",
  forcedAirChanges: "0.0000",
  apertureArea: "150.0",
  standardApertureArea: "150.0",
  requiredDiameter: "13.8",
  adjustedOneFanFlow: "0.000",
  perFanFlow: "0.000",
  totalFansWithRedundancy: "1",
  isCompliant: true,
  safetyMargin: "50.0",
  safetyStatus: "safe" as const,
  recommendations: ["Maintain natural ventilation openings."],
  forcedVentilationNeeded: false,
}));

vi.mock("@/hooks/useH2VentingCalculatorState", () => ({
  useH2VentingCalculatorState: (): H2VentingCalculatorState =>
    ({
      batteryType: "VRLA",
      chargingMethod: "Float",
      numCells: "24",
      batteryCapacity: "100",
      dilutionFactor: "2",
      length: "5",
      width: "4",
      height: "3",
      batteryVolume: "0.2",
      ventilationType: "Natural",
      fanFlowRate: "0",
      fanFlowMargin: "20",
      fansInParallel: "1",
      fanRedundancy: "1",
      heightDifference: "1.5",
      useStackEffect: false,
      deltaT: "5",
      ambientTemp: "25",
      altitude: "0",
      // Stable reference (see apiResultMock) so re-renders keep identity.
      apiResult: apiResultMock.value,
      isCalculating: false,
      apiError: null,
      hasUserInteracted: true,
      setFanFlowRate: vi.fn(),
      ...setterSpies,
      isAuthenticatedRef: { current: false },
      results: baseResults,
      withInteraction:
        <T,>(setter: (v: T) => void) =>
        (v: T) =>
          setter(v),
      resetCalculator: vi.fn(),
      ...hookOverrides.value,
    }) as unknown as H2VentingCalculatorState,
}));

// ── Project context ──
// useActiveProject supplies the write-back's project DATA (.stage/.stageStatuses);
// useProjectContext supplies the ACTIONS (patchContext/advanceStage) and can be
// toggled to throw (no-provider case).
type ActiveProject = {
  id: string;
  name: string;
  stage: number;
  stageStatuses: Record<string, string>;
  // EBATT-543: the project-held values the pre-fill reads (loose shapes; the
  // component receives the mock through a cast).
  ieee485Result?: unknown;
  roomDimensions?: { lengthM: number | null; widthM: number | null; heightM: number | null };
  chemistryPreference?: string;
  temperatureRangeC?: { min: number; max: number };
  selectedBattery?: unknown;
  h2VentResult?: unknown;
} | null;

const activeProjectMock = vi.hoisted(() => ({ value: null as ActiveProject }));
const projectCtxMock = vi.hoisted(() => ({
  throws: false,
  value: {
    project: null as ActiveProject,
    patchContext: vi.fn(async () => {}),
    advanceStage: vi.fn(async () => {}),
    listProjects: vi.fn(async () => [] as unknown[]),
    activate: vi.fn(async () => {}),
    createProject: vi.fn(),
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => {
    if (projectCtxMock.throws) {
      throw new Error("useProjectContext must be used within <ProjectContextProvider>");
    }
    return projectCtxMock.value;
  },
  useActiveProject: () => activeProjectMock.value,
}));

// ── Auto-save hook (inert; the SaveChip wiring is EBATT-328, not this sprint) ──
const autoSaveMock = vi.hoisted(() => ({
  value: {
    saved: null as null | { docNumber: string; revisionLetter: string },
    isSaving: false,
    banner: null as unknown,
    saveDraft: vi.fn(),
    saveProUpgrade: vi.fn(),
  },
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => autoSaveMock.value,
  predictNextRevisionLetter: () => "B",
}));

// ── PDF-download hook + tier modal stubbed inert (out of these cases' scope) ──
vi.mock("@/hooks/useAuthenticatedPDFDownload", () => ({
  useAuthenticatedPDFDownload: () => ({
    authentication: { isAuthenticated: authMock.isAuthenticated, user: null },
    credits: { balance: 0, loading: false, error: null },
    isGenerating: false,
    error: null,
    showTierSelection: false,
    availableTiers: [],
    selectedTier: null,
    initiateDownload: vi.fn(),
    selectTier: vi.fn(),
    confirmDownload: vi.fn(),
    handleAuthenticationRequired: vi.fn(),
    closeTierSelection: vi.fn(),
  }),
}));
vi.mock("@/components/tools/TierSelectionModal", () => ({
  TierSelectionModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="tier-selection-modal" /> : null,
}));
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import { CosmicHydrogenVentingCalculator } from "@/components/tools/CosmicHydrogenVentingCalculator";

beforeEach(() => {
  activeProjectMock.value = null;
  projectCtxMock.throws = false;
  projectCtxMock.value.project = null;
  projectCtxMock.value.patchContext = vi.fn(async () => {});
  projectCtxMock.value.advanceStage = vi.fn(async () => {});
  autoSaveMock.value.saved = null;
  autoSaveMock.value.isSaving = false;
  autoSaveMock.value.saveDraft = vi.fn();
  hookOverrides.value = {};
  authMock.isAuthenticated = false;
  // vi.restoreAllMocks() does not clear vi.fn() call history (vitest 3+).
  Object.values(setterSpies).forEach((spy) => spy.mockClear());
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Cosmic H₂ — ProjectContext write-back + Request-quote (EBATT-329 Sprint 1)", () => {
  it("case 1: active project + apiResult → patchContext once (h2VentResult, no stageStatuses) and advanceStage(4)", async () => {
    activeProjectMock.value = {
      id: "proj-1",
      name: "H2-ALPHA",
      stage: 3,
      stageStatuses: { 1: "complete", 2: "touched" },
    };
    projectCtxMock.value.project = activeProjectMock.value;

    render(<CosmicHydrogenVentingCalculator />);

    const patchContext = projectCtxMock.value.patchContext as ReturnType<typeof vi.fn>;
    const advanceStage = projectCtxMock.value.advanceStage as ReturnType<typeof vi.fn>;

    await waitFor(() => expect(patchContext).toHaveBeenCalledTimes(1));
    const patch = patchContext.mock.calls[0][0] as {
      h2VentResult: unknown;
    };
    expect(patch.h2VentResult).toMatchObject(apiResultMock.value as Record<string, unknown>);
    expect((patch.h2VentResult as { inputs: { numCells: string } }).inputs.numCells).toBe("24");
    expect(patch).not.toHaveProperty("roomDimensions");
    expect(patch).not.toHaveProperty("stageStatuses");

    await waitFor(() => expect(advanceStage).toHaveBeenCalledTimes(1));
    expect(advanceStage).toHaveBeenCalledWith(4);
  });

  it("case 2: re-render with the same apiResult does not re-fire the write-back", async () => {
    activeProjectMock.value = {
      id: "proj-2",
      name: "H2-BETA",
      stage: 3,
      stageStatuses: {},
    };
    projectCtxMock.value.project = activeProjectMock.value;

    const { rerender } = render(<CosmicHydrogenVentingCalculator />);
    const patchContext = projectCtxMock.value.patchContext as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(patchContext).toHaveBeenCalledTimes(1));

    await act(async () => {
      rerender(<CosmicHydrogenVentingCalculator />);
    });

    // Ref-guard keyed to apiResult identity → still exactly one call.
    expect(patchContext).toHaveBeenCalledTimes(1);
  });

  it("case 3: no provider (useProjectContext throws) → renders results, no patchContext call", () => {
    projectCtxMock.throws = true;
    activeProjectMock.value = null;

    expect(() => render(<CosmicHydrogenVentingCalculator />)).not.toThrow();

    // The result block rendered (Request-quote button + save chip are present).
    expect(screen.getByRole("button", { name: "Request quote" })).toBeInTheDocument();
    expect(screen.getByTestId("h2-save-chip")).toBeInTheDocument();
    // The throwing hook was swallowed → no write-back attempted.
    const patchContext = projectCtxMock.value.patchContext as ReturnType<typeof vi.fn>;
    expect(patchContext).not.toHaveBeenCalled();
  });

  it("case 4: clicking 'Request quote' POSTs /api/v1/quotes with sourceDataJson.calculationType === 'h2_venting'", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ result: { id: "quote-1" } }),
    })) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    render(<CosmicHydrogenVentingCalculator />);

    const button = screen.getByRole("button", { name: "Request quote" });
    expect(button).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(button);
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("/api/v1/quotes");
    const body = JSON.parse((init as { body: string }).body) as Record<string, unknown> & {
      sourceType: string;
      sourceDataJson: string;
      title: string;
    };
    expect(body.sourceType).toBe("h2_venting_calculator");
    const sourceData = JSON.parse(body.sourceDataJson) as { calculationType: string };
    expect(sourceData.calculationType).toBe("h2_venting");
    // EBATT-783 test 19: no active project → no projectId key on the wire.
    expect("projectId" in body).toBe(false);
  });
});

// ── EBATT-543 Sprint 2: pre-fill from the project; opening writes nothing ──
const PREFILL_PROJECT = {
  id: "proj-543",
  name: "ZR-108",
  stage: 3,
  stageStatuses: {},
  ieee485Result: { cellsInSeries: 54, requiredCellCapacity: 320 },
  roomDimensions: { lengthM: 6, widthM: 8, heightM: 3 },
  chemistryPreference: "VRLA",
  temperatureRangeC: { min: 15, max: 30 },
};

function openWith(project: NonNullable<ActiveProject>, signedIn: boolean): void {
  activeProjectMock.value = project;
  projectCtxMock.value.project = project;
  authMock.isAuthenticated = signedIn;
}

function expectNoSetterCalled(): void {
  for (const spy of Object.values(setterSpies)) expect(spy).not.toHaveBeenCalled();
}

describe("Cosmic H₂ — pre-fill from the project (EBATT-543 Sprint 2)", () => {
  it("case 5: signed in, not interacted → sets the held values, starts a calculation and shows the source note", async () => {
    hookOverrides.value = { hasUserInteracted: false, apiResult: null };
    openWith(PREFILL_PROJECT, true);

    render(<CosmicHydrogenVentingCalculator />);

    await waitFor(() => expect(setterSpies.setHasUserInteracted).toHaveBeenCalledWith(true));
    expect(setterSpies.setNumCells).toHaveBeenCalledWith("54");
    expect(setterSpies.setBatteryCapacity).toHaveBeenCalledWith("320");
    expect(setterSpies.setLength).toHaveBeenCalledWith("6");
    expect(setterSpies.setWidth).toHaveBeenCalledWith("8");
    expect(setterSpies.setHeight).toHaveBeenCalledWith("3");
    expect(setterSpies.setAmbientTemp).toHaveBeenCalledWith("30");
    expect(await screen.findByTestId("h2-prefill-source")).toHaveTextContent(
      "From the project: cells and capacity (IEEE 485 result), room.",
    );
  });

  it("case 6: the user already interacted → no setter is called and no note is shown", async () => {
    hookOverrides.value = { hasUserInteracted: true, apiResult: null };
    openWith(PREFILL_PROJECT, true);

    render(<CosmicHydrogenVentingCalculator />);
    await act(async () => {});

    expectNoSetterCalled();
    expect(screen.queryByTestId("h2-prefill-source")).toBeNull();
  });

  it("case 7: signed out → no setter is called and no note is shown", async () => {
    hookOverrides.value = { hasUserInteracted: false, apiResult: null };
    openWith(PREFILL_PROJECT, false);

    render(<CosmicHydrogenVentingCalculator />);
    await act(async () => {});

    expectNoSetterCalled();
    expect(screen.queryByTestId("h2-prefill-source")).toBeNull();
  });

  it("cases 8-9: a pre-filled open never writes; the first result after a change is written and advances the stage", async () => {
    hookOverrides.value = { hasUserInteracted: false, apiResult: null };
    openWith(
      {
        ...PREFILL_PROJECT,
        ieee485Result: { cellsInSeries: 24, requiredCellCapacity: 100 },
        roomDimensions: { lengthM: 5, widthM: 4, heightM: 3 },
        temperatureRangeC: { min: 20, max: 25 },
      },
      true,
    );
    const patchContext = projectCtxMock.value.patchContext as ReturnType<typeof vi.fn>;
    const advanceStage = projectCtxMock.value.advanceStage as ReturnType<typeof vi.fn>;

    const { rerender } = render(<CosmicHydrogenVentingCalculator />);
    await act(async () => {});
    // The held values equal the form: nothing to recalculate.
    expect(setterSpies.setHasUserInteracted).not.toHaveBeenCalled();
    expect(screen.getByTestId("h2-prefill-source")).toBeInTheDocument();

    // Case 8: a result for the opened form is displayed, not written.
    hookOverrides.value = {
      hasUserInteracted: true,
      apiResult: { calculationType: "h2_venting", ventilationFlow: 1 },
    };
    await act(async () => {
      rerender(<CosmicHydrogenVentingCalculator />);
    });
    expect(patchContext).not.toHaveBeenCalled();
    expect(advanceStage).not.toHaveBeenCalled();

    // Case 9: the user changes an input; the next result is written.
    hookOverrides.value = {
      hasUserInteracted: true,
      numCells: "30",
      apiResult: { calculationType: "h2_venting", ventilationFlow: 2 },
    };
    await act(async () => {
      rerender(<CosmicHydrogenVentingCalculator />);
    });
    expect(patchContext).toHaveBeenCalledTimes(1);
    expect(advanceStage).toHaveBeenCalledTimes(1);
    expect(advanceStage).toHaveBeenCalledWith(4);
  });
});

// ── EBATT-543 Sprint 3: inputs, room and Save write-back ──
// The project-held values equal the mock form (cases 8-9), so the pre-fill opens with it.
const DEFAULT_HELD_PROJECT = {
  ...PREFILL_PROJECT,
  ieee485Result: { cellsInSeries: 24, requiredCellCapacity: 100 },
  roomDimensions: { lengthM: 5, widthM: 4, heightM: 3 },
  temperatureRangeC: { min: 20, max: 25 },
};

type WrittenPatch = { h2VentResult: { inputs: Record<string, string> }; roomDimensions?: unknown };

/** A pre-filled open (no write), then the overrides and a new result on re-render. */
async function openThenResult(overrides: Record<string, unknown>): Promise<void> {
  hookOverrides.value = { hasUserInteracted: false, apiResult: null };
  openWith(DEFAULT_HELD_PROJECT, true);
  const { rerender } = render(<CosmicHydrogenVentingCalculator />);
  await act(async () => {});
  hookOverrides.value = {
    hasUserInteracted: true,
    apiResult: { calculationType: "h2_venting", ventilationFlow: 3 },
    ...overrides,
  };
  await act(async () => {
    rerender(<CosmicHydrogenVentingCalculator />);
  });
}

describe("Cosmic H₂ — inputs, room and Save write-back (EBATT-543 Sprint 3)", () => {
  it("case 10: a changed room length is written with the result and its inputs", async () => {
    await openThenResult({ length: "7" });
    const patchContext = projectCtxMock.value.patchContext as ReturnType<typeof vi.fn>;

    expect(patchContext).toHaveBeenCalledTimes(1);
    const patch = patchContext.mock.calls[0][0] as WrittenPatch;
    expect(patch.roomDimensions).toEqual({ lengthM: 7, widthM: 4, heightM: 3 });
    expect(patch.h2VentResult.inputs.length).toBe("7");
  });

  it("case 11: a non-room change writes inputs but no roomDimensions", async () => {
    await openThenResult({ numCells: "30" });
    const patchContext = projectCtxMock.value.patchContext as ReturnType<typeof vi.fn>;

    expect(patchContext).toHaveBeenCalledTimes(1);
    const patch = patchContext.mock.calls[0][0] as WrittenPatch;
    expect(patch.h2VentResult.inputs.numCells).toBe("30");
    expect(patch).not.toHaveProperty("roomDimensions");
  });

  it("case 12: Save after an unchanged pre-filled open files the result with its inputs", async () => {
    await openThenResult({});
    const patchContext = projectCtxMock.value.patchContext as ReturnType<typeof vi.fn>;
    expect(patchContext).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByTestId("h2-save-chip"));
    });

    await waitFor(() => expect(patchContext).toHaveBeenCalledTimes(1));
    const patch = patchContext.mock.calls[0][0] as WrittenPatch;
    expect(patch.h2VentResult.inputs).toMatchObject({ numCells: "24", length: "5" });
    expect(patch).not.toHaveProperty("roomDimensions");
    await waitFor(() =>
      expect(autoSaveMock.value.saveDraft).toHaveBeenCalledWith(expect.anything(), "proj-543"),
    );
  });

  it("case 13: Save with no active project opens the attach modal and writes nothing", async () => {
    authMock.isAuthenticated = true;
    render(<CosmicHydrogenVentingCalculator />);
    const patchContext = projectCtxMock.value.patchContext as ReturnType<typeof vi.fn>;

    await act(async () => {
      fireEvent.click(screen.getByTestId("h2-save-chip"));
    });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Save to a project")).toBeInTheDocument();
    expect(patchContext).not.toHaveBeenCalled();
  });
});

// ── EBATT-783 Sprint 2: the Request-quote draft is linked to the active project ──
describe("Cosmic H₂ — Request quote carries the project (EBATT-783 Sprint 2)", () => {
  it("case 14: active project → the POST body has projectId, chemistry VRLA and no capacity or voltage", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ result: { id: "quote-783" } }),
    })) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);
    activeProjectMock.value = { id: "proj-783", name: "H2-783", stage: 3, stageStatuses: {} };
    projectCtxMock.value.project = activeProjectMock.value;

    render(<CosmicHydrogenVentingCalculator />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Request quote" }));
    });

    const calls = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls;
    await waitFor(() => expect(calls.some(([url]) => url === "/api/v1/quotes")).toBe(true));
    // With a project active another fetch may precede the POST, so select it by url.
    const [, init] = calls.find(([url]) => url === "/api/v1/quotes") as [string, { body: string }];
    const body = JSON.parse(init.body) as Record<string, unknown>;
    expect(body.projectId).toBe("proj-783");
    expect(body.chemistry).toBe("VRLA");
    expect("minCapacityAh" in body).toBe(false);
    expect("systemVoltage" in body).toBe(false);
  });
});
