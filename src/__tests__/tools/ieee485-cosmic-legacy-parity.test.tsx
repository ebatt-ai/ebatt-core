// @vitest-environment jsdom
/**
 * ieee485-cosmic-legacy-parity — EBATT-421 Sprints 3-4
 *
 * The guard the item exists for: render BOTH IEEE 485 calculator variants under
 * one identical mocked state, derive each one's control inventory from the
 * rendered DOM, and assert Cosmic covers Legacy minus the reviewed exclusion
 * ledger. Because the inventories are DERIVED, this reddens both when a control
 * leaves Cosmic and when a control is added to Legacy and never ported — the
 * #237 regression class, undetected for ~2.5 months behind a green suite.
 *
 * SCOPE (spec §4.5): presence of a control identity. NOT attribute equality,
 * styling, DOM order, prose (EBATT-412's guard owns that) or engine wiring
 * (P10). WHEN THIS GOES RED: port the missing control into Cosmic, or add a
 * reviewed `PARITY_EXCLUSIONS` row naming the ruling that permits it — never
 * delete an assertion or weaken a comparison to vacuity.
 *
 * Why this does not duplicate the three sibling guards, the measured
 * inventories, and the executed red demonstration:
 * `docs/architecture-status/EBATT-421-cosmic-legacy-parity.md`.
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { IEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import type { CalculationDetails } from "../../../generated/types";
import {
  collectControlInventory,
  countUnnamedControls,
  findCoverageFailures,
  PARITY_EXCLUSIONS,
  type ControlCategory,
  type ControlIdentity,
} from "./ieee485-parity-manifest";
import { IEEE485_RESULT_STUB } from "./ieee485-parity-fixture";

// `{ value: … }` boxes, matching the shipped idiom at
// `cosmic-ieee485-deliverables.test.tsx:34-38`. A hoisted box lets a snapshot
// flip render state without re-mocking.
const stateBox = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const projectBox = vi.hoisted(() => ({ value: "p1" as string | null }));

// ─── Mock preamble (spec §4.4) ───────────────────────────────────────────────
// Hook mocks delegate to `ieee485-parity-fixture` through an ASYNC factory:
// `vi.mock` hoists above imports, so a factory cannot close over a file-scope
// import but CAN await one lazily (spec §11 R1).
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(), replace: vi.fn(), refresh: vi.fn(),
    back: vi.fn(), forward: vi.fn(), prefetch: vi.fn(),
  }),
}));
vi.mock("@/components/ui/ToastProvider", () => ({
  useToast: () => ({ ok: vi.fn(), warn: vi.fn(), fault: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock("@/hooks/useIEEE485CalculatorState", async () => {
  const f = await import("./ieee485-parity-fixture");
  return {
    useIEEE485CalculatorState: () =>
      f.calculatorStateMock(stateBox.value as Partial<IEEE485CalculatorState>),
  };
});
vi.mock("@/hooks/useAuthenticatedPDFDownload", async () => {
  const f = await import("./ieee485-parity-fixture");
  return { useAuthenticatedPDFDownload: () => f.pdfDownloadMock() };
});
vi.mock("@/hooks/useProjectContext", async () => {
  const f = await import("./ieee485-parity-fixture");
  // Cached per project id: a fresh `project` object each render would churn the
  // two variants' effect dependencies asymmetrically.
  let cachedId: string | null | undefined;
  let cached: ReturnType<typeof f.projectContextMock>;
  const mod = () => {
    if (cachedId !== projectBox.value) {
      cachedId = projectBox.value;
      cached = f.projectContextMock(projectBox.value);
    }
    return cached;
  };
  return {
    useProjectContext: () => mod().useProjectContext(),
    useActiveProject: () => mod().useActiveProject(),
  };
});
vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => ({ saved: null, banner: null, saveDraft: vi.fn(), saveProUpgrade: vi.fn() }),
  predictNextRevisionLetter: () => "B",
}));
vi.mock("@/hooks/useRequestQuote", () => ({
  useRequestQuote: () => ({ requestQuote: vi.fn(), isLoading: false, error: null }),
  buildIEEE485QuoteTitle: () => "Quote",
  serializeIEEE485SourceData: () => "{}",
}));
vi.mock("@/lib/project-workflow/calculator-bridge", () => ({
  mapWorkflowToIEEE485Inputs: vi.fn(() => null),
}));
vi.mock("@/lib/project-context/calculator-hydrate", () => ({
  hydrateIEEE485FromProject: (_p: unknown, defaults: Record<string, string>) => defaults,
  buildIEEE485Patch: () => ({}),
}));
vi.mock("@/lib/wizard/recommendations", () => ({
  getNextStepFor: () => ({
    recommendedNext: { label: "Next Step", href: "/next", icon: null, intent: null },
    alsoOption: undefined,
  }),
}));
vi.mock("@/components/workflow/WorkflowProgressBar", () => ({
  WorkflowProgressBar: () => <div data-testid="workflow-progress-bar" />,
}));
vi.mock("@/components/batteries/BatteryPickerModal", () => ({ default: () => null }));
vi.mock("@/components/batteries/BatterySelectionResults", () => ({
  default: () => <div data-testid="battery-selection-results" />,
}));
vi.mock("@/components/expert/AskAnExpertModal", () => ({ default: () => null }));
vi.mock("@/components/tools/LeadCaptureForm", () => ({ LeadCaptureForm: () => null }));
vi.mock("@/components/tools/TierSelectionModal", () => ({ TierSelectionModal: () => null }));
vi.mock("@/components/wizard/NextStepCard", () => ({ default: () => null }));
// These import `@react-pdf/renderer` at module scope; an identical stub on both
// sides is what makes case 4's comparison meaningful.
vi.mock("@/components/tools/IEEE485ComplianceCertDownload", () => ({
  default: () => <div data-testid="parity-cert-stub" />,
}));
vi.mock("@/components/tools/SingleLineDiagramDownload", () => ({
  default: () => <div data-testid="parity-sld-download-stub" />,
}));
// Named export — Legacy imports it STATICALLY (Legacy:51), so without this mock
// the Legacy render pulls @react-pdf/renderer at module scope.
vi.mock("@/components/tools/SLDSaveButton", () => ({
  SLDSaveButton: () => <div data-testid="parity-sld-save-stub" />,
}));

import { CosmicIEEE485SizingCalculator } from "@/components/tools/CosmicIEEE485SizingCalculator";
import { LegacyIEEE485SizingCalculator } from "@/components/tools/LegacyIEEE485SizingCalculator";

// ─── Snapshot machinery ──────────────────────────────────────────────────────

interface VariantSnapshot {
  inventory: ControlIdentity[];
  unnamed: number;
  testIds: Set<string>;
}
interface StateSnapshot { legacy: VariantSnapshot; cosmic: VariantSnapshot }

/** Renders one variant in an isolated container, settles it, derives the
 *  inventory, then UNMOUNTS — a leak would let Cosmic cover Legacy trivially. */
