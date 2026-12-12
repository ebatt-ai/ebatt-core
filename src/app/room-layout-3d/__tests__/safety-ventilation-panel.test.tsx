// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { ComponentProps } from "react";

import SafetyVentilationPanel, {
  heightDifferenceFromPorts,
} from "../SafetyVentilationPanel";
import { ventilationTemperatureFromProject } from "../ventilation-temperature";
import type { Room3D } from "@/lib/3d/vent-port-geometry";
import type { VentilationPort, H2VisualizationResult } from "@/lib/h2-visualization/types";
import type { SceneData } from "@/lib/3d/scene-types";
import { applyOverridesToScene } from "@/lib/3d/placement-overrides";
import goldensJson from "@/lib/3d/__tests__/fixtures/scene-goldens.json";

type Props = ComponentProps<typeof SafetyVentilationPanel>;

const ROOM: Room3D = { length: 10, width: 8, height: 3 };

const PORTS: VentilationPort[] = [
  { id: "port-1", wall: "south", offset: 2, type: "inlet", heightM: 0.3 },
  { id: "port-2", wall: "north", offset: 4.5, type: "outlet", heightM: 2.7 },
];

// The golden's battery units (rack-1..3; the 0-battery envelope charger rack-0 is excluded) give the
// zone { x 3, y 4.4, width 4, depth 0.6 } (#1534), comfortably inside ROOM.
const SCENE = (goldensJson as unknown as Record<string, { scene: SceneData }>)["cabinet-charger-envelope"].scene;

const H2_VENT_RESULT = { hydrogenProduction: 0.5, ventilationFlow: 120, airChangesPerHour: 2 };

const GRID = {
  rows: 2,
  cols: 2,
  cellSize: 0.25,
  cells: [],
  maxConcentration: 1.234,
  minConcentration: 0.1,
};

const RESULT: H2VisualizationResult = {
  grid: GRID as H2VisualizationResult["grid"],
  zoneSummary: [
    { zone: "safe", cellCount: 3, areaPercent: 75 },
    { zone: "danger", cellCount: 1, areaPercent: 25 },
  ],
  isCompliant: false,
  safeAreaPercent: 75,
  dangerAreaPercent: 25,
  recommendations: [],
};

