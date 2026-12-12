// @vitest-environment jsdom
/**
 * EBATT-312 Sprint 4 — "Export DXF" button tests (spec §5-Sprint-4, plan §6.2).
 * C1–C4 render ExportButtonOverlay directly (pure sceneToRoomPlan + mocked lucide);
 * C5–C6 render BatterySceneCanvas via the fiber/World/extends mocks cloned from
 * view-toolbar-overlay.test.tsx (copied, NOT imported — importing another test module
 * executes its suites) to pin the §4.5 dxf gating. jsdom's URL lacks createObjectURL/
 * revokeObjectURL — assigned per plan D8 (the gltf-exporter whole-document stubGlobal
 * is node-env-only and would break RTL here).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "canvas-stub" }, children),
  useThree: () => ({}),
  extend: vi.fn(),
}));

vi.mock("../canvas/World", () => ({ default: () => null }));
vi.mock("@/lib/3d/extends", () => ({}));

vi.mock("lucide-react", () => {
  const stub = (name: string) => (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": `icon-${name}`, ...props });
  return {
    Camera: stub("Camera"), Ruler: stub("Ruler"), RulerDimensionLine: stub("RulerDimensionLine"),
    Eraser: stub("Eraser"), Footprints: stub("Footprints"), Scissors: stub("Scissors"),
    Sparkles: stub("Sparkles"), Download: stub("Download"), Loader2: stub("Loader2"),
  };
});

import ExportButtonOverlay from "../ExportButtonOverlay";
import BatterySceneCanvas from "../BatterySceneCanvas";
import { sceneToRoomPlan } from "@/lib/3d/scene-to-room-plan";
import type { SceneData } from "@/lib/3d/spatial-bridge";

// Fixture cloned from scene-to-room-plan.test.ts: one cabinet, 6×4×3 room.
const fixtureScene = {
  room: { length: 6, width: 4, height: 3 },
  cabinets: [{
    position: { x: 0, y: 0, z: 0 }, rotation: 0,
    data: { cabinet: { width: 0.6, depth: 0.8 } },
    isCompliant: true, violations: [], rackId: "rack-1", batteryCount: 4, kind: "cabinet",
  }],
  bestCandidateId: "test",
  roomAnalysis: {} as never,
} as unknown as SceneData;

const PROJECT_ID = "p1";
const dxfProp = { projectId: PROJECT_ID, sceneData: fixtureScene };

const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click");
let clickedAnchor: HTMLAnchorElement | null = null;
let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  clickedAnchor = null;
  clickSpy.mockImplementation(function (this: HTMLAnchorElement) {
    clickedAnchor = this;
  });
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
  URL.createObjectURL = vi.fn(() => "blob:mock");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (URL as unknown as Record<string, unknown>).createObjectURL;
  delete (URL as unknown as Record<string, unknown>).revokeObjectURL;
  vi.clearAllMocks();
});

function renderOverlay(withDxf: boolean): void {
  render(<ExportButtonOverlay controllerRef={{ current: null }} dxf={withDxf ? dxfProp : undefined} />);
}

describe("ExportButtonOverlay — Export DXF (EBATT-312)", () => {
  it("C1 — without the dxf prop only the GLB button renders", () => {
    renderOverlay(false);
    expect(screen.getByText("Export 3D")).toBeInTheDocument();
    expect(screen.queryByTestId("export-dxf-button")).toBeNull();
  });

  it("C2 — with the dxf prop both buttons render", () => {
    renderOverlay(true);
    expect(screen.getByText("Export 3D")).toBeInTheDocument();
    expect(screen.getByText("Export DXF")).toBeInTheDocument();
    expect(screen.getByTestId("export-dxf-button")).toBeInTheDocument();
  });

  it("C3 — click POSTs the sceneToRoomPlan room; a 500 shows the HTTP error and downloads nothing", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });
    renderOverlay(true);

    fireEvent.click(screen.getByTestId("export-dxf-button"));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    // Body computed with the REAL sceneToRoomPlan on the SAME fixture (plan D9).
    expect(mockFetch).toHaveBeenCalledWith(`/api/v1/projects/${PROJECT_ID}/drawings/dxf`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ room: sceneToRoomPlan(fixtureScene) }),
    });

    await waitFor(() => expect(screen.getByTestId("export-dxf-button")).not.toBeDisabled());
    expect(screen.getByText("Export DXF")).toBeInTheDocument(); // no stuck spinner
    const alert = screen.getByTestId("export-dxf-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert.textContent).toBe("DXF export failed (HTTP 500). Try again.");
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("C4 — an ok response downloads via blob→anchor and revokes the URL", async () => {
    mockFetch.mockResolvedValue({ ok: true, blob: async () => new Blob(["999"]) });
    renderOverlay(true);

    fireEvent.click(screen.getByTestId("export-dxf-button"));

    await waitFor(() => expect(clickSpy).toHaveBeenCalledTimes(1));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickedAnchor?.download).toBe(`floor-plan-${PROJECT_ID}.dxf`);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock");
    await waitFor(() => expect(screen.getByTestId("export-dxf-button")).not.toBeDisabled());
  });

  it("C12 — a 400 is visible with its HTTP status and the button re-enables", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 400 });
    renderOverlay(true);

    fireEvent.click(screen.getByTestId("export-dxf-button"));

    const alert = await waitFor(() => screen.getByTestId("export-dxf-error"));
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert.textContent).toBe("DXF export failed (HTTP 400). Try again.");
    await waitFor(() => expect(screen.getByTestId("export-dxf-button")).not.toBeDisabled());
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("C13 — a thrown fetch is visible as a failure before any server answer", async () => {
    mockFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    renderOverlay(true);

    fireEvent.click(screen.getByTestId("export-dxf-button"));

    const alert = await waitFor(() => screen.getByTestId("export-dxf-error"));
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert.textContent).toBe("DXF export failed before the server answered. Try again.");
    await waitFor(() => expect(screen.getByTestId("export-dxf-button")).not.toBeDisabled());
  });
});

describe("BatterySceneCanvas — dxf prop gating (§4.5)", () => {
  it("C5 — threads dxf when sceneData and dxfProjectId are both present", () => {
    render(<BatterySceneCanvas sceneData={fixtureScene} cameraType="perspective"
      activePreset={null} onPresetSelect={vi.fn()} dxfProjectId={PROJECT_ID} />);
    expect(screen.getByTestId("export-dxf-button")).toBeInTheDocument();
  });

  it("C6 — omits the DXF button without dxfProjectId (fixtures mode)", () => {
    render(<BatterySceneCanvas sceneData={fixtureScene} cameraType="perspective"
      activePreset={null} onPresetSelect={vi.fn()} />);
    expect(screen.queryByTestId("export-dxf-button")).toBeNull();
  });
});

// EBATT-632 (C3, §4.7): the same fixture with its unit flagged as placed under the enclosed rule.
const flaggedScene = {
  ...fixtureScene, cabinets: [{ ...fixtureScene.cabinets[0], enclosed: true }],
} as SceneData;
/** The front working space at 48 V: wallUnitWorkingSpaceM(48) = 0.914 (pinned in enclosed-room-plan.test.ts test 5). */
const ENCLOSED_FRONT_48V = { facing: "+y", depthM: 0.914 };

