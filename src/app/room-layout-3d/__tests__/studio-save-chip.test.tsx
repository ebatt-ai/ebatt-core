// @vitest-environment jsdom
/**
 * EBATT-328 Sprint 5 (FINAL) — Design Studio SaveChip + shared attach modal.
 *
 * Wires the last of the four save surfaces (RoomLayout3DClient, rendered live at
 * /design-studio). onSave is a deliberate no-op — scene persistence is the
 * existing patchContext / use3DHydration effect path; the chip only opens the
 * attach modal when no project is active. EBATT-549 (#1140): with a project the
 * chip reports this page's own layout save, never the presence of a project.
 *
 * Cases (spec §5 Sprint 5 / plan §Phase 2 1-3; EBATT-549 §5 S1 cases 7-11):
 *   1. No project → chip reads "Attach a project to save" and is a <button>;
 *      clicking it opens the AttachToProjectModal.
 *   2. Active project, nothing saved yet → no chip and no "Saved ✓" text.
 *   3. Real pick()→resolveAttach(): from case-1 state, click a real
 *      attach-project-row → drives the actual pick()→activate(id)→onAttached→
 *      onClose sequence → activate called with the row id and the modal closes.
 *      A genuine real-pick assertion (not a Sprint-3-M1 false-green).
 *
 * Heavy hooks + the WebGL canvas are stubbed (mirror client-backcompat.test.tsx)
 * so the component mounts deterministically in jsdom; the ctx mock adds
 * activate/listProjects/createProject (required once the modal actually mounts)
 * via vi.hoisted mutable holders so cases 1-3 flip project/active-project.
 * EBATT-549: the useLayoutGeneration mock captures its params (patchLayout and
 * setSceneData), and SafetyVentilationPanel is stubbed to capture its onSave.
 * EBATT-612 (cases S1-S7): with a layout drawn, the attach saves it by explicit id
 * (one PATCH, then activate) and holds the attach-time restore. The use3DHydration
 * mock is a hook that reads the hold inside an effect, where the real effects read it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import { renderHook } from "@testing-library/react";
import type { useLayoutGeneration as UseLayoutGenerationFn } from "../useLayoutGeneration";
import type { ProjectContext } from "@/lib/project-context/types";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM } from "../equipment-mode";
import { buildSaveNowPatch } from "../studio-selection";

type HookParams = Parameters<typeof UseLayoutGenerationFn>[0];
type SettledFn = (ok: boolean) => void;

// Mutable holders so each case can flip project / active-project before render.
const activeProjectMock = vi.hoisted(
  () => ({ value: null as null | { id: string; name: string } }),
);
const projectCtxMock = vi.hoisted(() => ({
  value: {
    project: null as null | { id: string; name: string },
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(async () => {}),
    activate: vi.fn(async () => {}),
    listProjects: vi.fn(async () => [] as unknown[]),
    createProject: vi.fn(async () => ({ id: "new", name: "New" })),
  } as Record<string, unknown>,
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
  useProjectContext: () => projectCtxMock.value,
  useActiveProject: () => activeProjectMock.value,
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));

// EBATT-549: capture the hook params (patchLayout, setSceneData) and the safety
// panel's onSave so cases 8-11 drive the real studio handlers.
const genMock = vi.hoisted(() => ({ params: null as null | unknown }));
// EBATT-612: what the generation hook reports as drawn (null ⇒ nothing drawn).
const layoutMock = vi.hoisted(() => ({ result: null as unknown, selectedIndex: 0 }));
// EBATT-612: the hold the client passed, its value at activate(), and at the project's first effect.
const holdMock = vi.hoisted(() => ({
  ref: null as null | { readonly current: unknown },
  heldAtAttach: [] as unknown[],
  heldAtEffect: [] as unknown[],
}));
const panelMock = vi.hoisted(() => ({
  props: null as null | { onSave: (h2: unknown, vent: unknown) => Promise<void> },
}));

vi.mock("../useLayoutGeneration", () => ({
  useLayoutGeneration: (params: unknown) => {
    genMock.params = params;
    return {
      result: layoutMock.result,
      selectedIndex: layoutMock.selectedIndex,
      loading: false,
      error: null,
      handleGenerate: vi.fn(),
      handleResyncTopology: vi.fn(),
      handleCandidateSwitch: vi.fn(),
    };
  },
}));

vi.mock("../SafetyVentilationPanel", () => ({
  default: (p: { onSave: (h2: unknown, vent: unknown) => Promise<void> }) => {
    panelMock.props = p;
    return <div data-testid="safety-panel-stub" />;
  },
}));

vi.mock("../use3DHydration", async () => {
  const { useEffect, useRef } = await import("react");
  return {
    use3DHydration: (p: { project: unknown; holdRestoreRef?: { readonly current: unknown } }) => {
      holdMock.ref = p.holdRestoreRef ?? null;
      const seen = useRef(false);
      useEffect(() => {
        if (!p.project || seen.current) return;
        seen.current = true;
        holdMock.heldAtEffect.push(p.holdRestoreRef?.current ?? null);
      }, [p.project, p.holdRestoreRef]);
      return { studioRestored: false };
    },
  };
});

// EBATT-612: the drawn fixture is not a full optimizer result, so the results sidebar is stubbed.
vi.mock("../LayoutResultsPanel", () => ({ default: () => null }));

vi.mock("@/components/3d/BatterySceneCanvas", () => ({ default: () => null }));

vi.mock("@/lib/wizard/recommendations", () => ({ getNextStepFor: () => null }));

// Keep the create-project sub-modal inert (out of these cases' scope).
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import RoomLayout3DClient from "../RoomLayout3DClient";

const ALPHA = { id: "p1", name: "Alpha", stage: 5, stageStatuses: {} };
const fetchMock = { patchStatus: 200 };
const DRAWN = { candidates: [{ positions: [{ rackId: "rack-1", x: 1, y: 0.5, z: 0 }] }] };

/** The stubbed fetch's PATCH calls, as [url, init]. */
function patchCalls(): Array<[string, RequestInit]> {
  const calls = vi.mocked(globalThis.fetch).mock.calls as unknown as Array<[string, RequestInit]>;
  return calls.filter(([, init]) => init?.method === "PATCH");
}

