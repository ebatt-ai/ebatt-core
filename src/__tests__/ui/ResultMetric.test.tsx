// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { ResultMetric } from "@/components/ui/ResultMetric";

afterEach(() => cleanup());

describe("ResultMetric", () => {
  it("should_render_label", () => {
    render(<ResultMetric label="Battery capacity" value="342.7" />);
    expect(screen.getByText("Battery capacity")).toBeInTheDocument();
  });

  it("should_render_string_value_wrapped_in_Num", () => {
    const { container } = render(
      <ResultMetric label="Capacity" value="342.7" />,
    );
    expect(screen.getByText("342.7")).toBeInTheDocument();
    const span = container.querySelector(".font-mono.tabular-nums") as HTMLElement;
    expect(span).toBeInTheDocument();
  });

  it("should_render_unit_when_provided", () => {
    render(<ResultMetric label="Capacity" value="342.7" unit="Ah" />);
    expect(screen.getByText("Ah")).toBeInTheDocument();
  });

  it("should_not_render_unit_when_absent", () => {
    render(<ResultMetric label="Capacity" value="342.7" />);
    expect(screen.queryByText("Ah")).toBeNull();
  });

  it("should_render_description_when_provided", () => {
    render(
      <ResultMetric
        label="Capacity"
        value="342.7"
        description="Calculated per IEEE 485"
      />,
    );
    expect(screen.getByText("Calculated per IEEE 485")).toBeInTheDocument();
  });

  it("should_not_render_description_when_absent", () => {
    const { container } = render(
      <ResultMetric label="Capacity" value="342.7" />,
    );
    expect(container.querySelectorAll(".text-xs").length).toBe(1);
  });

  it("should_passthrough_ReactNode_value_without_wrapping_in_Num", () => {
    render(
      <ResultMetric
        label="Capacity"
        value={<span data-testid="custom-value">custom</span>}
      />,
    );
    expect(screen.getByTestId("custom-value")).toBeInTheDocument();
  });
});
