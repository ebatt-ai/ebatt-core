// @vitest-environment jsdom
/**
 * EBATT-773 Sprint 1: a null relevanceScore prints no percentage.
 *
 * Renders the assistant's ManufacturerMatchCard and the hybrid VendorCard directly (the
 * `routing-copy.test.tsx` pattern). Nothing emits a null score until Sprint 2, so this suite is the
 * pin that both renderers already cope with one. Fixture strings contain no "%" so the absence
 * assertions cannot be satisfied or broken by fixture text.
 *
 * LIMIT: component-level only. It does not exercise the matching API or a real browser session.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { ManufacturerMatch } from "@ebatt/types";
import {
  ManufacturerMatchCard,
  type MatchManufacturersCardOutput,
} from "@/components/ai/cards/match-card";
import { VendorCard } from "@/components/hybrid/quick-design/VendorCard";

const REASON = "Vendor type 'battery' matches RFQ scope";
const SUMMARY = "Matched on vendor type only.";

function cardData(relevanceScore: number | null): MatchManufacturersCardOutput {
  return {
    matches: [
      {
        manufacturerId: 1,
        manufacturerName: "Acme Batteries",
        relevanceScore,
        matchReasons: [REASON],
        concerns: [],
      },
    ],
    totalCandidates: 1,
    filtersSummary: SUMMARY,
  };
}

function vendor(relevanceScore: number | null): ManufacturerMatch {
  return {
    manufacturerId: 2,
    manufacturerName: "Volt Works",
    relevanceScore,
    matchReasons: [REASON],
    concerns: [],
  };
}

function noop(): void {}

afterEach(() => cleanup());

describe("EBATT-773 Sprint 1 — null relevanceScore renders no percentage", () => {
  it("should print no Relevance bar and no percentage for a match card entry whose relevanceScore is null", () => {
    const { container } = render(<ManufacturerMatchCard data={cardData(null)} />);
    const text = container.textContent ?? "";

    expect(text).not.toContain("Relevance");
    expect(text).not.toContain("%");
    expect(text).toContain("Acme Batteries");
    expect(text).toContain(REASON);
    expect(text).toContain(SUMMARY);
  });

  it("should print Relevance and 90% for a match card entry with relevanceScore 0.9", () => {
    const { container } = render(<ManufacturerMatchCard data={cardData(0.9)} />);
    const text = container.textContent ?? "";

    expect(text).toContain("Relevance");
    expect(text).toContain("90%");
  });

  it("should print no percentage and no score bar for a VendorCard whose relevanceScore is null", () => {
    const { container } = render(<VendorCard vendor={vendor(null)} onRequestQuote={noop} />);
    const text = container.textContent ?? "";

    expect(text).not.toContain("% match");
    expect(container.querySelector("[style]")).toBeNull();
    expect(text).toContain("Volt Works");
    expect(text).toContain(REASON);
    expect(screen.getByRole("button", { name: "Request Quote" })).toBeInTheDocument();
  });

  it("should print 85% match for a VendorCard with relevanceScore 0.85", () => {
    const { container } = render(<VendorCard vendor={vendor(0.85)} onRequestQuote={noop} />);

    expect(container.textContent ?? "").toContain("85% match");
  });
});
