// @vitest-environment jsdom
/**
 * EBATT-296 Sprint 4 — LayoutResultsPanel comparison-cards render contract (P1–P7).
 *
 * Pins the as-built cards UI shipped in Sprint 3 (928dc7f6): 3 cards by default with a
 * "Show all N" disclosure, a per-card composite header + THREE ScoreBars (Space/Access/
 * Compliance), original-index click mapping, a violation badge vs "Compliant", and the
 * violations + room-analysis blocks for the selected candidate.
 *
 * Test-only; the production component is FROZEN this sprint. Assertions follow the
 * shipped code (3 ScoreBars + header composite), NOT spec §3 prose ("four score bars").
 * Cards are counted by aria-pressed (excludes the Show-all / violations-toggle buttons);
 * thumbnails by svg[role="img"] (lucide icons render <svg> without role="img").
 * EBATT-374: that count is correct ONLY for this panel in isolation. On the real
 * page VentPortPanel and ViewToolbarOverlay contribute five more aria-pressed
 * buttons — see candidate-card-locator-scope.test.tsx for the composed-tree truth.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, within, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import LayoutResultsPanel from "../LayoutResultsPanel";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import type { ClearanceViolation } from "@/lib/spatial/clearance-validator";

afterEach(cleanup);

const ROOM = { length: 10, width: 8 };

function makeViolation(overrides: Partial<ClearanceViolation> = {}): ClearanceViolation {
  return {
    type: "working_space",
    standard: "IEEE-484",
    placementIndex: 0,
    placementLabel: "Rack 1",
    requiredClearance: 0.9,
    actualClearance: 0.5,
    direction: "north",
    suggestion: "Increase aisle width",
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<LayoutCandidate> = {}): LayoutCandidate {
  return {
    id: "layout-x",
    arrangement: "LINEAR",
    positions: [
      { x: 1, y: 1, z: 0, rackId: "r0", rackIndex: 0, rowIndex: 0 },
      { x: 3, y: 1, z: 0, rackId: "r1", rackIndex: 1, rowIndex: 0 },
    ],
    rackCount: 5,
    requestedCount: 5,
    batteriesPerRow: 2,
    scores: { spaceUtilization: 0.8, accessibility: 0.7, compliance: 0.9, composite: 0.8 },
    effectiveRackWidth: 0.6,
    effectiveRackDepth: 0.8,
    violations: [],
    isValid: true,
    ...overrides,
  };
}

function makeResult(
  candidates: LayoutCandidate[],
  roomAnalysis: Partial<LayoutOptimizationResult["roomAnalysis"]> = {},
): LayoutOptimizationResult {
  return {
    candidates,
    bestCandidate: candidates[0] ?? null,
    roomAnalysis: {
      aspectRatio: 1.25,
      totalArea: 80,
      usableArea: 64,
      recommendedArrangement: "LINEAR",
      maxBatteryCount: 12,
      ...roomAnalysis,
    },
  };
}

/** Within THIS PANEL RENDERED IN ISOLATION, cards are the only buttons carrying
 *  aria-pressed (excludes Show-all + violations toggle). EBATT-374: the claim is
 *  false of the composed page — VentPortPanel's "Add inlet"/"Add outlet" precede
 *  the cards and ViewToolbarOverlay's three toggles follow them. Do not reuse this
 *  selector page-wide; scope to [data-testid="candidate-cards"] instead. */
function getCards(): HTMLElement[] {
  return screen.getAllByRole("button").filter((b) => b.hasAttribute("aria-pressed"));
}

function fiveCandidates(): LayoutCandidate[] {
  return Array.from({ length: 5 }, (_, i) =>
    makeCandidate({ id: `layout-${i}`, rackCount: i + 1, requestedCount: i + 1 }),
  );
}