function makeProps(overrides: Partial<Props> = {}): Props {
  return {
    room: ROOM,
    ports: PORTS,
    scene: SCENE,
    h2VentResult: H2_VENT_RESULT,
    temperatureRangeC: null,
    onH2Grid: vi.fn(),
    onSave: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function mockFetchOnce(body: unknown, status = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }),
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterEach(cleanup);

describe("SafetyVentilationPanel — H₂ zone analysis", () => {
  it("disables the run button when there are no ports", () => {
    render(<SafetyVentilationPanel {...makeProps({ ports: [] })} />);
    expect(
      screen.getByRole("button", { name: /run h₂ zone analysis/i }),
    ).toBeDisabled();
  });

  it("disables the run button when no cabinets are placed (batteryZone null)", () => {
    render(<SafetyVentilationPanel {...makeProps({ scene: { ...SCENE, cabinets: [] } })} />);
    expect(
      screen.getByRole("button", { name: /run h₂ zone analysis/i }),
    ).toBeDisabled();
  });

  it("disables with the 'No H₂ production data' reason when h2VentResult is absent or zero", () => {
    const { rerender } = render(
      <SafetyVentilationPanel {...makeProps({ h2VentResult: null })} />,
    );
    expect(
      screen.getByRole("button", { name: /run h₂ zone analysis/i }),
    ).toBeDisabled();
    expect(
      screen.getByText(/no h₂ production data/i),
    ).toBeInTheDocument();

    rerender(
      <SafetyVentilationPanel
        {...makeProps({ h2VentResult: { hydrogenProduction: 0, ventilationFlow: 0 } })}
      />,
    );
    expect(screen.getByText(/no h₂ production data/i)).toBeInTheDocument();
  });

  it("on a mocked 200 envelope calls onH2Grid with the grid and shows compliance", async () => {
    mockFetchOnce({ success: true, result: RESULT });
    const onH2Grid = vi.fn();
    render(<SafetyVentilationPanel {...makeProps({ onH2Grid })} />);

    const button = screen.getByRole("button", { name: /run h₂ zone analysis/i });
    expect(button).toBeEnabled();
    fireEvent.click(button);

    await waitFor(() => expect(onH2Grid).toHaveBeenCalledWith(GRID));
    expect(screen.getByText(/non-compliant/i)).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/v1/h2-zones/calculate",
      expect.objectContaining({ method: "POST", credentials: "same-origin", cache: "no-store" }),
    );
  });

  it("POST body strips heightM from ports", async () => {
    mockFetchOnce({ success: true, result: RESULT });
    render(<SafetyVentilationPanel {...makeProps()} />);
    fireEvent.click(screen.getByRole("button", { name: /run h₂ zone analysis/i }));

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/v1/h2-zones/calculate",
        expect.objectContaining({ method: "POST" }),
      ),
    );

    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.ventilationPorts).toEqual([
      { id: "port-1", wall: "south", offset: 2, type: "inlet" },
      { id: "port-2", wall: "north", offset: 4.5, type: "outlet" },
    ]);
    expect(body.ventilationPorts[0]).not.toHaveProperty("heightM");
  });

  // #1534: literals hand-derived from the golden (1.0 × 0.6 cabinets, room 8 × 6, centre → calculator frame, y = W/2 − z).
  // rack-1..3 span x 3..7, y 4.4..5.0; rack-3 dragged to centre (7.5, 4.0) spans x 7..8, y 1.7..2.3.
  async function runAndReadZone(scene: SceneData): Promise<unknown> {
    mockFetchOnce({ success: true, result: RESULT });
    render(<SafetyVentilationPanel {...makeProps({ scene })} />);
    fireEvent.click(screen.getByRole("button", { name: /run h₂ zone analysis/i }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    return JSON.parse(init.body as string).batteryZone;
  }

  it("POSTs the drawn scene's battery zone (#1534)", async () => {
    expect(await runAndReadZone(SCENE)).toEqual({ x: 3, y: 4.4, width: 4, depth: 0.6 });
  });

  it("POSTs the dragged zone after an unsaved move (#1534)", async () => {
    const dragged = applyOverridesToScene(SCENE, { "rack-3": { x: 7.5, y: 4.0 } }, 48);
    expect(await runAndReadZone(dragged)).toEqual({ x: 3, y: 1.7, width: 5, depth: 3.3 });
  });

  it("disables the run button when a battery unit sits left of the x = 0 wall (#1534 D2)", () => {
    const scene = structuredClone(SCENE);
    // rack-1 (1.0 m wide) at centre x −4.3 → left edge −4.3 − 0.5 + 4 = −0.8 < 0.
    scene.cabinets[1].position.x = -4.3;
    render(<SafetyVentilationPanel {...makeProps({ scene })} />);
    expect(
      screen.getByRole("button", { name: /run h₂ zone analysis/i }),
    ).toBeDisabled();
  });

  it("onH2Grid receives the full grid including cells", async () => {
    const gridWithCells = {
      ...GRID,
      cells: [{ row: 0, col: 0, centerX: 0.125, centerY: 0.125, concentration: 0.5, zone: "safe" as const }],
    };
    const resultWithCells: H2VisualizationResult = { ...RESULT, grid: gridWithCells };
    mockFetchOnce({ success: true, result: resultWithCells });
    const onH2Grid = vi.fn();
    render(<SafetyVentilationPanel {...makeProps({ onH2Grid })} />);
    fireEvent.click(screen.getByRole("button", { name: /run h₂ zone analysis/i }));

    await waitFor(() => expect(onH2Grid).toHaveBeenCalledTimes(1));
    const calledWith = onH2Grid.mock.calls[0][0];
    expect(calledWith.cells).toHaveLength(1);
    expect(calledWith.cells[0]).toMatchObject({ row: 0, col: 0, zone: "safe" });
  });

  it("shows 'Session expired' error on 401 and loading clears", async () => {
    mockFetchOnce({}, 401);
    const onH2Grid = vi.fn();
    render(<SafetyVentilationPanel {...makeProps({ onH2Grid })} />);
    fireEvent.click(screen.getByRole("button", { name: /run h₂ zone analysis/i }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/session expired/i),
    );
    expect(onH2Grid).not.toHaveBeenCalled();
    // button re-enabled (loading cleared)
    expect(screen.getByRole("button", { name: /run h₂ zone analysis/i })).toBeEnabled();
  });

  it("shows rate-limit error on 429 and loading clears", async () => {
    mockFetchOnce({}, 429);
    const onH2Grid = vi.fn();
    render(<SafetyVentilationPanel {...makeProps({ onH2Grid })} />);
    fireEvent.click(screen.getByRole("button", { name: /run h₂ zone analysis/i }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/rate limit/i),
    );
    expect(onH2Grid).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /run h₂ zone analysis/i })).toBeEnabled();
  });

  it("shows generic error when envelope success=false and loading clears", async () => {
    mockFetchOnce({ success: false, error: { message: "Calculation engine error" } });
    const onH2Grid = vi.fn();
    render(<SafetyVentilationPanel {...makeProps({ onH2Grid })} />);
    fireEvent.click(screen.getByRole("button", { name: /run h₂ zone analysis/i }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/calculation engine error/i),
    );
    expect(onH2Grid).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /run h₂ zone analysis/i })).toBeEnabled();
  });
});

