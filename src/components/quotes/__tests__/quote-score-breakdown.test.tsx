// @vitest-environment jsdom
/**
 * EBATT-774 (PRD Q6) — the quote page's "How the offers are ranked" panel, cases 7–11.
 *
 * QuoteResponseList fetches /compare itself; `fetch` is stubbed per case. A score badge or a
 * breakdown must appear only when the response carries the weights that produced the score.
 */
import React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import QuoteResponseList, { type QuoteResponse } from "@/components/quotes/QuoteResponseList";

// QuoteAcceptanceActions (rendered by each card) imports this hook.
vi.mock("@/hooks/useSaveToProject", () => ({ useSaveToProject: () => ({ save: vi.fn() }) }));

const QUOTE_ID = "quote-774";
const WEIGHTS = { price: 35, leadTime: 25, warranty: 15, compliance: 15, chemistryMatch: 10 };

function makeResponse(id: string, manufacturerName: string): QuoteResponse {
  return {
    id,
    manufacturerName,
    offeredModelName: `${manufacturerName} model`,
    offeredChemistry: "VRLA",
    offeredCapacityAh: 100,
    offeredVoltage: 48,
    unitPriceAmount: 10000,
    unitPriceCurrency: "AUD",
    totalPriceAmount: 10000,
    quantityOffered: 1,
    leadTimeDays: 30,
    shippingCostAmount: null,
    shippingCostCurrency: null,
    shippingMethod: null,
    incoterm: null,
    originCountry: null,
    warrantyYears: 5,
    warrantyTerms: null,
    paymentTerms: null,
    validUntil: null,
    conditionsText: null,
    meetsSpec: true,
    complianceNotes: null,
    batterySnapshotJson: "{}",
    status: "submitted",
    submittedAt: 1_755_000_000,
    createdAt: 1_754_000_000,
  };
}

const ALPHA = makeResponse("resp-a", "Alpha Cells");
const BETA = makeResponse("resp-b", "Beta Power");

function compareBody(withWeights = true): Record<string, unknown> {
  return {
    success: true,
    result: {
      scoredResponses: [
        {
          responseId: "resp-a",
          compositeScore: 92.5,
          rank: 1,
          isRecommended: true,
          scores: { price: 100, leadTime: 100, warranty: 50, compliance: 100, chemistryMatch: 100 },
        },
        {
          responseId: "resp-b",
          compositeScore: 15,
          rank: 2,
          isRecommended: false,
          scores: { price: 0, leadTime: 0, warranty: 100, compliance: 0, chemistryMatch: 0 },
        },
      ],
      ...(withWeights ? { weights: WEIGHTS } : {}),
    },
  };
}

function stubFetch(impl: () => Promise<unknown>): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(impl);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function answering(body: unknown): () => Promise<unknown> {
  return async () => ({ ok: true, json: async () => body });
}

function renderList(responses: QuoteResponse[]): ReturnType<typeof render> {
  return render(<QuoteResponseList responses={responses} requestedChemistry="VRLA" quoteId={QUOTE_ID} />);
}

/** Lets the fetch → json → setState chain settle after the mock has been called. */
async function settle(fetchMock: ReturnType<typeof vi.fn>): Promise<void> {
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  await act(async () => {});
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("QuoteResponseList score breakdown", () => {
  it("should print the weights line exactly once (case 7)", async () => {
    stubFetch(answering(compareBody()));
    renderList([ALPHA, BETA]);
    const weights = await screen.findByTestId("quote-score-weights");
    expect(weights.textContent).toBe(
      "Ranked by these weights: Price 35% · Lead time 25% · Warranty 15% · Compliance 15% · Chemistry 10%",
    );
    expect(screen.getAllByTestId("quote-score-weights")).toHaveLength(1);
  });

  it("should list the offers in rank order with their sub-scores and keep each badge (case 8)", async () => {
    stubFetch(answering(compareBody()));
    const { container } = renderList([BETA, ALPHA]);
    await screen.findByTestId("quote-score-breakdown");
    const rows = screen.getAllByTestId("quote-score-row");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("#1 Alpha Cells");
    expect(rows[0].textContent).toContain("93");
    expect(rows[1].textContent).toContain("#2 Beta Power");
    const subScores = screen.getAllByTestId("quote-sub-scores").map((el) => el.textContent);
    expect(subScores).toEqual([
      "Price 100 · Lead time 100 · Warranty 50 · Compliance 100 · Chemistry 100",
      "Price 0 · Lead time 0 · Warranty 100 · Compliance 0 · Chemistry 0",
    ]);
    expect(container.textContent).toContain("#1 · 93");
    expect(container.textContent).toContain("#2 · 15");
  });

  it("should show no breakdown and no badge when the response has no weights (case 9)", async () => {
    const fetchMock = stubFetch(answering(compareBody(false)));
    const { container } = renderList([ALPHA, BETA]);
    await settle(fetchMock);
    expect(screen.queryByTestId("quote-score-breakdown")).toBeNull();
    expect(container.textContent).not.toContain("#1 ·");
    // The cards still render: an empty tree (a render that threw) must not pass as "no score".
    expect(container.textContent).toContain("Alpha Cells");
    expect(container.textContent).toContain("Beta Power");
  });

  it("should show no breakdown and no badge when the fetch rejects (case 10)", async () => {
    const fetchMock = stubFetch(async () => {
      throw new Error("network down");
    });
    const { container } = renderList([ALPHA, BETA]);
    await settle(fetchMock);
    expect(screen.queryByTestId("quote-score-breakdown")).toBeNull();
    expect(container.textContent).not.toContain("#1 ·");
    expect(container.textContent).toContain("Alpha Cells");
    expect(container.textContent).toContain("Beta Power");
  });

  it("should not call /compare or show a breakdown for one response (case 11)", async () => {
    const fetchMock = stubFetch(answering(compareBody()));
    renderList([ALPHA]);
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("quote-score-breakdown")).toBeNull();
  });
});
