// @vitest-environment jsdom
// EBATT-238 Sprint 3 — AtlasRecommendationCard render + router-mapping tests (spec §8.3).
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { AtlasRecommendationCard } from "@/components/ai/cards/atlas-recommendation-cards";
import { getToolCard } from "@/components/ai/ToolResultCard";
import type {
  AtlasRecommendationOutput,
  AtlasRecommendation,
} from "@/lib/atlas/recommendation-types";

function makeRecommendation(overrides: Partial<AtlasRecommendation> = {}): AtlasRecommendation {
  return {
    scoreId: "score-1",
    manufacturerId: "mfr-1",
    manufacturerName: "Acme Cells",
    atlasStage: "approved",
    productId: "prod-1",
    productModel: "AC-200",
    chemistry: "lifepo4",
    scoreValue: 82,
    computedAt: "2026-05-30T00:00:00Z",
    components: [
      { componentName: "reference_projects", weight: 0.3, contribution: 25, evidenceCount: 4 },
      { componentName: "compliance_certificates", weight: 0.2, contribution: 18, evidenceCount: 3 },
      { componentName: "manufacturer_tier", weight: 0.15, contribution: 12, evidenceCount: 1 },
      { componentName: "field_failure_record", weight: 0.15, contribution: 11, evidenceCount: 0 },
      { componentName: "data_freshness", weight: 0.1, contribution: 9, evidenceCount: 2 },
      { componentName: "verified_user_evidence", weight: 0.1, contribution: 7, evidenceCount: 5 },
    ],
    evidence: { certificateCount: 3, referenceProjectCount: 4 },
    ...overrides,
  };
}

function makeOutput(
  recommendations: AtlasRecommendation[],
  message = "Top approved recommendation: Acme Cells (AC-200) — confidence 82/100.",
): AtlasRecommendationOutput {
  return {
    recommendations,
    reason: recommendations.length > 0 ? "ok" : "no_approved_match",
    query: { application: "substation_backup", chemistry: "lifepo4", minConfidence: 40 },
    message,
  };
}

describe("AtlasRecommendationCard", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders manufacturer name, product model, and overall score per recommendation (§8.3 #1)", () => {
    render(<AtlasRecommendationCard data={makeOutput([makeRecommendation()])} />);
    expect(screen.getByText("Acme Cells")).toBeInTheDocument();
    expect(screen.getByText("AC-200")).toBeInTheDocument();
    expect(screen.getByText("82/100")).toBeInTheDocument();
  });

  it("renders an overall ScoreBar AND one per confidence component (§8.3 #2, PRD §7 #2)", () => {
    render(<AtlasRecommendationCard data={makeOutput([makeRecommendation()])} />);
    // Overall + the 6 canonical component labels.
    expect(screen.getByText("Overall confidence")).toBeInTheDocument();
    expect(screen.getByText("Reference projects")).toBeInTheDocument();
    expect(screen.getByText("Compliance certs")).toBeInTheDocument();
    expect(screen.getByText("Manufacturer tier")).toBeInTheDocument();
    expect(screen.getByText("Field-failure record")).toBeInTheDocument();
    expect(screen.getByText("Data freshness")).toBeInTheDocument();
    expect(screen.getByText("Verified user evidence")).toBeInTheDocument();
  });

  it("renders the evidence basis — certificate and reference-project counts (§8.3 #3)", () => {
    render(<AtlasRecommendationCard data={makeOutput([makeRecommendation()])} />);
    expect(
      screen.getByText(/3 cert\(s\) · 4 reference project\(s\)/),
    ).toBeInTheDocument();
  });

  it("renders the explicit empty panel when recommendations is empty (§8.3 #4)", () => {
    render(
      <AtlasRecommendationCard
        data={makeOutput([], "No approved Atlas-backed recommendation is available for this query yet.")}
      />,
    );
    expect(
      screen.getByText("No approved Atlas-backed recommendation available"),
    ).toBeInTheDocument();
  });

  it("never renders a recommendation whose atlasStage !== 'approved' (§8.3 #5)", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const poisoned = makeRecommendation({
      scoreId: "score-bad",
      manufacturerName: "Shadow Mfr",
      atlasStage: "under_review",
    });
    render(<AtlasRecommendationCard data={makeOutput([poisoned])} />);
    // The poisoned row must not appear; the empty panel shows instead.
    expect(screen.queryByText("Shadow Mfr")).not.toBeInTheDocument();
    expect(
      screen.getByText("No approved Atlas-backed recommendation available"),
    ).toBeInTheDocument();
    // And the leak is logged with the exact event name.
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining("atlas_recommendation_unapproved_leak"),
    );
  });

  it("getToolCard maps recommendAtlasManufacturer to AtlasRecommendationCard (§8.3 #6)", () => {
    const card = getToolCard("recommendAtlasManufacturer", makeOutput([makeRecommendation()]));
    expect(card).toBeDefined();
    expect(card.type).toBe(AtlasRecommendationCard);
  });
});