/** Clicks Export DXF and returns the raw POST body (the C3 non-ok pattern, so nothing downloads). */
async function postedDxfBody(): Promise<string> {
  mockFetch.mockResolvedValue({ ok: false, status: 500 });
  fireEvent.click(screen.getByTestId("export-dxf-button"));
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByTestId("export-dxf-button")).not.toBeDisabled());
  return (mockFetch.mock.calls[0][1] as { body: string }).body;
}

describe("EBATT-632 — the DXF room plan carries the enclosed front key", () => {
  it("C7 — should post the enclosedFront key when the dxf prop carries the system voltage", async () => {
    render(<ExportButtonOverlay controllerRef={{ current: null }}
      dxf={{ projectId: PROJECT_ID, sceneData: flaggedScene, systemVoltage: 48 }} />);
    const body = JSON.parse(await postedDxfBody());
    expect(body.room.cabinets[0].enclosedFront).toEqual(ENCLOSED_FRONT_48V);
  });

  it("C8 — should post today's room with no key when the voltage is absent", async () => {
    render(<ExportButtonOverlay controllerRef={{ current: null }}
      dxf={{ projectId: PROJECT_ID, sceneData: flaggedScene }} />);
    const raw = await postedDxfBody();
    expect(raw).toBe(JSON.stringify({ room: sceneToRoomPlan(flaggedScene) }));
    expect(raw).not.toContain('"enclosedFront"');
  });

  it("C9 — should thread the canvas systemVoltage into the DXF body", async () => {
    render(<BatterySceneCanvas sceneData={flaggedScene} cameraType="perspective"
      activePreset={null} onPresetSelect={vi.fn()} dxfProjectId={PROJECT_ID} systemVoltage={48} />);
    const body = JSON.parse(await postedDxfBody());
    expect(body.room.cabinets[0].enclosedFront).toEqual(ENCLOSED_FRONT_48V);
  });
});