// VentilationDesignResult-shaped fixture (only the rendered fields are needed).
const VENT_RESULT = {
  hybridSplit: { naturalPercentage: 60, forcedPercentage: 40, naturalFlow: 72, forcedFlow: 48 },
  environmentalCorrections: {},
  correctedVentilationFlow: 132.5,
  fanSystem: { baseFans: 2, redundancy: 1, totalFans: 3, configuration: "2+1 redundant" },
  apertureArea: 450,
  equivalentDiameter: 239,
  compliance: [],
  recommendations: [],
  warnings: ["Forced ventilation required"],
};

describe("SafetyVentilationPanel — ventilation design", () => {
  it("heightDifferenceFromPorts: returns outletHigh − inletLow, clamped to 0.1–10", () => {
    // inlet 0.3, outlet 2.7 → diff 2.4 (within bounds)
    expect(heightDifferenceFromPorts(PORTS, ROOM.height)).toBeCloseTo(2.4, 5);

    // diff above 10 m is clamped to 10
    const tall: VentilationPort[] = [
      { id: "i", wall: "south", offset: 1, type: "inlet", heightM: 0 },
      { id: "o", wall: "north", offset: 1, type: "outlet", heightM: 25 },
    ];
    expect(heightDifferenceFromPorts(tall, ROOM.height)).toBe(10);
  });

  it("heightDifferenceFromPorts: undefined when diff < 0.1 m or no inlet/outlet", () => {
    const flat: VentilationPort[] = [
      { id: "i", wall: "south", offset: 1, type: "inlet", heightM: 1.0 },
      { id: "o", wall: "north", offset: 1, type: "outlet", heightM: 1.05 },
    ];
    expect(heightDifferenceFromPorts(flat, ROOM.height)).toBeUndefined();

    const inletsOnly: VentilationPort[] = [
      { id: "i", wall: "south", offset: 1, type: "inlet", heightM: 0.3 },
    ];
    expect(heightDifferenceFromPorts(inletsOnly, ROOM.height)).toBeUndefined();

    const outletsOnly: VentilationPort[] = [
      { id: "o", wall: "north", offset: 1, type: "outlet", heightM: 2.7 },
    ];
    expect(heightDifferenceFromPorts(outletsOnly, ROOM.height)).toBeUndefined();
  });

  it("on a mocked 200 envelope renders fan count, required airflow and POSTs all six fields", async () => {
    mockFetchOnce({ success: true, result: VENT_RESULT });
    render(<SafetyVentilationPanel {...makeProps()} />);

    const button = screen.getByRole("button", { name: /run ventilation design/i });
    expect(button).toBeEnabled();
    fireEvent.click(button);

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/v1/ventilation/design",
        expect.objectContaining({ method: "POST", credentials: "same-origin", cache: "no-store" }),
      ),
    );

    // totalFans + required airflow rendered
    expect(await screen.findByText(/132\.5 m³\/h/)).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText(/forced ventilation required/i)).toBeInTheDocument();

    // POST body carries all six required fields (heightDifference derived = 2.4)
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      hydrogenProductionRate: 0.5,
      ventilationFlow: 120,
      roomHeight: 3,
      temperatureCelsius: 25,
      altitudeMeters: 0,
    });
    expect(body.heightDifference).toBeCloseTo(2.4, 5);
  });

  it("disables the ventilation button when h2VentResult.ventilationFlow is missing", () => {
    render(
      <SafetyVentilationPanel
        {...makeProps({ h2VentResult: { hydrogenProduction: 0.5 } })}
      />,
    );
    expect(
      screen.getByRole("button", { name: /run ventilation design/i }),
    ).toBeDisabled();
    expect(
      screen.getByText(/run the hydrogen venting calculation first/i),
    ).toBeInTheDocument();
  });
});

