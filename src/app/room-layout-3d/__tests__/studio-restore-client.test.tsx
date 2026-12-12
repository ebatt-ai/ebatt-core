// @vitest-environment jsdom
/**
 * EBATT-541 Sprint 4 (P09, #1131) — reopening the Design Studio redraws the
 * saved layout with no Generate click and no write to the project.
 *
 * The harness mirrors studio-save-chip.test.tsx. useLayoutGeneration is mocked
 * and captures its params; its handleGenerate simulates a commit by calling the
 * captured patchContextDebounced (the client's patchLayout wrapper), exactly as
 * the real hook does before its promise resolves (useLayoutGeneration.ts:984).
 *
 * The use3DHydration mock honours the real hook's contract: studioRestored flips
 * true in the SAME commit as the restored setForm (use3DHydration.ts:162-172), so
 * the restore effect evaluates the restored form, not INITIAL_FORM.
 *
 * Cases (spec §5 Sprint 4, plus plan D3):
 *   1. saved P, recomputed P → one run, no provider patch, no notice
 *   2. recomputed P moved 1 cm → notice, no provider patch
 *   3. a user commit after 2 → forwarded once, notice cleared
 *   4. no saved placements → no run
 *   5. the () => {} hydration stub → no run, no throw
 *   6. DC-saved selection → no run, DC empty-state sentence
 *   7. a legacy workflow state → no run
 *   8. restored form fails validation → no run, no error rendered
 *   9. the redraw is flagged to the hook (restoringRef) during its run only (EBATT-588)
 *  10. a layout already drawn when the restore is ready → no run (EBATT-588)
 *  11. a loading project passes persistedCandidateIndex undefined to the hook (EBATT-588 Sprint 3)
 *  12. a ready project passes its saved index; an errored load passes null
 *
 * EBATT-608 Sprint 2 (spec §5 tests 12–15): the equipment catalogue hook is
 * mocked with a useState seeded from h.catalogue, so a case drives its
 * idle → loading → ready | error transitions through h.setCatalogue.
 *  13. an equipment save waits for the catalogue, then redraws once, writing nothing
 *  14. a saved component missing from the catalogue → blocked notice, no run
 *  15. an equipment save from before EBATT-608 → inputs-not-saved notice, no run
 *  16. a failed catalogue → notice, no run; a user save clears it
 *  17. an equipment save reopened in cabinet mode (the user switched before the catalogue settled)
 *      → no run and no notice, because no validator ran for the current mode (A1 tightened)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { FormState } from "../DesignFormPanel";

type Captured = {
  patchContextDebounced: (patch: Record<string, unknown>) => void;
  restoringRef?: { current: boolean };
  persistedCandidateIndex?: number | null;
};

const h = vi.hoisted(() => ({
  project: null as null | Record<string, unknown>,
  status: "ready" as string | undefined,
  restored: undefined as boolean | undefined,
  restoredForm: {} as Record<string, unknown>,
  recomputed: [] as unknown[],
  wfState: null as null | Record<string, unknown>,
  providerPatch: vi.fn(),
  captured: null as null | Captured,
  handleGenerate: vi.fn(),
  result: null as unknown,
  catalogue: { components: [], status: "idle" } as { components: unknown[]; status: string },
  setCatalogue: null as null | ((c: { components: unknown[]; status: string }) => void),
}));

// EBATT-686 Sprint 4: the studio mounts StandardSystemMatchesCard for a design-mode project; keep
// its GET off this file's fetch stub.
vi.mock("@/lib/dc-systems/matches-client", () => ({
  fetchStandardSystemMatches: vi.fn(async () => ({
    ok: true,
    result: {
      projectId: "p", reason: "no_requirement", requirement: null,
      market: null, totalMatches: 0, matches: [],
    },
  })),
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: h.project,
    status: h.status,
    patchContext: vi.fn(),
    patchContextDebounced: h.providerPatch,
    advanceStage: vi.fn(async () => {}),
    activate: vi.fn(async () => {}),
    listProjects: vi.fn(async () => [] as unknown[]),
    createProject: vi.fn(async () => ({ id: "new", name: "New" })),
  }),
  useActiveProject: () => h.project,
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: h.wfState, reportResult: vi.fn() }),
}));

vi.mock("../useLayoutGeneration", () => ({
  useLayoutGeneration: (params: Captured) => {
    h.captured = params;
    return {
      result: h.result,
      selectedIndex: 0,
      loading: false,
      error: null,
      handleGenerate: h.handleGenerate,
      handleResyncTopology: vi.fn(),
      handleCandidateSwitch: vi.fn(),
    };
  },
}));

vi.mock("../use3DHydration", async () => {
  const react = await import("react");
  return {
    use3DHydration: ({ setForm }: { setForm: (u: (p: FormState) => FormState) => void }) => {
      const [restored, setRestored] = react.useState(false);
      react.useEffect(() => {
        if (h.restored === undefined) return; // the () => {} stub shape
        setForm((prev) => ({ ...prev, ...h.restoredForm }));
        setRestored(h.restored);
      }, [setForm]);
      return h.restored === undefined ? undefined : { studioRestored: restored };
    },
  };
});

vi.mock("../use-equipment-catalogue", async () => {
  const react = await import("react");
  return {
    useEquipmentCatalogue: () => {
      const [c, set] = react.useState(h.catalogue);
      h.setCatalogue = set;
      return c;
    },
  };
});

vi.mock("@/components/3d/BatterySceneCanvas", () => ({ default: () => null }));
vi.mock("@/lib/wizard/recommendations", () => ({ getNextStepFor: () => null }));
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import RoomLayout3DClient from "../RoomLayout3DClient";
import { INITIAL_FORM } from "../DesignFormPanel";
import { SAVED_DC_NOTICE, WORKFLOW_NOTICE, INVALID_INPUTS_NOTICE } from "../redraw-notice";
import {
  EQUIPMENT_CATALOGUE_FAILED_NOTICE, EQUIPMENT_INPUTS_NOT_SAVED_NOTICE, buildStudioSelection,
  missingComponentsNotice,
} from "../studio-selection";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../equipment-mode";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";

const P = [
  { rackId: "R1", x: 1.2, y: 2.5, z: 0, rotation: 0 },
  { rackId: "R2", x: 2.4, y: 2.5, z: 0, rotation: 0 },
];
const P_MOVED = [{ ...P[0], x: P[0].x + 0.01 }, { ...P[1] }];
const VALID_ROOM = { roomLength: "6", roomWidth: "8", roomHeight: "3" };
const SEL_CABINET = buildStudioSelection(INITIAL_FORM, DEFAULT_CLEARANCES);
const SEL_DC = buildStudioSelection({ ...INITIAL_FORM, designMode: "dc" }, DEFAULT_CLEARANCES);
const NOTICE = "restore-differs-notice";
const BLOCKED = "restore-blocked-notice";
const MODULE = "eltek-flatpack2-48-2000-he";
const EQ: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, rectificationKw: "6", voltageDc: "48",
  moduleComponentId: MODULE, subrackComponentId: "eltek-flatpack2-shelf-1u-4pos",
  panelQuantities: { "generic-meter-panel-1u": "1" }, templatePreference: "telecom-standard",
};
const ROWS = fixture as { id: string }[];
const SEL_EQ = buildStudioSelection({ ...INITIAL_FORM, designMode: "equipment", equipment: EQ }, DEFAULT_CLEARANCES);
const EQ_FORM = { ...VALID_ROOM, designMode: "equipment", equipment: EQ };

function makeProject(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "p1",
    name: "Alpha",
    stage: 9,
    stageStatuses: {},
    cabinetPlacements: P,
    studioSelection: SEL_CABINET,
    selectedCandidateIndex: 0,
    ...overrides,
  };
}

/** Render, then flush the hydration commit and the restore promise's .finally. */
async function renderClient(): Promise<void> {
  render(<RoomLayout3DClient />);
  await waitFor(() => expect(h.captured).not.toBeNull());
  await act(async () => {});
}

