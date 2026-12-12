// @vitest-environment jsdom
/**
 * Unit tests for QuotesCard (EBATT-213 Sprint 3).
 * Verifies empty state, link count + hrefs, 10-item cap + overflow label,
 * and badge content (chemistry, voltage, capacity, response count).
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import QuotesCard from "@/components/projects/QuotesCard";
import type { ProjectQuoteSummary } from "@/lib/quotes/queries";

function makeQuote(overrides: Partial<ProjectQuoteSummary>): ProjectQuoteSummary {
  return {
    id: "quote-a",
    title: "48V VRLA Battery System",
    chemistry: "VRLA",
    systemVoltage: 48,
    minCapacityAh: 200,
    status: "draft",
    responseCount: 0,
    createdAt: 1_700_000_000,
    ...overrides,
  };
}

describe("QuotesCard (EBATT-213 Sprint 3)", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders 'No quotes yet' empty state with link to /ai-assistant?projectId=<id>", () => {
    render(<QuotesCard projectId="proj-xyz" quotes={[]} />);
    expect(screen.getByText(/No quotes yet/i)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /AI Assistant/i });
    expect(link).toHaveAttribute("href", "/ai-assistant?projectId=proj-xyz");
  });

  it("renders one link per quote with /quotes/<id> href", () => {
    const quotes = [
      makeQuote({ id: "q-1", createdAt: 1_700_000_300 }),
      makeQuote({ id: "q-2", createdAt: 1_700_000_200 }),
      makeQuote({ id: "q-3", createdAt: 1_700_000_100 }),
    ];
    render(<QuotesCard projectId="proj-1" quotes={quotes} />);

    const region = screen.getByTestId("quotes-card");
    const links = within(region).getAllByRole("link");
    // Only quote links (no empty-state link since quotes.length > 0)
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute("href", "/quotes/q-1");
    expect(links[1]).toHaveAttribute("href", "/quotes/q-2");
    expect(links[2]).toHaveAttribute("href", "/quotes/q-3");
  });

  it("caps visible items at 10 and shows 'Showing 10 of N' overflow label", () => {
    const quotes = Array.from({ length: 15 }, (_, i) =>
      makeQuote({ id: `q-${i}`, createdAt: 1_700_000_000 + i }),
    );
    render(<QuotesCard projectId="proj-1" quotes={quotes} />);

    const region = screen.getByTestId("quotes-card");
    const links = within(region).getAllByRole("link");
    expect(links).toHaveLength(10);
    expect(within(region).getByText(/Showing 10 of 15/i)).toBeInTheDocument();
  });

  it("renders chemistry, voltage, capacity, and response count badge", () => {
    const quotes = [
      makeQuote({
        id: "q-42",
        title: "Telecom battery bank",
        chemistry: "LiFePO4",
        systemVoltage: 48,
        minCapacityAh: 300,
        responseCount: 4,
      }),
    ];
    render(<QuotesCard projectId="proj-1" quotes={quotes} />);

    const region = screen.getByTestId("quotes-card");
    expect(within(region).getByText("Telecom battery bank")).toBeInTheDocument();
    // Chemistry + voltage + capacity appear in a metadata line together
    expect(within(region).getByText(/LiFePO4/)).toBeInTheDocument();
    expect(within(region).getByText(/48V/)).toBeInTheDocument();
    expect(within(region).getByText(/300Ah/)).toBeInTheDocument();
    // Response count badge
    expect(within(region).getByText(/4 responses/i)).toBeInTheDocument();
  });
});
