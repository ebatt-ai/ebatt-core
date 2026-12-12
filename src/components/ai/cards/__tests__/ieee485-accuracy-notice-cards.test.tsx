// @vitest-environment jsdom
/**
 * EBATT-427 Sprint 1 — IEEE 485 accuracy notice on the two AI tool-result card
 * surfaces (CalculationCard, PhaseCompletedCard).
 *
 * Acceptance (spec §5.1, plan §4.3):
 *  1. CalculationCard renders the notice with the shared copy.
 *  2. The notice precedes the "Required capacity" figure in the DOM.
 *  3. PhaseCompletedCard with a requiredCellCapacity renders the notice.
 *  4. NEGATIVE — a phase card with no capacity figure (ventilation) renders
 *     neither the testid nor the heading text. This is what stops the caveat
 *     leaking onto the four unrelated phases PhaseCompletedCard also serves.
 *  5. The copy is read from the imported constant, never a literal in this file.
 *  6. getToolCard routing (plan D5, beyond spec §5.1) — pins
 *     ToolResultCard's "calculateIEEE485" and "runIEEE485Calculation" cases.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { CalculationCard, SubstationDesignCard } from "../calculation-cards";
import type { CalcResult, SubstationDesignOutput } from "../calculation-cards";
import { PhaseCompletedCard } from "../workflow-cards";
import type { PhaseCompletedOutput } from "../workflow-cards";
import { getToolCard } from "../../ToolResultCard";
import { IEEE485_ACCURACY_NOTICE } from "@/lib/calculations/shared/constants-public";

afterEach(cleanup);

const calcFixture: CalcResult = {
  requiredCapacityAh: 412,
  correctedCapacityAh: 430,
  cellsInSeries: 24,
};

const ieee485PhaseFixture: PhaseCompletedOutput = {
  phase: "ieee485-calc",
  status: "completed",
  message: "IEEE 485 sizing complete.",
  requiredCellCapacity: 250,
};

const ventilationPhaseFixture: PhaseCompletedOutput = {
  phase: "ventilation",
  status: "completed",
  message: "Ventilation calculation complete.",
  ventilationFlow: { m3PerHour: 180 },
};

describe("EBATT-427 — IEEE 485 accuracy notice on AI tool-result cards", () => {
  it("renders the notice on CalculationCard with the shared heading and body", () => {
    render(<CalculationCard data={calcFixture} />);

    const notice = screen.getByTestId("ieee485-accuracy-notice-calc-card");
    expect(notice).toBeInTheDocument();
    expect(notice.textContent).toContain(IEEE485_ACCURACY_NOTICE.heading);
    expect(notice.textContent).toContain(IEEE485_ACCURACY_NOTICE.body);
  });

  it("places the notice above the required-capacity figure on CalculationCard", () => {
    const { container } = render(<CalculationCard data={calcFixture} />);

    const noticeIndex = container.innerHTML.indexOf(IEEE485_ACCURACY_NOTICE.heading);
    // "Required capacity" is the ResultMetric label prop; it is uppercased by a
    // CSS utility, so the DOM text keeps its original casing.
    const figureIndex = container.innerHTML.indexOf("Required capacity");

    expect(noticeIndex).toBeGreaterThan(-1);
    expect(figureIndex).toBeGreaterThan(-1);
    expect(noticeIndex).toBeLessThan(figureIndex);
  });

  it("renders the notice on PhaseCompletedCard when a capacity figure is present", () => {
    render(<PhaseCompletedCard data={ieee485PhaseFixture} />);

    expect(screen.getByTestId("ieee485-accuracy-notice-phase-card")).toBeInTheDocument();
    // Proves the fixture actually took the capacity branch the notice is gated on.
    expect(screen.getByText("250Ah")).toBeInTheDocument();
  });

  it("renders NO notice on a PhaseCompletedCard that carries no capacity figure", () => {
    render(<PhaseCompletedCard data={ventilationPhaseFixture} />);

    expect(screen.queryByTestId("ieee485-accuracy-notice-phase-card")).toBeNull();
    expect(screen.queryByText(IEEE485_ACCURACY_NOTICE.heading)).toBeNull();
  });

  it("reads its heading copy from the shared constant on both surfaces", () => {
    const { unmount } = render(<CalculationCard data={calcFixture} />);
    expect(
      screen.getByTestId("ieee485-accuracy-notice-calc-card").textContent,
    ).toContain(IEEE485_ACCURACY_NOTICE.heading);
    unmount();

    render(<PhaseCompletedCard data={ieee485PhaseFixture} />);
    expect(
      screen.getByTestId("ieee485-accuracy-notice-phase-card").textContent,
    ).toContain(IEEE485_ACCURACY_NOTICE.heading);
  });

  it("routes both IEEE 485 tools through getToolCard to a card carrying the notice", () => {
    const { unmount } = render(getToolCard("calculateIEEE485", calcFixture));
    expect(screen.getByTestId("ieee485-accuracy-notice-calc-card")).toBeInTheDocument();
    unmount();

    render(getToolCard("runIEEE485Calculation", ieee485PhaseFixture));
    expect(screen.getByTestId("ieee485-accuracy-notice-phase-card")).toBeInTheDocument();
  });
});

/**
 * EBATT-433 — the same notice on the third AI tool-result surface,
 * SubstationDesignCard (issue #788).
 *
 * Sibling describe on purpose: spec §8.1 requires the six EBATT-427 cases above
 * to stay unmodified. The module-level afterEach(cleanup) covers this block too.
 *
 * Acceptance (spec §5.1, §5.2):
 *  7.  SubstationDesignCard renders the notice with the shared copy.
 *  8.  The notice precedes the "IEEE 485 Sizing Result" section in the DOM.
 *  9.  getToolCard("designSubstationBattery", …) routes to a card carrying it.
 *  10. File-scoped tripwire — capacity render sites == accuracy-notice blocks.
 */