// EBATT-767 (OD-3): the same fixture with its unit turned 180°, which the drawings refuse.
const turnedScene = {
  ...fixtureScene, cabinets: [{ ...fixtureScene.cabinets[0], rotation: Math.PI }],
} as SceneData;

describe("EBATT-767 — Export DXF shows the unsupported-rotation error", () => {
  it("C10 — should show the typed error, send no request and re-enable the button for a half-turned unit", async () => {
    render(<ExportButtonOverlay controllerRef={{ current: null }}
      dxf={{ projectId: PROJECT_ID, sceneData: turnedScene }} />);
    fireEvent.click(screen.getByTestId("export-dxf-button"));

    const alert = await waitFor(() => screen.getByTestId("export-dxf-error"));
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert.textContent).toContain("rack-1");
    expect(alert.textContent).toContain("180°");
    expect(mockFetch).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("export-dxf-button")).not.toBeDisabled());
  });

  it("C11 — should clear the rotation error and post when re-rendered with the unturned scene", async () => {
    const { rerender } = render(<ExportButtonOverlay controllerRef={{ current: null }}
      dxf={{ projectId: PROJECT_ID, sceneData: turnedScene }} />);
    fireEvent.click(screen.getByTestId("export-dxf-button"));
    await waitFor(() => screen.getByTestId("export-dxf-error"));
    await waitFor(() => expect(screen.getByTestId("export-dxf-button")).not.toBeDisabled());

    rerender(<ExportButtonOverlay controllerRef={{ current: null }} dxf={dxfProp} />);
    const body = await postedDxfBody();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(body).toBe(JSON.stringify({ room: sceneToRoomPlan(fixtureScene) }));
    // The stale unsupported-rotation text is cleared; the fresh 500 answer replaces it (EBATT-817).
    const alert = screen.getByTestId("export-dxf-error");
    expect(alert.textContent).toBe("DXF export failed (HTTP 500). Try again.");
    expect(alert.textContent).not.toContain("180°");
  });

  it("C14 — the 500 helper path still posts the DXF body and surfaces the HTTP status", async () => {
    renderOverlay(true);
    const body = await postedDxfBody();
    expect(body).toBe(JSON.stringify({ room: sceneToRoomPlan(fixtureScene) }));
    expect(screen.getByTestId("export-dxf-error").textContent).toBe("DXF export failed (HTTP 500). Try again.");
    expect(screen.getByTestId("export-dxf-button")).not.toBeDisabled();
  });
});
