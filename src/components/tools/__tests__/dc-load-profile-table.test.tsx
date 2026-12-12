// @vitest-environment jsdom
/**
 * EBATT-305 Sprint 2 — DcLoadProfileTable interaction contract (spec §5-Sprint-2).
 *
 * The five spec cases:
 *  1. Render fidelity: one body row per entry; radio checked exactly where
 *     isContinuous.
 *  2. Clicking another row's radio → onMarkContinuous(thatId) once; onChange
 *     NOT called (the parent owns the state transition).
 *  3. "Add load step" → onAddRow; remove ABSENT on the continuous row,
 *     present on momentary rows, calls onRemoveRow(id).
 *  4. Editing Power patches only that row (others deep-equal untouched);
 *     an emptied input propagates "" — never 0 (plan D2).
 *  5. A loadErrors entry renders adjacent to its row with aria-describedby
 *     wired through NumberInput's native ${id}-error slot (plan D1).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { DcLoadFormRow } from "@/lib/dc-systems/configurator-form";
import { DcLoadProfileTable } from "@/components/tools/DcLoadProfileTable";

afterEach(cleanup);

function mkRows(): DcLoadFormRow[] {
  return [
    { id: 1, isContinuous: true, powerWatts: 5000, durationMinutes: 300 },
    { id: 2, isContinuous: false, powerWatts: 8000, durationMinutes: 1 },
    { id: 3, isContinuous: false, powerWatts: "", durationMinutes: "" },
  ];
}

function renderTable(loadErrors: Record<number, string> = {}) {
  const props = {
    rows: mkRows(),
    onChange: vi.fn(),
    onMarkContinuous: vi.fn(),
    onAddRow: vi.fn(),
    onRemoveRow: vi.fn(),
    loadErrors,
  };
  render(<DcLoadProfileTable {...props} />);
  return props;
}

function powerInput(id: number): HTMLInputElement {
  const el = document.getElementById(`dc-load-power-${id}`);
  if (!(el instanceof HTMLInputElement)) {
    throw new Error(`power input ${id} not found`);
  }
  return el;
}

describe("DcLoadProfileTable (EBATT-305 Sprint 2)", () => {
  it("renders one body row per entry with the radio checked exactly where isContinuous", () => {
    renderTable();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(
      screen.getByRole("radio", { name: "Mark load 1 as the continuous load" }),
    ).toBeChecked();
    expect(
      screen.getByRole("radio", { name: "Mark load 2 as the continuous load" }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("radio", { name: "Mark load 3 as the continuous load" }),
    ).not.toBeChecked();
  });

  it("clicking another row's radio calls onMarkContinuous(2) once and never onChange", async () => {
    const user = userEvent.setup();
    const props = renderTable();
    await user.click(
      screen.getByRole("radio", { name: "Mark load 2 as the continuous load" }),
    );
    expect(props.onMarkContinuous).toHaveBeenCalledTimes(1);
    expect(props.onMarkContinuous).toHaveBeenCalledWith(2);
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("wires add/remove affordances and omits remove on the continuous row", async () => {
    const user = userEvent.setup();
    const props = renderTable();
    await user.click(screen.getByRole("button", { name: "Add load step" }));
    expect(props.onAddRow).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: "Remove load 1" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove load 3" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove load 2" }));
    expect(props.onRemoveRow).toHaveBeenCalledTimes(1);
    expect(props.onRemoveRow).toHaveBeenCalledWith(2);
  });

  it("editing Power patches only that row and propagates an emptied input as \"\", not 0", async () => {
    const user = userEvent.setup();
    const props = renderTable();
    await user.type(powerInput(2), "5");
    expect(props.onChange).toHaveBeenCalledTimes(1);
    const updated = props.onChange.mock.calls[0][0] as DcLoadFormRow[];
    expect(updated[1]).toEqual({
      id: 2,
      isContinuous: false,
      powerWatts: 80005,
      durationMinutes: 1,
    });
    expect(updated[0]).toEqual(mkRows()[0]);
    expect(updated[2]).toEqual(mkRows()[2]);
    // Emptying the field must propagate "" unchanged (never coerce to 0) —
    // fireEvent.change: jsdom/user-event cannot select-all in type=number.
    fireEvent.change(powerInput(2), { target: { value: "" } });
    const cleared = props.onChange.mock.lastCall?.[0] as DcLoadFormRow[];
    expect(cleared[1].powerWatts).toBe("");
    expect(cleared[1].powerWatts).not.toBe(0);
    expect(cleared[0]).toEqual(mkRows()[0]);
    expect(cleared[2]).toEqual(mkRows()[2]);
  });

  it("renders a loadErrors entry adjacent to its row with aria-describedby wired", () => {
    renderTable({ 2: "Power must be greater than 0" });
    const message = screen.getByText("Power must be greater than 0");
    expect(message.id).toBe("dc-load-power-2-error");
    expect(powerInput(2)).toHaveAttribute(
      "aria-describedby",
      "dc-load-power-2-error",
    );
    expect(document.getElementById("dc-load-power-2-error")).toBe(message);
    // Adjacent to its row: same <tr> as the row's power input.
    expect(powerInput(2).closest("tr")).toContainElement(message);
    // Untouched rows carry no error wiring.
    expect(powerInput(1)).not.toHaveAttribute("aria-describedby");
    expect(powerInput(3)).not.toHaveAttribute("aria-describedby");
  });
});