describe("LayoutResultsPanel — comparison cards (EBATT-296 P1–P7)", () => {
  it("P1: shows 3 cards by default and a 'Show all 5' disclosure that expands to 5", () => {
    render(
      <LayoutResultsPanel
        result={makeResult(fiveCandidates())}
        selectedIndex={0}
        onCandidateSwitch={vi.fn()}
        room={ROOM}
      />,
    );
    expect(getCards()).toHaveLength(3);
    fireEvent.click(screen.getByText("Show all 5"));
    expect(getCards()).toHaveLength(5);
    expect(screen.getByText("Show fewer")).toBeInTheDocument();
  });

  it("P2: each card renders its OWN composite header and its own 3 sub-score bars", () => {
    const candidates = [
      makeCandidate({
        id: "a",
        scores: { composite: 0.87, spaceUtilization: 0.91, accessibility: 0.73, compliance: 0.65 },
      }),
      makeCandidate({
        id: "b",
        scores: { composite: 0.82, spaceUtilization: 0.55, accessibility: 0.44, compliance: 0.99 },
      }),
      makeCandidate({
        id: "c",
        scores: { composite: 0.79, spaceUtilization: 0.31, accessibility: 0.62, compliance: 0.48 },
      }),
    ];
    render(
      <LayoutResultsPanel result={makeResult(candidates)} selectedIndex={0} onCandidateSwitch={vi.fn()} />,
    );
    const cards = getCards();
    expect(cards).toHaveLength(3);

    // Card A owns composite 87% + THREE labeled bars showing its own 91/73/65.
    expect(within(cards[0]).getByText("87%")).toBeInTheDocument();
    expect(within(cards[0]).getByText("Space")).toBeInTheDocument();
    expect(within(cards[0]).getByText("Access")).toBeInTheDocument();
    expect(within(cards[0]).getByText("Compliance")).toBeInTheDocument();
    expect(within(cards[0]).getByText("91%")).toBeInTheDocument();
    expect(within(cards[0]).getByText("73%")).toBeInTheDocument();
    expect(within(cards[0]).getByText("65%")).toBeInTheDocument();

    // Card B owns 82% + 55/44/99 — proves cards no longer mirror the selected card's scores.
    expect(within(cards[1]).getByText("82%")).toBeInTheDocument();
    expect(within(cards[1]).getByText("55%")).toBeInTheDocument();
    expect(within(cards[1]).getByText("44%")).toBeInTheDocument();
    expect(within(cards[1]).getByText("99%")).toBeInTheDocument();

    // Card C owns 79% + 31/62/48.
    expect(within(cards[2]).getByText("79%")).toBeInTheDocument();
    expect(within(cards[2]).getByText("62%")).toBeInTheDocument();
  });

  it("P3: aria-pressed is true only on the selected card, which carries the emerald ring", () => {
    const candidates = [makeCandidate({ id: "a" }), makeCandidate({ id: "b" }), makeCandidate({ id: "c" })];
    render(
      <LayoutResultsPanel result={makeResult(candidates)} selectedIndex={1} onCandidateSwitch={vi.fn()} />,
    );
    const cards = getCards();
    expect(cards[0]).toHaveAttribute("aria-pressed", "false");
    expect(cards[1]).toHaveAttribute("aria-pressed", "true");
    expect(cards[2]).toHaveAttribute("aria-pressed", "false");
    expect(cards[1].className).toContain("border-emerald-500");
    expect(cards[0].className).not.toContain("border-emerald-500");
  });

  it("P4: clicking a card fires onCandidateSwitch with the ORIGINAL index (collapsed + expanded)", () => {
    const onSwitch = vi.fn();
    render(
      <LayoutResultsPanel result={makeResult(fiveCandidates())} selectedIndex={0} onCandidateSwitch={onSwitch} />,
    );
    // Collapsed: the 3rd visible card maps to original index 2, not a visible-array position.
    fireEvent.click(getCards()[2]);
    expect(onSwitch).toHaveBeenCalledWith(2);

    onSwitch.mockClear();
    fireEvent.click(screen.getByText("Show all 5"));
    const expanded = getCards();
    expect(expanded).toHaveLength(5);
    fireEvent.click(expanded[4]);
    expect(onSwitch).toHaveBeenCalledTimes(1);
    expect(onSwitch).toHaveBeenCalledWith(4);
  });

  it("P5: a 2-candidate result renders 2 cards and no Show-all/Show-fewer control", () => {
    const candidates = [makeCandidate({ id: "a" }), makeCandidate({ id: "b" })];
    render(
      <LayoutResultsPanel result={makeResult(candidates)} selectedIndex={0} onCandidateSwitch={vi.fn()} />,
    );
    expect(getCards()).toHaveLength(2);
    expect(screen.queryByText(/Show all|Show fewer/)).toBeNull();
  });

  it("P6: with room omitted, cards render with no thumbnails and nothing throws", () => {
    const { container } = render(
      <LayoutResultsPanel result={makeResult(fiveCandidates())} selectedIndex={0} onCandidateSwitch={vi.fn()} />,
    );
    expect(getCards()).toHaveLength(3);
    expect(container.querySelectorAll('svg[role="img"]')).toHaveLength(0);
  });

  it("P7: violation badge vs Compliant, plus violations + room-analysis blocks for the selected candidate", () => {
    const violating = makeCandidate({
      id: "violating",
      rackCount: 5,
      requestedCount: 5,
      violations: [makeViolation({ placementIndex: 0 }), makeViolation({ placementIndex: 1 })],
      isValid: false,
    });
    const clean = makeCandidate({ id: "clean", rackCount: 4, requestedCount: 4, violations: [] });
    render(
      <LayoutResultsPanel
        result={makeResult([violating, clean])}
        selectedIndex={0}
        onCandidateSwitch={vi.fn()}
      />,
    );
    const cards = getCards();
    // Selected (violating) card shows an amber "2" badge.
    const badge = within(cards[0]).getByText("2");
    expect(badge.className).toContain("text-amber-300");
    // The clean card shows "Compliant".
    expect(within(cards[1]).getByText("Compliant")).toBeInTheDocument();
    // Selected candidate has violations → the disclosure block renders.
    expect(screen.getByText(/2 Violations/)).toBeInTheDocument();
    // Room-analysis block renders from the fixture roomAnalysis.
    expect(screen.getByText("Room Analysis")).toBeInTheDocument();
  });
});

