/**
 * Tests for Design Studio AI tools (EBATT-255 Sprint 3).
 * Covers the four Sprint-3 spec test cases: propose-only patch shape
 * (setSectorPreset, placeVentPorts), pure ventilation result, and that
 * optimizeArrangement forwards preset weights to the optimize engine.
 */
import { describe, it, expect, vi } from "vitest";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { resolveWeights } from "@/lib/spatial/sector-presets";
import { getProjectContext } from "@/lib/project-context/queries";
import { createDesignTools } from "../design-tools";
import type { AIEnv } from "../../provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

// Mock the optimize engine so test case 4 can inspect the forwarded weights
// arg without depending on the engine surfacing them in its summary (FB-1).
vi.mock("@/lib/spatial/layout-optimizer", () => ({
  optimizeLayout: vi.fn(() => ({
    candidates: [],
    roomAnalysis: {
      recommendedArrangement: "LINEAR",
      usableArea: 1,
      maxBatteryCount: 1,
    },
    bestCandidate: null,
  })),
}));

// Mock the ProjectContext read so assembleBundle resolves a drawingSet without
// a live D1 binding. getProjectContext is the only queries import the tools use.
vi.mock("@/lib/project-context/queries", () => ({
  getProjectContext: vi.fn(),
}));

const mockOptimizeLayout = vi.mocked(optimizeLayout);

// AI_CACHE undefined → getCached short-circuits straight to the fetcher.
const mockEnv = {
  ANTHROPIC_API_KEY: "test-key",
  DB: {} as AIEnv["DB"],
  AI_CACHE: undefined,
} as AIEnv;

const execOpts = {
  toolCallId: "call-1",
  messages: [] as never[],
  abortSignal: undefined as unknown as AbortSignal,
};

interface ProposeShape {
  proposedPatch: Record<string, unknown>;
  summary: string;
  rationale?: string;
}

function makeTools() {
  return createDesignTools(mockEnv, testActor("user-1"), null);
}

// Sprint-4 action tools (generateDrawingSet/assembleBundle) require an active
// project id; the propose/QA tools do not.
function makeToolsWithProject() {
  return createDesignTools(mockEnv, testActor("user-1"), "proj-1");
}

describe("createDesignTools (EBATT-255 Sprint 3)", () => {
  it("setSectorPreset proposes a sectorPreset patch and writes nothing", async () => {
    const tools = makeTools();
    const result = (await tools.setSectorPreset.execute!(
      { preset: "telecom" },
      execOpts,
    )) as ProposeShape;

    expect(result.proposedPatch).toEqual({ sectorPreset: "telecom" });
    expect(Object.keys(result.proposedPatch)).toEqual(["sectorPreset"]);
    expect(typeof result.summary).toBe("string");
    // No DB call — propose-only, no write side-effect.
    expect(mockOptimizeLayout).not.toHaveBeenCalled();
  });

  it("placeVentPorts auto mode proposes an inlet + outlet with a rationale", async () => {
    const tools = makeTools();
    const result = (await tools.placeVentPorts.execute!(
      { mode: "auto", room: { length: 8, width: 4, height: 3 } },
      execOpts,
    )) as ProposeShape;

    const ports = result.proposedPatch.ventPorts as Array<{ kind: string }>;
    expect(Object.keys(result.proposedPatch)).toEqual(["ventPorts"]);
    expect(ports).toHaveLength(2);
    expect(ports.map((p) => p.kind).sort()).toEqual(["inlet", "outlet"]);
    expect(result.rationale && result.rationale.length).toBeGreaterThan(0);
  });

  it("runVentilationDesign returns the engine result shape with a fan count", async () => {
    const tools = makeTools();
    const result = (await tools.runVentilationDesign.execute!(
      {
        hydrogenProductionRate: 0.5,
        ventilationFlow: 120,
        roomHeight: 3,
        temperatureCelsius: 25,
        altitudeMeters: 0,
      },
      execOpts,
    )) as Record<string, unknown>;

    expect("error" in result).toBe(false);
    const fanSystem = (result as { fanSystem: { totalFans: number } }).fanSystem;
    expect(fanSystem).toBeDefined();
    expect(typeof fanSystem.totalFans).toBe("number");
  });

  it("optimizeArrangement forwards the resolved preset weights to optimizeLayout", async () => {
    const tools = makeTools();
    await tools.optimizeArrangement.execute!(
      {
        room: { length: 6, width: 4, height: 3, obstacles: [] },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 1.8,
        batteryCount: 12,
        systemVoltage: 125,
        sectorPreset: "industrial",
      },
      execOpts,
    );

    expect(mockOptimizeLayout).toHaveBeenCalledTimes(1);
    const callArg = mockOptimizeLayout.mock.calls[0][0];
    expect(callArg.weights).toEqual(resolveWeights("industrial"));
  });

  it("optimizeArrangement forwards room.obstacles unchanged to optimizeLayout (EBATT-623 DP4)", async () => {
    // The module-wide mock is never reset in this file; clear it so call 0 is this test's.
    mockOptimizeLayout.mockClear();
    const OBS = { x: 1.0, y: 1.0, width: 0.3, depth: 0.3 };
    const tools = makeTools();
    await tools.optimizeArrangement.execute!(
      {
        room: { length: 6, width: 4, height: 3, obstacles: [OBS] },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 1.8,
        batteryCount: 12,
        systemVoltage: 125,
        sectorPreset: "industrial",
      },
      execOpts,
    );

    expect(mockOptimizeLayout).toHaveBeenCalledTimes(1);
    expect(mockOptimizeLayout.mock.calls[0][0].room.obstacles).toEqual([OBS]);
  });
});