/** activate() as the provider does it: the picked project becomes the active one. */
function realActivate(): ReturnType<typeof vi.fn> {
  return vi.fn(async (id: string) => {
    holdMock.heldAtAttach.push(holdMock.ref?.current ?? null);
    setProject({ ...ALPHA, id, name: "DC-NINE" });
  });
}

/** Click the chip, then the picker's proj-9 row (the real pick() chain). */
async function saveAndPick(): Promise<void> {
  projectCtxMock.value.listProjects = vi.fn(async () => [{ id: "proj-9", name: "DC-NINE", projectCode: null }]);
  await act(async () => {
    fireEvent.click(screen.getByTestId("studio-save-chip"));
  });
  const row = await screen.findByTestId("attach-project-row");
  await act(async () => {
    fireEvent.click(row);
  });
}

function hookParams(): HookParams {
  return genMock.params as HookParams;
}

function setProject(proj: typeof ALPHA): void {
  activeProjectMock.value = proj;
  projectCtxMock.value.project = proj;
}

/** The onSettled the studio passed to the provider along with `patch`. */
function settledFor(patch: unknown): SettledFn {
  const calls = vi.mocked(projectCtxMock.value.patchContextDebounced as SettledFn).mock
    .calls as unknown as Array<[unknown, SettledFn]>;
  const call = calls.find(([p]) => p === patch);
  if (!call) throw new Error("patchContextDebounced was not called with the patch");
  return call[1];
}

/**
 * Render the safety tab and seed a scene so SafetyVentilationPanel mounts. The
 * panel is a next/dynamic `ssr: false` import, so the stub mounts only after the
 * `import()` resolves (#1534 A1).
 */
async function renderSafety(): Promise<void> {
  render(<RoomLayout3DClient initialPanel="safety" />);
  act(() => hookParams().setSceneData({ cabinets: [] } as unknown as SceneData));
  expect(await screen.findByTestId("safety-panel-stub", {}, { timeout: 5000 })).toBeInTheDocument();
}

