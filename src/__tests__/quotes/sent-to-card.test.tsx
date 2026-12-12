// @vitest-environment jsdom
/**
 * EBATT-785: the routing card lists a non-draft RFQ's stored recipients under "Sent to"; the match
 * list and its summary line are draft-only.
 *
 * Renders QuoteMatchPreview directly (the `routing-copy.test.tsx` pattern). Fixture names contain
 * no "%" so the "% match" absence assertions cannot be satisfied or broken by fixture text.
 *
 * LIMIT: component-level only. The rendered page on a Workers preview is B-785
 * (`e2e/ebatt-785-rfq-sent-to.runtime.spec.ts`).
 */
import { afterEach, describe, expect, it } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { RfqRoutingBlock } from "@/lib/quotes/routing";
import { RANK_HINT } from "@/lib/quotes/match-summary";
import QuoteMatchPreview, { NO_RECIPIENTS, type RfqRecipient } from "@/components/quotes/QuoteMatchPreview";

const PLATFORM: RfqRoutingBlock = {
  mode: "platform",
  inviteeOrgId: null,
  reason: null,
  siteOwnerName: null,
  publisherName: null,
};
const OWNER: RfqRoutingBlock = {
  mode: "owner_only",
  inviteeOrgId: "org_kereru",
  reason: "site_owner",
  siteOwnerName: "Kereru Power",
  publisherName: null,
};
const TWO: RfqRecipient[] = [
  { kind: "manufacturer", id: "1", name: "Acme Batteries" },
  { kind: "manufacturer", id: "2", name: "Volta Cells" },
];
const UNRANKED_SUMMARY = `Matched on vendor type only. ${RANK_HINT}`;
const UNRANKED = {
  matches: [
    { manufacturerId: 1, manufacturerName: "Acme Batteries", relevanceScore: null, matchReasons: [], concerns: [] },
    { manufacturerId: 3, manufacturerName: "Fresh Match Co", relevanceScore: null, matchReasons: [], concerns: [] },
  ],
  totalCandidates: 2,
  filtersSummary: UNRANKED_SUMMARY,
};
const NOT_AVAILABLE = "Match data not available.";
// Amendment 6: no string this spec adds says the recipient was emailed or notified.
const DELIVERY_CLAIM = /email|notified/i;

afterEach(() => cleanup());

describe("EBATT-785 — Sent to card", () => {
  it("1: should list each recipient's name under 'Sent to' for a non-draft with two recipients", () => {
    const { container, getByTestId } = render(
      <QuoteMatchPreview matchResults={null} loading={false} isDraft={false} routing={null} recipients={TWO} />,
    );
    const list = getByTestId("rfq-sent-to");
    const text = container.textContent ?? "";

    expect(list).toHaveTextContent("Sent to");
    expect(list).toHaveTextContent("Acme Batteries");
    expect(list).toHaveTextContent("Volta Cells");
    expect(text).toContain("Request Routing");
    expect(text).not.toContain(NOT_AVAILABLE);
    expect(text).not.toMatch(DELIVERY_CLAIM);
  });

  it("2: should print neither the summary line nor '% match' for a non-draft holding an unranked match list", () => {
    const { container, getByTestId } = render(
      <QuoteMatchPreview matchResults={UNRANKED} loading={false} isDraft={false} routing={PLATFORM} recipients={TWO} />,
    );
    const text = container.textContent ?? "";

    expect(text).toContain("Matched Manufacturers");
    expect(getByTestId("rfq-sent-to")).toHaveTextContent("Volta Cells");
    expect(text).not.toContain(RANK_HINT);
    expect(text).not.toContain(UNRANKED_SUMMARY);
    expect(text).not.toMatch(/\d+% match/);
    expect(text).not.toContain("Fresh Match Co");
    expect(text).not.toMatch(DELIVERY_CLAIM);
  });

  it("3: should print NO_RECIPIENTS for a non-draft with no stored recipient", () => {
    const { container, queryByTestId } = render(
      <QuoteMatchPreview matchResults={null} loading={false} isDraft={false} routing={null} recipients={[]} />,
    );
    const text = container.textContent ?? "";

    expect(text).toContain(NO_RECIPIENTS);
    expect(queryByTestId("rfq-sent-to")).toBeNull();
    expect(text).not.toContain(NOT_AVAILABLE);
    expect(text).not.toMatch(DELIVERY_CLAIM);
  });

  it("4: should print 'Loading recipients...' for a non-draft whose recipients are not loaded, never the not-available line", () => {
    const { container, queryByTestId } = render(
      <QuoteMatchPreview matchResults={null} loading={false} isDraft={false} routing={null} />,
    );
    const text = container.textContent ?? "";

    expect(text).toContain("Loading recipients...");
    expect(queryByTestId("rfq-sent-to")).toBeNull();
    expect(text).not.toContain(NOT_AVAILABLE);
    expect(text).not.toContain(NO_RECIPIENTS);
    expect(text).not.toMatch(DELIVERY_CLAIM);
  });

  it("5: should keep the draft preview list and RANK_HINT for a draft, with no 'Sent to'", () => {
    const { container, queryByTestId } = render(
      <QuoteMatchPreview matchResults={UNRANKED} loading={false} isDraft routing={PLATFORM} recipients={TWO} />,
    );
    const text = container.textContent ?? "";

    expect(text).toContain("Manufacturer Match Preview");
    expect(text).toContain("Fresh Match Co");
    expect(text).toContain(UNRANKED_SUMMARY);
    expect(queryByTestId("rfq-sent-to")).toBeNull();
    expect(text).not.toContain("Sent to");
    expect(text).not.toContain("Loading recipients...");
  });

  it("6: should keep the owner sentence and list the site-owner organisation for a submitted owner-routed RFQ", () => {
    const owner: RfqRecipient[] = [{ kind: "invitation", id: "inv-1", name: "Kereru Power" }];
    const { container, getByTestId } = render(
      <QuoteMatchPreview matchResults={null} loading={false} isDraft={false} routing={OWNER} recipients={owner} />,
    );
    const text = container.textContent ?? "";

    expect(text).toContain("Routed to the Site Owner");
    expect(text).toContain("This request goes to Kereru Power, the site owner for this site.");
    expect(getByTestId("rfq-sent-to")).toHaveTextContent("Kereru Power");
    expect(text).not.toMatch(/matched manufacturers/i);
    expect(text).not.toMatch(DELIVERY_CLAIM);
  });
});
