// @vitest-environment jsdom
/**
 * EBATT-318 Sprint 4 — review-list promotion-badge tests (spec §5 Sprint 4).
 *   1. promotedBadge(0, M)  → "0/M promoted", NEUTRAL (slate) — not emerald.
 *   2. promotedBadge(N>0, M) → "N/M promoted", EMERALD count badge.
 *   3. promotedBadge(M, M)  → "M/M promoted", EMERALD.
 *   4. R9 render matrix: AtlasReviewClient with a mocked list of two rows (one
 *      0/M, one N/M) renders both badges with the correct text/colour AND the
 *      pre-existing columns/values (Name, Country, Products, Certs, Source bal.,
 *      Stage) still render for each row — the new column is purely additive.
 *
 * Global vitest env is `node`; the first-line pragma switches this file to jsdom.
 * The R9 render mocks useAdminAuth (super_admin ready) + fetch (list payload),
 * mirroring the ProductCurationForm/DischargeRateGrid harnesses in this folder.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { promotedBadge } from "@/app/admin-atlas-7/reviewHelpers";
import type { AtlasReviewListItem } from "@/lib/atlas/review-types";

// super_admin, so AtlasReviewClient renders the list (not Access Denied).
vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => ({
    state: "ready",
    user: { id: "u1", email: "admin@ebatt.ai", role: "super_admin" },
    isAdmin: true,
  }),
}));

import AtlasReviewClient from "@/app/admin-atlas-7/AtlasReviewClient";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeItem(
  overrides: Partial<AtlasReviewListItem> = {},
): AtlasReviewListItem {
  return {
    manufacturer_id: "m1",
    name: "Acme",
    country: "DE",
    region: null,
    atlas_stage: "under_review",
    source_balance_satisfied: 1,
    product_count: 4,
    certificate_count: 6,
    promoted_product_count: 0,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function installListFetch(items: AtlasReviewListItem[]): void {
  const fetchMock = vi.fn(async () => {
    return new Response(
      JSON.stringify({
        success: true,
        result: { items, total: items.length, page: 1, pageSize: 20 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });
  global.fetch = fetchMock as typeof global.fetch;
}

describe("promotedBadge (EBATT-318 Sprint 4)", () => {
  it("0 promoted → neutral slate badge, not emerald", () => {
    const b = promotedBadge(0, 7);
    expect(b.label).toBe("0/7 promoted");
    expect(b.className).toContain("slate");
    expect(b.className).not.toContain("emerald");
  });

  it("N>0 promoted → emerald count badge", () => {
    const b = promotedBadge(3, 7);
    expect(b.label).toBe("3/7 promoted");
    expect(b.className).toContain("emerald");
  });

  it("fully promoted (M/M) → emerald count badge", () => {
    const b = promotedBadge(7, 7);
    expect(b.label).toBe("7/7 promoted");
    expect(b.className).toContain("emerald");
  });
});

describe("AtlasReviewClient promoted column (EBATT-318 Sprint 4 R9)", () => {
  it("renders 0/M neutral + N/M emerald badges without dropping existing columns", async () => {
    installListFetch([
      makeItem({
        manufacturer_id: "m-zero",
        name: "ZeroCorp",
        country: "DE",
        source_balance_satisfied: 1,
        product_count: 4,
        certificate_count: 6,
        promoted_product_count: 0,
      }),
      makeItem({
        manufacturer_id: "m-some",
        name: "SomeCorp",
        country: "US",
        source_balance_satisfied: 0,
        product_count: 9,
        certificate_count: 8,
        promoted_product_count: 3,
      }),
    ]);

    render(<AtlasReviewClient />);

    // Badges: 0/4 neutral (slate, not emerald), 3/9 emerald.
    const zeroBadge = await screen.findByText("0/4 promoted");
    const someBadge = await screen.findByText("3/9 promoted");
    expect(zeroBadge.className).toContain("slate");
    expect(zeroBadge.className).not.toContain("emerald");
    expect(someBadge.className).toContain("emerald");

    // New "Promoted" header sits alongside all pre-existing headers.
    for (const header of [
      "Name",
      "Country",
      "Products",
      "Certs",
      "Promoted",
      "Source bal.",
      "Stage",
      "Age",
    ]) {
      expect(screen.getByText(header)).toBeInTheDocument();
    }

    // Pre-existing per-row fields survive unchanged (additive column only).
    expect(screen.getByText("ZeroCorp")).toBeInTheDocument();
    expect(screen.getByText("SomeCorp")).toBeInTheDocument();
    expect(screen.getByText("DE")).toBeInTheDocument();
    expect(screen.getByText("US")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument(); // ZeroCorp product_count
    expect(screen.getByText("9")).toBeInTheDocument(); // SomeCorp product_count
    expect(screen.getByText("6")).toBeInTheDocument(); // ZeroCorp certificate_count
    expect(screen.getByText("8")).toBeInTheDocument(); // SomeCorp certificate_count
    expect(screen.getByText("ok")).toBeInTheDocument(); // ZeroCorp source bal.
    expect(screen.getByText("unsatisfied")).toBeInTheDocument(); // SomeCorp source bal.
    // Stage badge text present for both rows.
    expect(screen.getAllByText("under_review")).toHaveLength(2);
  });
});
