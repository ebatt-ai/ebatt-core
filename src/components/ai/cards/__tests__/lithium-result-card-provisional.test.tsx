// @vitest-environment jsdom
/**
 * EBATT-929 Sprint 2 — the LFP-1 AI result card renders each engine provisional
 * stamp as its own sentence under a fixed `Provisional` label, and only when the
 * engine returned a non-null stamp. The splitter, the copy parity with the
 * calculator's approved `GOVERNING` sentences, the LFP-1 notice placement and the
 * no-`undefined` sweep are pinned here. Every rendered value comes from the prop
 * object; the card never recomputes anything.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  GOVERNING_CHECK_LABEL,
  LithiumResultCard,
  provisionalSentences,
} from "../lithium-result-card";
import type { LithiumResultCardData } from "../lithium-result-card";
import type { CalcResultFields } from "../calc-result-fields";
import { LFP1_ACCURACY_NOTICE, lfpAccuracyNotice } from "@/lib/calculations/shared/constants-public";
import { LFP_METHOD_VERSION } from "@/lib/calculations/shared/lithium-sizing-types";

afterEach(cleanup);

const JOINED = "no cold derate applied; current rating not derated for temperature";
const COLD_SENTENCE = "No cold derate applied.";
const CURRENT_SENTENCE = "Current rating not derated for temperature.";
const base: LithiumResultCardData = {
  requiredCapacityAh: 483,
  lithiumSizing: { methodVersion: LFP_METHOD_VERSION },
};

describe("EBATT-929 — provisionalSentences", () => {
  it("splits the engine's joined stamp into two normalised sentences", () => {
    expect(provisionalSentences(JOINED)).toEqual([COLD_SENTENCE, CURRENT_SENTENCE]);
  });

  it("returns one sentence for a single stamp", () => {
    expect(provisionalSentences("no cold derate applied")).toEqual([COLD_SENTENCE]);
  });

  it("returns [] for null, undefined, empty and separator-only input", () => {
    expect(provisionalSentences(null)).toEqual([]);
    expect(provisionalSentences(undefined)).toEqual([]);
    expect(provisionalSentences("")).toEqual([]);
    expect(provisionalSentences("; ")).toEqual([]);
  });

  it("adds no second period to a stamp that already ends in one", () => {
    expect(provisionalSentences("no cold derate applied.")).toEqual([COLD_SENTENCE]);
  });
});

describe("EBATT-929 — LithiumResultCard provisional block", () => {
  it("renders one sentence per stamp inside the provisional test id", () => {
    render(<LithiumResultCard data={{ ...base, provisional: JOINED }} />);

    const block = screen.getByTestId("lfp1-provisional");
    expect(block.textContent).toContain("Provisional");
    expect(block.textContent).toContain(COLD_SENTENCE);
    expect(block.textContent).toContain(CURRENT_SENTENCE);
  });

  it("renders no provisional block when the engine returned null", () => {
    const { container } = render(<LithiumResultCard data={{ ...base, provisional: null }} />);

    expect(screen.queryByTestId("lfp1-provisional")).toBeNull();
    expect(container.textContent).not.toContain(COLD_SENTENCE);
    expect(container.textContent).not.toContain(CURRENT_SENTENCE);
  });
});

describe("EBATT-929 — approved copy parity and notice pin", () => {
  it("keeps the governing sentences identical to the calculator's approved copy", () => {
    const summary = readFileSync(
      join(process.cwd(), "src/components/tools/LithiumSizingSummary.tsx"),
      "utf8",
    );

    expect(summary).toContain("the ampere-hour limit");
    expect(summary).toContain("the current limit");
    expect(summary).toContain("the low-charge limit");

    expect(GOVERNING_CHECK_LABEL).toEqual({
      "ampere-hours": "the ampere-hour limit",
      current: "the current limit",
      "low-charge": "the low-charge limit",
    });
  });

  it("renders the LFP-1 notice from the shared constant, above the figure", () => {
    const { container } = render(<LithiumResultCard data={base} />);

    const notice = screen.getByTestId("lfp1-accuracy-notice-calc-card");
    expect(notice.textContent).toContain(lfpAccuracyNotice(LFP_METHOD_VERSION).heading);
    expect(notice.textContent).toContain(LFP1_ACCURACY_NOTICE.body);
    expect(LFP1_ACCURACY_NOTICE.body.endsWith(
      "Have results independently verified before relying on them for procurement.",
    )).toBe(true);

    const noticeIndex = container.innerHTML.indexOf(lfpAccuracyNotice(LFP_METHOD_VERSION).heading);
    const figureIndex = container.innerHTML.indexOf("Required capacity");
    expect(noticeIndex).toBeGreaterThan(-1);
    expect(figureIndex).toBeGreaterThan(-1);
    expect(noticeIndex).toBeLessThan(figureIndex);
  });
});

describe("EBATT-929 — no undefined or null text", () => {
  it.each([
    [
      "full",
      {
        requiredCapacityAh: 483,
        correctedCapacityAh: 505,
        selectedBatteryCount: 6,
        cellsInSeries: 15,
        energyCapacityKwh: 11.5,
        totalDurationHours: 8,
        designMargin: 1.15,
        temperatureFactor: 1.11,
        governingCheck: "ampere-hours",
        racks: { required: 5, installed: 6, cRateOnRequiredRacks: 0.08 },
        provisional: JOINED,
      } satisfies CalcResultFields,
    ],
    ["bare", { requiredCapacityAh: 483 } satisfies CalcResultFields],
    [
      "provisional-only",
      { requiredCapacityAh: 483, provisional: JOINED } satisfies CalcResultFields,
    ],
  ] as const)("renders no undefined or null text for the %s fixture", (_name, data) => {
    const { container } = render(<LithiumResultCard data={data} />);

    expect(container.textContent).not.toContain("undefined");
    expect(container.textContent).not.toContain("null");
  });
});
