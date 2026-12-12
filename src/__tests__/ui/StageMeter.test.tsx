// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { StageMeter } from "@/components/ui/StageMeter";

afterEach(() => cleanup());

describe("StageMeter", () => {
  it("should_render_zero_filled_segments_when_stage_is_0", () => {
    const { container } = render(<StageMeter stage={0} />);
    const rects = container.querySelectorAll("rect");
    const filled = Array.from(rects).filter(
      (r) => r.getAttribute("fill") === "var(--rim)",
    );
    expect(filled).toHaveLength(0);
  });

  it("should_render_five_filled_segments_when_stage_is_5", () => {
    const { container } = render(<StageMeter stage={5} />);
    const rects = container.querySelectorAll("rect");
    const filled = Array.from(rects).filter(
      (r) => r.getAttribute("fill") === "var(--rim)",
    );
    expect(filled).toHaveLength(5);
  });

  it("should_render_ten_filled_segments_when_stage_is_10", () => {
    const { container } = render(<StageMeter stage={10} />);
    const rects = container.querySelectorAll("rect");
    const filled = Array.from(rects).filter(
      (r) => r.getAttribute("fill") === "var(--rim)",
    );
    expect(filled).toHaveLength(10);
  });

  it("should_render_twenty_total_segments_when_total_is_20", () => {
    const { container } = render(<StageMeter stage={5} total={20} />);
    const rects = container.querySelectorAll("rect");
    expect(rects).toHaveLength(20);
  });

  it("should_set_aria_label_to_label_prop_when_provided", () => {
    const { container } = render(<StageMeter stage={3} label="Step 3" />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("aria-label", "Step 3");
  });

  it("should_set_default_aria_label_when_label_not_provided", () => {
    const { container } = render(<StageMeter stage={3} />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("aria-label", "3 of 10");
  });

  it("should_set_aria_valuenow_to_stage", () => {
    const { container } = render(<StageMeter stage={7} />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("aria-valuenow", "7");
  });

  it("should_set_aria_valuemax_to_total", () => {
    const { container } = render(<StageMeter stage={2} total={15} />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("aria-valuemax", "15");
  });
});
