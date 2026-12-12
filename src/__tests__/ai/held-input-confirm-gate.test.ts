/**
 * EBATT-559 Sprint 3 (#1239 part 3): in a project chat, a differing model value on a sizing-basis key
 * returns `needsConfirmation` instead of computing, unless `confirmOverride` names the key. The inner
 * tools are the real factory schemas (real defaults) with a spy execute; the record is a ZR-108 literal.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({ calculateIEEE485BatterySize: vi.fn(() => null) }));
vi.mock("ai", () => ({ tool: (t: unknown) => t }));
const mockGetProjectContext = vi.fn();
vi.mock("@/lib/project-context/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context/queries")>()),
  getProjectContext: (...args: unknown[]) => mockGetProjectContext(...args),
}));

import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import { createBatteryTools } from "@/lib/ai/tools/battery-tools";
import { createRecommendationTools } from "@/lib/ai/tools/recommendation-tools";
import { withProjectHeldInputs } from "@/lib/ai/tools/project-held-inputs";
import { confirmationRequest } from "@/lib/ai/tools/held-input-model-facing";
import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";
import type { ProjectRecord } from "@/lib/ai/project-record";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
interface Wrapped { execute: Exec }

const MODEL_INPUT = { totalLoadWatts: 2500, autonomyMinutes: 480 };
const OPTS = { toolCallId: "t1", messages: [] };
const ENV = { ANTHROPIC_API_KEY: "k", DB: {} } as unknown as AIEnv;
const EXPECTED_NOTE_25_15 = "Used sizing temperature 25 °C instead of the project's 15 °C.";
const ZR108_S5: ProjectRecord = {
  projectId: "p-559", sources: {}, selectedBattery: null, altitudeM: null,
  values: {
    systemVoltageV: 108, chemistryPreference: "VRLA", backupTimeMinutes: 480, temperatureRangeC: { min: 15, max: 30 },
    sizingTemperatureC: 15, designMarginFactor: 1.15, agingFactor: 1.25, endOfDischargeVpc: 1.85, application: "substation",
  },
  ieee485: { requiredCellCapacityAh: 320, cellsInSeries: 54, designMargin: 1.15, agingFactor: 1.25, temperatureFactor: 1.04 },
  h2Vent: { hydrogenProductionM3h: 0.0118, ventilationFlowM3h: 2.95, airChangesPerHour: 0.0205 },
  room: { lengthM: 6, widthM: 8, heightM: 3 },
};

/** The real factory tool with a spy execute, wrapped the way route.ts wraps the project lane. */
function wrapReal(tools: Record<string, unknown>, name: string, record: ProjectRecord | null, result: unknown = { ok: true }) {
  const inner = vi.fn(async (_input: unknown, _options: unknown) => result);
  const t = { ...(tools[name] as object), execute: inner };
  const wrapped = withProjectHeldInputs({ [name]: t }, async () => record)[name] as unknown as Wrapped;
  return { inner, wrapped, arg: () => inner.mock.calls[0][0] as Record<string, unknown> };
}
const ieee = (record: ProjectRecord | null = ZR108_S5) =>
  wrapReal(createCalculationTools(ENV, testActor()), "calculateIEEE485", record, { requiredCapacityAh: 320 });

