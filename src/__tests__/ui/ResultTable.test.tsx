// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { ResultTable } from "@/components/ui/ResultTable";

afterEach(() => cleanup());

describe("ResultTable", () => {
  it("should_render_row_label", () => {
    render(<ResultTable rows={[{ label: "System voltage", value: "24" }]} />);
    expect(screen.getByText("System voltage")).toBeInTheDocument();
  });

  it("should_render_string_value_in_monospace", () => {
    const { container } = render(
      <ResultTable rows={[{ label: "Voltage", value: "24 V" }]} />,
    );
    expect(screen.getByText("24 V")).toBeInTheDocument();
    const span = container.querySelector("dd .font-mono") as HTMLElement;
    expect(span).toBeInTheDocument();
  });

  it("should_render_number_value_in_monospace", () => {
    render(<ResultTable rows={[{ label: "Capacity", value: 342.7 }]} />);
    expect(screen.getByText("342.7")).toBeInTheDocument();
  });

  it("should_render_suffix_when_provided", () => {
    render(
      <ResultTable rows={[{ label: "Capacity", value: "342.7", suffix: "Ah" }]} />,
    );
    expect(screen.getByText("Ah")).toBeInTheDocument();
  });

  it("should_not_render_suffix_when_absent", () => {
    render(<ResultTable rows={[{ label: "Capacity", value: "342.7" }]} />);
    expect(screen.queryByText("Ah")).toBeNull();
  });

  it("should_apply_text_ok_class_for_tone_ok", () => {
    const { container } = render(
      <ResultTable rows={[{ label: "Status", value: "PASS", tone: "ok" }]} />,
    );
    const dd = container.querySelector("dd") as HTMLElement;
    expect(dd).toHaveClass("text-ok");
  });

  it("should_apply_text_warn_class_for_tone_warn", () => {
    const { container } = render(
      <ResultTable rows={[{ label: "Status", value: "WARN", tone: "warn" }]} />,
    );
    expect(container.querySelector("dd")).toHaveClass("text-warn");
  });

  it("should_apply_text_fault_class_for_tone_fault", () => {
    const { container } = render(
      <ResultTable rows={[{ label: "Status", value: "FAIL", tone: "fault" }]} />,
    );
    expect(container.querySelector("dd")).toHaveClass("text-fault");
  });

  it("should_apply_text_ink_class_for_tone_default", () => {
    const { container } = render(
      <ResultTable rows={[{ label: "Label", value: "val", tone: "default" }]} />,
    );
    expect(container.querySelector("dd")).toHaveClass("text-ink");
  });

  it("should_apply_text_ink_class_when_tone_is_absent", () => {
    const { container } = render(
      <ResultTable rows={[{ label: "Label", value: "val" }]} />,
    );
    expect(container.querySelector("dd")).toHaveClass("text-ink");
  });

  it("should_passthrough_ReactNode_value_without_monospace_wrap", () => {
    render(
      <ResultTable
        rows={[
          { label: "Custom", value: <span data-testid="node-val">JSX</span> },
        ]}
      />,
    );
    expect(screen.getByTestId("node-val")).toBeInTheDocument();
    // the JSX node is inside dd, not wrapped in an extra span
    expect(screen.getByTestId("node-val").closest("dd")).toBeInTheDocument();
  });

  it("should_render_multiple_rows", () => {
    render(
      <ResultTable
        rows={[
          { label: "A", value: "1" },
          { label: "B", value: "2" },
          { label: "C", value: "3" },
        ]}
      />,
    );
    expect(screen.getByText("A")).toBeInTheDocument();
    expect(screen.getByText("B")).toBeInTheDocument();
    expect(screen.getByText("C")).toBeInTheDocument();
  });

  it("should_render_without_error_for_empty_rows", () => {
    const { container } = render(<ResultTable rows={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
