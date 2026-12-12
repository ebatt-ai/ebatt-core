// @vitest-environment jsdom
/**
 * EBATT-773 Sprint 2: the quote page's match preview prints no percentage for a null score.
 *
 * Renders QuoteMatchPreview directly (the `routing-copy.test.tsx` pattern). Fixture strings contain
 * no "%" so the absence assertions cannot be satisfied or broken by fixture text.
 *
 * LIMIT: component-level only. The rendered page on a Workers preview is B-773
 * (`e2e/ebatt-773-unranked-match.runtime.spec.ts`).
 */
import { afterEach, describe, expect, it } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { RfqRoutingBlock } from "@/lib/quotes/routing";
import QuoteMatchPreview from "@/components/quotes/QuoteMatchPreview";

const PLATFORM: RfqRoutingBlock = {
  mode: "platform",
  inviteeOrgId: null,
  reason: null,
  siteOwnerName: null,
  publisherName: null,
};
const OD4_LINE = "Matched on vendor type only. Add chemistry, voltage or capacity to rank vendors.";
const REASON = "Vendor type 'battery' matches RFQ scope";

function match(manufacturerId: number, manufacturerName: string, relevanceScore: number | null) {
  return { manufacturerId, manufacturerName, relevanceScore, matchReasons: [REASON], concerns: [] };
}

afterEach(() => cleanup());

describe("EBATT-773 Sprint 2 — unranked match preview", () => {
  it("11: should print no percentage and the OD-4 line when every match is unranked", () => {
    const matchResults = {
      matches: [match(1, "Acme Batteries", null), match(2, "Volta Cells", null)],
      totalCandidates: 2,
      filtersSummary: OD4_LINE,
    };
    const { container } = render(
      <QuoteMatchPreview matchResults={matchResults} loading={false} isDraft routing={PLATFORM} />,
    );
    const text = container.textContent ?? "";

    expect(text).toContain("Manufacturer Match Preview");
    expect(text).toContain("Acme Batteries");
    expect(text).toContain("Volta Cells");
    expect(text).toContain(OD4_LINE);
    expect(text).not.toMatch(/\d+% match/);
    expect(text).not.toContain("% match");
  });

  it("12: should print the percentage for a ranked match", () => {
    const matchResults = {
      matches: [match(1, "Acme Batteries", 0.9)],
      totalCandidates: 1,
      filtersSummary: "Filtered by: chemistry=VRLA",
    };
    const { container } = render(
      <QuoteMatchPreview matchResults={matchResults} loading={false} isDraft routing={PLATFORM} />,
    );

    expect(container.textContent ?? "").toContain("90% match");
  });
});
