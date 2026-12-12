// @vitest-environment jsdom
/**
 * ChipListInput tests (EBATT-231 Sprint 5, spec §5):
 * 8 cases covering empty render, Enter/comma add, validateChip rejection,
 * transform='upper', × click removal, Backspace removal, disabled state.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import ChipListInput from "@/components/shared/ChipListInput";

describe("ChipListInput", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders no chips when value is empty", () => {
    const onChange = vi.fn();
    render(<ChipListInput value={[]} onChange={onChange} ariaLabel="chips" />);
    expect(screen.queryByRole("button", { name: /^Remove/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText("chips")).toBeInTheDocument();
  });

  it("adds chip on Enter", () => {
    const onChange = vi.fn();
    render(<ChipListInput value={[]} onChange={onChange} ariaLabel="chips" />);
    const input = screen.getByLabelText("chips");
    fireEvent.change(input, { target: { value: "NSW" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(["NSW"]);
  });

  it("adds chip on comma", () => {
    const onChange = vi.fn();
    render(<ChipListInput value={[]} onChange={onChange} ariaLabel="chips" />);
    const input = screen.getByLabelText("chips");
    fireEvent.change(input, { target: { value: "ACT" } });
    fireEvent.keyDown(input, { key: "," });
    expect(onChange).toHaveBeenCalledWith(["ACT"]);
  });

  it("rejects chip when validateChip returns error and surfaces the message", () => {
    const onChange = vi.fn();
    const validateChip = (chip: string) => (chip === "BAD" ? "Bad chip" : null);
    render(
      <ChipListInput
        value={[]}
        onChange={onChange}
        validateChip={validateChip}
        ariaLabel="chips"
      />,
    );
    const input = screen.getByLabelText("chips");
    fireEvent.change(input, { target: { value: "BAD" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText("Bad chip")).toBeInTheDocument();
  });

  it("uppercases chip when transform='upper'", () => {
    const onChange = vi.fn();
    render(
      <ChipListInput value={[]} onChange={onChange} transform="upper" ariaLabel="chips" />,
    );
    const input = screen.getByLabelText("chips");
    fireEvent.change(input, { target: { value: "act" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(["ACT"]);
  });

  it("removes chip on × button click", () => {
    const onChange = vi.fn();
    render(<ChipListInput value={["NSW", "ACT"]} onChange={onChange} ariaLabel="chips" />);
    fireEvent.click(screen.getByRole("button", { name: "Remove ACT" }));
    expect(onChange).toHaveBeenCalledWith(["NSW"]);
  });

  it("removes last chip on Backspace when input is empty", () => {
    const onChange = vi.fn();
    render(<ChipListInput value={["NSW"]} onChange={onChange} ariaLabel="chips" />);
    const input = screen.getByLabelText("chips");
    fireEvent.keyDown(input, { key: "Backspace" });
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("disabled state blocks add/remove and hides × buttons", () => {
    const onChange = vi.fn();
    render(
      <ChipListInput value={["NSW"]} onChange={onChange} disabled ariaLabel="chips" />,
    );
    const input = screen.getByLabelText("chips") as HTMLInputElement;
    expect(input).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Remove NSW" })).not.toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Backspace" });
    expect(onChange).not.toHaveBeenCalled();
  });
});
