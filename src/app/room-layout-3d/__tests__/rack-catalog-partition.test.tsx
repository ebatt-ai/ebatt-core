// @vitest-environment jsdom
/**
 * EBATT-301 Sprint 4 — catalog partition (spec §5-Sprint-4 test #6, plan
 * P4/P7). Full `RoomLayout3DClient` render on the client-backcompat mock set,
 * plus a fetch stub and a `DesignFormPanel` prop-recorder mock. The
 * importOriginal spread is load-bearing: `INITIAL_FORM`, `CLEARANCE_PRESETS`,
 * and `DesignNumberField` are value-imported elsewhere in the client module
 * graph. This file's mock is why the direct-render cases live in
 * rack-form.test.tsx (plan P4 — the mock would poison them here).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { CabinetRow } from "@/lib/cabinets/types";

const { recordedProps } = vi.hoisted(() => ({
  recordedProps: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(),
  }),
  useActiveProject: () => null,
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));

vi.mock("../useLayoutGeneration", () => ({
  useLayoutGeneration: () => ({
    result: null,
    selectedIndex: 0,
    loading: false,
    error: null,
    handleGenerate: vi.fn(),
    handleResyncTopology: vi.fn(),
    handleCandidateSwitch: vi.fn(),
  }),
}));

vi.mock("../use3DHydration", () => ({ use3DHydration: () => {} }));

vi.mock("@/components/3d/BatterySceneCanvas", () => ({ default: () => null }));

vi.mock("@/lib/wizard/recommendations", () => ({ getNextStepFor: () => null }));

vi.mock("../DesignFormPanel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../DesignFormPanel")>();
  return {
    ...actual,
    default: (props: Record<string, unknown>): null => {
      recordedProps.push(props);
      return null;
    },
  };
});

import RoomLayout3DClient from "../RoomLayout3DClient";

const makeRow = (over: Partial<CabinetRow>): CabinetRow =>
  ({
    id: "cab-a",
    name: "Enclosed A",
    category: "telecom",
    width_mm: 600,
    height_mm: 2000,
    depth_mm: 400,
    is_open_frame: 0,
    frame_material: null,
    ...over,
  }) as CabinetRow;

const ENCLOSED_A = makeRow({});
const ENCLOSED_B = makeRow({ id: "cab-b", name: "Enclosed B", category: "substation" });
const OPEN_FRAME = makeRow({ id: "rack-x", name: "Open Rack X", is_open_frame: 1, frame_material: "steel" });
// Open-frame row deliberately in the middle — order must not matter to the partition.
const FIXTURE_ROWS = [ENCLOSED_A, OPEN_FRAME, ENCLOSED_B];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  recordedProps.length = 0;
});

describe("RoomLayout3DClient catalog partition (EBATT-301 Sprint 4)", () => {
  it("T6: fetches ?is_open_frame=all, partitions enclosed/open, auto-selects first enclosed", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ success: true, result: { cabinets: FIXTURE_ROWS } }),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<RoomLayout3DClient />);
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/cabinets?is_open_frame=all");

    await waitFor(() => {
      const last = recordedProps[recordedProps.length - 1] as {
        cabinets: CabinetRow[];
        rackFrames?: CabinetRow[];
        form: { cabinetId: string };
      };
      // NULL/0 → enclosed (today's dropdown semantics preserved exactly, plan P7).
      expect(last.cabinets).toEqual([ENCLOSED_A, ENCLOSED_B]);
      expect(last.rackFrames).toEqual([OPEN_FRAME]);
      // Auto-select of the first ENCLOSED row preserved.
      expect(last.form.cabinetId).toBe("cab-a");
    });
  });
});
