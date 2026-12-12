// @vitest-environment jsdom
/**
 * EBATT-965 — the presentational current-map table (Sprint 5 of 6).
 *
 * Pure render tests: no D1, no fetch mock, no router, no calculator. The
 * append/remove state lives in Sprint 6's parent, so this file asserts the
 * callback contract only.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, within, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { CurrentMapTable, LithiumCurrentMapGrid } from "@/components/tools/LithiumCurrentMapGrid";
import type { CurrentMapCell } from "@/lib/batteries/current-map-schemas";

type Row = {
  temperature_c: number | "";
  state_of_charge_pct: number | "";
  continuous_a: number | "";
  short_time_a: number | "";
  short_time_seconds: number | "";
};

const CELLS: readonly Row[] = [
  { temperature_c: 0, state_of_charge_pct: 20, continuous_a: 60, short_time_a: 150, short_time_seconds: 10 },
  { temperature_c: 0, state_of_charge_pct: 80, continuous_a: 100, short_time_a: "", short_time_seconds: "" },
  { temperature_c: 25, state_of_charge_pct: 20, continuous_a: 80, short_time_a: 200, short_time_seconds: 10 },
  { temperature_c: 25, state_of_charge_pct: 80, continuous_a: 120, short_time_a: "", short_time_seconds: "" },
];

afterEach(() => cleanup());

describe("CurrentMapTable", () => {
  it("renders stored cells as text, keeps a zero, blanks a missing pulse and shows no controls", () => {
    render(<CurrentMapTable cells={CELLS} editing={false} />);

    expect(screen.getByText("CURRENT MAP")).toBeInTheDocument();
    expect(
      screen.getByText(
        "The module's stored current limit by temperature and state of charge. No cell is interpolated.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("current-map-table")).toBeInTheDocument();
    for (const index of [0, 1, 2, 3]) {
      expect(screen.getByTestId(`current-map-row-${index}`)).toBeInTheDocument();
    }

    const row0 = within(screen.getByTestId("current-map-row-0"));
    for (const text of ["0 °C", "20 %", "60 A", "150 A", "10 s"]) {
      expect(row0.getByText(text)).toBeInTheDocument();
    }
    expect(within(screen.getByTestId("current-map-row-1")).getAllByText("—")).toHaveLength(2);

    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByText("Add row")).not.toBeInTheDocument();
    expect(screen.queryByText("Save map")).not.toBeInTheDocument();
  });

  it("renders five number inputs per row, a Remove button per row and the action row when editing", () => {
    render(<CurrentMapTable cells={CELLS} editing />);

    expect(screen.getAllByRole("spinbutton")).toHaveLength(20);
    expect(
      within(screen.getByTestId("current-map-row-0"))
        .getAllByRole("spinbutton")
        .map((input) => (input as HTMLInputElement).value),
    ).toEqual(["0", "20", "60", "150", "10"]);

    for (const index of [1, 2, 3, 4]) {
      expect(screen.getByRole("button", { name: `remove row ${index}` })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Add row" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save map" })).toBeEnabled();
  });

  it("calls onAdd, onRemove and onCell without changing the draft itself", () => {
    const onAdd = vi.fn();
    const onRemove = vi.fn();
    const onCell = vi.fn();
    render(
      <CurrentMapTable cells={CELLS} editing onAdd={onAdd} onRemove={onRemove} onCell={onCell} />,
    );

    expect(onAdd).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
    expect(onCell).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    expect(onAdd).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "remove row 2" }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith(1);

    const continuous = within(screen.getByTestId("current-map-row-0")).getAllByRole("spinbutton")[2];
    fireEvent.change(continuous, { target: { value: "75" } });
    expect(onCell).toHaveBeenLastCalledWith(0, "continuous_a", 75);

    fireEvent.change(continuous, { target: { value: "" } });
    expect(onCell).toHaveBeenLastCalledWith(0, "continuous_a", "");
  });

  it("shows the empty message, no table, Add row present and Save map disabled", () => {
    render(<CurrentMapTable cells={[]} editing />);

    expect(screen.getByTestId("current-map-empty")).toHaveTextContent(
      "No current map is stored for this module.",
    );
    expect(screen.queryByTestId("current-map-table")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add row" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save map" })).toBeDisabled();
  });

  it("renders the saving label disabled and the note only when it is not null", () => {
    render(<CurrentMapTable cells={CELLS} editing saving onSave={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    cleanup();
    render(<CurrentMapTable cells={CELLS} editing note="Saved 4 cells." />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Saved 4 cells.");

    cleanup();
    render(<CurrentMapTable cells={CELLS} editing note={null} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("renders the five column headers in order", () => {
    render(<CurrentMapTable cells={CELLS} editing={false} />);

    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Temperature (°C)",
      "State of charge (%)",
      "Continuous (A)",
      "Short-time (A)",
      "Short-time (s)",
    ]);
  });
});

const STORE_CELLS: CurrentMapCell[] = [
  { temperature_c: 0, state_of_charge_pct: 20, continuous_a: 60, short_time_a: 150, short_time_seconds: 10 },
  { temperature_c: 0, state_of_charge_pct: 80, continuous_a: 100, short_time_a: null, short_time_seconds: null },
  { temperature_c: 25, state_of_charge_pct: 20, continuous_a: 80, short_time_a: 200, short_time_seconds: 10 },
  { temperature_c: 25, state_of_charge_pct: 80, continuous_a: 120, short_time_a: null, short_time_seconds: null },
];

const savedBody = (cells: CurrentMapCell[], canEdit: boolean) => ({
  success: true,
  result: { battery_id: 965230, canEdit, cells },
  metadata: {},
});

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockFetch(...responses: Response[]) {
  const mock = vi.fn();
  for (const response of responses) mock.mockResolvedValueOnce(response);
  globalThis.fetch = mock as unknown as typeof fetch;
  return mock;
}

describe("LithiumCurrentMapGrid", () => {
  let originalFetch: typeof fetch | undefined;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    cleanup();
    if (originalFetch) globalThis.fetch = originalFetch;
  });

  it("PUTs the four cells as numbers with null pulses and reports the saved count", async () => {
    const fetchMock = mockFetch(
      respond(savedBody(STORE_CELLS, true)),
      respond(savedBody(STORE_CELLS, true)),
    );
    render(<LithiumCurrentMapGrid batteryId={965230} />);

    await screen.findByTestId("current-map-table");
    fireEvent.click(screen.getByRole("button", { name: "Save map" }));

    await screen.findByRole("status");
    expect(screen.getByRole("status")).toHaveTextContent("Saved 4 cells.");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[1][0]).toBe("/api/v1/batteries/965230/current-map");
    expect(calls[1][1].method).toBe("PUT");
    expect(JSON.parse(String(calls[1][1].body))).toEqual({ cells: STORE_CELLS });
  });

  it("refuses an incomplete row before any request and names the missing column", async () => {
    const fetchMock = mockFetch(respond(savedBody(STORE_CELLS, true)));
    render(<LithiumCurrentMapGrid batteryId={965230} />);

    await screen.findByTestId("current-map-table");
    const continuous = within(screen.getByTestId("current-map-row-0")).getAllByRole("spinbutton")[2];
    fireEvent.change(continuous, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save map" }));

    await screen.findByRole("status");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Every row needs a temperature, a state of charge and a continuous limit.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a lone short-time value before any request", async () => {
    const fetchMock = mockFetch(respond(savedBody(STORE_CELLS, true)));
    render(<LithiumCurrentMapGrid batteryId={965230} />);

    await screen.findByTestId("current-map-table");
    const seconds = within(screen.getByTestId("current-map-row-0")).getAllByRole("spinbutton")[4];
    fireEvent.change(seconds, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save map" }));

    await screen.findByRole("status");
    expect(screen.getByRole("status")).toHaveTextContent(
      "A short-time row needs both the amperes and the seconds.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the server's PUT refusal and never claims a save", async () => {
    mockFetch(
      respond(savedBody(STORE_CELLS, true)),
      respond(
        { success: false, error: { message: "This action is limited to platform operator staff." } },
        403,
      ),
    );
    render(<LithiumCurrentMapGrid batteryId={965230} />);

    await screen.findByTestId("current-map-table");
    fireEvent.click(screen.getByRole("button", { name: "Save map" }));

    await screen.findByRole("status");
    expect(screen.getByRole("status")).toHaveTextContent(
      "This action is limited to platform operator staff.",
    );
    expect(screen.getByRole("status").textContent ?? "").not.toContain("Saved");
  });

  it("shows a GET failure as an alert and renders no table", async () => {
    mockFetch(respond({ success: false, error: { message: "Sign in to continue." } }, 401));
    render(<LithiumCurrentMapGrid batteryId={965230} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in to continue.");
    expect(screen.queryByTestId("current-map-table")).not.toBeInTheDocument();
  });

  it("renders the empty state, Add row present and Save map disabled for a stored-empty map", async () => {
    mockFetch(respond(savedBody([], true)));
    render(<LithiumCurrentMapGrid batteryId={965230} />);

    expect(await screen.findByTestId("current-map-empty")).toHaveTextContent(
      "No current map is stored for this module.",
    );
    expect(screen.getByRole("button", { name: "Add row" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save map" })).toBeDisabled();
  });

  it("appends a fifth blank row and removes the chosen row from the draft", async () => {
    mockFetch(respond(savedBody(STORE_CELLS, true)));
    render(<LithiumCurrentMapGrid batteryId={965230} />);

    await screen.findByTestId("current-map-table");
    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    expect(screen.getAllByRole("spinbutton")).toHaveLength(25);
    expect(within(screen.getByTestId("current-map-row-4")).getAllByRole("spinbutton").map(
      (input) => (input as HTMLInputElement).value,
    )).toEqual(["", "", "", "", ""]);

    cleanup();
    mockFetch(respond(savedBody(STORE_CELLS, true)));
    render(<LithiumCurrentMapGrid batteryId={965230} />);

    await screen.findByTestId("current-map-table");
    fireEvent.click(screen.getByRole("button", { name: "remove row 2" }));
    expect(screen.getAllByRole("spinbutton")).toHaveLength(15);
    expect(screen.queryByTestId("current-map-row-3")).not.toBeInTheDocument();
  });

  it("renders the stored cells read-only with no controls when the caller cannot edit", async () => {
    mockFetch(respond(savedBody(STORE_CELLS, false)));
    render(<LithiumCurrentMapGrid batteryId={965230} />);

    await screen.findByTestId("current-map-table");
    expect(screen.getAllByTestId(/^current-map-row-/)).toHaveLength(4);
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByText("Add row")).not.toBeInTheDocument();
    expect(screen.queryByText("Save map")).not.toBeInTheDocument();
  });
});