async function snapshotVariant(which: "legacy" | "cosmic"): Promise<VariantSnapshot> {
  const { container, unmount } = render(
    which === "cosmic" ? <CosmicIEEE485SizingCalculator /> : <LegacyIEEE485SizingCalculator />,
  );
  // Three flushes, not one: a `next/dynamic` child needs its import to settle
  // AND a re-render (record doc §6 — a harness asymmetry, not a component one).
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  const snapshot: VariantSnapshot = {
    inventory: collectControlInventory(container),
    unnamed: countUnnamedControls(container),
    testIds: new Set(
      Array.from(container.querySelectorAll("[data-testid]")).map(
        (el) => el.getAttribute("data-testid") ?? "",
      ),
    ),
  };
  unmount();
  return snapshot;
}

async function snapshotState(
  overrides: Partial<IEEE485CalculatorState>,
): Promise<StateSnapshot> {
  stateBox.value = overrides as Record<string, unknown>;
  const legacy = await snapshotVariant("legacy");
  const cosmic = await snapshotVariant("cosmic");
  return { legacy, cosmic };
}

const only = (inv: ControlIdentity[], category: ControlCategory): ControlIdentity[] =>
  inv.filter((i) => i.category === category);

/** `key (label)`, so a red run NAMES the control (the red demonstration). */
const named = (failures: ControlIdentity[]): string[] =>
  failures.map((f) => `${f.key} ("${f.label.replace(/\s+/g, " ").trim()}")`);

/** Coherent with `IEEE485_RESULT_STUB`; unlocks Legacy's `Download PDF Report`
 *  button, gated on `isClient && calculationDetails` (Legacy:1671). */
const CALCULATION_DETAILS_STUB: CalculationDetails = {
  temperatureFactors: { Kt: 1.0, adjustedPeukertN: 1.3, tempRateFactor: 1.0 },
  loadAnalysis: { totalDuration: 480, avgCurrent: 12.19, peakCurrent: 12.19, peakToAverageRatio: 1.0 },
  capacityFactors: { tempMarginAdjustment: 1.0, effectiveAgingFactor: 1.25, effectiveEfficiency: 0.95, totalMargin: 1.15 },
  finalCapacity: 100,
};

const PRE_CALCULATION: Partial<IEEE485CalculatorState> = {};
const POST_CALCULATION: Partial<IEEE485CalculatorState> = {
  ieee485Result: IEEE485_RESULT_STUB,
  // `calculatedCapacity` unlocks Legacy's Calculation Results accordion
  // (Legacy:1362); `calculationDetails` its PDF button (Legacy:1671).
  calculatedCapacity: 100,
  calculationDetails: CALCULATION_DETAILS_STUB,
};

/** MEASURED 0 at Sprint 4, both variants, both states. The headroom keeps one
 *  new icon-only (or glyph-only, see `DECORATIVE_AFFIX`) button from reddening a
 *  PARITY guard for an a11y reason, while still catching a mock regression that
 *  collapses the whole 24-identity Legacy inventory. Residual: record doc §6. */
const UNNAMED_LEGACY_CEILING = 2;

