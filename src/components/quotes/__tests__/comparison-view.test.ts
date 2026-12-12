/**
 * EBATT-774 (PRD Q6) — the /compare response parser and its two formatters, cases 1–6.
 *
 * Every expected string is a literal: nothing is rebuilt from DEFAULT_WEIGHTS or from the
 * module's own label table, so a changed label or separator fails here.
 */
import { describe, expect, it } from "vitest";
import {
  formatSubScoresLine,
  formatWeightsLine,
  toComparisonView,
} from "@/components/quotes/comparison-view";

const WEIGHTS = { price: 35, leadTime: 25, warranty: 15, compliance: 15, chemistryMatch: 10 };
const ALPHA_SCORES = { price: 100, leadTime: 100, warranty: 50, compliance: 100, chemistryMatch: 100 };
const BETA_SCORES = { price: 0, leadTime: 0, warranty: 100, compliance: 0, chemistryMatch: 0 };

function routeBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    success: true,
    result: {
      scoredResponses: [
        { responseId: "resp-a", compositeScore: 92.5, rank: 1, isRecommended: true, scores: ALPHA_SCORES },
        { responseId: "resp-b", compositeScore: 15, rank: 2, isRecommended: false, scores: BETA_SCORES },
      ],
      weights: WEIGHTS,
      ...overrides,
    },
  };
}

describe("formatWeightsLine", () => {
  it("should print the default weights as the plan's runtime string (case 1)", () => {
    expect(formatWeightsLine(WEIGHTS)).toBe(
      "Price 35% · Lead time 25% · Warranty 15% · Compliance 15% · Chemistry 10%",
    );
  });

  it("should print custom weights in the same criterion order (case 2)", () => {
    const custom = { price: 50, leadTime: 20, warranty: 10, compliance: 10, chemistryMatch: 10 };
    expect(formatWeightsLine(custom)).toBe(
      "Price 50% · Lead time 20% · Warranty 10% · Compliance 10% · Chemistry 10%",
    );
  });
});

describe("formatSubScoresLine", () => {
  it("should round each sub-score to a whole point (case 3)", () => {
    const scores = { price: 66.67, leadTime: 0, warranty: 50, compliance: 100, chemistryMatch: 100 };
    expect(formatSubScoresLine(scores)).toBe(
      "Price 67 · Lead time 0 · Warranty 50 · Compliance 100 · Chemistry 100",
    );
  });
});

describe("toComparisonView", () => {
  it("should key both scores by responseId and carry the weights (case 4)", () => {
    expect(toComparisonView(routeBody())).toEqual({
      scores: {
        "resp-a": { compositeScore: 92.5, rank: 1, isRecommended: true, scores: ALPHA_SCORES },
        "resp-b": { compositeScore: 15, rank: 2, isRecommended: false, scores: BETA_SCORES },
      },
      weights: WEIGHTS,
    });
  });

  it.each([
    ["weights missing", routeBody({ weights: undefined })],
    ["one weight NaN", routeBody({ weights: { ...WEIGHTS, warranty: Number.NaN } })],
    ["one weight a string", routeBody({ weights: { ...WEIGHTS, price: "35" } })],
    ["scoredResponses not an array", routeBody({ scoredResponses: { "resp-a": {} } })],
    ["a null body", null],
    ["an empty body", {}],
    ["a string body", "text"],
  ])("should return null for %s (case 5)", (_label, body) => {
    expect(toComparisonView(body)).toBeNull();
  });

  it("should leave out an entry whose sub-scores lack chemistryMatch and keep the other (case 6)", () => {
    const { chemistryMatch: _dropped, ...partial } = BETA_SCORES;
    const body = routeBody({
      scoredResponses: [
        { responseId: "resp-a", compositeScore: 92.5, rank: 1, isRecommended: true, scores: ALPHA_SCORES },
        { responseId: "resp-b", compositeScore: 15, rank: 2, isRecommended: false, scores: partial },
      ],
    });
    const view = toComparisonView(body);
    expect(view).not.toBeNull();
    expect(Object.keys(view?.scores ?? {})).toEqual(["resp-a"]);
    expect(view?.weights).toEqual(WEIGHTS);
  });
});
