// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { Skeleton } from "@/components/ui/Skeleton";

afterEach(() => {
  cleanup();
});

describe("Skeleton", () => {
  it("should_render_without_crashing_using_default_props", () => {
    const { container } = render(<Skeleton />);
    const el = container.firstChild as HTMLElement;
    expect(el).toBeTruthy();
    expect(el.tagName).toBe("DIV");
  });

  it("should_apply_width_and_height_as_inline_styles", () => {
    const { container } = render(<Skeleton width="200px" height="2rem" />);
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveStyle({ width: "200px", height: "2rem" });
  });

  it("should_apply_rounded_full_class_when_rounded_is_pill", () => {
    const { container } = render(<Skeleton rounded="pill" />);
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass("rounded-full");
  });

  it("should_apply_rounded_sm_class_when_rounded_is_sm_or_omitted", () => {
    const { container: c1 } = render(<Skeleton rounded="sm" />);
    expect(c1.firstChild).toHaveClass("rounded-sm");

    cleanup();

    const { container: c2 } = render(<Skeleton />);
    expect(c2.firstChild).toHaveClass("rounded-sm");
  });

  it("should_append_className_to_rendered_element", () => {
    const { container } = render(<Skeleton className="my-custom-class" />);
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass("my-custom-class");
  });

  it("should_render_bg_rim_hair_low_base_class_regardless_of_props", () => {
    const { container: c1 } = render(<Skeleton />);
    expect(c1.firstChild).toHaveClass("bg-rim-hair-low");

    cleanup();

    const { container: c2 } = render(<Skeleton rounded="pill" width="50px" height="50px" />);
    expect(c2.firstChild).toHaveClass("bg-rim-hair-low");
  });
});
