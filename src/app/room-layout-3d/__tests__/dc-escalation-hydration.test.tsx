// @vitest-environment jsdom
/**
 * EBATT-684 Sprint 3 (spec §4.7, §5 Sprint 3 cases 5–7, amendments A3/A4) — the
 * Design Studio derives the held DC system from the project's persisted
 * escalation; the sessionStorage bridge is retired.
 *
 *   5. escalated project, studioSelection null → DC mode + DC summary, no bridge read
 *   6. saved designMode "cabinet" → stays cabinet; switching to DC shows the summary
 *   7. "Remove DC system" → cabinet, summary gone, patchContext({ dcSystemResult: null })
 *   A3. after Clear, the refetched project (origin + snapshot null) does not re-enter DC,
 *       and a stale escalated copy of the same project stays cleared
 *   A4. escalated project saved in equipment mode with placements → one restore run
 *   12. (Sprint 4, §4.8) a 48 V escalation with a charger ref pre-fills the Equipment
 *       module; a saved equipment form wins over the pre-fill
 *
 * Harness mirrors studio-restore-client.test.tsx. The use3DHydration mock honours
 * the real hook's held-"dc" contract (use3DHydration.ts:199-207): a restored mode
 * never overwrites a held "dc" (plan §15.3 fallback 4).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { FormState } from "../DesignFormPanel";

const h = vi.hoisted(() => ({
  project: null as null | Record<string, unknown>,
  restoredForm: {} as Record<string, unknown>,
  patchContext: vi.fn(async () => {}),
  captured: false,
  handleGenerate: vi.fn(),
  catalogue: { components: [], status: "idle" } as { components: unknown[]; status: string },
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
    status: "ready",
    patchContext: h.patchContext,
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(async () => {}),
    activate: vi.fn(async () => {}),
    listProjects: vi.fn(async () => [] as unknown[]),
    createProject: vi.fn(async () => ({ id: "new", name: "New" })),
  }),
  useActiveProject: () => h.project,
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));

vi.mock("../useLayoutGeneration", () => ({
  useLayoutGeneration: () => {
    h.captured = true;
    return {
      result: null, selectedIndex: 0, loading: false, error: null,
      handleGenerate: h.handleGenerate, handleResyncTopology: vi.fn(), handleCandidateSwitch: vi.fn(),
    };
  },
}));

vi.mock("../use3DHydration", async () => {
  const react = await import("react");
  return {
    use3DHydration: ({ setForm }: { setForm: (u: (p: FormState) => FormState) => void }) => {
      const [restored, setRestored] = react.useState(false);
      react.useEffect(() => {
        const { designMode, ...rest } = h.restoredForm;
        setForm((prev) => ({
          ...prev,
          ...rest,
          ...(designMode && prev.designMode !== "dc" ? { designMode: designMode as FormState["designMode"] } : {}),
        }));
        setRestored(true);
      }, [setForm]);
      return { studioRestored: restored };
    },
  };
});

vi.mock("../use-equipment-catalogue", () => ({ useEquipmentCatalogue: () => h.catalogue }));
vi.mock("@/components/3d/BatterySceneCanvas", () => ({ default: () => null }));
vi.mock("@/lib/wizard/recommendations", () => ({ getNextStepFor: () => null }));
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) => (open ? <div data-testid="project-create-modal" /> : null),
}));

import RoomLayout3DClient from "../RoomLayout3DClient";
import { INITIAL_FORM } from "../DesignFormPanel";
import { buildStudioSelection } from "../studio-selection";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../equipment-mode";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { REC_12956 } from "../../../../scripts/seed-design-studio-e2e";
import { chooseStudioModeIn } from "../../../../e2e/fixtures/studio-mode";

const ESCALATED_AT = "2026-11-10T00:00:00.000Z";
const ORIGIN = { standardSystemId: 12956, version: 1 };
const SNAPSHOT = {
  requirement: {}, cheapest: REC_12956, smallest: null, candidateCount: 1, input: null,
  savedAt: ESCALATED_AT, choice: "cheapest", escalatedAt: ESCALATED_AT,
};
const VALID_ROOM = { roomLength: "6", roomWidth: "8", roomHeight: "3" };
const P = [{ rackId: "R1", x: 1.2, y: 2.5, z: 0, rotation: 0 }];
const EQ: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, rectificationKw: "6", voltageDc: "48",
  moduleComponentId: "eltek-flatpack2-48-2000-he", subrackComponentId: "eltek-flatpack2-shelf-1u-4pos",
  panelQuantities: { "generic-meter-panel-1u": "1" }, templatePreference: "telecom-standard",
};
const SEL_CABINET = buildStudioSelection(INITIAL_FORM, DEFAULT_CLEARANCES);
const SEL_EQ = buildStudioSelection({ ...INITIAL_FORM, designMode: "equipment", equipment: EQ }, DEFAULT_CLEARANCES);
const SUMMARY_ID = REC_12956.genericSystemId;

function escalatedProject(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "p-esc", name: "Escalated", stage: 9, stageStatuses: {},
    cabinetPlacements: null, studioSelection: null, selectedCandidateIndex: null,
    dcOrigin: ORIGIN, dcSystemResult: SNAPSHOT,
    ...overrides,
  };
}

async function renderClient(equipmentModeEnabled?: boolean): Promise<ReturnType<typeof render>> {
  const view = render(<RoomLayout3DClient equipmentModeEnabled={equipmentModeEnabled} />);
  await waitFor(() => expect(h.captured).toBe(true));
  await act(async () => {});
  return view;
}

const layoutSelect = (): HTMLSelectElement => screen.getByTestId("studio-battery-layout") as HTMLSelectElement;

beforeEach(() => {
  h.project = escalatedProject();
  h.restoredForm = VALID_ROOM;
  h.captured = false;
  h.catalogue = { components: [], status: "idle" };
  vi.stubGlobal("fetch", vi.fn(async () =>
    new Response(JSON.stringify({ success: true, result: { cabinets: [] } }))));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EBATT-684 Sprint 3 — the studio holds the project's escalated DC system", () => {
  it("case 5: should enter DC mode and show the summary from the project, never reading sessionStorage", async () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    await renderClient();
    expect(layoutSelect().value).toBe("dc");
    expect(screen.getByText(SUMMARY_ID)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove DC system" })).toBeInTheDocument();
    expect(getItem.mock.calls.some(([key]) => key === "ebatt:dc-system-send")).toBe(false);
    expect(h.handleGenerate).not.toHaveBeenCalled();
  });

  it("case 6: should keep a later cabinet save and show the summary once DC is picked", async () => {
    h.project = escalatedProject({ studioSelection: SEL_CABINET });
    h.restoredForm = { ...VALID_ROOM, designMode: "cabinet" };
    await renderClient();
    expect(layoutSelect().value).toBe("cabinet");
    expect(screen.queryByText(SUMMARY_ID)).toBeNull();

    fireEvent.change(layoutSelect(), { target: { value: "dc" } });
    expect(await screen.findByText(SUMMARY_ID)).toBeInTheDocument();
  });

  it("case 7 + A3: Clear should hide at once, PATCH dcSystemResult null, and not return on refetch", async () => {
    const view = await renderClient();
    fireEvent.click(screen.getByRole("button", { name: "Remove DC system" }));
    await act(async () => {});
    expect(layoutSelect().value).toBe("cabinet");
    expect(screen.queryByText(SUMMARY_ID)).toBeNull();
    expect(h.patchContext).toHaveBeenCalledTimes(1);
    expect(h.patchContext).toHaveBeenCalledWith({ dcSystemResult: null });

    // A stale escalated copy of the same project (a re-render before the PATCH lands).
    h.project = escalatedProject();
    view.rerender(<RoomLayout3DClient />);
    await act(async () => {});
    expect(layoutSelect().value).toBe("cabinet");
    expect(screen.queryByText(SUMMARY_ID)).toBeNull();

    // The refetched project: the Sprint 2 clear nulled the origin with the snapshot.
    h.project = escalatedProject({ dcOrigin: null, dcSystemResult: null });
    view.rerender(<RoomLayout3DClient />);
    await act(async () => {});
    expect(layoutSelect().value).toBe("cabinet");
    expect(screen.queryByText(SUMMARY_ID)).toBeNull();
    expect(screen.queryByTestId("studio-layout-dc")).toBeNull();
  });

  it("A4: should redraw an escalated project saved in equipment mode exactly once", async () => {
    h.project = escalatedProject({ studioSelection: SEL_EQ, cabinetPlacements: P });
    h.restoredForm = { ...VALID_ROOM, designMode: "equipment", equipment: EQ };
    h.catalogue = { status: "ready", components: fixture as unknown[] };
    await renderClient();
    await waitFor(() => expect(h.handleGenerate).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(h.handleGenerate).toHaveBeenCalledTimes(1);
    expect(h.patchContext).not.toHaveBeenCalled();
  });

  it("should hold no DC system for a project without an origin pair", async () => {
    h.project = escalatedProject({ dcOrigin: null });
    await renderClient();
    expect(layoutSelect().value).toBe("cabinet");
    expect(screen.queryByTestId("studio-layout-dc")).toBeNull();
  });
});

/** A 48 V variant (REC_12956 is 108 V, outside EQUIPMENT_VOLTAGES_DC); the ref is the
 *  fixture's second 48 V module, so the select shows it only when the pre-fill applied. */