beforeEach(() => {
  activeProjectMock.value = null;
  projectCtxMock.value.project = null;
  projectCtxMock.value.activate = vi.fn(async () => {});
  projectCtxMock.value.listProjects = vi.fn(async () => [] as unknown[]);
  projectCtxMock.value.patchContext = vi.fn();
  projectCtxMock.value.patchContextDebounced = vi.fn();
  projectCtxMock.value.advanceStage = vi.fn(async () => {});
  genMock.params = null;
  panelMock.props = null;
  layoutMock.result = null;
  layoutMock.selectedIndex = 0;
  holdMock.ref = null;
  holdMock.heldAtAttach = [];
  holdMock.heldAtEffect = [];
  fetchMock.patchStatus = 200;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === "PATCH"
      ? new Response(JSON.stringify({ success: fetchMock.patchStatus === 200 }), { status: fetchMock.patchStatus })
      : new Response("{}", { status: 404 }),
  ));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Design Studio SaveChip + attach — EBATT-328 Sprint 5", () => {
  it("case 1: no project → 'Attach a project to save' CTA, click opens the attach modal", async () => {
    render(<RoomLayout3DClient />);

    const chip = screen.getByTestId("studio-save-chip");
    expect(chip.tagName).toBe("BUTTON");
    expect(chip).toHaveTextContent("Attach a project to save");
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => {
      fireEvent.click(chip);
    });

    // attachOpen flipped true → the guarded modal mounted. listProjects=[] → the
    // empty state renders.
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Save to a project")).toBeInTheDocument();
    expect(screen.getByTestId("attach-empty")).toBeInTheDocument();
  });

  it("case 2: should show no studio-save-chip and no Saved ✓ text when a project is active and nothing was saved", () => {
    setProject(ALPHA);

    render(<RoomLayout3DClient />);

    expect(screen.queryByTestId("studio-save-chip")).toBeNull();
    expect(screen.queryByText(/Saved.*✓/)).toBeNull();
  });

  it("case 3: real pick() → resolveAttach closes the modal and calls activate(id)", async () => {
    projectCtxMock.value.listProjects = vi.fn(async () => [
      { id: "proj-9", name: "DC-NINE", projectCode: null },
    ]);

    render(<RoomLayout3DClient />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("studio-save-chip"));
    });
    expect(await screen.findByTestId("attach-project-list")).toBeInTheDocument();
    expect(projectCtxMock.value.activate).not.toHaveBeenCalled();

    // Drive the REAL attach: click the recent-project row → pick(id) →
    // activate(id) → onAttached(=resolveAttach) → onClose.
    const row = await screen.findByTestId("attach-project-row");
    await act(async () => {
      fireEvent.click(row);
    });

    expect(projectCtxMock.value.activate).toHaveBeenCalledWith("proj-9");
    await waitFor(() =>
      expect(screen.queryByTestId("attach-project-list")).toBeNull(),
    );
    // EBATT-612 S2: nothing drawn → attach only.
    expect(patchCalls()).toHaveLength(0);
    expect(projectCtxMock.value.activate).toHaveBeenCalledTimes(1);
  });
});

describe("Design Studio honest save feedback — EBATT-549 Sprint 1", () => {
  it("case 8: should read Saving… then Saved to {name} ✓ when the layout save lands", () => {
    setProject(ALPHA);
    const { container } = render(<RoomLayout3DClient />);
    const patch = { cabinetPlacements: [] };

    act(() => hookParams().patchContextDebounced(patch));

    const chip = screen.getByTestId("studio-save-chip");
    expect(chip.tagName).toBe("BUTTON");
    expect(chip).toBeDisabled();
    expect(chip).toHaveTextContent("Saving…");
    expect(projectCtxMock.value.patchContextDebounced).toHaveBeenCalledWith(
      patch,
      expect.any(Function),
    );

    act(() => settledFor(patch)(true));

    expect(screen.getByTestId("studio-save-chip")).toHaveTextContent("Saved to Alpha ✓");
    expect(container.querySelector('a[href="/projects/p1"]')).not.toBeNull();
  });

  it("case 9: should show a failure alert and no chip when the layout save fails", () => {
    setProject(ALPHA);
    render(<RoomLayout3DClient />);
    const patch = { cabinetPlacements: [] };

    act(() => hookParams().patchContextDebounced(patch));
    act(() => settledFor(patch)(false));

    expect(screen.queryByTestId("studio-save-chip")).toBeNull();
    const alert = screen.getByTestId("studio-save-failed");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent("Layout not saved to Alpha");
  });

  it("case 10: should reject the safety save and make no request when no project is active", async () => {
    await renderSafety();

    await expect(panelMock.props!.onSave(null, null)).rejects.toThrow(
      "Attach a project to save.",
    );
    expect(projectCtxMock.value.patchContext).not.toHaveBeenCalled();
  });

  it("case 11: should resolve the safety save and advance to stage 9 only when the patch was stored", async () => {
    setProject(ALPHA);
    projectCtxMock.value.patchContext = vi.fn(async (_p: unknown, done?: SettledFn) =>
      done?.(false),
    );
    await renderSafety();

    await expect(panelMock.props!.onSave(null, null)).rejects.toThrow(
      /Not saved to the project/,
    );
    expect(projectCtxMock.value.advanceStage).not.toHaveBeenCalled();

    projectCtxMock.value.patchContext = vi.fn(async (_p: unknown, done?: SettledFn) =>
      done?.(true),
    );
    // Re-render so handleSafetySave closes over the new patchContext.
    act(() => hookParams().setSceneData({ cabinets: [] } as unknown as SceneData));

    await expect(panelMock.props!.onSave(null, null)).resolves.toBeUndefined();
    expect(projectCtxMock.value.advanceStage).toHaveBeenCalledWith(9);
  });
});