describe("SafetyVentilationPanel — save to project", () => {
  // Drive the existing H₂-run path to populate `result` (no test-only prop for
  // injecting it), mirroring the first describe block's mock-fetch + click flow.
  async function runH2(result: H2VisualizationResult = RESULT): Promise<void> {
    mockFetchOnce({ success: true, result });
    fireEvent.click(
      screen.getByRole("button", { name: /run h₂ zone analysis/i }),
    );
    await screen.findByText(/non-compliant/i);
  }

  // EBATT-549: drive the ventilation-design run the same way, populating `ventResult`.
  async function runVent(): Promise<void> {
    mockFetchOnce({ success: true, result: VENT_RESULT });
    fireEvent.click(screen.getByRole("button", { name: /run ventilation design/i }));
    await screen.findByText(/132\.5 m³\/h/);
  }

  it("renders the Save button disabled with a reason when no result exists", () => {
    render(<SafetyVentilationPanel {...makeProps()} />);
    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeDisabled();
    expect(
      screen.getByText(/run the h₂ zone analysis or ventilation design first/i),
    ).toBeInTheDocument();
  });

  it("enables the Save button after a successful H₂ run", async () => {
    render(<SafetyVentilationPanel {...makeProps()} />);
    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeDisabled();

    await runH2();

    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeEnabled();
  });

  it("calls onSave once with (result, ventResult) — vent null when only H₂ ran", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SafetyVentilationPanel {...makeProps({ onSave })} />);
    await runH2();

    fireEvent.click(screen.getByRole("button", { name: /save to project/i }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(RESULT, null);
  });

  it("shows the ✓ Saved to project status after onSave resolves", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SafetyVentilationPanel {...makeProps({ onSave })} />);
    await runH2();

    fireEvent.click(screen.getByRole("button", { name: /save to project/i }));

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(/saved to project/i);
  });

  it("should name the H₂ zone analysis when only it was saved", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SafetyVentilationPanel {...makeProps({ onSave })} />);
    await runH2();

    fireEvent.click(screen.getByRole("button", { name: /save to project/i }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "✓ H₂ zone analysis saved to project",
    );
  });

  it("should name the ventilation design when only it was saved", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SafetyVentilationPanel {...makeProps({ onSave })} />);
    await runVent();

    fireEvent.click(screen.getByRole("button", { name: /save to project/i }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "✓ Ventilation design saved to project",
    );
    expect(onSave).toHaveBeenCalledWith(null, VENT_RESULT);
  });

  it("should name both when both were saved", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SafetyVentilationPanel {...makeProps({ onSave })} />);
    await runH2();
    await runVent();

    fireEvent.click(screen.getByRole("button", { name: /save to project/i }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "✓ H₂ zone analysis and ventilation design saved to project",
    );
  });

  it("shows a role=alert message and re-enables the button when onSave rejects", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("D1 write failed"));
    render(<SafetyVentilationPanel {...makeProps({ onSave })} />);
    await runH2();

    fireEvent.click(screen.getByRole("button", { name: /save to project/i }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/d1 write failed/i),
    );
    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeEnabled();
  });

  it("keeps the /save to project/i accessible name stable across idle, saving and saved", async () => {
    let resolveSave: () => void = () => {};
    const onSave = vi
      .fn()
      .mockImplementation(
        () => new Promise<void>((resolve) => (resolveSave = resolve)),
      );
    render(<SafetyVentilationPanel {...makeProps({ onSave })} />);

    // idle
    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeInTheDocument();

    await runH2();
    fireEvent.click(screen.getByRole("button", { name: /save to project/i }));

    // saving (onSave still pending)
    await screen.findByText(/saving…/i);
    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeInTheDocument();

    // saved
    resolveSave();
    await screen.findByRole("status");
    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeInTheDocument();
  });

  it("clears the ✓ Saved affirmation when a fresh calculation runs after a save", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SafetyVentilationPanel {...makeProps({ onSave })} />);
    await runH2();

    fireEvent.click(screen.getByRole("button", { name: /save to project/i }));
    await screen.findByRole("status");

    // A fresh calculation yields a NEW result object, changing the effect's
    // [result] dependency and invalidating the prior "Saved" state. ("non-
    // compliant" is already on screen from the first run, so wait on the status
    // line's removal rather than on that text.)
    await runH2({ ...RESULT });

    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument(),
    );
  });
});

