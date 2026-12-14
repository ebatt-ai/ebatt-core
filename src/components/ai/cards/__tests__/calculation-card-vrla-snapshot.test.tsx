import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";

import { CalculationCard } from "../calculation-cards";
import type { CalcResult } from "../calculation-cards";

/**
 * EBATT-929 Sprint 1 — pin the lead-acid card markup before the lithium branch
 * is extracted. This golden is captured while `calculation-cards.tsx` is
 * unmodified; after the extraction the VRLA render must still match it byte for
 * byte. A diff here is a defect in the extraction, not a snapshot to update.
 *
 * EBATT-993 Sprint 4 re-pinned this golden for exactly one sentence: the shared
 * `IEEE485_ACCURACY_NOTICE` NiCd clause (owner-approved 2026-12-14). No other
 * byte of the card markup moved.
 */
/** Rich enough to render every lead-acid row variant, the notice, the metric and the pill. */
const VRLA: CalcResult = {
  requiredCapacityAh: 480,
  correctedCapacityAh: 505,
  selectedBatteryCount: 6,
  cellsInSeries: 24,
  energyCapacityKwh: 11.5,
  totalDurationHours: 8,
  designMargin: 1.15,
  temperatureFactor: 1.11,
  warnings: [],
};

describe("EBATT-929 — VRLA card markup is unchanged by the lithium extraction", () => {
  it("matches the golden captured before the extraction", async () => {
    const markup = renderToStaticMarkup(<CalculationCard data={VRLA} />);
    await expect(markup).toMatchFileSnapshot("./fixtures/calculation-card-vrla.html");
  });
});