describe("LayoutResultsPanel — floor loading (EBATT-299 Sprint 5)", () => {
  it("renders the rounded kg/m² figure with the liability tooltip", () => {
    render(
      <LayoutResultsPanel
        result={makeResult([makeCandidate({ floorLoadingKgM2: 412.3 })])}
        selectedIndex={0}
        onCandidateSwitch={vi.fn()}
      />,
    );
    const figure = screen.getByText("412 kg/m²");
    expect(figure).toBeInTheDocument();
    expect(figure).toHaveAttribute(
      "title",
      "indicative — structural verification by others",
    );
  });

  it("shows no kg/m² text for a null figure or a legacy fixture without the field", () => {
    render(
      <LayoutResultsPanel
        result={makeResult([
          makeCandidate({ id: "w-null", floorLoadingKgM2: null }),
          makeCandidate({ id: "legacy" }), // default helper omits the field entirely
        ])}
        selectedIndex={0}
        onCandidateSwitch={vi.fn()}
      />,
    );
    // Prefix-anchored: the Room Analysis block renders "64.0 m²", so a bare /m²/
    // would false-match — the assertion must require the "kg/" prefix.
    expect(screen.queryByText(/kg\/m²/)).toBeNull();
  });

  it("renders the figure on every visible card, not only the selected one", () => {
    const candidates = [
      makeCandidate({ id: "a", floorLoadingKgM2: 412.3 }),
      makeCandidate({ id: "b", floorLoadingKgM2: 388.6 }),
      makeCandidate({ id: "c", floorLoadingKgM2: 512.4 }),
    ];
    render(
      <LayoutResultsPanel result={makeResult(candidates)} selectedIndex={0} onCandidateSwitch={vi.fn()} />,
    );
    const cards = getCards();
    expect(within(cards[0]).getByText("412 kg/m²")).toBeInTheDocument();
    expect(within(cards[1]).getByText("389 kg/m²")).toBeInTheDocument();
    expect(within(cards[2]).getByText("512 kg/m²")).toBeInTheDocument();
  });
});
