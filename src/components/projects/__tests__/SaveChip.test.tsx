// @vitest-environment jsdom
/**
 * Tests for EBATT-328 Sprint 1 — SaveChip presentational component.
 *
 * Three deterministic cases per spec §5 Sprint 1 test cases 1-3 (fixed
 * literals, no time/random). Mirrors DrawingsCard.test.tsx scaffolding
 * (render/cleanup + jest-dom + data-testid/getAttribute assertions).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { SaveChip } from "../SaveChip";

afterEach(cleanup);

describe("SaveChip", () => {
  it("renders a CTA button with the save label and fires onSave on click", () => {
    const onSave = vi.fn();
    const { getByTestId } = render(
      <SaveChip
        saved={false}
        saveLabel="Save to project"
        onSave={onSave}
        testId="chip"
      />,
    );

    const button = getByTestId("chip");
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveTextContent("Save to project");
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(button);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("renders the saved label and a /projects/{id} link when saved", () => {
    const { container, getByTestId } = render(
      <SaveChip
        saved={true}
        projectName="Acme"
        projectId="proj-1"
        onSave={vi.fn()}
        testId="chip"
      />,
    );

    expect(getByTestId("chip")).toHaveTextContent("Saved to Acme ✓");
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/projects/proj-1");
  });

  it("disables the button while saving", () => {
    const { getByTestId } = render(
      <SaveChip
        saved={false}
        saving={true}
        saveLabel="Save to project"
        onSave={vi.fn()}
        testId="chip"
      />,
    );

    const button = getByTestId("chip");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Saving…");
  });
});
