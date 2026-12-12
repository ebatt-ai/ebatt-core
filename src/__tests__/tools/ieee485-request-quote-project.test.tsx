// @vitest-environment jsdom
/**
 * EBATT-783 tests 14–17: the Cosmic (Sprint 1, tests 14–15) and Legacy (Sprint 2, tests 16–17)
 * IEEE 485 calculators pass their active project to useRequestQuote, so a "Request quote" draft is
 * linked to the project the calculator holds.
 *
 * The module-mock preamble is copied from ieee485-cosmic-legacy-parity.test.tsx (spec §5 test 14),
 * except that useRequestQuote is mocked through importOriginal: the serializers stay real and the
 * hook is a spy whose last recorded argument is asserted.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act } from "@testing-library/react";
import React from "react";
import type { IEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";

const stateBox = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const projectBox = vi.hoisted(() => ({ value: "proj-783" as string | null }));
const useRequestQuoteSpy = vi.hoisted(() =>
  vi.fn((_params: { sourceType: string; projectId?: string | null }) => ({
    requestQuote: vi.fn(),
    isLoading: false,
    error: null,
  })),
);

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
// EBATT-783: the real serializers stay; only the hook is replaced by a spy that records its argument.
vi.mock("@/hooks/useRequestQuote", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useRequestQuote")>()),
  useRequestQuote: useRequestQuoteSpy,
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

/** Flushes thrice, as the parity suite does: a `next/dynamic` child needs its import and a re-render. */
async function renderSettled(element: React.ReactElement): Promise<void> {
  render(element);
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function lastHookArgument(): { sourceType: string; projectId?: string | null } {
  const calls = useRequestQuoteSpy.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1][0];
}

beforeEach(() => {
  useRequestQuoteSpy.mockClear();
  stateBox.value = {};
});

describe("CosmicIEEE485SizingCalculator: Request quote carries the project (EBATT-783)", () => {
  it("should pass the active project id to useRequestQuote (test 14)", async () => {
    projectBox.value = "proj-783";
    await renderSettled(<CosmicIEEE485SizingCalculator />);

    const params = lastHookArgument();
    expect(params.projectId).toBe("proj-783");
    expect(params.sourceType).toBe("ieee485_calculator");
  });

  it("should pass an undefined projectId when no project is active (test 15)", async () => {
    projectBox.value = null;
    await renderSettled(<CosmicIEEE485SizingCalculator />);

    const params = lastHookArgument();
    expect(params.projectId).toBeUndefined();
    expect(params.sourceType).toBe("ieee485_calculator");
  });
});

describe("LegacyIEEE485SizingCalculator: Request quote carries the project (EBATT-783)", () => {
  it("should pass the active project id to useRequestQuote (test 16)", async () => {
    projectBox.value = "proj-783";
    await renderSettled(<LegacyIEEE485SizingCalculator />);

    const params = lastHookArgument();
    expect(params.projectId).toBe("proj-783");
    expect(params.sourceType).toBe("ieee485_calculator");
  });

  it("should pass an undefined projectId when no project is active (test 17)", async () => {
    projectBox.value = null;
    await renderSettled(<LegacyIEEE485SizingCalculator />);

    const params = lastHookArgument();
    expect(params.projectId).toBeUndefined();
    expect(params.sourceType).toBe("ieee485_calculator");
  });
});
