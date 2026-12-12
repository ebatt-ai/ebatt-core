// @vitest-environment jsdom
/**
 * EBATT-466 (A06) Sprint 3 — the design-aid disclosure on the AI surfaces.
 * ADR-017 ruling (e), owner 2026-09-02: the IEEE 485 engine's capacity is the
 * figure a customer procures against; the DC System Configurator's
 * `optimumBatteryCapacityAh` is a design aid. Sprint 1 landed the constant and
 * the payload channel, Sprint 2 the panel and the PDF. This sprint covers the
 * two AI surfaces — the `configureDcSystem` tool `description` the model reads,
 * and the chat card a user sees.
 *
 * Cases (SPEC §8, plan §4 Phase 3):
 *  13 — the payload still carries `capacityBasisNote` through the tool's
 *       whole-object spread (§4.4: no plumbing of its own).
 *  14 — the tool `description` states both halves of the ruling, BY SYMBOL.
 *  15 — the COMPOSED description carries no un-negated attribution frame.
 *  16 — the chat card renders the note at `dc-capacity-design-aid-ai`.
 *  17 — the note qualifies the "Requires N Ah" readout and never hides it.
 *
 * SCOPE LIMIT, stated: this proves the module returns and the component renders
 * what they were handed under vitest. It proves nothing about the live Worker —
 * §8.A's runtime probe is a Sprint 6 deliverable.
 *
 * One file, one jsdom environment (plan §3 correction 3): cases 13–15 exercise a
 * server-side module and 16–17 render a component, exactly as Sprint 2 put a PDF
 * render and a DOM render in one jsdom file. `.tsx`, not the `.ts` SPEC §8/§10
 * names, because 16–17 render JSX (plan §3 correction 2).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// `dc-system/engine.ts:9` and `dc-system/tables.ts:8` both carry
// `import 'server-only'`, which throws outside a react-server condition.
// MUST precede the imports (dc-system-characterization.test.ts:23-25).
vi.mock("server-only", () => ({}));
// Makes `.execute` directly callable (recommend-batteries-execute.test.ts:39-42).
vi.mock("ai", () => ({ tool: (t: unknown) => t }));
// No D1 in a unit test: the prefilter resolves to zero candidates, which is all
// case 13 needs — `requirement` is computed before the query runs.
vi.mock("@/lib/dc-systems/queries", () => ({
  prefilterCandidateDcSystems: async () => [],
}));

import { createDcSystemTools } from "@/lib/ai/tools/dc-system-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
import type { DcSystemCalculationInput } from "@/lib/calculations/shared/dc-system-types";
import { DcSystemConfigurationCard } from "@/components/ai/cards/dc-system-cards";
import type { DcSystemConfigurationOutput } from "@/components/ai/cards/dc-system-cards";

afterEach(() => {
  cleanup();
});

/**
 * The reported production case: 500 W continuous over 8 h on a 48 V bank.
 * Restated as a literal rather than imported from Sprint 1's suite —
 * test-to-test imports are not a pattern here (the rule is stated at
 * `dc-system-characterization.test.ts:41-45`).
 */
const DCSC_PRODUCTION_CASE: DcSystemCalculationInput = {
  nominalBatteryVoltage: 48, futureGrowthContingencyPercent: 0, designMarginPercent: 15,
  batteryTemperatureDegreesC: 25, depthOfDischargePercent: 75, rechargeRatePercent: 10,
  loads: [{ isContinuous: true, powerWatts: 500, durationMinutes: 480 }],
};

/** `AI_CACHE` is deliberately OMITTED: it is optional on `AIEnv` and `getCached`
 *  returns `fetcher()` when the KV handle is falsy (`cache.ts:89-91`), so the
 *  REAL cache helper runs its pass-through branch — one less mock to drift. */
const testEnv: AIEnv = {
  ANTHROPIC_API_KEY: "test-key",
  DB: {} as AIEnv["DB"],
};

/**
 * D-2's three patterns and its negation, RESTATED rather than imported:
 * `dcsc-standard-attribution-guard.test.ts` keeps them module-private, that file
 * is Sprint 4's to edit, and test-to-test imports are not a pattern here. The
 * `g` flag, the LAZY windows and the `m.index + 1` restart are all load-bearing
 * (that guard's SCOPING point 3) — keep this copy in step with it.
 */