const PREFILL_MODULE = "test-other-series-48-2000";
const SNAPSHOT_48V = {
  ...SNAPSHOT,
  cheapest: {
    ...REC_12956,
    system: { ...REC_12956.system, batteryVoltage: 48, chargerAmps: 50, batteryCapacityAmpHours: 600 },
  },
  productRefs: { charger: { componentId: PREFILL_MODULE, voltageDc: 48 }, battery: null },
};

describe("EBATT-684 Sprint 4 — Equipment pre-fill from the escalation's productRefs", () => {
  const moduleSelect = (): HTMLSelectElement => screen.getByTestId("equipment-module") as HTMLSelectElement;

  it("case 12: should pre-fill the rectifier module from the charger ref", async () => {
    h.project = escalatedProject({ dcSystemResult: SNAPSHOT_48V });
    h.catalogue = { status: "ready", components: fixture as unknown[] };
    await renderClient(true);
    expect(layoutSelect().value).toBe("dc");
    chooseStudioModeIn(screen, "equipment", fireEvent);
    await act(async () => {});
    expect(moduleSelect().value).toBe(PREFILL_MODULE);
    expect((screen.getByTestId("equipment-voltage") as HTMLSelectElement).value).toBe("48");
  });

  it("case 12: should keep a saved equipment form over the pre-fill", async () => {
    h.project = escalatedProject({ dcSystemResult: SNAPSHOT_48V, studioSelection: { ...SEL_EQ, designMode: "dc" } });
    h.restoredForm = { ...VALID_ROOM, designMode: "dc", equipment: EQ };
    h.catalogue = { status: "ready", components: fixture as unknown[] };
    await renderClient(true);
    expect(layoutSelect().value).toBe("dc");
    chooseStudioModeIn(screen, "equipment", fireEvent);
    await act(async () => {});
    expect(moduleSelect().value).toBe(EQ.moduleComponentId);
  });

  it("should leave the Equipment module on its default for a snapshot without productRefs", async () => {
    h.project = escalatedProject({ dcSystemResult: { ...SNAPSHOT_48V, productRefs: undefined } });
    h.catalogue = { status: "ready", components: fixture as unknown[] };
    await renderClient(true);
    chooseStudioModeIn(screen, "equipment", fireEvent);
    await act(async () => {});
    expect(moduleSelect().value).toBe("eltek-flatpack2-48-2000-he");
  });
});