describe("createDesignTools action tools (EBATT-255 Sprint 4)", () => {
  const mockGetProjectContext = vi.mocked(getProjectContext);

  // EBATT-979: the T1 summary from the spec §2.5.
  const T1_SUMMARY =
    "Standing load, continuous, 2500W, 8h; Breaker trip, momentary, 50A, 1min, 0; Breaker close, momentary, 100A, 1min, 479";

  interface StepShape {
    durationMinutes: number;
    loadKw: number;
    label: string;
  }
  interface ProfileShape {
    proposedPatch: { loadProfile: { presetId: string | null; steps: StepShape[] } };
    summary: string;
  }

  async function apply(
    scheduleText: string,
    systemVoltageV: number | null,
  ): Promise<Record<string, unknown>> {
    const tools = makeTools();
    return (await tools.applyExtractedLoads.execute!(
      { scheduleText, systemVoltageV },
      execOpts,
    )) as Record<string, unknown>;
  }

  function expectLoads(steps: StepShape[], want: number[]): void {
    expect(steps).toHaveLength(want.length);
    steps.forEach((step, i) => {
      expect(Math.abs(step.loadKw - want[i])).toBeLessThan(1e-6);
    });
  }

  it("applyExtractedLoads with null system voltage returns needsVoltage and no patch", async () => {
    const result = await apply("Comms, dc, 350A, 60", null);

    expect(result.needsVoltage).toBe(true);
    expect(result.ampsOnlyCount).toBeGreaterThanOrEqual(1);
    expect("proposedPatch" in result).toBe(false);
    expect(typeof result.summary).toBe("string");
  });

  it("flattens the T1 summary through the one builder (T-979-1)", async () => {
    const result = (await apply(T1_SUMMARY, 108)) as unknown as ProfileShape;

    const steps = result.proposedPatch.loadProfile.steps;
    expect(result.proposedPatch.loadProfile.presetId).toBeNull();
    expect(steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    expectLoads(steps, [7.9, 2.5, 13.3]);
    expect(steps.map((s) => s.label)).toEqual([
      "Standing load + Breaker trip",
      "Standing load",
      "Standing load + Breaker close",
    ]);
    expect(result.summary).toBe("Apply 3 extracted load step(s)");
  });

  it("places a period schedule at each entry's stated minute (T-979-2)", async () => {
    const result = (await apply(
      "0-1min: 73.15A; 1-479min: 23.15A; 479-480min: 123.15A",
      108,
    )) as unknown as ProfileShape;

    const steps = result.proposedPatch.loadProfile.steps;
    expect(steps.map((s) => s.label)).toEqual(["0-1min", "1-479min", "479-480min"]);
    expect(steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
  });

  it("returns different step rows for different schedules (T-979-3, #3343)", async () => {
    const summary = (await apply(T1_SUMMARY, 108)) as unknown as ProfileShape;
    const period = (await apply(
      "0-1min: 73.15A; 1-479min: 23.15A; 479-480min: 123.15A",
      108,
    )) as unknown as ProfileShape;
    const contrast = (await apply(
      "0-60min: 20A; 60-120min: 10A",
      110,
    )) as unknown as ProfileShape;

    const summarySteps = summary.proposedPatch.loadProfile.steps;
    const periodSteps = period.proposedPatch.loadProfile.steps;
    const contrastSteps = contrast.proposedPatch.loadProfile.steps;
    expect(summarySteps).not.toEqual(periodSteps);
    expect(summarySteps).not.toEqual(contrastSteps);
    expect(periodSteps).not.toEqual(contrastSteps);
    expectLoads(contrastSteps, [2.2, 1.1]);
    expect(contrastSteps.map((s) => s.label)).toEqual(["0-60min", "60-120min"]);

    // A2: a comma entry that states its start minute is placed where the source puts it, whatever
    // its type (the schedule key's periodRow), giving 30 min at 5 kW then 30 min at 5 + 2 = 7 kW.
    const nonContinuous = (await apply(
      "Comms, non_continuous, 5kW, 60, 0; Pump, non_continuous, 2kW, 30, 30",
      480,
    )) as unknown as ProfileShape;
    const ncSteps = nonContinuous.proposedPatch.loadProfile.steps;
    expect(ncSteps.map((s) => s.durationMinutes)).toEqual([30, 30]);
    expectLoads(ncSteps, [5, 7]);
  });

  it("proposes nothing for an incomplete or unplaceable schedule (T-979-4, A3)", async () => {
    const partial = await apply("Comms, dc, 5kW, 60; broken", 480);
    expect("proposedPatch" in partial).toBe(false);
    expect(partial.skippedCount).toBeGreaterThanOrEqual(1);
    const summary = String(partial.summary);
    expect(summary).toContain("Nothing is proposed.");
    expect(summary).toContain("1 entry could not be read.");
    expect(summary).not.toContain("|");
    expect(summary).not.toContain("[");

    // An idle gap (no load 60–120 min) fails the flattener, so nothing is proposed.
    const idle = await apply("0-60min: 10A; 120-180min: 10A", 110);
    expect("proposedPatch" in idle).toBe(false);

    // A2: a mixed summary + period string is not one grammar, so nothing is proposed.
    const mixed = await apply("Standing load, continuous, 2500W, 8h; 0-1min: 73.15A", 108);
    expect("proposedPatch" in mixed).toBe(false);
  });

  it("proposes one step for a valid continuous fixture (T-979-6)", async () => {
    const result = (await apply("Comms, continuous, 5kW, 60", 480)) as unknown as ProfileShape;

    expect(Object.keys(result.proposedPatch)).toEqual(["loadProfile"]);
    const loadProfile = result.proposedPatch.loadProfile;
    expect(loadProfile.presetId).toBeNull();
    expect(loadProfile.steps).toHaveLength(1);
    // Explicit field mapping: the in-memory `source`/`startMinute` fields must not
    // leak into the strict-PATCH boundary (EBATT-249 hazard).
    expect(Object.keys(loadProfile.steps[0]).sort()).toEqual([
      "durationMinutes",
      "label",
      "loadKw",
    ]);
  });

  it("generateDrawingSet attaches the QA verdict to its result", async () => {
    const tools = makeToolsWithProject();
    const result = (await tools.generateDrawingSet.execute!(
      {
        titleBlockComplete: true,
        unwaivedViolationCount: 0,
        topologyStale: false,
        ventilationResultPresent: true,
      },
      execOpts,
    )) as {
      qa: { pass: boolean };
      note?: string;
      docNumbers?: string[];
      revisions?: string[];
      deferred?: string;
    };

    expect(result.qa).toBeDefined();
    expect(result.qa.pass).toBe(true);
    // Honest shape (EBATT-262): genuine QA verdict + a readiness-only note; the
    // fabricated issuance fields are gone.
    expect(typeof result.note).toBe("string");
    expect(result.note).not.toMatch(/ready to issue|issued|issue the documents/i);
    expect(result.docNumbers).toBeUndefined();
    expect(result.revisions).toBeUndefined();
    expect(result.deferred).toBeUndefined();
  });

  it("generateDrawingSet without an active project returns a guard error", async () => {
    const tools = makeTools();
    const result = (await tools.generateDrawingSet.execute!(
      {
        titleBlockComplete: true,
        unwaivedViolationCount: 0,
        topologyStale: false,
        ventilationResultPresent: true,
      },
      execOpts,
    )) as Record<string, unknown>;

    expect(result.error).toBe("Open a project first.");
  });

  it("assembleBundle returns a manifest of the persisted drawing docs", async () => {
    mockGetProjectContext.mockResolvedValueOnce({
      drawingSet: {
        floorDocId: "doc-floor",
        elevationDocId: "doc-elev",
        floor3dDocId: null,
        generatedAt: "2026-06-14T00:00:00Z",
        inputsHash: "hash",
      },
    } as unknown as Awaited<ReturnType<typeof getProjectContext>>);

    const tools = makeToolsWithProject();
    const result = (await tools.assembleBundle.execute!({}, execOpts)) as {
      manifest: Array<{ docType: string; docId: string }>;
    };

    expect(result.manifest).toHaveLength(2);
    expect(result.manifest.map((m) => m.docType)).toEqual(["FLOOR", "ELEVATION_2D"]);
  });

  it("assembleBundle returns an empty manifest with a note when no drawings exist", async () => {
    mockGetProjectContext.mockResolvedValueOnce({
      drawingSet: null,
    } as unknown as Awaited<ReturnType<typeof getProjectContext>>);

    const tools = makeToolsWithProject();
    const result = (await tools.assembleBundle.execute!({}, execOpts)) as {
      manifest: unknown[];
      note: string;
    };

    expect(result.manifest).toEqual([]);
    expect(result.note).toContain("No compiled design docs");
  });
});
