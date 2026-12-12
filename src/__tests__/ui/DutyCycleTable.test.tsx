// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  DutyCycleTable,
  type DutyCycleRow,
} from "@/components/ui/DutyCycleTable";

function makeRow(
  id: number,
  duration: number,
  current: number,
): DutyCycleRow {
  return {
    id,
    type: "dc",
    power: 0,
    current,
    startTime: 0,
    endTime: duration,
    duration,
    powerFactor: 1,
    inverterEfficiency: 0.92,
    description: "",
  };
}

const ROWS: DutyCycleRow[] = [makeRow(1, 60, 10), makeRow(2, 30, 5)];

afterEach(() => {
  cleanup();
});

describe("DutyCycleTable", () => {
  it("renders all rows with duration and current input values", () => {
    render(<DutyCycleTable rows={ROWS} onChange={vi.fn()} />);
    expect(screen.getByDisplayValue("60")).toBeInTheDocument();
    expect(screen.getByDisplayValue("10")).toBeInTheDocument();
    expect(screen.getByDisplayValue("30")).toBeInTheDocument();
    expect(screen.getByDisplayValue("5")).toBeInTheDocument();
  });

  it("NumberInput change propagates via onChange with updated row", () => {
    const onChange = vi.fn();
    render(<DutyCycleTable rows={ROWS} onChange={onChange} />);
    const durationInput = screen.getByDisplayValue("60") as HTMLInputElement;
    fireEvent.change(durationInput, { target: { value: "90" } });
    expect(onChange).toHaveBeenCalledOnce();
    const updated = onChange.mock.calls[0][0] as DutyCycleRow[];
    expect(updated[0].duration).toBe(90);
    expect(updated[1].duration).toBe(30);
  });

  it("trash button fires onRemoveRow with the row id", () => {
    const onRemoveRow = vi.fn();
    render(
      <DutyCycleTable
        rows={ROWS}
        onChange={vi.fn()}
        onRemoveRow={onRemoveRow}
      />,
    );
    fireEvent.click(screen.getByLabelText("Remove load step 1"));
    expect(onRemoveRow).toHaveBeenCalledWith(1);
    expect(onRemoveRow).toHaveBeenCalledOnce();
  });

  it("+ button fires onAddRow", () => {
    const onAddRow = vi.fn();
    render(
      <DutyCycleTable rows={ROWS} onChange={vi.fn()} onAddRow={onAddRow} />,
    );
    fireEvent.click(screen.getByText(/Add load step/));
    expect(onAddRow).toHaveBeenCalledOnce();
  });

  it("readOnly disables all inputs and hides add and remove controls", () => {
    const onAddRow = vi.fn();
    const onRemoveRow = vi.fn();
    render(
      <DutyCycleTable
        rows={ROWS}
        onChange={vi.fn()}
        readOnly
        onAddRow={onAddRow}
        onRemoveRow={onRemoveRow}
      />,
    );
    const inputs = screen.getAllByRole("spinbutton") as HTMLInputElement[];
    inputs.forEach((input) => expect(input).toBeDisabled());
    expect(screen.queryByText(/Add load step/)).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText(/Remove load step/),
    ).not.toBeInTheDocument();
  });

  it("undefined onAddRow suppresses the add button", () => {
    render(<DutyCycleTable rows={ROWS} onChange={vi.fn()} />);
    expect(screen.queryByText(/Add load step/)).not.toBeInTheDocument();
  });

  it("undefined onRemoveRow suppresses all trash buttons", () => {
    render(<DutyCycleTable rows={ROWS} onChange={vi.fn()} />);
    expect(
      screen.queryByLabelText(/Remove load step/),
    ).not.toBeInTheDocument();
  });
});
