// @vitest-environment jsdom
/**
 * EBATT-466 (A06) Sprint 4 — the design-aid disclosure on the RFQ path.
 * ADR-017 ruling (e), owner 2026-09-02: the IEEE 485 engine's capacity is the
 * figure a customer procures against; the DC System Configurator's
 * `optimumBatteryCapacityAh` is a design aid. Sprints 1–3 landed the constants,
 * the payload channel, the panel, the PDF and the two AI surfaces. This sprint
 * covers the surface ADR-017 (e.3) names as the ruling's concrete commercial
 * form — the quote title a supplier reads, and the quote source card.
 *
 * Cases (SPEC §5 Sprint 4, plan §4 Phase 4):
 *  18  — the DCSC quote title carries `DESIGN_AID_TAG`, BY SYMBOL.
 *  19  — the tag qualifies the title, it does not replace its content.
 *  20  — the serialized payload carries `DESIGN_AID_NOTE`, and the quote card's
 *        `dcsc_configurator` branch renders it under Battery Capacity.
 *  20b — non-suppression: the DCSC rows all still render alongside the note.
 *  21  — `buildIEEE485QuoteTitle` gains NO tag. The cross-contamination fence:
 *        that figure IS the procurement figure.
 *  22  — neither the runtime-composed title nor the note reads as an un-negated
 *        attribution frame. Additive to D-2, which scans FILES; the title is
 *        composed at runtime and no static scan can see it.
 *
 * DEVIATION, disclosed: SPEC §5 Sprint 4's "Key code" sketches a LEADING tag
 * (`DC System (design aid) — …`). This sprint ships it TRAILING, because the
 * leading form severs the `"DC System —"` substring that two shipped suites
 * assert on the GENERATED title, one of which
 * (`dcsc-request-quote-race.test.tsx:296-300`) uses it as its only evidence of
 * adoption inside the race window. Tag POSITION is not an acceptance criterion
 * anywhere in the spec; the tag's presence (case 18) is, and is asserted here.
 *
 * SCOPE LIMIT, stated: this proves the helpers return and the component renders
 * what they were handed under vitest. It proves nothing about the live Worker —
 * SPEC §8.A's runtime probe is a Sprint 6 deliverable, and §8.A already records
 * that the title as a SUPPLIER receives it cannot be asserted browser-free,
 * naming cases 18–19 as its blocking substitute.
 *
 * Case 22's "D-2 green across all eight surfaces" half is discharged by this
 * sprint's registry change (6 → 8) in
 * `src/__tests__/scripts/dcsc-standard-attribution-guard.test.ts`, not
 * re-implemented here: copying that registry would create a second source of
 * truth for exactly the thing its SCOPING point 4 requires to have one.
 *
 * Every assertion references `DESIGN_AID_NOTE` / `DESIGN_AID_TAG` BY SYMBOL. A
 * pasted copy would agree with itself while the shipped string drifted away
 * underneath it — the failure this spec exists to prevent.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  buildDcscQuoteTitle,
  buildIEEE485QuoteTitle,
  serializeDcscSourceData,
} from "@/hooks/useRequestQuote";
import {
  DESIGN_AID_NOTE,
  DESIGN_AID_TAG,
} from "@/lib/calculations/shared/reference-only-parameters";
import type { DcSystemNumericOutputs } from "@/lib/calculations/shared/dc-system-types";
import type { DcscSizingPremises } from "@/lib/quotes/sizing-premises";
import QuoteSourceCard from "@/components/quotes/QuoteSourceCard";

afterEach(() => {
  cleanup();
});

/** The nine numeric outputs, restated as a literal rather than imported from
 *  `useRequestQuote-dcsc.test.ts` — test-to-test imports are not a pattern here
 *  (the rule is stated at `dc-system-characterization.test.ts:41-45`). */
const requirement: DcSystemNumericOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 2400,
  totalEnergyDemandWh: 4800,
  designEnergyDemandWh: 5280,
  optimumBatteryCapacityAh: 200.4,
  continuousLoadCurrentA: 21.8,
  optimumChargerContinuousRatingA: 60.7,
};