describe("EBATT-612 save now", () => {
  it("S1: should PATCH the drawn layout to the picked project, hold the restore, then read Saved", async () => {
    layoutMock.result = DRAWN;
    projectCtxMock.value.activate = realActivate();
    render(<RoomLayout3DClient />);

    await saveAndPick();

    expect(await screen.findByText("Saved to DC-NINE ✓")).toBeInTheDocument();
    const calls = patchCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("/api/v1/projects/proj-9");
    expect(calls[0][1].credentials).toBe("include");
    const body = JSON.parse(calls[0][1].body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      cabinetPlacements: DRAWN.candidates[0].positions, selectedCandidateIndex: 0, sectorPreset: "balanced",
      roomDimensions: { lengthM: 5, widthM: 4, heightM: 3 }, studioSelection: { designMode: "cabinet" },
      placementOverrides: null,
    });
    expect(projectCtxMock.value.patchContextDebounced).not.toHaveBeenCalled();
    expect(projectCtxMock.value.activate).toHaveBeenCalledTimes(2);
    expect(projectCtxMock.value.activate).toHaveBeenNthCalledWith(2, "proj-9");
    expect(holdMock.heldAtAttach[0]).toEqual(body);
    // The project's first commit ran its effects while the hold was still set.
    expect(holdMock.heldAtEffect[0]).toEqual(body);
    await waitFor(() => expect(holdMock.ref?.current).toBeNull()); // released after close
  });

  it("S1b: should keep the hold for the commit that first carries the project when the dialog closes first", async () => {
    layoutMock.result = DRAWN;
    render(<RoomLayout3DClient />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("studio-save-chip"));
    });
    await screen.findByRole("dialog");
    const armed = holdMock.ref?.current;
    expect(armed).not.toBeNull();

    // The project arrives in the same commit as the close (no render in between).
    setProject({ ...ALPHA, id: "proj-9", name: "DC-NINE" });
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });

    expect(holdMock.heldAtEffect[0]).toBe(armed);
    expect(holdMock.ref?.current).toBeNull(); // released by the effect after the gated ones
  });

  it("S3: should send no PATCH from the Demo Fixtures view", async () => {
    layoutMock.result = DRAWN;
    projectCtxMock.value.activate = realActivate();
    render(<RoomLayout3DClient />);
    fireEvent.click(screen.getByRole("button", { name: "Demo Fixtures" }));

    await saveAndPick();

    await waitFor(() => expect(screen.queryByTestId("attach-project-list")).toBeNull());
    expect(patchCalls()).toHaveLength(0);
    expect(holdMock.heldAtAttach[0]).toBeNull();
  });

  it("S4: should show the failure alert and send no refresh when the PATCH fails", async () => {
    layoutMock.result = DRAWN;
    fetchMock.patchStatus = 500;
    projectCtxMock.value.activate = realActivate();
    render(<RoomLayout3DClient />);

    await saveAndPick();

    expect(await screen.findByTestId("studio-save-failed")).toHaveTextContent("Layout not saved to DC-NINE");
    expect(projectCtxMock.value.activate).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Saved.*✓/)).toBeNull();
  });

  it("S5: should carry studioSelection.equipment for an equipment design", () => {
    const equipment = {
      ...INITIAL_EQUIPMENT_FORM, moduleComponentId: "mod-1", subrackComponentId: "shelf-1",
      panelQuantities: { "dist-1": "1" },
    };
    const patch = buildSaveNowPatch(
      { result: DRAWN as never, selectedIndex: 0 },
      { ...INITIAL_FORM, designMode: "equipment", equipment }, DEFAULT_CLEARANCES, {},
    );
    expect((patch?.studioSelection as { equipment: unknown }).equipment).toEqual({
      profileId: "wall-12u-600", rectificationKw: 6, voltageDc: 48, redundancy: "n+1",
      moduleComponentId: "mod-1", subrackComponentId: "shelf-1",
      panelQuantities: { "dist-1": 1 }, templatePreference: "auto",
    });
  });

  it("S6: should return null with nothing drawn and map overrides and bad room text", () => {
    const drawn = { result: DRAWN as never, selectedIndex: 0 };
    expect(buildSaveNowPatch({ result: null, selectedIndex: 0 }, INITIAL_FORM, DEFAULT_CLEARANCES, {})).toBeNull();
    expect(buildSaveNowPatch({ ...drawn, selectedIndex: 3 }, INITIAL_FORM, DEFAULT_CLEARANCES, {})).toBeNull();
    const entries = { "rack-1": { x: 2, y: 1 } } as never;
    const patch = buildSaveNowPatch(drawn, { ...INITIAL_FORM, roomLength: "abc" }, DEFAULT_CLEARANCES, entries);
    expect(patch?.placementOverrides).toEqual({ version: 1, entries });
    expect(patch?.roomDimensions).toEqual({ lengthM: null, widthM: 4, heightM: 3 });
  });

  it("S7: the real use3DHydration applies nothing while held and restores once released", async () => {
    const { use3DHydration } = await vi.importActual<typeof import("../use3DHydration")>("../use3DHydration");
    const project = {
      id: "proj-9", roomDimensions: { lengthM: 9, widthM: 7, heightM: 3 }, studioSelection: null,
    } as unknown as ProjectContext;
    const catalog = { enclosed: [], rackFrames: [] };
    type Run = { setForm: ReturnType<typeof vi.fn>; setMode: ReturnType<typeof vi.fn>; restored: boolean };
    const run = (current: unknown, cat: typeof catalog | null): Run => {
      const [setForm, setMode, holdRestoreRef] = [vi.fn(), vi.fn(), { current }];
      const { result } = renderHook(() =>
        use3DHydration({ project, form: INITIAL_FORM, setForm, setMode, catalog: cat, holdRestoreRef }));
      return { setForm, setMode, restored: result.current.studioRestored };
    };

    const held = run({}, catalog);
    expect(held.setForm).not.toHaveBeenCalled();
    expect(held.setMode).not.toHaveBeenCalled();
    expect(held.restored).toBe(true);
    // Held while the catalog is still loading: the restore is still skipped.
    const heldLoading = run({}, null);
    expect(heldLoading.setForm).not.toHaveBeenCalled();
    expect(heldLoading.restored).toBe(true);

    const released = run(null, catalog);
    const applied = released.setForm.mock.calls
      .map(([fn]) => (fn as (f: FormState) => FormState)(INITIAL_FORM))
      .find((f) => f.roomLength !== INITIAL_FORM.roomLength);
    expect(applied?.roomLength).toBe("9");
    expect(released.restored).toBe(true);
  });
});