const ATTRIBUTION_PATTERNS: readonly [RegExp, string][] = [
  [/(capacity\s+rating|K_?t\b|R_?t\b)[^.\n]{0,120}?(IEEE|485|§\s*6\.4)/gi, "capacity-rating → standard"],
  [/(IEEE|485|§\s*6\.4)[^.\n]{0,120}?(capacity\s+rating|K_?t\b|R_?t\b)/gi, "standard → capacity-rating"],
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

describe("EBATT-466 Sprint 3 — the configureDcSystem tool carries the design-aid ruling", () => {
  it("case 13 — the executed payload's requirement carries capacityBasisNote, BY SYMBOL", async () => {
    const tools = createDcSystemTools(testEnv);
    const result = await tools.configureDcSystem.execute!(
      { calculation: DCSC_PRODUCTION_CASE, landedCostCurrency: "USD" },
      { toolCallId: "test", messages: [] },
    );

    // §4.4's whole-object spread is what carries the field to the model: the
    // tool plumbs no field of its own, so a destructuring rewrite fails here.
    const output = result as Record<string, unknown>;
    expect(output).not.toHaveProperty("error");
    const requirement = output.requirement as Record<string, unknown>;
    expect(requirement.capacityBasisNote).toBe(DESIGN_AID_NOTE);
  });

  it("case 14 — the description states both halves of the ruling and references the symbol", () => {
    const description = createDcSystemTools(testEnv).configureDcSystem.description ?? "";

    // By symbol, never a pasted literal — a retyped sentence must fail here.
    expect(description).toContain(DESIGN_AID_NOTE);
    // Both halves of the ruling, so a half-applied edit fails: it IS a design
    // aid, and it is NOT the figure to order against.
    expect(description).toMatch(/design aid/i);
    expect(description).toMatch(/not the (figure to order against|procurement figure)/i);
  });

  it("case 15 — the composed description carries no un-negated attribution frame", () => {
    // The disclosure names the standard positively — it must, that is the
    // ruling — so pin that the RUNTIME string still reads as a disclaimer and
    // not as an attribution of the DCSC capacity rating factor. The source file
    // is scanned separately by D-2 in dcsc-standard-attribution-guard.test.ts.
    const description = createDcSystemTools(testEnv).configureDcSystem.description ?? "";
    expect(description.length).toBeGreaterThan(200); // non-vacuity
    expect(unNegatedFrames(description)).toEqual([]);
  });
});

/** Minimal type-complete card fixture: the numerics case 17 reads, one null
 *  recommendation pair, restated (not imported) from
 *  `src/components/ai/cards/__tests__/dc-system-cards.test.tsx`. */
const cardFixture: DcSystemConfigurationOutput = {
  requirement: {
    batteryAgingFactor: 1.25,
    capacityRatingFactor: 1.1,
    batteryTemperatureCorrectionFactor: 1.05,
    totalLoadWatts: 5000,
    totalEnergyDemandWh: 25000,
    designEnergyDemandWh: 30250,
    optimumBatteryCapacityAh: 280.1,
    continuousLoadCurrentA: 46.3,
    optimumChargerContinuousRatingA: 55.6,
    capacityBasisNote: DESIGN_AID_NOTE,
  },
  recommendation: {
    cheapest: null,
    smallest: null,
    candidateCount: 0,
    deliveryEstimated: false,
  },
  skippedOriginRows: 0,
};

describe("EBATT-466 Sprint 3 — the chat card renders the design-aid disclosure", () => {
  it("case 16 — DcSystemConfigurationCard renders DESIGN_AID_NOTE at its testid", () => {
    // Correction 1 (plan §3): the export at dc-system-cards.tsx:19 is
    // DcSystemConfigurationCard; SPEC §3.3's DcSystemRecommendationCard is a
    // name that exists nowhere in src/.
    render(<DcSystemConfigurationCard data={cardFixture} />);

    expect(screen.getByTestId("dc-capacity-design-aid-ai")).toHaveTextContent(DESIGN_AID_NOTE);
  });

  it("case 17 — the note qualifies the capacity readout and never hides it", () => {
    render(<DcSystemConfigurationCard data={cardFixture} />);

    // The fence, mirroring Sprint 2 case 10: the disclosure is added ALONGSIDE
    // the numbers, so a change that replaces the readout with the note fails.
    expect(screen.getByText(/Requires 280\.1 Ah/)).toBeInTheDocument();
    expect(screen.getByText(/charger 55\.6 A/)).toBeInTheDocument();
    expect(screen.getByTestId("dc-capacity-design-aid-ai")).toBeInTheDocument();
  });
});