let pre: StateSnapshot;
let post: StateSnapshot;

beforeAll(async () => {
  // Warm the deliverables once, so neither variant pays the cold load itself.
  await Promise.all([
    import("@/components/tools/IEEE485ComplianceCertDownload"),
    import("@/components/tools/SingleLineDiagramDownload"),
    import("@/components/tools/SLDSaveButton"),
  ]);
  pre = await snapshotState(PRE_CALCULATION);
  post = await snapshotState(POST_CALCULATION);

  // Regenerates the measured tables in the record doc §4:
  //   PARITY_INVENTORY_DUMP=1 npx vitest run \
  //     src/__tests__/tools/ieee485-cosmic-legacy-parity.test.tsx
  // Env-gated, so this is test-scope reporting, not the production logging
  // `.claude/rules/quality-gates.md` bans. KEYS ONLY: `testIds` is a Set, which
  // JSON.stringify emits as `{}` — a whole-snapshot dump would look complete.
  if (process.env.PARITY_INVENTORY_DUMP === "1") {
    const flat = (s: StateSnapshot) => ({
      legacy: { unnamed: s.legacy.unnamed, keys: s.legacy.inventory.map((i) => i.key).sort() },
      cosmic: { unnamed: s.cosmic.unnamed, keys: s.cosmic.inventory.map((i) => i.key).sort() },
    });
    console.log(
      `PARITY_INVENTORY_DUMP ${JSON.stringify({ pre: flat(pre), post: flat(post) }, null, 2)}`,
    );
  }
}, 60_000);

// ─── The guard ───────────────────────────────────────────────────────────────

describe("IEEE 485 Cosmic↔Legacy control parity (EBATT-421 Sprint 3)", () => {
  it("covers every Legacy input control, pre-calculation", () => {
    expect(
      named(findCoverageFailures(only(pre.legacy.inventory, "input"), only(pre.cosmic.inventory, "input"))),
    ).toEqual([]);
  });

  it("covers every Legacy action, post-calculation", () => {
    expect(
      named(findCoverageFailures(only(post.legacy.inventory, "action"), only(post.cosmic.inventory, "action"))),
    ).toEqual([]);
  });

  it("covers every Legacy readout, post-calculation", () => {
    // Same path as the other two categories; non-vacuity floor lives in case 5.
    expect(
      named(findCoverageFailures(only(post.legacy.inventory, "readout"), only(post.cosmic.inventory, "readout"))),
    ).toEqual([]);
  });

  it("mounts all three deliverables on both variants, post-calculation", () => {
    for (const stub of ["parity-cert-stub", "parity-sld-download-stub", "parity-sld-save-stub"]) {
      for (const v of ["legacy", "cosmic"] as const) {
        expect({ v, stub, present: post[v].testIds.has(stub) }).toEqual({ v, stub, present: true });
      }
    }
    // Cosmic's own wrappers (Cosmic:845/857/871) — EBATT-410's gating surface.
    for (const mount of ["ieee485-calculation-record-mount", "ieee485-sld-download-mount", "ieee485-sld-save-mount"]) {
      expect({ mount, present: post.cosmic.testIds.has(mount) }).toEqual({ mount, present: true });
    }
  });

  it.each(["legacy", "cosmic"] as const)(
    "mounts the cell-count block on %s post-calculation",
    (v) => {
      expect({ v, present: post[v].testIds.has("ieee485-cell-count") }).toEqual({ v, present: true });
      expect({ v, present: pre[v].testIds.has("ieee485-cell-count") }).toEqual({ v, present: false });
    },
  );

  it("derives non-vacuous inventories from both variants", () => {
    // Without these, an empty render would pass every assertion above.
    expect(pre.legacy.inventory.length).toBeGreaterThan(0);
    expect(pre.cosmic.inventory.length).toBeGreaterThan(0);
    expect(only(pre.legacy.inventory, "input").length).toBeGreaterThanOrEqual(10);
    // Reviewer finding M2: `READOUT_PREFIXES` bounds this category at three
    // keys, so case 3 passes VACUOUSLY the moment Legacy stops emitting the
    // `Duration:/Current:/Energy:` idiom — an empty set is trivially covered.
    // Floored at the count MEASURED at Sprint 4 (3); raised to 4 it reddens.
    expect(only(post.legacy.inventory, "readout").length).toBeGreaterThanOrEqual(3);
    // Stripping every name would empty the inventory *quietly*; this is loud.
    expect(pre.legacy.unnamed).toBeLessThanOrEqual(UNNAMED_LEGACY_CEILING);
  });

  it("keeps the exclusion ledger live, not aspirational", () => {
    // Union across BOTH states (E3's PDF button is post-calculation only): a
    // stale row reddens here rather than lingering as dead permission.
    const legacyKeys = new Set(
      [...pre.legacy.inventory, ...post.legacy.inventory].map((i) => i.key),
    );
    expect(PARITY_EXCLUSIONS.filter((e) => !legacyKeys.has(e.key)).map((e) => e.key)).toEqual([]);
  });
});
