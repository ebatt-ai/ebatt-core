// @vitest-environment jsdom
/**
 * EBATT-374 — candidate-card locator scope guard.
 *
 * The defect this pins is INVISIBLE to a panel rendered in isolation:
 * LayoutResultsPanel-cards.test.tsx's getCards() asserts "cards are the only
 * buttons carrying aria-pressed" and is CORRECT for that panel alone. On the real
 * design-studio page, VentPortPanel renders "Add inlet"/"Add outlet" BEFORE the
 * cards (RoomLayout3DClient.tsx:834 → :885) and ViewToolbarOverlay renders
 * measure/walk-through/quality AFTER them (:927 → BatterySceneCanvas.tsx:233), so
 * a page-wide `button[aria-pressed]` over-selects 8 buttons for 3 cards. That is
 * what made e2e/design-studio/candidate-cards.runtime.spec.ts arm a vent port
 * instead of switching a candidate.
 *
 * Fixtures are LOCAL by design: LayoutResultsPanel-cards.test.tsx's makeCandidate/
 * makeResult are file-local, and importing a .test.tsx would re-register its 10
 * cases and run them twice.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import LayoutResultsPanel from "../LayoutResultsPanel";
import VentPortPanel from "../VentPortPanel";
import ViewToolbarOverlay from "@/components/3d/ViewToolbarOverlay";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";

afterEach(cleanup);

/** The scoping root added to LayoutResultsPanel by this spec. */
const CARDS_ROOT = '[data-testid="candidate-cards"]';

/** Minimal LOCAL fixtures — only the fields LayoutResultsPanel reads, typed
 *  against the real interfaces so any drift fails at `tsc`. Three candidates
 *  because DEFAULT_VISIBLE_CARDS is 3. */
const CANDIDATES: LayoutCandidate[] = Array.from({ length: 3 }, (_, i) => ({
  id: `layout-${i}`,
  arrangement: "LINEAR",
  positions: [],
  rackCount: 5,
  requestedCount: 5,
  batteriesPerRow: 2,
  scores: { spaceUtilization: 0.8, accessibility: 0.7, compliance: 0.9, composite: 0.8 },
  effectiveRackWidth: 0.6,
  effectiveRackDepth: 0.8,
  violations: [],
  isValid: true,
}));

const RESULT: LayoutOptimizationResult = {
  candidates: CANDIDATES,
  bestCandidate: CANDIDATES[0] ?? null,
  roomAnalysis: {
    aspectRatio: 1.25,
    totalArea: 80,
    usableArea: 64,
    recommendedArrangement: "LINEAR",
    maxBatteryCount: 12,
  },
};

/** The three aria-pressed sources of the design studio, in real DOM order:
 *  vent panel (RoomLayout3DClient.tsx:834) → cards (:885) → toolbar (:927 →
 *  BatterySceneCanvas.tsx:233). `room` is omitted so no CandidateThumbnail
 *  renders (pinned safe by LayoutResultsPanel-cards.test.tsx's P6 case). Every
 *  toolbar toggle is gated on its own handler prop (ViewToolbarOverlay.tsx:142/
 *  :171/:187), so all three must be supplied for the real page shape. */
function renderStudioTree(): ReturnType<typeof render> {
  return render(
    <div>
      <VentPortPanel
        ports={[]}
        placementMode={null}
        onArm={vi.fn()}
        onAutoPlace={vi.fn()}
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
      />
      <LayoutResultsPanel result={RESULT} selectedIndex={0} onCandidateSwitch={vi.fn()} />
      <ViewToolbarOverlay
        controllerRef={{ current: null }}
        onPresetSelect={vi.fn()}
        onToggleMeasure={vi.fn()}
        onToggleWalkthrough={vi.fn()}
        onToggleQuality={vi.fn()}
      />
    </div>,
  );
}

describe("candidate-card locator scope (EBATT-374 G1–G4)", () => {
  it("G1: the UNSCOPED selector over-selects — 8 buttons for 3 cards", () => {
    const { container } = renderStudioTree();
    // 2 vent (VentPortPanel.tsx:57/:65) + 3 cards (DEFAULT_VISIBLE_CARDS = 3)
    // + 3 toolbar (ViewToolbarOverlay.tsx:146/:175/:193) = 8.
    expect(container.querySelectorAll("button[aria-pressed]")).toHaveLength(8);
  });

  it("G2: the SCOPED selector resolves cards only", () => {
    const { container } = renderStudioTree();
    const scoped = Array.from(container.querySelectorAll(`${CARDS_ROOT} button[aria-pressed]`));
    expect(scoped).toHaveLength(3);
    for (const b of scoped) {
      expect(b.textContent).toMatch(/\d+%/);
      expect(b.textContent).not.toMatch(/Add (inlet|outlet)/);
    }
  });

  it("G3: the vent-port buttons precede the cards — why `.first()` chose 'Add inlet'", () => {
    const { container } = renderStudioTree();
    const all = Array.from(container.querySelectorAll("button[aria-pressed]"));
    const firstCard = container.querySelector(`${CARDS_ROOT} button[aria-pressed]`);
    expect(all[0]?.textContent).toMatch(/add inlet/i);
    expect(all[1]?.textContent).toMatch(/add outlet/i);
    expect(all.indexOf(firstCard as Element)).toBe(2);
  });

  it("G4: an unscoped `.first()` on the not-pressed set is a vent button, not a card", () => {
    const { container } = renderStudioTree();
    const unscoped = container.querySelector('button[aria-pressed="false"]');
    expect(unscoped?.textContent).toMatch(/add inlet/i);
    const scoped = container.querySelector(`${CARDS_ROOT} button[aria-pressed="false"]`);
    expect(scoped?.textContent).toMatch(/\d+%/);
  });
});