describe("EBATT-616 replace warning", () => {
  const PROJ9 = "/api/v1/projects/proj-9";
  /** PATCH → 200; GET proj-9 → the given saved placements; anything else → 404. */
  function stubProjectGet(placements: unknown[]): void {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") return new Response(JSON.stringify({ success: true }), { status: 200 });
      if (url === PROJ9 && !init?.method) {
        return new Response(JSON.stringify({ success: true, result: { project: { cabinetPlacements: placements } } }));
      }
      return new Response("{}", { status: 404 });
    }));
  }

  it("R1: should ask before replacing a saved layout; Cancel sends no PATCH, Replace sends one", async () => {
    layoutMock.result = DRAWN;
    stubProjectGet(DRAWN.candidates[0].positions);
    projectCtxMock.value.activate = realActivate();
    render(<RoomLayout3DClient />);

    await saveAndPick();

    expect(await screen.findByTestId("attach-replace-confirm")).toHaveTextContent(
      "DC-NINE already has a saved layout — replace it with the design on screen?",
    );
    fireEvent.click(screen.getByTestId("attach-replace-cancel"));
    expect(screen.getByTestId("attach-project-list")).toBeInTheDocument();
    expect(projectCtxMock.value.activate).not.toHaveBeenCalled();
    expect(patchCalls()).toHaveLength(0);

    await act(async () => {
      fireEvent.click(screen.getByTestId("attach-project-row"));
    });
    fireEvent.click(await screen.findByTestId("attach-replace-ok"));
    expect(await screen.findByText("Saved to DC-NINE ✓")).toBeInTheDocument();
    expect(patchCalls()).toHaveLength(1);
    expect(patchCalls()[0][0]).toBe(PROJ9);
  });

  it("R2: should not ask, or check, when nothing is drawn", async () => {
    layoutMock.result = null;
    stubProjectGet(DRAWN.candidates[0].positions);
    render(<RoomLayout3DClient />);

    await saveAndPick();

    await waitFor(() => expect(screen.queryByTestId("attach-project-list")).toBeNull());
    expect(projectCtxMock.value.activate).toHaveBeenCalledWith("proj-9");
    expect(patchCalls()).toHaveLength(0);
    const calls = vi.mocked(globalThis.fetch).mock.calls as unknown as Array<[string, RequestInit?]>;
    expect(calls.filter(([url, init]) => url === PROJ9 && !init?.method)).toHaveLength(0);
  });
});