describe("sizing-basis override gate (EBATT-559 Sprint 3)", () => {
  it("G1: should not compute and should ask when the model's temperature differs from the project's", async () => {
    const s = ieee();
    const out = await s.wrapped.execute({ ...MODEL_INPUT, temperature: 25 }, OPTS);
    expect(out).toEqual(confirmationRequest([{ key: "temperature", project: 15, proposed: 25 }]));
    expect(s.inner).not.toHaveBeenCalled();
    expect("projectBasis" in out).toBe(false);
    expect("projectBasisNote" in out).toBe(false);
  });

  it("G2: should compute a confirmed override once and still write the note", async () => {
    const s = ieee();
    const out = await s.wrapped.execute({ ...MODEL_INPUT, temperature: 25, confirmOverride: ["temperature"] }, OPTS);
    expect(s.inner).toHaveBeenCalledTimes(1);
    expect(s.arg().temperature).toBe(25);
    expect("confirmOverride" in s.arg()).toBe(false);
    expect(out.projectBasisNote).toBe(EXPECTED_NOTE_25_15);
    expect("needsConfirmation" in out).toBe(false);
  });

  it("G3: should compute without asking when the value equals the project's", async () => {
    const s = ieee();
    const out = await s.wrapped.execute({ ...MODEL_INPUT, temperature: 15 }, OPTS);
    expect(s.inner).toHaveBeenCalledTimes(1);
    expect((out.projectBasis as { overridden: unknown[] }).overridden).toEqual([]);
    expect("needsConfirmation" in out).toBe(false);
  });

  it("G4: should take an omitted key from the project without asking", async () => {
    const s = ieee();
    const out = await s.wrapped.execute(MODEL_INPUT, OPTS);
    expect(s.arg().temperature).toBe(15);
    expect((out.projectBasis as { fromProject: string[] }).fromProject).toContain("temperature");
    expect("needsConfirmation" in out).toBe(false);
  });

  it("G5: should keep today's behaviour for keys that are not sizing basis", async () => {
    const vent = wrapReal(createCalculationTools(ENV, testActor()), "designVentilationSystem", ZR108_S5);
    const ventOut = await vent.wrapped.execute(
      { hydrogenProductionRate: 0.0118, ventilationFlow: 2.95, roomHeight: 3, temperatureCelsius: 40, altitudeMeters: 0 }, OPTS);
    expect(vent.inner).toHaveBeenCalledTimes(1);
    expect(ventOut.projectBasisNote).toBe("Used design temperature 40 °C instead of the project's 30 °C.");
    const search = wrapReal(createBatteryTools(ENV, testActor()), "advancedBatterySearch", ZR108_S5);
    const searchOut = await search.wrapped.execute({ systemVoltage: 108, temperatureMin: 5 }, OPTS);
    expect(search.inner).toHaveBeenCalledTimes(1);
    expect("needsConfirmation" in searchOut).toBe(false);
  });

  it("G6: should not ask about a case-only difference", async () => {
    const s = ieee();
    const out = await s.wrapped.execute({ ...MODEL_INPUT, batteryType: "vrla" }, OPTS);
    expect(s.inner).toHaveBeenCalledTimes(1);
    expect("needsConfirmation" in out).toBe(false);
  });

  it("G7: should gate recommendProjectBatteries' requirements and accept a top-level confirm", async () => {
    const tools = () => createRecommendationTools(ENV, testActor("u"));
    const order = wrapReal(tools(), "recommendProjectBatteries", ZR108_S5);
    await order.wrapped.execute({ requirements: { backupDuration: { minutes: 0, hours: 8 } } }, OPTS);
    expect(order.inner).toHaveBeenCalledTimes(1);
    const ask = wrapReal(tools(), "recommendProjectBatteries", ZR108_S5);
    const asked = await ask.wrapped.execute({ requirements: { dcVoltage: 125 } }, OPTS);
    expect(asked.needsConfirmation).toBe(true);
    expect(asked.overrides).toEqual([{ key: "dcVoltage", project: 108, proposed: 125 }]);
    expect(ask.inner).not.toHaveBeenCalled();
    const ok = wrapReal(tools(), "recommendProjectBatteries", ZR108_S5);
    await ok.wrapped.execute({ requirements: { dcVoltage: 125 }, confirmOverride: ["dcVoltage"] }, OPTS);
    expect(ok.inner).toHaveBeenCalledTimes(1);
    expect((ok.arg().requirements as Record<string, unknown>).dcVoltage).toBe(125);
    expect("confirmOverride" in ok.arg()).toBe(false);
  });

  it("G8: should still ask about a gated key the user did not confirm", async () => {
    const s = ieee();
    const out = await s.wrapped.execute(
      { ...MODEL_INPUT, temperature: 25, designMargin: 1.25, confirmOverride: ["temperature"] }, OPTS);
    expect((out.overrides as Array<{ key: string }>).map((o) => o.key)).toEqual(["designMargin"]);
    expect(s.inner).not.toHaveBeenCalled();
  });

  it("G9: should not gate when the project record cannot be loaded", async () => {
    const s = ieee(null);
    const out = await s.wrapped.execute({ ...MODEL_INPUT, temperature: 25 }, OPTS);
    expect("needsConfirmation" in out).toBe(false);
  });

  it("G10: should tell the model to ask and never to auto-confirm", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("`needsConfirmation`");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("`confirmOverride`");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Never set `confirmOverride` pre-emptively");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Never re-ask confirmed values");
  });
});
