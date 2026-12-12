// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { Input } from "@/components/ui/Input";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Input", () => {
  it("should_render_each_variant_with_correct_class_map", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Input id="f1" name="f1" value="" onChange={onChange} variant="default" />,
    );
    const input = screen.getByRole("textbox");
    expect(input).toHaveClass("border-rim-hair");
    expect(input).not.toHaveClass("border-fault");

    rerender(
      <Input id="f1" name="f1" value="" onChange={onChange} variant="error" />,
    );
    expect(screen.getByRole("textbox")).toHaveClass("border-fault");

    rerender(
      <Input
        id="f1"
        name="f1"
        value=""
        onChange={onChange}
        variant="disabled"
      />,
    );
    expect(screen.getByRole("textbox")).toBeDisabled();
  });

  it("should_render_suffix_when_provided", () => {
    const onChange = vi.fn();
    render(
      <Input
        id="f2"
        name="f2"
        value=""
        onChange={onChange}
        suffix={<span data-testid="sfx">kW</span>}
      />,
    );
    expect(screen.getByTestId("sfx")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveClass("pr-10");
  });

  it("should_render_error_text_and_aria_invalid_when_error_set", () => {
    const onChange = vi.fn();
    render(
      <Input
        id="f3"
        name="f3"
        value=""
        onChange={onChange}
        error="Required field"
      />,
    );
    const input = screen.getByRole("textbox");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", "f3-error");
    expect(screen.getByText("Required field")).toBeInTheDocument();
    expect(input).toHaveClass("border-fault");
  });

  it("should_call_onChange_with_new_value_on_input", () => {
    const onChange = vi.fn();
    render(<Input id="f4" name="f4" value="" onChange={onChange} />);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "hello" },
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("hello");
  });

  it("should_wire_id_and_name_attributes", () => {
    const onChange = vi.fn();
    render(
      <Input id="my-field" name="my-name" value="test" onChange={onChange} />,
    );
    const input = screen.getByRole("textbox");
    expect(input).toHaveAttribute("id", "my-field");
    expect(input).toHaveAttribute("name", "my-name");
  });
});
