// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { EbattMark } from "@/components/ui/EbattMark";

afterEach(() => cleanup());

describe("EbattMark", () => {
  it("default render: wrapper is <span> and contains eBatt.ai text", () => {
    const { container } = render(<EbattMark />);
    const wrapper = container.firstElementChild;
    expect(wrapper?.tagName.toLowerCase()).toBe("span");
    expect(screen.getByText("eBatt.ai")).toBeInTheDocument();
  });

  it("size=sm: sets data-ebatt-size=sm", () => {
    const { container } = render(<EbattMark size="sm" />);
    expect(container.firstElementChild).toHaveAttribute("data-ebatt-size", "sm");
  });

  it("size=lg: sets data-ebatt-size=lg", () => {
    const { container } = render(<EbattMark size="lg" />);
    expect(container.firstElementChild).toHaveAttribute("data-ebatt-size", "lg");
  });

  it("className passthrough: wrapper has the custom class", () => {
    const { container } = render(<EbattMark className="custom-x" />);
    expect(container.firstElementChild).toHaveClass("custom-x");
  });

  it("as=div: wrapper is <div>", () => {
    const { container } = render(<EbattMark as="div" />);
    expect(container.firstElementChild?.tagName.toLowerCase()).toBe("div");
  });
});
