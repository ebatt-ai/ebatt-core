// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { Plate } from "@/components/ui/Plate";

afterEach(() => cleanup());

describe("Plate", () => {
  it("should_render_level_1_with_backdrop_blur_sm_and_bg_surface", () => {
    const { container } = render(<Plate level={1}>Content</Plate>);
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass("backdrop-blur-sm");
    expect(el).toHaveClass("bg-surface");
    expect(el).toHaveClass("border-rim-hair");
    expect(el).not.toHaveClass("shadow-rim");
  });

  it("should_render_level_2_with_backdrop_blur_and_bg_surface_deep_and_shadow_rim", () => {
    const { container } = render(<Plate level={2}>Content</Plate>);
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass("backdrop-blur");
    expect(el).toHaveClass("bg-surface-deep");
    expect(el).toHaveClass("border-rim-hair-low");
    expect(el).toHaveClass("shadow-rim");
  });

  it("should_apply_ring_rim_when_accent_is_rim", () => {
    const { container } = render(
      <Plate level={1} accent="rim">
        Content
      </Plate>,
    );
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass("ring-1");
    expect(el.className).toContain("ring-rim");
  });

  it("should_apply_ring_warm_when_accent_is_warm", () => {
    const { container } = render(
      <Plate level={1} accent="warm">
        Content
      </Plate>,
    );
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass("ring-1");
    expect(el.className).toContain("ring-warm");
  });

  it("should_passthrough_custom_className", () => {
    const { container } = render(
      <Plate level={1} className="p-4 custom-test">
        Content
      </Plate>,
    );
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass("p-4");
    expect(el).toHaveClass("custom-test");
  });

  it("should_render_children", () => {
    render(<Plate level={1}>Hello plate</Plate>);
    expect(screen.getByText("Hello plate")).toBeInTheDocument();
  });
});
