// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { Select } from "@/components/ui/Select";

const OPTIONS = [
  { label: "Option A", value: "a" },
  { label: "Option B", value: "b" },
  { label: "Option C", value: "c" },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Select", () => {
  it("should_render_all_options", () => {
    render(
      <Select id="s1" name="s1" value="a" onChange={vi.fn()} options={OPTIONS} />,
    );
    expect(screen.getByRole("option", { name: "Option A" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Option B" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Option C" })).toBeInTheDocument();
  });

  it("should_render_placeholder_as_disabled_first_option", () => {
    render(
      <Select
        id="s2"
        name="s2"
        value=""
        onChange={vi.fn()}
        options={OPTIONS}
        placeholder="Choose one"
      />,
    );
    // The placeholder has `hidden` so it is not in the accessible role tree;
    // query it via text content and verify its attributes directly.
    const placeholder = screen.getByText("Choose one") as HTMLOptionElement;
    expect(placeholder).toBeInTheDocument();
    expect(placeholder).toBeDisabled();
    expect(placeholder).toHaveAttribute("value", "");
  });

  it("should_call_onchange_with_selected_value", () => {
    const onChange = vi.fn();
    render(
      <Select id="s3" name="s3" value="a" onChange={onChange} options={OPTIONS} />,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "b" } });
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("should_render_error_message_when_error_present", () => {
    render(
      <Select
        id="s4"
        name="s4"
        value=""
        onChange={vi.fn()}
        options={OPTIONS}
        error="Selection required"
      />,
    );
    expect(screen.getByText("Selection required")).toBeInTheDocument();
  });

  it("should_set_aria_invalid_when_error", () => {
    render(
      <Select
        id="s5"
        name="s5"
        value=""
        onChange={vi.fn()}
        options={OPTIONS}
        error="Bad"
      />,
    );
    const select = screen.getByRole("combobox");
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveAttribute("aria-describedby", "s5-error");
  });

  it("should_be_disabled_when_variant_disabled", () => {
    render(
      <Select
        id="s6"
        name="s6"
        value=""
        onChange={vi.fn()}
        options={OPTIONS}
        variant="disabled"
      />,
    );
    expect(screen.getByRole("combobox")).toBeDisabled();
  });

  it("should_wire_id_and_name", () => {
    render(
      <Select
        id="my-select"
        name="my-name"
        value="a"
        onChange={vi.fn()}
        options={OPTIONS}
      />,
    );
    const select = screen.getByRole("combobox");
    expect(select).toHaveAttribute("id", "my-select");
    expect(select).toHaveAttribute("name", "my-name");
  });

  it("should_apply_error_variant_border_class", () => {
    render(
      <Select
        id="s8"
        name="s8"
        value=""
        onChange={vi.fn()}
        options={OPTIONS}
        variant="error"
      />,
    );
    expect(screen.getByRole("combobox")).toHaveClass("border-fault");
  });
});