const substationFixture: SubstationDesignOutput = {
  voltageClass: "138kV",
  dcSystemVoltage: 125,
  breakerCount: 8,
  environment: "indoor",
  backupTimeHours: 8,
  continuousLoads: {
    protectionRelays: 4.2,
    controlCircuits: 2.1,
    scadaRtu: 1.8,
    emergencyLighting: 3.0,
    alarms: 0.9,
    totalA: 12.0,
  },
  momentaryLoads: { tripCoilA: 12, closeCoilA: 8, simultaneousBreakers: 2 },
  ieee485: {
    requiredCapacityAh: 214,
    cellsInSeries: 60,
    energyCapacityKwh: 26.8,
    temperatureFactor: 1.11,
    peakCurrentA: 36.0,
    avgCurrentA: 12.4,
    totalDurationHours: 8,
    warnings: [],
    complianceNotes: [],
  },
  recommendations: [],
};

describe("EBATT-433 — IEEE 485 accuracy notice on SubstationDesignCard", () => {
  it("renders the notice on SubstationDesignCard with the shared heading and body", () => {
    render(<SubstationDesignCard data={substationFixture} />);

    const notice = screen.getByTestId("ieee485-accuracy-notice-substation-card");
    expect(notice).toBeInTheDocument();
    expect(notice.textContent).toContain(IEEE485_ACCURACY_NOTICE.heading);
    expect(notice.textContent).toContain(IEEE485_ACCURACY_NOTICE.body);
    // Proves the fixture actually rendered the figure the notice caveats.
    expect(screen.getByText("214 Ah")).toBeInTheDocument();
  });

  it("places the notice above the IEEE 485 Sizing Result section on SubstationDesignCard", () => {
    const { container } = render(<SubstationDesignCard data={substationFixture} />);

    const noticeIndex = container.innerHTML.indexOf(IEEE485_ACCURACY_NOTICE.heading);
    // The section heading, not the bare number: "214" could collide with an
    // unrelated numeric in the loads tables above.
    const figureIndex = container.innerHTML.indexOf("IEEE 485 Sizing Result");

    expect(noticeIndex).toBeGreaterThan(-1);
    expect(figureIndex).toBeGreaterThan(-1);
    expect(noticeIndex).toBeLessThan(figureIndex);
  });

  it("routes designSubstationBattery through getToolCard to a card carrying the notice", () => {
    render(getToolCard("designSubstationBattery", substationFixture));

    expect(
      screen.getByTestId("ieee485-accuracy-notice-substation-card"),
    ).toBeInTheDocument();
  });

  it("pins every IEEE 485 capacity render site in calculation-cards.tsx to a notice", () => {
    // A file-level source guard (the shape used by
    // src/__tests__/scripts/ieee485-accuracy-notice-guard.test.ts) CANNOT catch a
    // missing notice in this file: CalculationCard already imports and renders
    // IEEE485_ACCURACY_NOTICE, so the file matches /IEEE485_ACCURACY_NOTICE/ even
    // while a sibling component in it shows an uncaveated figure. That is exactly
    // how #788 survived EBATT-427. This tripwire counts instead: one accuracy-
    // notice block per IEEE 485 capacity render site in the file.
    //
    // If this fails after you added a card, the fix is to add a notice + a render
    // case above — not to bump the number.
    const src = readFileSync(
      join(process.cwd(), "src/components/ai/cards/calculation-cards.tsx"),
      "utf8",
    );
    const renderSites = [
      ...src.matchAll(/\{data\.ieee485\.requiredCapacityAh\}/g),
      ...src.matchAll(/value=\{data\.requiredCapacityAh\}/g),
    ];
    const noticeBlocks = [
      ...src.matchAll(/data-testid="ieee485-accuracy-notice-[a-z-]+"/g),
    ];

    expect(renderSites).toHaveLength(2);
    expect(noticeBlocks).toHaveLength(renderSites.length);
  });
});