// EBATT-555: a restorable H₂ venting form (all 16 text keys + useStackEffect), as
// h2VentResult.inputs is stored since EBATT-543. Its ambient (35) differs from the 15–30 range.
const H2_INPUTS = {
  batteryType: "vrla", chargingMethod: "float", numCells: "54", batteryCapacity: "200",
  dilutionFactor: "4", length: "10", width: "8", height: "3", ventilationType: "natural",
  fanFlowMargin: "20", fansInParallel: "1", fanRedundancy: "N", heightDifference: "2",
  deltaT: "5", ambientTemp: "35", altitude: "0", useStackEffect: false,
};
const SITE_RANGE = { min: 15, max: 30 };

function temperatureInput(): HTMLElement {
  return screen.getByLabelText(/temperature/i);
}

async function runVentAndReadBody(): Promise<Record<string, unknown>> {
  mockFetchOnce({ success: true, result: VENT_RESULT });
  fireEvent.click(screen.getByRole("button", { name: /run ventilation design/i }));
  await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

describe("SafetyVentilationPanel — design temperature from the project (EBATT-555, #1240)", () => {
  it("helper: the site maximum wins over a differing saved H₂ ambient", () => {
    expect(
      ventilationTemperatureFromProject(SITE_RANGE, { ...H2_VENT_RESULT, inputs: H2_INPUTS }),
    ).toEqual({ temperatureC: 30, source: "siteMax" });
  });

  it("helper: without a site range, uses the saved H₂ venting form's ambient", () => {
    expect(
      ventilationTemperatureFromProject(null, { ...H2_VENT_RESULT, inputs: H2_INPUTS }),
    ).toEqual({ temperatureC: 35, source: "h2Ambient" });
  });

  it("helper: returns null when the project holds neither a range nor a restorable ambient", () => {
    const { deltaT: _omit, ...partial } = H2_INPUTS;
    expect(ventilationTemperatureFromProject(null, H2_VENT_RESULT)).toBeNull();
    expect(
      ventilationTemperatureFromProject(null, { ...H2_VENT_RESULT, inputs: partial }),
    ).toBeNull();
    expect(
      ventilationTemperatureFromProject(null, {
        ...H2_VENT_RESULT,
        inputs: { ...H2_INPUTS, ambientTemp: "" },
      }),
    ).toBeNull();
    expect(ventilationTemperatureFromProject(undefined, null)).toBeNull();
  });

  it("opens at the site maximum, labels its source and POSTs it", async () => {
    render(<SafetyVentilationPanel {...makeProps({ temperatureRangeC: SITE_RANGE })} />);
    expect(temperatureInput()).toHaveValue(30);
    expect(screen.getByTestId("vent-temperature-source")).toHaveTextContent(
      "From the project: site maximum temperature.",
    );
    expect(await runVentAndReadBody()).toMatchObject({ temperatureCelsius: 30 });
  });

  it("opens at the saved H₂ venting ambient when the project holds no range", () => {
    render(
      <SafetyVentilationPanel
        {...makeProps({
          h2VentResult: { ...H2_VENT_RESULT, inputs: { ...H2_INPUTS, ambientTemp: "30" } },
        })}
      />,
    );
    expect(temperatureInput()).toHaveValue(30);
    expect(screen.getByTestId("vent-temperature-source")).toHaveTextContent(
      /saved H₂ venting calculation/,
    );
  });

  it("keeps 25 °C and shows no hint when the project holds neither", () => {
    render(<SafetyVentilationPanel {...makeProps()} />);
    expect(temperatureInput()).toHaveValue(25);
    expect(screen.queryByTestId("vent-temperature-source")).toBeNull();
  });

  it("follows a project that resolves after the panel mounted", async () => {
    const { rerender } = render(<SafetyVentilationPanel {...makeProps()} />);
    expect(temperatureInput()).toHaveValue(25);
    rerender(<SafetyVentilationPanel {...makeProps({ temperatureRangeC: SITE_RANGE })} />);
    await waitFor(() => expect(temperatureInput()).toHaveValue(30));
  });

  it("stays editable and keeps the typed value over later project updates", async () => {
    const { rerender } = render(
      <SafetyVentilationPanel {...makeProps({ temperatureRangeC: SITE_RANGE })} />,
    );
    fireEvent.change(temperatureInput(), { target: { value: "22" } });
    expect(temperatureInput()).toHaveValue(22);
    expect(screen.queryByTestId("vent-temperature-source")).toBeNull();

    rerender(
      <SafetyVentilationPanel {...makeProps({ temperatureRangeC: { min: 15, max: 35 } })} />,
    );
    expect(temperatureInput()).toHaveValue(22);
    expect(await runVentAndReadBody()).toMatchObject({ temperatureCelsius: 22 });
  });
});
