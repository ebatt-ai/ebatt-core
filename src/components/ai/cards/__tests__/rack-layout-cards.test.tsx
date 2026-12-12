// @vitest-environment jsdom
/**
 * EBATT-300 Sprint 2 — RackLayoutOptimizationCard + getToolCard routing.
 *
 * Acceptance (spec §5 Sprint 2):
 *  1. Happy path renders frame name, tier count, racks needed, footprint,
 *     and composite score from the fixture.
 *  2. reviewStatus "unreviewed" → "UNVERIFIED DATA" badge visible (warn).
 *  3. bestConfiguration null → fault state showing framesConsidered /
 *     framesFeasible and at least one pruned reason.
 *  4. getToolCard("optimizeRackLayout", fixture) routes to the rack card
 *     (NOT GenericCard's raw JSON dump).
 *  5. getToolCard("optimizeRackLayout", { error: "boom" }) routes to the
 *     error card (error branch precedes the switch — no regression).
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { RackLayoutOptimizationCard } from "../rack-layout-cards";
import type { RackLayoutOptimizationOutput } from "../rack-layout-cards";
import { getToolCard } from "../../ToolResultCard";

afterEach(() => {
  cleanup();
});

const happyFixture: RackLayoutOptimizationOutput = {
  configurationCount: 2,
  requestedCount: 110,
  stats: { framesConsidered: 5, framesFeasible: 2, pruned: { seismic: 2, room_area: 1 } },
  bestConfiguration: {
    id: "rack-config-1",
    frameName: "CD 2-Tier Rack",
    tierCount: 2,
    racksNeeded: 4,
    rackCapacity: 28,
    unusedPositions: 2,
    footprintAreaM2: 3.6,
    totalWeightKg: 1240,
    seismicRating: null,
    reviewStatus: "unreviewed",
    // Top-level composite is required by the spec §4.2 intersection type
    // (RackLayoutConfigurationSummary), though the as-built tool emits it
    // only on alternatives — the card reads scores.composite, never this.
    composite: 0.78,
    scores: { footprint: 0.82, accessibility: 0.9, compliance: 0.75, seismic: 0.5, composite: 0.78 },
  },
  alternatives: [
    {
      id: "rack-config-2",
      frameName: "EnerSys 4-Tier Rack",
      tierCount: 4,
      racksNeeded: 2,
      footprintAreaM2: 2.1,
      seismicRating: "Zone 4",
      reviewStatus: "unreviewed",
      composite: 0.71,
    },
  ],
};

const faultFixture: RackLayoutOptimizationOutput = {
  configurationCount: 0,
  requestedCount: 110,
  stats: { framesConsidered: 5, framesFeasible: 0, pruned: { seismic: 3, room_area: 2 } },
  bestConfiguration: null,
  alternatives: [],
};

describe("RackLayoutOptimizationCard (EBATT-300 Sprint 2)", () => {
  it("renders frame name, tier count, racks needed, footprint, and composite score", () => {
    render(<RackLayoutOptimizationCard data={happyFixture} />);

    expect(screen.getByText("CD 2-Tier Rack")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument(); // tierCount
    expect(screen.getByText("4")).toBeInTheDocument(); // racksNeeded
    expect(screen.getByText("3.6 m²")).toBeInTheDocument();
    expect(screen.getByText("78%")).toBeInTheDocument();
    // Alternatives footer with tier range across best + alternatives
    expect(screen.getByText(/\+1 alternative configuration \(2–4 tiers\)/)).toBeInTheDocument();
  });

  it('shows the "UNVERIFIED DATA" badge when reviewStatus is "unreviewed"', () => {
    render(<RackLayoutOptimizationCard data={happyFixture} />);

    expect(screen.getByText("UNVERIFIED DATA")).toBeInTheDocument();
    expect(screen.queryByText("CATALOG VERIFIED")).not.toBeInTheDocument();
  });

  it("renders the fault state with frame stats and pruned reasons when bestConfiguration is null", () => {
    render(<RackLayoutOptimizationCard data={faultFixture} />);

    expect(screen.getByText("NO FEASIBLE CONFIG")).toBeInTheDocument();
    expect(screen.getByText("Frames considered")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument(); // framesConsidered
    expect(screen.getByText("Frames feasible")).toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument(); // framesFeasible
    expect(screen.getByText("seismic: 3")).toBeInTheDocument();
    expect(screen.getByText("room area: 2")).toBeInTheDocument();
  });

  it("getToolCard routes optimizeRackLayout output to the rack card, not GenericCard", () => {
    const card = getToolCard("optimizeRackLayout", happyFixture);
    expect(card.type).toBe(RackLayoutOptimizationCard);

    render(card);
    // Rack-specific rendered content, not GenericCard's raw JSON dump.
    expect(screen.getByText("CD 2-Tier Rack")).toBeInTheDocument();
    expect(screen.getByText("UNVERIFIED DATA")).toBeInTheDocument();
    expect(screen.queryByText(/"configurationCount"/)).not.toBeInTheDocument();
  });

  it("getToolCard routes an error result to the error card (error branch precedes the switch)", () => {
    const card = getToolCard("optimizeRackLayout", { error: "boom" });
    expect(card.type).not.toBe(RackLayoutOptimizationCard);

    render(card);
    expect(screen.getByTestId("error-card-shell")).toBeInTheDocument();
    expect(screen.getByText("boom")).toBeInTheDocument();
    expect(screen.queryByText("NO FEASIBLE CONFIG")).not.toBeInTheDocument();
    expect(screen.queryByText("UNVERIFIED DATA")).not.toBeInTheDocument();
    expect(screen.queryByText("CATALOG VERIFIED")).not.toBeInTheDocument();
  });
});