/** EBATT-766: the REQUIRED DCSC sizing premises for the serializer. */
const premises: DcscSizingPremises = {
  loadProfile: [{ isContinuous: true, powerWatts: 2400, durationMinutes: 240 }],
  durationMinutes: 240,
  temperatureC: 25,
  depthOfDischargePercent: 85,
};

const dcscSourceDataJson = serializeDcscSourceData({
  nominalBatteryVoltage: 110,
  requirement,
  choice: "cheapest",
  selectedSystemId: "sys-9",
  estimatedLandedCost: 12345,
  landedCostCurrency: "USD",
  dataVintage: "2019-2020",
  reviewStatus: "unreviewed",
  premises,
});

/**
 * D-2's three patterns and its negation, RESTATED rather than imported:
 * `dcsc-standard-attribution-guard.test.ts` keeps them module-private, and the
 * `g` flag, the LAZY windows and the `m.index + 1` restart are all load-bearing
 * (that guard's SCOPING point 3). Carries this sprint's leading-`\b`
 * correction — keep this copy in step with the guard.
 */
const ATTRIBUTION_PATTERNS: readonly [RegExp, string][] = [
  [/(capacity\s+rating|\bK_?t\b|\bR_?t\b)[^.\n]{0,120}?(IEEE|485|§\s*6\.4)/gi, "capacity-rating → standard"],
  [/(IEEE|485|§\s*6\.4)[^.\n]{0,120}?(capacity\s+rating|\bK_?t\b|\bR_?t\b)/gi, "standard → capacity-rating"],
  [/(conforms?\s+to|compliant\s+with|per\s+IEEE|in\s+accordance\s+with)[^.\n]{0,60}?485/gi, "conformance frame"],
];
const NEGATION = /\b(no|not|never|neither|nor|cannot|can't|isn't|non-)\b/i;

/** Un-negated attribution windows in `text`, labelled. */
function unNegatedFrames(text: string): string[] {
  const hits: string[] = [];
  for (const [pattern, label] of ATTRIBUTION_PATTERNS) {
    const scanner = new RegExp(pattern.source, pattern.flags);
    let m: RegExpExecArray | null;
    while ((m = scanner.exec(text)) !== null) {
      if (!NEGATION.test(m[0])) hits.push(`[${label}] matched "${m[0]}"`);
      scanner.lastIndex = m.index + 1;
    }
  }
  return hits;
}

describe("EBATT-466 Sprint 4 — the DCSC quote title carries the design-aid tag", () => {
  it("case 18 — buildDcscQuoteTitle output contains DESIGN_AID_TAG, BY SYMBOL", () => {
    expect(buildDcscQuoteTitle(110, 200.4, 60.7)).toContain(DESIGN_AID_TAG);
  });

  it("case 19 — the tag qualifies the title and does not replace its content", () => {
    // Asserted component-wise, not as a whole-string equality: the exact pin
    // lives in `useRequestQuote-dcsc.test.ts` and two sources of truth for one
    // literal is how a title drifts silently. What this fences is that the tag
    // was ADDED to the label, not substituted for it.
    const title = buildDcscQuoteTitle(110, 200.4, 60.7);
    expect(title).toContain("110V");
    expect(title).toContain("200Ah");
    expect(title).toContain("61A charger");
    expect(title).toContain(DESIGN_AID_TAG);
  });
});

