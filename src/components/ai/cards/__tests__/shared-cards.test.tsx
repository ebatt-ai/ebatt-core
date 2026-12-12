// @vitest-environment jsdom
/**
 * EBATT-556 Sprint 2 (#1236) — GenericCard shows a neutral DONE / NOT DONE
 * summary and keeps the raw result behind a closed <details>, never inline.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { GenericCard } from "../shared-cards";
import { getToolCard } from "../../ToolResultCard";

afterEach(() => {
  cleanup();
});

describe("GenericCard", () => {
  it("should keep the raw result behind a closed disclosure", () => {
    render(<GenericCard toolName="listProjectFacts" data={{ count: 1, facts: [{ key: "k" }] }} />);
    expect(screen.getByTestId("generic-card-shell")).toBeInTheDocument();
    expect(screen.getByText("DONE")).toBeInTheDocument();
    expect(screen.getByText("Done.")).toBeInTheDocument();
    const raw = screen.getByTestId("generic-card-raw");
    const det = raw.closest("details");
    expect(det).not.toBeNull();
    expect(det).not.toHaveAttribute("open");
    expect(raw.textContent).toContain('"count": 1');
  });

  it("should show a failed result's message as NOT DONE outside the disclosure", () => {
    render(<GenericCard toolName="t" data={{ success: false, message: "No documents matched." }} />);
    expect(screen.getByText("NOT DONE")).toBeInTheDocument();
    expect(screen.getByText("No documents matched.").closest("details")).toBeNull();
  });

  it("should use a description as the summary", () => {
    const data = {
      description: "Single document download link ready.",
      downloadUrl: "/api/v1/packages/download?docId=d&projectId=p",
    };
    render(<GenericCard toolName="generateProjectPackage" data={data} />);
    expect(screen.getByText("Single document download link ready.").closest("details")).toBeNull();
  });

  it("should render a non-object result without throwing", () => {
    for (const data of ["plain text", [1, 2]]) {
      render(<GenericCard toolName="t" data={data} />);
      expect(screen.getByText("DONE")).toBeInTheDocument();
      expect(screen.getByText("Done.")).toBeInTheDocument();
      cleanup();
    }
    render(<GenericCard toolName="t" data={null} />);
    expect(screen.getByText("Done.")).toBeInTheDocument();
    expect(screen.getByTestId("generic-card-raw").textContent).toBe("null");
  });

  it("should route an unknown tool to GenericCard with its name", () => {
    const card = getToolCard("unknownTool", { data: "test" });
    expect(card.type).toBe(GenericCard);
    render(card);
    expect(screen.getByText("unknownTool")).toBeInTheDocument();
  });

  it("should fall back to Done. when every summary field is blank", () => {
    render(<GenericCard toolName="t" data={{ summary: "   ", message: "" }} />);
    expect(screen.getByText("Done.")).toBeInTheDocument();
    cleanup();
    render(<GenericCard toolName="t" data={{ summary: 42 }} />);
    expect(screen.getByText("Done.")).toBeInTheDocument();
  });
});
