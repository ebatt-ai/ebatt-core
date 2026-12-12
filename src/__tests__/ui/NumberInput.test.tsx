// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { NumberInput } from "@/components/ui/NumberInput";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("NumberInput", () => {
  it("should_render_default_variant", () => {
    render(<NumberInput id="n1" name="n1" value="" onChange={vi.fn()} />);
    const input = screen.getByRole("spinbutton");
    expect(input).toHaveClass("border-rim-hair");
    expect(input).not.toHaveClass("border-fault");
    expect(input).not.toBeDisabled();
  });

  it("should_render_error_variant", () => {
    render(
      <NumberInput id="n2" name="n2" value="" onChange={vi.fn()} variant="error" />,
    );
    expect(screen.getByRole("spinbutton")).toHaveClass("border-fault");
  });

  it("should_render_disabled_variant", () => {
    render(
      <NumberInput id="n3" name="n3" value="" onChange={vi.fn()} variant="disabled" />,
    );
    expect(screen.getByRole("spinbutton")).toBeDisabled();
  });

  it("should_echo_numeric_value_on_change", () => {
    const onChange = vi.fn();
    render(<NumberInput id="n4" name="n4" value="" onChange={onChange} />);
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "42" },
    });
    expect(onChange).toHaveBeenCalledWith(42);
  });

  it("should_echo_empty_string_when_input_cleared", () => {
    const onChange = vi.fn();
    render(<NumberInput id="n5" name="n5" value={10} onChange={onChange} />);
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "" },
    });
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("should_set_inputmode_decimal", () => {
    render(<NumberInput id="n6" name="n6" value="" onChange={vi.fn()} />);
    expect(screen.getByRole("spinbutton")).toHaveAttribute(
      "inputmode",
      "decimal",
    );
  });

  it("should_render_suffix_when_provided", () => {
    render(
      <NumberInput id="n7" name="n7" value="" onChange={vi.fn()} suffix="Ah" />,
    );
    expect(screen.getByText("Ah")).toBeInTheDocument();
    expect(screen.getByRole("spinbutton")).toHaveClass("pr-12");
  });

  it("should_apply_tabular_nums_and_right_align", () => {
    render(<NumberInput id="n8" name="n8" value="" onChange={vi.fn()} />);
    const input = screen.getByRole("spinbutton");
    expect(input).toHaveClass("tabular-nums");
    expect(input).toHaveClass("text-right");
    expect(input).toHaveClass("font-mono");
  });

  it("should_respect_min_max_step", () => {
    render(
      <NumberInput
        id="n9"
        name="n9"
        value=""
        onChange={vi.fn()}
        min={0}
        max={100}
        step={0.1}
      />,
    );
    const input = screen.getByRole("spinbutton");
    expect(input).toHaveAttribute("min", "0");
    expect(input).toHaveAttribute("max", "100");
    expect(input).toHaveAttribute("step", "0.1");
  });

  it("should_render_error_text_and_aria_invalid_when_error_set", () => {
    render(
      <NumberInput
        id="n10"
        name="n10"
        value=""
        onChange={vi.fn()}
        error="Value required"
      />,
    );
    const input = screen.getByRole("spinbutton");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", "n10-error");
    expect(screen.getByText("Value required")).toBeInTheDocument();
  });
});