describe("EBATT-466 Sprint 4 — the quote payload and the quote source card", () => {
  it("case 20 — the serialized payload carries DESIGN_AID_NOTE and the card renders it", () => {
    const parsed = JSON.parse(dcscSourceDataJson) as Record<string, unknown>;
    expect(parsed.capacityBasisNote).toBe(DESIGN_AID_NOTE);

    render(
      <QuoteSourceCard
        sourceType="dcsc_configurator"
        sourceDataJson={dcscSourceDataJson}
      />,
    );
    expect(screen.getByTestId("dc-capacity-design-aid-quote")).toHaveTextContent(
      DESIGN_AID_NOTE,
    );
  });

  it("case 20b — the note qualifies the Battery Capacity row and never hides it", () => {
    // Mirrors Sprint 2 case 10 / Sprint 3 case 17: the disclosure is added
    // ALONGSIDE the numbers, so a change that replaces a row with the note fails.
    render(
      <QuoteSourceCard
        sourceType="dcsc_configurator"
        sourceDataJson={dcscSourceDataJson}
      />,
    );

    expect(screen.getByText("Battery Capacity")).toBeInTheDocument();
    expect(screen.getByText("200.4 Ah")).toBeInTheDocument();
    expect(screen.getByText("110V")).toBeInTheDocument();
    expect(screen.getByText("60.7 A")).toBeInTheDocument();
    expect(screen.getByText("21.8 A")).toBeInTheDocument();
    expect(screen.getByText("2400 W")).toBeInTheDocument();
    expect(screen.getByText("Lowest cost")).toBeInTheDocument();
    expect(screen.getByTestId("dc-capacity-design-aid-quote")).toBeInTheDocument();
  });

  it("case 20 (back-compat) — a payload stored before this spec still renders the note", () => {
    // The card renders the SYMBOL, not `data.capacityBasisNote` (SPEC §4.2), so
    // a quote serialized before Sprint 4 shows the label too. Deleting the key
    // from the fixture must not change the rendered output.
    const legacy = { ...(JSON.parse(dcscSourceDataJson) as Record<string, unknown>) };
    delete legacy.capacityBasisNote;
    render(
      <QuoteSourceCard
        sourceType="dcsc_configurator"
        sourceDataJson={JSON.stringify(legacy)}
      />,
    );
    expect(screen.getByTestId("dc-capacity-design-aid-quote")).toHaveTextContent(
      DESIGN_AID_NOTE,
    );
  });

  it("non-suppression — a non-DCSC payload gains no design-aid note", () => {
    // The disclosure is scoped to the DCSC branch. An IEEE 485 source card must
    // not sprout it: case 21's fence, on the render side.
    render(
      <QuoteSourceCard
        sourceType="ieee485_calculator"
        sourceDataJson={JSON.stringify({
          calculationType: "ieee485",
          systemVoltage: 48,
          chemistry: "VRLA",
          requiredCapacityAh: 176,
        })}
      />,
    );
    expect(screen.queryByTestId("dc-capacity-design-aid-quote")).toBeNull();
    expect(screen.getByText("Required Capacity")).toBeInTheDocument();
  });
});

describe("EBATT-466 Sprint 4 — the IEEE 485 title is untouched", () => {
  it("case 21 — buildIEEE485QuoteTitle gains no design-aid tag", () => {
    // The cross-contamination fence. The IEEE 485 capacity IS the procurement
    // figure (ADR-017 (e)); tagging it would invert the ruling.
    const title = buildIEEE485QuoteTitle("48", "vrla", 176.2);
    expect(title).not.toContain(DESIGN_AID_TAG);
    expect(title).not.toContain(DESIGN_AID_NOTE);
    expect(title).toBe("IEEE 485 Battery Sizing — 48V VRLA 176Ah");
  });
});

describe("EBATT-466 Sprint 4 — the RFQ strings read as disclosure, not attribution", () => {
  it("case 22 — neither the composed title nor the note carries an un-negated frame", () => {
    // D-2 scans FILES. The title is composed at runtime from three numbers and a
    // constant, so no static scan can see the string a supplier actually reads.
    const title = buildDcscQuoteTitle(110, 200.4, 60.7);
    expect(title.length).toBeGreaterThan(20); // non-vacuity
    expect(unNegatedFrames(title)).toEqual([]);

    // The note names the standard POSITIVELY — it must, that is the ruling — so
    // pin that it still reads as a disclaimer about which figure to procure
    // against and not as an attribution of the DCSC capacity rating factor.
    expect(DESIGN_AID_NOTE.length).toBeGreaterThan(50); // non-vacuity
    expect(unNegatedFrames(DESIGN_AID_NOTE)).toEqual([]);

    // …and the stored payload, which carries both.
    expect(unNegatedFrames(dcscSourceDataJson)).toEqual([]);
  });
});
