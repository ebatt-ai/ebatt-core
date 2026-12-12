// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { Num } from "@/components/ui/Num";

afterEach(() => cleanup());

describe("Num", () => {
  it("should_render_children_text", () => {
    render(<Num>42</Num>);
    expect(screen.getByText("42")).toBeInTheDocument();
  });

  it("should_apply_font_mono_and_tabular_nums_always", () => {
    const { container } = render(<Num>99</Num>);
    const span = container.querySelector("span") as HTMLElement;
    expect(span).toHaveClass("font-mono");
    expect(span).toHaveClass("tabular-nums");
  });

  it("should_apply_text_xs_when_size_is_xs", () => {
    const { container } = render(<Num size="xs">1</Num>);
    expect(container.querySelector("span")).toHaveClass("text-xs");
  });

  it("should_apply_text_sm_when_size_is_sm", () => {
    const { container } = render(<Num size="sm">1</Num>);
    expect(container.querySelector("span")).toHaveClass("text-sm");
  });

  it("should_apply_text_base_when_size_is_md_default", () => {
    const { container } = render(<Num>1</Num>);
    expect(container.querySelector("span")).toHaveClass("text-base");
  });

  it("should_apply_text_lg_when_size_is_lg", () => {
    const { container } = render(<Num size="lg">1</Num>);
    expect(container.querySelector("span")).toHaveClass("text-lg");
  });

  it("should_apply_text_xl_when_size_is_xl", () => {
    const { container } = render(<Num size="xl">1</Num>);
    expect(container.querySelector("span")).toHaveClass("text-xl");
  });

  it("should_apply_text_ink_when_color_is_ink_default", () => {
    const { container } = render(<Num>1</Num>);
    expect(container.querySelector("span")).toHaveClass("text-ink");
  });

  it("should_apply_text_ink_bright_when_color_is_ink_bright", () => {
    const { container } = render(<Num color="ink-bright">1</Num>);
    expect(container.querySelector("span")).toHaveClass("text-ink-bright");
  });

  it("should_apply_text_rim_when_color_is_rim", () => {
    const { container } = render(<Num color="rim">1</Num>);
    expect(container.querySelector("span")).toHaveClass("text-rim");
  });

  it("should_apply_text_warm_when_color_is_warm", () => {
    const { container } = render(<Num color="warm">1</Num>);
    expect(container.querySelector("span")).toHaveClass("text-warm");
  });

  it("should_apply_text_fault_when_color_is_fault", () => {
    const { container } = render(<Num color="fault">1</Num>);
    expect(container.querySelector("span")).toHaveClass("text-fault");
  });

  it("should_apply_font_normal_when_weight_is_400_default", () => {
    const { container } = render(<Num>1</Num>);
    expect(container.querySelector("span")).toHaveClass("font-normal");
  });

  it("should_apply_font_medium_when_weight_is_500", () => {
    const { container } = render(<Num weight={500}>1</Num>);
    expect(container.querySelector("span")).toHaveClass("font-medium");
  });

  it("should_apply_font_semibold_when_weight_is_600", () => {
    const { container } = render(<Num weight={600}>1</Num>);
    expect(container.querySelector("span")).toHaveClass("font-semibold");
  });

  it("should_apply_font_bold_when_weight_is_700", () => {
    const { container } = render(<Num weight={700}>1</Num>);
    expect(container.querySelector("span")).toHaveClass("font-bold");
  });
});
