// @vitest-environment jsdom
/**
 * EBATT-416 Sprint 2 — discharge-provenance badge render matrix.
 *
 * Proves claim↔effect parity for the SPEC §4.2 provenance flags at the point of
 * display: every non-`measured` series in `DischargeRateTable` is qualified, a
 * `measured` one is not, and the two flag strings are never interchanged.
 *
 * The BLOCKING correctness point (plan Risk R3, case 3): the badge must land in
 * the row it describes. A document-wide `getByText` would pass even if the badge
 * rendered on the wrong row, so the mixed-map case scopes its assertions to a
 * `<tr>` with `within(...)`. That row scoping IS the test.
 *
 * The verdicts themselves are EBATT-408's and are covered by its own suite plus
 * Sprint 1's `discharge-provenance.test.ts`; this file asserts rendering, not
 * classification. The fixtures below were confirmed empirically against
 * `classifyRateSeries` before these assertions were written.
 *
 * Note for future readers: the comment at `DischargeRateTable.test.tsx:4-6`
 * claiming jsdom "isn't set up in this project" is stale — `incomplete-badge.
 * test.tsx` and this file both render under it. That file is on SPEC §10's
 * must-NOT-touch list, so the correction is recorded here rather than there.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, within, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import DischargeRateTable from "@/components/batteries/DischargeRateTable";
import {
  SYNTHESISED_SERIES_BADGE,
  UNVERIFIED_SERIES_BADGE,
  NON_MEASURED_SERIES_FOOTNOTE,
} from "@/lib/batteries/badge-copy";

afterEach(() => {
  cleanup();
});

/**
 * Fixtures reused from Sprint 1's verified shapes so the two suites cannot
 * disagree. Verdicts are empirical, printed by `classifyRateSeries` in this
 * dispatch — not hand-derived:
 *
 *   CONSTANT_AH_GROUP  delivered Ah 100/100/100 -> "derived"
 *   RISING_AH_GROUP    delivered Ah 100/110/120 -> "measured"
 *   TERMINAL_DIP_GROUP delivered Ah 100/110/108 -> "unknown" (spread, not monotone)
 *
 * Never assert `relativeSpread` — SPEC §5 records real lithium spreads of
 * 6.316e-16 … 5.684e-15. Assert the rendered string.
 */
const CONSTANT_AH_GROUP = { "60": 100, "120": 50, "240": 25 };
const RISING_AH_GROUP = { "60": 100, "120": 55, "240": 30 };
const TERMINAL_DIP_GROUP = { "60": 100, "120": 55, "240": 27 };

/** Row lookup with an explicit failure rather than a silent `null` deref. */
function rowFor(label: string): HTMLElement {
  const row = screen.getByText(label).closest("tr");
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

describe("badge copy constants (byte-exact, U+2014)", () => {
  // Case 5 — matches incomplete-badge.test.tsx:72-79's em-dash discipline.
  it("uses the em-dash, not a hyphen", () => {
    expect(SYNTHESISED_SERIES_BADGE).toBe(
      "Synthesised — constant-Ah fill-in, not measured datasheet data",
    );
    expect(UNVERIFIED_SERIES_BADGE).toBe(
      "Unverified — curve shape inconsistent; treat these figures with caution",
    );
    expect(NON_MEASURED_SERIES_FOOTNOTE).toBe(
      "Flagged rows are not manufacturer-measured values and must not be used as datasheet figures.",
    );
  });
});

describe("DischargeRateTable provenance badges", () => {
  // Case 1
  it("renders the synthesised badge exactly once for a constant-Ah series", () => {
    render(<DischargeRateTable dischargeRates={{ "0": CONSTANT_AH_GROUP }} />);

    expect(screen.getAllByText(SYNTHESISED_SERIES_BADGE)).toHaveLength(1);
    expect(
      screen.queryByText(UNVERIFIED_SERIES_BADGE),
    ).not.toBeInTheDocument();
  });

  // Case 2
  it("renders no badge and no footnote for a measured series", () => {
    render(<DischargeRateTable dischargeRates={{ "1.75": RISING_AH_GROUP }} />);

    expect(
      screen.queryByText(SYNTHESISED_SERIES_BADGE),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(UNVERIFIED_SERIES_BADGE),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(NON_MEASURED_SERIES_FOOTNOTE),
    ).not.toBeInTheDocument();
  });

  // Case 3 — row scoping is the point; a document-wide search would not catch
  // the badge landing on the wrong row.
  it("puts the badge on the flagged row only, in a mixed map", () => {
    render(
      <DischargeRateTable
        dischargeRates={{
          "1.75": RISING_AH_GROUP,
          "0": CONSTANT_AH_GROUP,
        }}
      />,
    );

    expect(screen.getAllByText(SYNTHESISED_SERIES_BADGE)).toHaveLength(1);

    const lithiumRow = rowFor("LiFePO4");
    expect(
      within(lithiumRow).getByText(SYNTHESISED_SERIES_BADGE),
    ).toBeInTheDocument();

    const measuredRow = rowFor("1.75 V/cell");
    expect(
      within(measuredRow).queryByText(SYNTHESISED_SERIES_BADGE),
    ).not.toBeInTheDocument();
    expect(
      within(measuredRow).queryByText(UNVERIFIED_SERIES_BADGE),
    ).not.toBeInTheDocument();
  });

  // Case 4 — the two strings must never be interchanged.
  it("renders the unverified badge, not the synthesised one, for a terminal-dip series", () => {
    render(
      <DischargeRateTable dischargeRates={{ "1.80": TERMINAL_DIP_GROUP }} />,
    );

    expect(screen.getAllByText(UNVERIFIED_SERIES_BADGE)).toHaveLength(1);
    expect(
      screen.queryByText(SYNTHESISED_SERIES_BADGE),
    ).not.toBeInTheDocument();
  });

  // Case 6 — the `:29-35` empty-map path is unchanged and must stay unchanged.
  it("renders the empty-map message with no badge and no footnote", () => {
    render(<DischargeRateTable dischargeRates={{}} />);

    expect(
      screen.getByText("No discharge rate data available."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(SYNTHESISED_SERIES_BADGE),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(UNVERIFIED_SERIES_BADGE),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(NON_MEASURED_SERIES_FOOTNOTE),
    ).not.toBeInTheDocument();
  });
});

describe("DischargeRateTable non-measured footnote", () => {
  // Case 7 — once per TABLE, not once per flagged row.
  it("renders once when several series are flagged", () => {
    render(
      <DischargeRateTable
        dischargeRates={{
          "0": CONSTANT_AH_GROUP,
          "1.80": TERMINAL_DIP_GROUP,
          "1.75": RISING_AH_GROUP,
        }}
      />,
    );

    expect(screen.getAllByText(SYNTHESISED_SERIES_BADGE)).toHaveLength(1);
    expect(screen.getAllByText(UNVERIFIED_SERIES_BADGE)).toHaveLength(1);
    expect(screen.getAllByText(NON_MEASURED_SERIES_FOOTNOTE)).toHaveLength(1);
  });

  it("renders zero times when every series is measured", () => {
    render(
      <DischargeRateTable
        dischargeRates={{
          "1.75": RISING_AH_GROUP,
          "1.80": RISING_AH_GROUP,
        }}
      />,
    );

    expect(
      screen.queryByText(NON_MEASURED_SERIES_FOOTNOTE),
    ).not.toBeInTheDocument();
  });
});
