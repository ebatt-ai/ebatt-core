// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { Kicker } from "@/components/ui/Kicker";

afterEach(() => cleanup());

describe("Kicker", () => {
  it("should_render_with_color_rim_by_default", () => {
    const { container } = render(<Kicker>Label</Kicker>);
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass("text-rim");
    expect(el).not.toHaveClass("text-ink");
    expect(el).not.toHaveClass("text-warm");
  });

  it("should_render_with_color_ink", () => {
    const { container } = render(<Kicker color="ink">Label</Kicker>);
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass("text-ink");
  });

  it("should_render_with_color_warm", () => {
    const { container } = render(<Kicker color="warm">Label</Kicker>);
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass("text-warm");
  });

  it("should_render_as_div_by_default", () => {
    const { container } = render(<Kicker>Label</Kicker>);
    expect(container.querySelector("div")).toBeInTheDocument();
    expect(container.querySelector("span")).not.toBeInTheDocument();
  });

  it("should_render_as_span_when_as_prop_is_span", () => {
    const { container } = render(<Kicker as="span">Label</Kicker>);
    expect(container.querySelector("span")).toBeInTheDocument();
    expect(container.querySelector("div")).not.toBeInTheDocument();
  });

  it("should_render_children", () => {
    render(<Kicker>Section Title</Kicker>);
    expect(screen.getByText("Section Title")).toBeInTheDocument();
  });
});
