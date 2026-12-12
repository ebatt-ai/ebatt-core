// @vitest-environment jsdom
/**
 * EBATT-255 Sprint 5 — PatchConfirmationCard.
 *
 * Acceptance (spec §5 Sprint 5):
 *  1. Confirm calls patchContext once with exactly proposedPatch (no extra keys).
 *  2. Dismiss never calls patchContext.
 *  3. No active project → "open a project" guard, no Confirm affordance.
 *  4. A pure-tool result (no proposedPatch) does not route to the confirmation
 *     card (getToolCard routing assertion).
 * Plus: needsVoltage → no Confirm affordance.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { PatchConfirmationCard, DesignActionResultCard } from "../PatchConfirmationCard";
import { getToolCard } from "../../ToolResultCard";

// Mock the patch hook: a togglable project + a patchContext spy.
const patchContext = vi.fn(async (_patch: Record<string, unknown>) => {});
let project: { id: string } | null = { id: "proj-1" };

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({ project, patchContext }),
}));

beforeEach(() => {
  patchContext.mockClear();
  project = { id: "proj-1" };
});

afterEach(() => {
  cleanup();
});

describe("PatchConfirmationCard (EBATT-255 Sprint 5)", () => {
  it("Confirm calls patchContext once with exactly proposedPatch", () => {
    const proposedPatch = { sectorPreset: "balanced" };
    render(
      <PatchConfirmationCard
        data={{ proposedPatch, summary: "Set sector preset to balanced" }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /confirm and apply/i }),
    );
    expect(patchContext).toHaveBeenCalledTimes(1);
    // Deep-equal AND verbatim: exactly proposedPatch, no extra keys.
    expect(patchContext).toHaveBeenCalledWith(proposedPatch);
    expect(Object.keys(patchContext.mock.calls[0][0])).toEqual([
      "sectorPreset",
    ]);
  });

  it("Dismiss never calls patchContext", () => {
    render(
      <PatchConfirmationCard
        data={{ proposedPatch: { sectorPreset: "balanced" }, summary: "x" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(patchContext).not.toHaveBeenCalled();
    expect(screen.getByText(/dismissed/i)).toBeInTheDocument();
  });

  it("with no active project shows the open-a-project guard and no Confirm", () => {
    project = null;
    render(
      <PatchConfirmationCard
        data={{ proposedPatch: { sectorPreset: "balanced" }, summary: "x" }}
      />,
    );
    expect(screen.getByText(/open a project/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /confirm/i }),
    ).not.toBeInTheDocument();
  });

  it("needsVoltage shows the voltage note and no Confirm affordance", () => {
    render(
      <PatchConfirmationCard
        data={{
          needsVoltage: true,
          ampsOnlyCount: 3,
          skippedCount: 0,
          summary: "3 load step(s) are amps-only; provide the DC system voltage.",
        }}
      />,
    );
    expect(screen.getByText(/system voltage required/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /confirm/i }),
    ).not.toBeInTheDocument();
  });

  it("a pure-tool result (no proposedPatch) does not route to the confirmation card", () => {
    // optimizeArrangement (and runVentilationDesign) get NO getToolCard case →
    // they fall through to default → GenericCard, never PatchConfirmationCard.
    const { container } = render(
      getToolCard("optimizeArrangement", { score: 0.9, summary: "optimised" }),
    );
    expect(
      screen.queryByRole("button", { name: /confirm and apply/i }),
    ).not.toBeInTheDocument();
    expect(container).toBeTruthy();
  });
});

describe("PatchConfirmationCard load steps (EBATT-979)", () => {
  const T1_STEPS = [
    { durationMinutes: 1, loadKw: 7.9, label: "Standing load + Breaker trip" },
    { durationMinutes: 478, loadKw: 2.5, label: "Standing load" },
    { durationMinutes: 1, loadKw: 13.3, label: "Standing load + Breaker close" },
  ];
  const OTHER_STEPS = [
    { durationMinutes: 2, loadKw: 5, label: "Alpha" },
    { durationMinutes: 3, loadKw: 6, label: "Beta" },
    { durationMinutes: 4, loadKw: 7, label: "Gamma" },
  ];
  const profilePatch = (steps: typeof T1_STEPS) => ({
    loadProfile: { presetId: null, steps },
  });

  function listText(): string {
    return screen.getByRole("list").textContent ?? "";
  }

  it("lists every proposed step with window, duration and kW (T-979-7)", () => {
    render(
      <PatchConfirmationCard
        data={{ proposedPatch: profilePatch(T1_STEPS), summary: "Apply 3 extracted load step(s)" }}
      />,
    );

    expect(screen.getByText("Proposed load steps (3)")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("0–1 min")).toBeInTheDocument();
    expect(screen.getAllByText("1 min").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("7.90 kW")).toBeInTheDocument();
    expect(screen.getByText("2.50 kW")).toBeInTheDocument();
    expect(screen.getByText("13.30 kW")).toBeInTheDocument();
    const label = screen.getByText("Standing load + Breaker trip");
    expect(label).toBeInTheDocument();
    // A4: the full label wraps; it is never truncated to a shared prefix.
    expect(label.className).not.toContain("truncate");
    expect(label.className).not.toContain("max-w-[160px]");
  });

  it("shows a 4 W step as 0.004 kW, not 0.00 kW (T-979-7, A4)", () => {
    render(
      <PatchConfirmationCard
        data={{
          proposedPatch: profilePatch([
            { durationMinutes: 10, loadKw: 0.004, label: "Sense relay" },
          ]),
        }}
      />,
    );

    expect(screen.getByText("0.004 kW")).toBeInTheDocument();
    expect(screen.queryByText("0.00 kW")).not.toBeInTheDocument();
  });

  it("renders different list text for different profiles and identical text for identical ones (T-979-7)", () => {
    render(<PatchConfirmationCard data={{ proposedPatch: profilePatch(T1_STEPS) }} />);
    const t1 = listText();
    cleanup();
    render(<PatchConfirmationCard data={{ proposedPatch: profilePatch(OTHER_STEPS) }} />);
    const other = listText();
    cleanup();
    render(<PatchConfirmationCard data={{ proposedPatch: profilePatch(T1_STEPS) }} />);
    const t1Again = listText();

    expect(t1).not.toBe(other);
    expect(t1).toBe(t1Again);
  });

  it("Confirm forwards a loadProfile patch verbatim, once, with exactly its key (T-979-8)", () => {
    const proposedPatch = profilePatch(T1_STEPS);
    render(<PatchConfirmationCard data={{ proposedPatch }} />);

    fireEvent.click(screen.getByRole("button", { name: /confirm and apply/i }));

    expect(patchContext).toHaveBeenCalledTimes(1);
    expect(patchContext).toHaveBeenCalledWith(proposedPatch);
    expect(Object.keys(patchContext.mock.calls[0][0])).toEqual(["loadProfile"]);
  });
});

describe("DesignActionResultCard generateDrawingSet branch (EBATT-262)", () => {
  const honestNote =
    "Pre-issue QA evaluated. This assistant checks readiness only — it does not " +
    "render, number, or issue documents.";

  it("a passing verdict shows 'Pre-issue QA passed' and the honest note", () => {
    render(
      <DesignActionResultCard
        toolName="generateDrawingSet"
        data={{ qa: { pass: true, failures: [] }, note: honestNote }}
      />,
    );
    expect(screen.getByText("Pre-issue QA passed")).toBeInTheDocument();
    // Assert a stable substring of the note, not the curly-quote span (R3).
    expect(screen.getByText(/checks readiness only/i)).toBeInTheDocument();
  });

  it("makes no issuance claim: no 'ready to issue' and no 'Issued:' line", () => {
    render(
      <DesignActionResultCard
        toolName="generateDrawingSet"
        data={{ qa: { pass: true, failures: [] }, note: honestNote }}
      />,
    );
    expect(screen.queryByText("QA passed — ready to issue")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Issued:/)).not.toBeInTheDocument();
  });

  it("a failing verdict shows the resolve-before-generating line and a Fix link", () => {
    render(
      <DesignActionResultCard
        toolName="generateDrawingSet"
        data={{
          qa: {
            pass: false,
            failures: [{ check: "Title block incomplete", fixHref: "/design/title-block" }],
          },
          note: honestNote,
        }}
      />,
    );
    expect(
      screen.getByText("Pre-issue QA failed — resolve before generating"),
    ).toBeInTheDocument();
    const fix = screen.getByRole("link", { name: /fix/i });
    expect(fix).toHaveAttribute("href", "/design/title-block");
  });
});
