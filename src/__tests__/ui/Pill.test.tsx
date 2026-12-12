// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { Pill } from "@/components/ui/Pill";

afterEach(() => cleanup());

describe("Pill", () => {
  it("should_render_dot_with_bg_ok_when_status_is_ok", () => {
    const { container } = render(<Pill status="ok" label="Online" />);
    const dot = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(dot).toHaveClass("bg-ok");
  });

  it("should_render_dot_with_bg_warn_when_status_is_warn", () => {
    const { container } = render(<Pill status="warn" label="Warning" />);
    const dot = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(dot).toHaveClass("bg-warn");
  });

  it("should_render_dot_with_bg_fault_when_status_is_fault", () => {
    const { container } = render(<Pill status="fault" label="Error" />);
    const dot = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(dot).toHaveClass("bg-fault");
  });

  it("should_render_dot_with_bg_idle_when_status_is_idle", () => {
    const { container } = render(<Pill status="idle" label="Idle" />);
    const dot = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(dot).toHaveClass("bg-idle");
  });

  it("should_render_label_in_uppercase_font_mono", () => {
    const { container } = render(<Pill status="ok" label="Running" />);
    const label = container.querySelector(
      ".font-mono.uppercase",
    ) as HTMLElement;
    expect(label).toBeInTheDocument();
    expect(label).toHaveClass("tracking-wider");
  });

  it("should_render_label_text", () => {
    render(<Pill status="ok" label="Active" />);
    expect(screen.getByText("Active")).toBeInTheDocument();
  });
});
