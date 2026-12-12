// @vitest-environment jsdom
/**
 * EBATT-462 Sprint 4 — the sub-floor temperature disclosure on the DCSC
 * requirement panel (spec §5 Sprint 4, cases 10–12 plus one addition).
 *
 * Sprint 2 clamped the correction factor at −5 °C and 0 °C to IEEE 485-2020
 * Table 1's floor value; Sprint 3 gave the engine a `warnings` channel carrying
 * the notice that explains the clamp. This suite proves the panel RENDERS that
 * notice when it is handed one, and renders nothing when it is not.
 *
 *   10.  Rendered when present — the notice node exists and names the 4.4 °C
 *        limit, IEEE 485-2020 Table 1, and the deferral to the manufacturer.
 *   11.  Absent when the array is empty.
 *   11a. Absent when the property is missing entirely (ADDITION, not in the
 *        spec) — the case DcSystemDisplayOutputs' optionality actually permits,
 *        and the one a dropped-field refactor would produce. This is the
 *        assertion that exercises the `?? []` path; case 11 alone does not.
 *   12.  Not a replacement for the number — the factor row still renders its
 *        value and the <dl> still holds exactly nine rows.
 *
 * Scope, stated rather than implied: this suite proves the panel renders a
 * warning it was HANDED. It proves nothing about whether `warnings` survives
 * the real bundle, route or client fetch — that is spec §8.A probe A, a
 * Sprint 5 deliverable. vitest mocks the Workers runtime.
 *
 * No mock scaffolding: DcRecommendationCards imports only React, Pill, Button
 * and type-only modules — no next/dynamic wrapper and no `server-only` in its
 * import graph — so the panel renders directly.
 *
 * The requirement fixtures below are plain literals built in this file. The six
 * fixtures named in spec §10 are deliberately NOT imported or edited: needing to
 * touch one would mean the type placement was wrong (§5.0-F).
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { DcRequirementPanel } from "@/components/tools/DcRecommendationCards";
import type { DcSystemDisplayOutputs } from "@/lib/calculations/shared/dc-system-types";

/** The nine numeric outputs at −5 °C: the temperature factor is the clamped
 *  1.3 (Table 1's floor value), which is what makes the notice necessary. */
const SUB_FLOOR_NUMERICS: DcSystemDisplayOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.3,
  totalLoadWatts: 2400,
  totalEnergyDemandWh: 19200,
  designEnergyDemandWh: 21120,
  optimumBatteryCapacityAh: 480,
  continuousLoadCurrentA: 50,
  optimumChargerContinuousRatingA: 75,
};

/** The real notice, as `temperatureCorrectionNoticeFor(-5)` emits it. Copied
 *  rather than imported: that function lives behind `server-only`, and its exact
 *  wording is pinned by dc-system-temperature-table.test.ts, not here. The
 *  assertions below therefore check SUBSTRINGS of the engineering content, so a
 *  benign rewording upstream does not falsely fail this rendering suite. */
const SUB_FLOOR_NOTICE =
  "Battery temperature -5 °C is below 4.4 °C, the lowest temperature in " +
  "IEEE 485-2020 Table 1. The correction factor is clamped to the table's floor " +
  "value and is NOT an IEEE 485 conformant value; below this limit the standard " +
  "defers to the battery manufacturer. Consult the manufacturer for this design.";

const WARNINGS_TESTID = "dc-requirement-warnings";

afterEach(() => {
  cleanup();
});

describe("EBATT-462 Sprint 4 — DcRequirementPanel temperature disclosure", () => {
  it("case 10: renders the disclosure when the engine emitted one", () => {
    render(
      <DcRequirementPanel
        requirement={{ ...SUB_FLOOR_NUMERICS, warnings: [SUB_FLOOR_NOTICE] }}
      />,
    );

    const note = screen.getByTestId(WARNINGS_TESTID);
    expect(note).toBeInTheDocument();
    // The three engineering facts the disclosure exists to convey.
    expect(note).toHaveTextContent("4.4");
    expect(note).toHaveTextContent("IEEE 485-2020 Table 1");
    expect(note).toHaveTextContent("defers to the battery manufacturer");
  });

  it("case 11: renders nothing when warnings is an empty array", () => {
    render(<DcRequirementPanel requirement={{ ...SUB_FLOOR_NUMERICS, warnings: [] }} />);

    expect(screen.queryByTestId(WARNINGS_TESTID)).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("case 11a: renders nothing and does not throw when warnings is absent", () => {
    // No `warnings` key at all — what the optional display type permits.
    expect(() =>
      render(<DcRequirementPanel requirement={{ ...SUB_FLOOR_NUMERICS }} />),
    ).not.toThrow();

    expect(screen.queryByTestId(WARNINGS_TESTID)).toBeNull();
    // The nine numeric rows are unaffected by the absent channel.
    expect(screen.getByText("Temperature correction factor")).toBeInTheDocument();
  });

  it("case 12: the disclosure qualifies the factor row, it does not replace it", () => {
    const { container } = render(
      <DcRequirementPanel
        requirement={{ ...SUB_FLOOR_NUMERICS, warnings: [SUB_FLOOR_NOTICE] }}
      />,
    );

    // The row is still present alongside the notice...
    expect(screen.getByTestId(WARNINGS_TESTID)).toBeInTheDocument();
    expect(screen.getByText("Temperature correction factor")).toBeInTheDocument();
    // ...and still shows its value. formatOutput applies toPrecision(4) to
    // unitless rows, so 1.3 renders "1.300" — the DOM, not the spec's prose.
    expect(screen.getByText("1.300")).toBeInTheDocument();

    // Row count is unchanged: Row emits one <dt> per entry, and the notice's
    // <p> elements sit outside the <dl> so they cannot inflate this.
    expect(container.querySelectorAll("dl dt")).toHaveLength(9);
  });
});
