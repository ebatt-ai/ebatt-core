// @vitest-environment jsdom
/**
 * DrawingsPanel (EBATT-252 Sprint 1; rewired EBATT-257 Sprint 3) — renders the
 * status rows + CTA (EBATT-758: the 3D Snapshot row only once a FLOOR3D was filed) and drives the generate flow via `useGenerateDrawings`.
 * The hook owns prepare → render → save → mismatch-retry, so it is mocked here;
 * the panel test asserts only the panel's contract (call once, map the result,
 * surface errors, disable while busy).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// Controllable hook mock. `generate` and `busy` are swapped per test.
const hookState: {
  generate: ReturnType<typeof vi.fn>;
  busy: boolean;
  error: string | null;
} = { generate: vi.fn(), busy: false, error: null };

vi.mock("@/hooks/useGenerateDrawings", () => ({
  useGenerateDrawings: () => hookState,
}));

import DrawingsPanel, { type DrawingsPanelProps } from "../DrawingsPanel";

const props: DrawingsPanelProps = {
  projectId: "proj-1",
  systemData: {} as DrawingsPanelProps["systemData"],
  room: { roomLengthM: 0, roomWidthM: 0, cabinets: [], ports: [] },
  electrical: {
    systemVoltageV: null,
    cellsInSeries: null,
    designMargin: null,
    agingFactor: null,
    temperatureCorrection: null,
    model: null,
    manufacturer: null,
    chemistry: null,
    blockVoltageV: null,
    cellCount: null,
    capacityAh: null,
    weightKg: null,
    seriesGroups: null,
    parallelGroups: null,
    quantity: null,
  },
  issueDate: "2026-06-13",
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  hookState.generate = vi.fn();
  hookState.busy = false;
  hookState.error = null;
});

describe("DrawingsPanel", () => {
  it("renders the CTA and 2 idle status rows", () => {
    render(<DrawingsPanel {...props} />);
    expect(screen.getByRole("button", { name: /generate drawings/i })).toBeInTheDocument();
    expect(screen.getByText("Layout Plan")).toBeInTheDocument();
    expect(screen.getByText("Elevations")).toBeInTheDocument();
    expect(screen.queryByText("3D Snapshot")).toBeNull();
    expect(screen.getAllByText("Idle")).toHaveLength(2);
  });

  it("calls generate once on click and transitions rows to Generated", async () => {
    hookState.generate = vi.fn().mockResolvedValue([
      { docType: "FLOOR", docRegisterId: "d1", docNumber: "DR-001", revisionLetter: "A", numberMismatch: false },
      { docType: "ELEVATION_2D", docRegisterId: "d2", docNumber: "DR-002", revisionLetter: "A", numberMismatch: false },
      { docType: "FLOOR3D", docRegisterId: "d3", docNumber: "DR-003", revisionLetter: "A", numberMismatch: false },
    ]);

    render(<DrawingsPanel {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /generate drawings/i }));

    await waitFor(() => expect(screen.getByText(/DR-001 Rev A · Preview/)).toBeInTheDocument());
    expect(hookState.generate).toHaveBeenCalledTimes(1);
    expect(hookState.generate).toHaveBeenCalledWith({
      projectId: "proj-1",
      systemData: props.systemData,
      room: props.room,
      electrical: props.electrical,
      issueDate: "2026-06-13",
    });
    expect(screen.getByText(/DR-003 Rev A · Preview/)).toBeInTheDocument();
    // An older server that still files FLOOR3D: the 3D row shows with its Preview link.
    expect(screen.getByText("3D Snapshot")).toBeInTheDocument();
  });

  it("shows no 3D row and no 'Not returned' when the generate files only FLOOR and ELEVATION_2D", async () => {
    hookState.generate = vi.fn().mockResolvedValue([
      { docType: "FLOOR", docRegisterId: "d1", docNumber: "DR-001", revisionLetter: "A", numberMismatch: false },
      { docType: "ELEVATION_2D", docRegisterId: "d2", docNumber: "DR-002", revisionLetter: "A", numberMismatch: false },
    ]);

    render(<DrawingsPanel {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /generate drawings/i }));

    await waitFor(() => expect(screen.getByText(/DR-001 Rev A · Preview/)).toBeInTheDocument());
    expect(screen.getByText(/DR-002 Rev A · Preview/)).toBeInTheDocument();
    expect(screen.getAllByText(/· Preview/)).toHaveLength(2);
    expect(screen.queryByText("3D Snapshot")).toBeNull();
    expect(screen.queryByText("Not returned")).toBeNull();
  });

  it("shows no 3D row while a generate is pending", async () => {
    hookState.generate = vi.fn().mockReturnValue(new Promise(() => {}));
    render(<DrawingsPanel {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /generate drawings/i }));

    await waitFor(() => expect(screen.getAllByText("Generating…")).toHaveLength(2));
    expect(screen.queryByText("3D Snapshot")).toBeNull();
  });

  it("surfaces an error on a rejected generate", async () => {
    hookState.generate = vi.fn().mockRejectedValue(new Error("Save failed (500)"));
    render(<DrawingsPanel {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /generate drawings/i }));
    await waitFor(() => expect(screen.getAllByText(/Save failed \(500\)/)).toHaveLength(2));
    expect(screen.queryByText("3D Snapshot")).toBeNull();
  });

  it("disables the CTA while the hook is busy", () => {
    hookState.busy = true;
    render(<DrawingsPanel {...props} />);
    expect(screen.getByRole("button", { name: /generate drawings/i })).toBeDisabled();
  });
});

// --- EBATT-302 Sprint 6: rack prop --------------------------------------
//
// Local copy of the J1 fixture literal (prepare route.test.ts) — copied, NOT
// imported: importing another test module would execute its suites here.
const RACK_FIXTURE: NonNullable<DrawingsPanelProps["rack"]> = {
  frameName: "RK-3T",
  frameWidthMm: 1900,
  frameHeightMm: 1600,
  frameDepthMm: 600,
  tierCount: 3,
  tierSpacingMm: 350,
  tierDeckElevationsMm: [100, 450, 800],
  tierDepthPositions: [1, 1, 1],
  perTierBatteryCounts: [8, 8, 4],
  unitsAlongLength: 8,
  batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
  rackCount: 2,
  seismicRating: "UBC Zone 4",
  frameWeightKg: 85,
  floorLoadingKgM2: 640,
  reviewStatus: "unreviewed",
};

describe("EBATT-302 Sprint 6 — rack prop", () => {
  it("passes the rack payload through to generate (deep-equal)", async () => {
    hookState.generate = vi.fn().mockResolvedValue([]);
    render(<DrawingsPanel {...props} rack={RACK_FIXTURE} />);
    fireEvent.click(screen.getByRole("button", { name: /generate drawings/i }));

    await waitFor(() => expect(hookState.generate).toHaveBeenCalledTimes(1));
    const arg = hookState.generate.mock.calls[0][0] as { rack?: unknown };
    expect(arg.rack).toEqual(RACK_FIXTURE);
  });

  it("omits the rack field entirely when the prop is null (omit-never-null, §4.6)", async () => {
    hookState.generate = vi.fn().mockResolvedValue([]);
    render(<DrawingsPanel {...props} rack={null} />);
    fireEvent.click(screen.getByRole("button", { name: /generate drawings/i }));

    await waitFor(() => expect(hookState.generate).toHaveBeenCalledTimes(1));
    const arg = hookState.generate.mock.calls[0][0] as Record<string, unknown>;
    expect("rack" in arg).toBe(false);
  });
});

// --- EBATT-599 Sprint 5: equipment prop -----------------------------------
//
// Local copy of the WALL fixture literal (project-equipment-rack.test.ts) —
// copied, NOT imported: importing another test module would execute its suites here.
const EQUIPMENT_FIXTURE: NonNullable<DrawingsPanelProps["equipment"]> = {
  profileName: "wall-12u-600", widthMm: 600, heightMm: 583.4, plinthMm: 1300, wallMounted: true,
  usableRu: 12, freeRu: 10, reviewStatus: "unreviewed",
  slots: [
    { startRu: 12, ruHeight: 1, componentType: "dc_distribution", label: "1U MCB distribution",
      modelNumber: "D00001.022", reviewStatus: "unreviewed" },
    { startRu: 11, ruHeight: 1, componentType: "subrack", label: "Flatpack S shelf",
      modelNumber: "C10032.010", moduleSlots: 6, modulesFitted: 5, reviewStatus: "unreviewed" },
  ],
};

describe("EBATT-599 Sprint 5 — equipment prop", () => {
  it("passes the equipment payload through to generate (deep-equal)", async () => {
    hookState.generate = vi.fn().mockResolvedValue([]);
    render(<DrawingsPanel {...props} equipment={EQUIPMENT_FIXTURE} />);
    fireEvent.click(screen.getByRole("button", { name: /generate drawings/i }));

    await waitFor(() => expect(hookState.generate).toHaveBeenCalledTimes(1));
    const arg = hookState.generate.mock.calls[0][0] as { equipment?: unknown };
    expect(arg.equipment).toEqual(EQUIPMENT_FIXTURE);
  });

  it("omits the equipment field entirely when the prop is null (omit-never-null, §4.6)", async () => {
    hookState.generate = vi.fn().mockResolvedValue([]);
    render(<DrawingsPanel {...props} equipment={null} />);
    fireEvent.click(screen.getByRole("button", { name: /generate drawings/i }));

    await waitFor(() => expect(hookState.generate).toHaveBeenCalledTimes(1));
    const arg = hookState.generate.mock.calls[0][0] as Record<string, unknown>;
    expect("equipment" in arg).toBe(false);
  });
});