beforeEach(() => {
  h.project = makeProject();
  h.status = "ready";
  h.restored = true;
  h.restoredForm = VALID_ROOM;
  h.recomputed = P;
  h.wfState = null;
  h.captured = null;
  h.result = null;
  h.catalogue = { components: [], status: "idle" };
  h.setCatalogue = null;
  h.handleGenerate.mockImplementation(async () => {
    h.captured?.patchContextDebounced({ cabinetPlacements: h.recomputed, selectedCandidateIndex: 0 });
  });
  vi.stubGlobal("fetch", vi.fn(async () =>
    new Response(JSON.stringify({ success: true, result: { cabinets: [] } }))));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("EBATT-541 Sprint 4 — studio reopen restore run", () => {
  it("fixtures are schema-valid selections", () => {
    expect(SEL_CABINET?.designMode).toBe("cabinet");
    expect(SEL_DC?.designMode).toBe("dc");
  });

  it("case 1: saved layout reproduces → one run, nothing written, no notice", async () => {
    await renderClient();
    await waitFor(() => expect(h.handleGenerate).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(h.providerPatch).not.toHaveBeenCalled();
    expect(screen.queryByTestId(NOTICE)).toBeNull();
  });

  it("case 2: recomputed layout moved 1 cm → notice shown, nothing written", async () => {
    h.recomputed = P_MOVED;
    await renderClient();
    expect(await screen.findByTestId(NOTICE)).toHaveTextContent(
      "It has not been saved. Click Generate Layout to save it.",
    );
    expect(h.handleGenerate).toHaveBeenCalledTimes(1);
    expect(h.providerPatch).not.toHaveBeenCalled();
  });

  it("case 3: a user commit after a differing restore is forwarded once and clears the notice", async () => {
    h.recomputed = P_MOVED;
    await renderClient();
    await screen.findByTestId(NOTICE);
    const userPatch = { cabinetPlacements: P, selectedCandidateIndex: 0 };
    act(() => h.captured?.patchContextDebounced(userPatch));
    expect(h.providerPatch).toHaveBeenCalledTimes(1);
    expect(h.providerPatch).toHaveBeenCalledWith(userPatch, expect.any(Function));
    await waitFor(() => expect(screen.queryByTestId(NOTICE)).toBeNull());
  });

  it("case 4: no saved placements → no restore run", async () => {
    h.project = makeProject({ cabinetPlacements: [] });
    await renderClient();
    expect(h.handleGenerate).not.toHaveBeenCalled();
  });

  it("case 5: the () => {} hydration stub → no restore run and no throw", async () => {
    h.restored = undefined;
    await renderClient();
    expect(h.handleGenerate).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Demo Fixtures" })).toBeInTheDocument();
    // EBATT-549: with a project and no save by this page, there is no chip.
    expect(screen.queryByTestId("studio-save-chip")).toBeNull();
  });

  it("case 6: a DC-saved layout is not redrawn and the notice names the reason", async () => {
    h.project = makeProject({ studioSelection: SEL_DC });
    await renderClient();
    expect(h.handleGenerate).not.toHaveBeenCalled();
    expect(screen.getByText(/generated from a DC system/)).toBeInTheDocument();
    expect(screen.queryByText(/Enter room and battery dimensions/)).toBeNull();
    const notice = screen.getByTestId(BLOCKED);
    expect(notice).toHaveAttribute("role", "status");
    expect(notice.textContent).toBe(SAVED_DC_NOTICE);
  });

  it("case 6b: the DC sentence appears exactly once — the canvas no longer restates it", async () => {
    h.project = makeProject({ studioSelection: SEL_DC });
    await renderClient();
    expect(screen.getAllByText(/generated from a DC system/)).toHaveLength(1);
  });

  it("case 7: a legacy workflow state → no restore run, and the notice names the workflow", async () => {
    h.wfState = {};
    await renderClient();
    expect(h.handleGenerate).not.toHaveBeenCalled();
    expect(screen.getByTestId(BLOCKED).textContent).toBe(WORKFLOW_NOTICE);
  });

  it("case 8: a restored form that fails validation → no restore run, no error shown", async () => {
    h.restoredForm = { roomLength: "" };
    await renderClient();
    expect(h.handleGenerate).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/All dimensions must be positive numbers/)).toBeNull();
    expect(screen.getByTestId(BLOCKED).textContent).toBe(INVALID_INPUTS_NOTICE);
  });

  it("case 8b: no validator for the mode → no notice and no run (A1)", async () => {
    // Saved in cabinet mode, restored into DC mode: equipmentRedrawDecision yields no equipment decision and
    // neither validateDesignForm nor validateRackDesignForm runs, so no check is claimed.
    h.restoredForm = { ...VALID_ROOM, designMode: "dc" };
    await renderClient();
    expect(h.handleGenerate).not.toHaveBeenCalled();
    expect(screen.queryByTestId(BLOCKED)).toBeNull();
  });

  it("case 9: the redraw is flagged to the hook while it runs, and only then (EBATT-588, #1361)", async () => {
    let flagAtCommit: boolean | undefined;
    h.handleGenerate.mockImplementation(async () => {
      flagAtCommit = h.captured?.restoringRef?.current;
      h.captured?.patchContextDebounced({ cabinetPlacements: h.recomputed, selectedCandidateIndex: 0 });
    });
    await renderClient();
    await waitFor(() => expect(h.handleGenerate).toHaveBeenCalledTimes(1));
    expect(flagAtCommit).toBe(true);
    await act(async () => {});
    expect(h.captured?.restoringRef?.current).toBe(false);
  });

  it("case 10: a Generate that committed before the restore was ready is not redrawn over (EBATT-588, #1361)", async () => {
    // The user's own run already drew a layout (and spent the EBATT-296 one-shot
    // on the saved card); a redraw now would repaint the best-ranked card.
    h.result = { candidates: [], bestCandidate: null, roomAnalysis: null };
    await renderClient();
    expect(h.handleGenerate).not.toHaveBeenCalled();
    expect(h.providerPatch).not.toHaveBeenCalled();
  });

  it("case 11: a loading project passes an unknown (undefined) saved index to the hook (EBATT-588 Sprint 3)", async () => {
    h.status = "loading";
    h.project = null;
    await renderClient();
    expect(h.captured?.persistedCandidateIndex).toBeUndefined();
    expect(h.handleGenerate).not.toHaveBeenCalled(); // no project, so no redraw
  });

  it("case 12: a ready project passes its saved index; an errored load passes a known null", async () => {
    h.project = makeProject({ selectedCandidateIndex: 2 });
    await renderClient();
    expect(h.captured?.persistedCandidateIndex).toBe(2);

    cleanup(); // the re-render below overwrites h.captured synchronously
    h.status = "error";
    h.project = null;
    await renderClient();
    expect(h.captured?.persistedCandidateIndex).toBe(null);
  });
});

describe("EBATT-608 Sprint 2 — equipment reopen redraw", () => {
  beforeEach(() => {
    h.project = makeProject({ studioSelection: SEL_EQ });
    h.restoredForm = EQ_FORM;
  });

  it("case 13: waits for the catalogue, then redraws once with restoringRef set and writes nothing", async () => {
    const flags: (boolean | undefined)[] = [];
    h.handleGenerate.mockImplementation(async () => {
      flags.push(h.captured?.restoringRef?.current);
      h.captured?.patchContextDebounced({ cabinetPlacements: h.recomputed, selectedCandidateIndex: 0 });
    });
    h.catalogue = { components: [], status: "loading" };
    await renderClient();
    expect(h.handleGenerate).not.toHaveBeenCalled();
    act(() => h.setCatalogue?.({ status: "ready", components: ROWS }));
    await waitFor(() => expect(h.handleGenerate).toHaveBeenCalledTimes(1));
    expect(flags).toEqual([true]);
    await act(async () => {});
    act(() => h.setCatalogue?.({ status: "ready", components: [...ROWS] }));
    await act(async () => {});
    expect(h.handleGenerate).toHaveBeenCalledTimes(1);
    expect(h.providerPatch).not.toHaveBeenCalled();
  });

  it("case 14: a saved module missing from the catalogue → blocked notice, no run", async () => {
    h.catalogue = { status: "ready", components: ROWS.filter((r) => r.id !== MODULE) };
    await renderClient();
    expect((await screen.findByTestId(BLOCKED)).textContent).toBe(missingComponentsNotice([MODULE]));
    expect(h.handleGenerate).not.toHaveBeenCalled();
    expect(screen.queryByTestId(NOTICE)).toBeNull();
  });

  it("case 15: an equipment save from before EBATT-608 → inputs-not-saved notice, no run", async () => {
    h.project = makeProject({ studioSelection: { ...SEL_EQ, equipment: undefined } });
    h.restoredForm = { ...VALID_ROOM, designMode: "equipment" };
    await renderClient();
    expect((await screen.findByTestId(BLOCKED)).textContent).toBe(EQUIPMENT_INPUTS_NOT_SAVED_NOTICE);
    expect(h.handleGenerate).not.toHaveBeenCalled();
  });

  it("case 16: a failed catalogue → notice, no run; a user save clears it", async () => {
    h.catalogue = { components: [], status: "error" };
    await renderClient();
    expect((await screen.findByTestId(BLOCKED)).textContent).toBe(EQUIPMENT_CATALOGUE_FAILED_NOTICE);
    expect(h.handleGenerate).not.toHaveBeenCalled();
    act(() => h.captured?.patchContextDebounced({ cabinetPlacements: [] }));
    await waitFor(() => expect(screen.queryByTestId(BLOCKED)).toBeNull());
  });

  it("case 17: an equipment save reopened in cabinet mode → no run and no notice (A1 tightened)", async () => {
    // The project was saved in equipment mode; the restored form is cabinet mode, so
    // equipmentRedrawDecision returns skip before any validator runs for the current mode.
    h.catalogue = { status: "ready", components: ROWS };
    h.restoredForm = VALID_ROOM; // designMode stays "cabinet"
    await renderClient();
    expect(h.handleGenerate).not.toHaveBeenCalled();
    expect(screen.queryByTestId(BLOCKED)).toBeNull();
    expect(screen.queryByTestId(NOTICE)).toBeNull();
    expect(screen.queryByText(INVALID_INPUTS_NOTICE)).toBeNull();
  });
});
