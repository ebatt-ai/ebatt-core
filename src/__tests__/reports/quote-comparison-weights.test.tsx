/**
 * EBATT-774 (PRD Q6) — the comparison PDF prints the weights in the section that prints the
 * score, cases 12–14. Real @react-pdf render, text read back with unpdf (pdf-render-harness).
 *
 * Case 12 checks the rank cell by `#1` and the Score cell by `93` (amendment 5): the report
 * font is Helvetica, which has no ★ glyph.
 */
// @vitest-environment node
import React from "react";
import { describe, expect, it } from "vitest";
import QuoteComparisonReport from "@/components/quotes/QuoteComparisonReport";
import type { ComparisonView } from "@/components/quotes/comparison-view";
import type { SharedReportMetadata } from "@/lib/reports/types";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import { makeQuoteResponse } from "./report-surfaces-fixtures";

const WEIGHTS_LINE = "Weights: Price 35% · Lead time 25% · Warranty 15% · Compliance 15% · Chemistry 10%";
const RANKED_LINE = "Ranked by score: the weighted average of five criteria, each scored 0–100.";
const WEIGHTS = { price: 35, leadTime: 25, warranty: 15, compliance: 15, chemistryMatch: 10 };

const QUOTE = {
  title: "RA-774 score weights",
  chemistry: "VRLA",
  systemVoltage: 48,
  minCapacityAh: 100,
  quantity: 1,
  deliveryRegion: null,
  urgency: "standard",
  requirementsText: null,
};
const METADATA: SharedReportMetadata = {
  title: "RA-774 score weights",
  reportType: "quote_comparison",
  generatedAt: "2026-11-23T00:00:00.000Z",
  reportId: "quote-774",
};
const RESPONSES = [
  makeQuoteResponse({ id: "resp-b", manufacturerName: "Beta Power", totalPriceAmount: 15000 }),
  makeQuoteResponse({ id: "resp-a", manufacturerName: "Alpha Cells", totalPriceAmount: 10000 }),
];
const COMPARISON: ComparisonView = {
  scores: {
    "resp-a": {
      compositeScore: 92.5,
      rank: 1,
      isRecommended: true,
      scores: { price: 100, leadTime: 100, warranty: 50, compliance: 100, chemistryMatch: 100 },
    },
    "resp-b": {
      compositeScore: 15,
      rank: 2,
      isRecommended: false,
      scores: { price: 0, leadTime: 0, warranty: 100, compliance: 0, chemistryMatch: 0 },
    },
  },
  weights: WEIGHTS,
};

function documentText(comparison?: ComparisonView): Promise<string> {
  return renderText(
    <QuoteComparisonReport quote={QUOTE} responses={RESPONSES} metadata={METADATA} comparison={comparison} />,
  );
}

describe("QuoteComparisonReport weights lines", () => {
  it(
    "should print both weights lines and the top row's rank and score with a comparison (case 12)",
    async () => {
      const text = await documentText(COMPARISON);
      expect(text).toContain(RANKED_LINE);
      expect(text).toContain(WEIGHTS_LINE);
      expect(text).toContain("#1");
      expect(text).toMatch(/#1\s.*Alpha Cells\s+93\b/);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print no weights line and a dash in the score column without a comparison (case 13)",
    async () => {
      const text = await documentText(undefined);
      expect(text).not.toContain("Weights:");
      expect(text).not.toContain("Ranked by score:");
      expect(text).toContain("—");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print no weights line when the comparison carries no scores (case 14)",
    async () => {
      const text = await documentText({ scores: {}, weights: WEIGHTS });
      expect(text).not.toContain("Weights:");
      expect(text).not.toContain("Ranked by score:");
    },
    RENDER_TIMEOUT_MS,
  );
});
