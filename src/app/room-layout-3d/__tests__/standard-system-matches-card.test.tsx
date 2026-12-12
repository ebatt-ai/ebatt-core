// @vitest-environment jsdom
/**
 * EBATT-686 Sprint 4 — StandardSystemMatchesCard (spec §5 Sprint 4 cases 3–9, amendment A3).
 * The client module is mocked; the card must render the server response verbatim.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import StandardSystemMatchesCard, {
  MATCHES_CHARGER_UNCHECKED,
  MATCHES_FITS_ROOM,
  MATCHES_LIST_HEADING,
  MATCHES_LOWER_PRICE,
  MATCHES_MIXED_CAVEAT,
  MATCHES_NO_MARKET,
  MATCHES_NO_REQUIREMENT,
  MATCHES_NONE,
  MATCHES_NONE_ON_BASIS,
  MATCHES_NOT_FIT_ROOM,
  MATCHES_PRICE_ON_REQUEST,
  MATCHES_TABLE_CAVEAT,
  MATCHES_TITLE,
  NEED_BASIS_NOT_STATED,
  NO_COMMON_BASIS_HEADING,
  listCountText,
  noMatchText,
  priceComparisonText,
  rowBasisText,
} from "../StandardSystemMatchesCard";
import type { MatchesFetchOutcome } from "@/lib/dc-systems/matches-client";
import type { StandardSystemMatch, StandardSystemMatchesResult } from "@/lib/dc-systems/match-types";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/dc-systems/matches-client", () => ({ fetchStandardSystemMatches: fetchMock }));

function match(overrides: Partial<StandardSystemMatch> = {}): StandardSystemMatch {
  return {
    standardSystemId: 686001, version: 1, publisherOrgId: "org_kereru", publisherName: "Kereru Power",
    brandName: "PB", vendorDescription: "Kereru Power 96V 600Ah", batteryVoltage: 96,
    batteryCapacityAmpHours: 600, chargerAmps: 50, reviewStatus: "verified", dataVintage: "2025",
    price: { amount: 9000, currency: "USD" }, enclosureFit: null, differences: [],
    basisMatch: "same_basis", ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 },
    ...overrides,
  };
}

function result(overrides: Partial<StandardSystemMatchesResult> = {}): StandardSystemMatchesResult {
  return {
    projectId: "p1", reason: "matched",
    requirement: {
      source: "dcsc", nominalBatteryVoltage: 96, optimumBatteryCapacityAh: 600,
      optimumChargerContinuousRatingA: 50, upperTolerance: 1.25,
      ratingBasis: null, capacityComputedAtEndVoltage: null, anyPeriodAtEndVoltage: null,
    },
    market: "NZ", totalMatches: 1, matches: [match()],
    totalNoCommonBasis: 0, noCommonBasis: [],
    ...overrides,
  };
}

async function renderWith(r: StandardSystemMatchesResult): Promise<void> {
  fetchMock.mockResolvedValue({ ok: true, result: r });
  render(<StandardSystemMatchesCard projectId="p1" revision="r1" />);
  await screen.findByText(MATCHES_TITLE);
  await act(async () => {});
}

beforeEach(() => {
  fetchMock.mockResolvedValue({ ok: true, result: result() });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("EBATT-686 StandardSystemMatchesCard", () => {
  it("should pin the A3 and §4.7 copy byte-exact", () => {
    expect(MATCHES_TITLE).toBe("Standard systems for this design");
    expect(MATCHES_NO_REQUIREMENT).toBe(
      "No sizing on this project yet. Run the IEEE 485 calculator or the DC System Configurator to see standard systems for this design.",
    );
    expect(MATCHES_LIST_HEADING).toBe("Matches on the same rating basis");
    expect(NO_COMMON_BASIS_HEADING).toBe(
      "Same voltage and nominal Ah: rating basis not stated or not the same, not claimed as a match",
    );
    expect(MATCHES_NONE_ON_BASIS).toBe(
      "No standard system is claimed as a match: none within the tolerance states the same rating basis as this design.",
    );
    expect(NEED_BASIS_NOT_STATED).toBe(
      "Required capacity basis: not stated, so no standard system can be claimed as a match",
    );
    expect(MATCHES_TABLE_CAVEAT).toBe(
      "The capacity table used does not vary with end voltage, so the required capacity was not computed at the design end voltage; the match is on the stated basis.",
    );
    expect(MATCHES_MIXED_CAVEAT).toBe(
      "The required capacity was not computed wholly at the design end voltage: at least one period took its factor from a table that does not vary with end voltage; the match is on the stated basis.",
    );
    expect(MATCHES_CHARGER_UNCHECKED).toBe("Charger rating not checked: this project has no DC System Configurator result.");
    expect(MATCHES_NONE).toBe("No published standard system matches this design within 25 % above the requirement.");
    expect(MATCHES_NO_MARKET).toBe("This project has no country, so matches are not limited to a market.");
    expect(MATCHES_LOWER_PRICE).toBe("Lower catalogue price than the current design (indicative, before delivery)");
    expect(MATCHES_PRICE_ON_REQUEST).toBe("Price on request");
    expect(MATCHES_FITS_ROOM).toBe("Each enclosure fits the room footprint");
    expect(MATCHES_NOT_FIT_ROOM).toBe("An enclosure does not fit the room footprint");
  });

  it("3: should show only the no-requirement copy when the project has no sizing", async () => {
    await renderWith(result({ reason: "no_requirement", requirement: null, market: null, totalMatches: 0, matches: [] }));
    expect(screen.getByText(MATCHES_NO_REQUIREMENT)).toBeInTheDocument();
    expect(document.querySelectorAll('[data-testid^="standard-system-match-"]')).toHaveLength(0);
    expect(screen.queryByText(MATCHES_NO_MARKET)).toBeNull();
  });

  it("4a: should say the charger was not checked and omit the A segment for an IEEE 485 requirement", async () => {
    await renderWith(result({
      requirement: { source: "ieee485", nominalBatteryVoltage: 96, optimumBatteryCapacityAh: 600, optimumChargerContinuousRatingA: null, upperTolerance: 1.25, ratingBasis: null, capacityComputedAtEndVoltage: null, anyPeriodAtEndVoltage: null },
    }));
    expect(screen.getByText(MATCHES_CHARGER_UNCHECKED)).toBeInTheDocument();
    expect(screen.getByText("96 V · 600 to 750 Ah")).toBeInTheDocument();
  });

  it("4b: should show the full requirement and no charger warning for a DCSC requirement", async () => {
    await renderWith(result());
    expect(screen.queryByText(MATCHES_CHARGER_UNCHECKED)).toBeNull();
    expect(screen.getByText("96 V · 600 to 750 Ah · 50 to 62.5 A")).toBeInTheDocument();
  });

  it("5: should say no system matches within the server's tolerance", async () => {
    expect(noMatchText(1.25)).toBe(MATCHES_NONE);
    expect(noMatchText(1.5)).toContain("50 %");
    await renderWith(result({ totalMatches: 0, matches: [] }));
    expect(screen.getByText(MATCHES_NONE)).toBeInTheDocument();
  });

  it("5b: should render the tuned-tolerance copy from requirement.upperTolerance", async () => {
    const base = result().requirement!;
    await renderWith(result({ requirement: { ...base, upperTolerance: 1.5 }, totalMatches: 0, matches: [] }));
    expect(screen.getByText(noMatchText(1.5))).toBeInTheDocument();
  });

  it("6: should show the compared amounts, and the lower-price claim only when lower is true (A3)", async () => {
    const lower = { currency: "USD", projectPrice: 10000, matchPrice: 9000, lower: true };
    expect(priceComparisonText(lower)).toBe("9,000 vs 10,000 USD");
    await renderWith(result({
      totalMatches: 3,
      matches: [
        match({ standardSystemId: 1, priceComparison: lower }),
        match({ standardSystemId: 2, priceComparison: { ...lower, lower: false } }),
        match({ standardSystemId: 3 }),
      ],
    }));
    const row1 = screen.getByTestId("standard-system-match-1");
    const row2 = screen.getByTestId("standard-system-match-2");
    const row3 = screen.getByTestId("standard-system-match-3");
    expect(row1).toHaveTextContent("9,000 vs 10,000 USD");
    expect(row1).toHaveTextContent(MATCHES_LOWER_PRICE);
    expect(row2).toHaveTextContent("9,000 vs 10,000 USD");
    expect(row2).not.toHaveTextContent(MATCHES_LOWER_PRICE);
    expect(row3).not.toHaveTextContent(" vs ");
    expect(row3).not.toHaveTextContent(MATCHES_LOWER_PRICE);
  });

  it("7: should show Price on request with no pill for a null price, and review status and vintage on every row", async () => {
    await renderWith(result({
      totalMatches: 2,
      matches: [
        match({ standardSystemId: 1, price: null, reviewStatus: "unreviewed", dataVintage: "2019-2020" }),
        match({ standardSystemId: 2 }),
      ],
    }));
    const row1 = screen.getByTestId("standard-system-match-1");
    const row2 = screen.getByTestId("standard-system-match-2");
    expect(row1).toHaveTextContent(MATCHES_PRICE_ON_REQUEST);
    expect(row1).not.toHaveTextContent("INDICATIVE ·");
    expect(row1).toHaveTextContent("unreviewed");
    expect(row1).toHaveTextContent("2019-2020");
    expect(row2).toHaveTextContent("Indicative 9,000 USD");
    expect(row2).toHaveTextContent("INDICATIVE · 2025");
    expect(row2).toHaveTextContent("verified");
  });

  it("8a: should list differences in server order with project → match text", async () => {
    await renderWith(result({
      matches: [match({
        differences: [
          { field: "chargerAmps", project: 50, match: 55 },
          { field: "publisher", project: null, match: "Kereru Power" },
        ],
      })],
    }));
    const diffs = document.querySelectorAll('[data-testid^="standard-system-match-diff-"]');
    expect(Array.from(diffs).map((d) => d.getAttribute("data-testid"))).toEqual([
      "standard-system-match-diff-chargerAmps",
      "standard-system-match-diff-publisher",
    ]);
    expect(diffs[0]).toHaveTextContent("Charger rating: 50 → 55");
    expect(diffs[1]).toHaveTextContent("Publisher: — → Kereru Power");
  });

  it("8b: should render the enclosure fit only when the server decided it, and the market line", async () => {
    await renderWith(result({
      market: null,
      totalMatches: 3,
      matches: [
        match({ standardSystemId: 1, enclosureFit: true }),
        match({ standardSystemId: 2, enclosureFit: false }),
        match({ standardSystemId: 3, enclosureFit: null }),
      ],
    }));
    expect(screen.getByTestId("standard-system-match-1")).toHaveTextContent(MATCHES_FITS_ROOM);
    expect(screen.getByTestId("standard-system-match-2")).toHaveTextContent(MATCHES_NOT_FIT_ROOM);
    const row3 = screen.getByTestId("standard-system-match-3");
    expect(row3).not.toHaveTextContent(MATCHES_FITS_ROOM);
    expect(row3).not.toHaveTextContent(MATCHES_NOT_FIT_ROOM);
    expect(screen.getByText(MATCHES_NO_MARKET)).toBeInTheDocument();
  });

  it("8c: should name the market when the project has a country", async () => {
    await renderWith(result());
    expect(screen.getByText("Market: NZ")).toBeInTheDocument();
  });

  it("9a: should abort the stale request and render only the new revision's result", async () => {
    let resolveFirst: (o: MatchesFetchOutcome) => void = () => {};
    fetchMock
      .mockImplementationOnce(() => new Promise<MatchesFetchOutcome>((r) => { resolveFirst = r; }))
      .mockResolvedValueOnce({ ok: true, result: result({ market: "AU" }) });
    const { rerender } = render(<StandardSystemMatchesCard projectId="p1" revision="r1" />);
    rerender(<StandardSystemMatchesCard projectId="p1" revision="r2" />);
    await screen.findByText("Market: AU");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
    expect((fetchMock.mock.calls[1][1] as AbortSignal).aborted).toBe(false);
    await act(async () => resolveFirst({ ok: true, result: result({ market: "NZ" }) }));
    expect(screen.queryByText("Market: NZ")).toBeNull();
    expect(screen.getByText("Market: AU")).toBeInTheDocument();
  });

  it("9b: should not refetch when neither projectId nor revision changes", async () => {
    const { rerender } = render(<StandardSystemMatchesCard projectId="p1" revision="r1" />);
    await screen.findByText("Market: NZ");
    rerender(<StandardSystemMatchesCard projectId="p1" revision="r1" />);
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("9c: should render a failed request as an alert with its message and nothing while loading", async () => {
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    const { unmount } = render(<StandardSystemMatchesCard projectId="p1" revision="r1" />);
    expect(screen.getByTestId("standard-system-matches")).toHaveTextContent(MATCHES_TITLE);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Market: NZ")).toBeNull();
    unmount();
    fetchMock.mockResolvedValueOnce({ ok: false, message: "Project not found" });
    render(<StandardSystemMatchesCard projectId="p2" revision="r1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Project not found");
  });
  const BASIS = { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 } as const;
  const ieeeRequirement = () => ({
    source: "ieee485" as const,
    nominalBatteryVoltage: 96,
    optimumBatteryCapacityAh: 600,
    optimumChargerContinuousRatingA: null,
    upperTolerance: 1.25,
    ratingBasis: { ...BASIS },
    capacityComputedAtEndVoltage: null as boolean | null,
    anyPeriodAtEndVoltage: null as boolean | null,
  });

  it("9: should render the same-basis list and the not-claimed list with each row's basis", async () => {
    await renderWith(result({
      requirement: ieeeRequirement(),
      totalMatches: 1,
      matches: [match({ standardSystemId: 1, basisMatch: "same_basis", ratingBasis: { ...BASIS } })],
      totalNoCommonBasis: 2,
      noCommonBasis: [
        match({ standardSystemId: 2, basisMatch: "not_stated", ratingBasis: null }),
        match({
          standardSystemId: 3,
          basisMatch: "different_basis",
          ratingBasis: { rateHours: 10, endCellVoltage: 1.8, refTempC: 20 },
        }),
      ],
    }));
    const section = screen.getByTestId("standard-system-matches");
    expect(section.textContent).toContain(MATCHES_LIST_HEADING);
    expect(section.textContent).toContain("Required capacity basis: 8 h to 1.80 V per cell at 25 °C");
    expect(screen.getByTestId("standard-system-match-1")).toHaveTextContent("(same as the requirement)");
    expect(section.textContent).toContain(NO_COMMON_BASIS_HEADING);
    expect(screen.getByTestId("standard-system-candidate-2")).toHaveTextContent("Rating basis not stated");
    expect(screen.getByTestId("standard-system-candidate-3")).toHaveTextContent(
      "This system: 10 h to 1.80 V per cell at 20 °C · Requirement: 8 h to 1.80 V per cell at 25 °C",
    );
    expect(screen.getByTestId("standard-system-candidate-2").textContent).not.toMatch(/match/i);
    expect(screen.getByTestId("standard-system-candidate-3").textContent).not.toMatch(/match/i);
    expect(rowBasisText(
      match({ basisMatch: "not_stated", ratingBasis: { ...BASIS } }),
      null,
    )).toBe("Rating basis: 8 h to 1.80 V per cell at 25 °C · requirement basis not stated");
  });

  it("10a: should show the table caveat once when the capacity was not computed at the end voltage", async () => {
    await renderWith(result({
      requirement: { ...ieeeRequirement(), capacityComputedAtEndVoltage: false, anyPeriodAtEndVoltage: false },
    }));
    const caveats = screen.queryAllByTestId("standard-system-matches-caveat");
    expect(caveats).toHaveLength(1);
    expect(caveats[0]).toHaveTextContent(MATCHES_TABLE_CAVEAT);
  });

  it("10b: should show the mixed caveat when a governing period took the end voltage", async () => {
    await renderWith(result({
      requirement: { ...ieeeRequirement(), capacityComputedAtEndVoltage: false, anyPeriodAtEndVoltage: true },
    }));
    const caveats = screen.queryAllByTestId("standard-system-matches-caveat");
    expect(caveats).toHaveLength(1);
    expect(caveats[0]).toHaveTextContent(MATCHES_MIXED_CAVEAT);
  });

  it("10c: should show no caveat when the capacity was computed at the end voltage", async () => {
    await renderWith(result({
      requirement: { ...ieeeRequirement(), capacityComputedAtEndVoltage: true, anyPeriodAtEndVoltage: true },
    }));
    expect(screen.queryAllByTestId("standard-system-matches-caveat")).toHaveLength(0);
  });

  it("10d: should show no caveat when the matches list is empty", async () => {
    await renderWith(result({
      requirement: { ...ieeeRequirement(), capacityComputedAtEndVoltage: false, anyPeriodAtEndVoltage: false },
      totalMatches: 0,
      matches: [],
      totalNoCommonBasis: 1,
      noCommonBasis: [match({ standardSystemId: 2, basisMatch: "not_stated", ratingBasis: null })],
    }));
    expect(screen.queryAllByTestId("standard-system-matches-caveat")).toHaveLength(0);
    expect(screen.getByText(MATCHES_NONE_ON_BASIS)).toBeInTheDocument();
    expect(screen.queryByText(MATCHES_NONE)).toBeNull();
  });

  it("11: should claim no match only when the lists are empty, not when rows lack a common basis", async () => {
    await renderWith(result({
      totalMatches: 0,
      matches: [],
      totalNoCommonBasis: 2,
      noCommonBasis: [
        match({ standardSystemId: 2, basisMatch: "not_stated", ratingBasis: null }),
        match({
          standardSystemId: 3,
          basisMatch: "different_basis",
          ratingBasis: { rateHours: 10, endCellVoltage: 1.8, refTempC: 20 },
        }),
      ],
    }));
    expect(screen.getByText(NEED_BASIS_NOT_STATED)).toBeInTheDocument();
    expect(screen.getByText(MATCHES_NONE_ON_BASIS)).toBeInTheDocument();
    expect(screen.queryByText(MATCHES_NONE)).toBeNull();
    cleanup();
    await renderWith(result({ totalMatches: 0, matches: [], totalNoCommonBasis: 0, noCommonBasis: [] }));
    expect(screen.getByText(MATCHES_NONE)).toBeInTheDocument();
    expect(screen.getByText(MATCHES_NONE)).toHaveTextContent(noMatchText(1.25));
  });

  it("12: should render the shown-of-total count in each heading", async () => {
    expect(listCountText(5, 7)).toBe("5 of 7 shown");
    expect(listCountText(3, 3)).toBe("3");
    await renderWith(result({
      totalMatches: 7,
      matches: [
        match({ standardSystemId: 1 }),
        match({ standardSystemId: 2 }),
        match({ standardSystemId: 3 }),
        match({ standardSystemId: 4 }),
        match({ standardSystemId: 5 }),
      ],
    }));
    expect(screen.getByTestId("standard-system-matches").textContent).toContain(
      `${MATCHES_LIST_HEADING} (5 of 7 shown)`,
    );
  });

  it("A1: should not say Matching anywhere when only candidates are listed", async () => {
    await renderWith(result({
      totalMatches: 0,
      matches: [],
      totalNoCommonBasis: 2,
      noCommonBasis: [
        match({ standardSystemId: 2, basisMatch: "not_stated", ratingBasis: null }),
        match({ standardSystemId: 3, basisMatch: "not_stated", ratingBasis: null }),
      ],
    }));
    expect(screen.getByTestId("standard-system-matches").textContent).not.toContain("Matching");
  });
});

