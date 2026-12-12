// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { HorizonLine } from "@/components/ui/HorizonLine";

afterEach(() => cleanup());

describe("HorizonLine", () => {
  it("should_apply_shadow_rim_glow_when_glow_is_true", () => {
    const { container } = render(<HorizonLine glow={true} />);
    const div = container.querySelector("div") as HTMLElement;
    expect(div).toHaveClass("shadow-rim-glow");
  });

  it("should_not_apply_shadow_rim_glow_when_glow_is_false", () => {
    const { container } = render(<HorizonLine glow={false} />);
    const div = container.querySelector("div") as HTMLElement;
    expect(div).not.toHaveClass("shadow-rim-glow");
  });

  it("should_apply_shadow_rim_glow_by_default_when_glow_not_specified", () => {
    const { container } = render(<HorizonLine />);
    const div = container.querySelector("div") as HTMLElement;
    expect(div).toHaveClass("shadow-rim-glow");
  });

  it("should_pass_through_custom_className", () => {
    const { container } = render(<HorizonLine className="my-custom-class" />);
    const div = container.querySelector("div") as HTMLElement;
    expect(div).toHaveClass("my-custom-class");
  });

  it("should_have_aria_hidden_true", () => {
    const { container } = render(<HorizonLine />);
    const div = container.querySelector("div");
    expect(div).toHaveAttribute("aria-hidden", "true");
  });
});
