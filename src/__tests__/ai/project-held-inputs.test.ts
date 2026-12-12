/**
 * EBATT-542 Sprint 3: in a project chat, calculateIEEE485 takes held values from the
 * saved project. The inner tool is the real calculateIEEE485 schema (real defaults)
 * with a spy execute; the record is a ZR-108 literal, no D1.
 * Sprint 4: requestStructuredInput forms drop the fields the project holds (D-6).
 * Sprint 5: selection tools are floored to the saved requirement; ventilation fills from the project.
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
const mockLoadDocumentedDutyCycle = vi.fn();
vi.mock("@/lib/project-documents/documented-loads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-documents/documented-loads")>()),
  loadDocumentedDutyCycle: (...args: unknown[]) => mockLoadDocumentedDutyCycle(...args),
}));

import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import { createInputTools } from "@/lib/ai/tools/input-tools";
import { createBatteryTools } from "@/lib/ai/tools/battery-tools";
import { createRecommendationTools } from "@/lib/ai/tools/recommendation-tools";
import { createDesignTools } from "@/lib/ai/tools/design-tools";
import {
  withProjectHeldInputs, loadProjectRecord, sizingTemperatureC, dropHeldFields, normaliseFieldKey,
} from "@/lib/ai/tools/project-held-inputs";
import { buildProjectRecord, type ProjectRecord } from "@/lib/ai/project-record";
import { hydrateIEEE485FromProject, type IEEE485Hydration } from "@/lib/project-context/calculator-hydrate";
import type { D1Database } from "@/lib/cloudflare-types";
import type { AIEnv } from "@/lib/ai/provider";
import type { ProjectContext } from "@/lib/project-context/types";
import type { DocumentedDutyCycle } from "@/lib/project-documents/documented-loads";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
type Parseable = { safeParse: (v: unknown) => { success: boolean } };
interface Wrapped { inputSchema: Parseable; execute: Exec }

const MODEL_INPUT = { totalLoadWatts: 2500, autonomyMinutes: 480 };
const OPTS = { toolCallId: "t1", messages: [] };
const ZR108: ProjectRecord = {
  projectId: "p-542", sources: {}, ieee485: null, h2Vent: null, selectedBattery: null, room: null, altitudeM: null,
  values: {
    systemVoltageV: 108, chemistryPreference: "VRLA", backupTimeMinutes: 480, temperatureRangeC: { min: 15, max: 30 },
    sizingTemperatureC: 15, designMarginFactor: 1.15, agingFactor: 1.25,
  },
};

function setup(record: ProjectRecord | null, result: unknown = { requiredCapacityAh: 320 }) {
  const real = createCalculationTools({ ANTHROPIC_API_KEY: "k", DB: {} } as unknown as AIEnv, testActor()).calculateIEEE485;
  const inner = vi.fn(async (_input: unknown, _options: unknown) => result);
  const tools = { calculateIEEE485: { ...real, execute: inner } };
  const wrapped = withProjectHeldInputs(tools, async () => record).calculateIEEE485 as unknown as Wrapped;
  return { real, inner, wrapped };
}

describe("withProjectHeldInputs (EBATT-542 Sprint 3)", () => {
  it("should let the model omit held keys in a project chat", () => {
    const { real, wrapped } = setup(ZR108);
    expect(wrapped.inputSchema.safeParse(MODEL_INPUT).success).toBe(true);
    expect((real.inputSchema as unknown as Parseable).safeParse(MODEL_INPUT).success).toBe(false);
  });

  it("should fill voltage, chemistry, temperature basis, margin and aging from the record", async () => {
    const { inner, wrapped } = setup(ZR108);
    const out = await wrapped.execute(MODEL_INPUT, OPTS);
    expect(inner.mock.calls[0][0]).toMatchObject({
      systemVoltage: 108, batteryType: "VRLA", temperature: 15, designMargin: 1.15, agingFactor: 1.25, autonomyMinutes: 480,
    });
    expect(out.projectBasis).toEqual({
      fromProject: ["systemVoltage", "batteryType", "temperature", "designMargin", "agingFactor"], overridden: [], floors: [],
    });
  });

  // D-4: a what-if value wins once the user confirmed it (EBATT-559), and is reported (Sprint 3 review M-1).
  it("should keep and report a confirmed model temperature over the project's (#1239 part 3)", async () => {
    const { inner, wrapped } = setup(ZR108);
    const out = await wrapped.execute({ ...MODEL_INPUT, temperature: 25, systemVoltage: 108, confirmOverride: ["temperature"] }, OPTS);
    expect(inner.mock.calls[0][0]).toMatchObject({ temperature: 25, systemVoltage: 108 });
    expect("confirmOverride" in (inner.mock.calls[0][0] as object)).toBe(false);
    expect((out.projectBasis as { overridden: unknown }).overridden).toEqual([{ key: "temperature", project: 15, used: 25 }]);
  });

  it("should restore the original defaults for keys the project does not hold", async () => {
    const { inner, wrapped } = setup({ ...ZR108, values: { systemVoltageV: 108, chemistryPreference: "VRLA" } });
    await wrapped.execute(MODEL_INPUT, OPTS);
    const args = inner.mock.calls[0][0] as Record<string, unknown>;
    expect(args).toMatchObject({ temperature: 25, systemVoltage: 108 });
    // EBATT-914: designMargin has no schema default any more (the per-chemistry
    // resolver owns it), so an unheld project leaves the key absent.
    expect(args.designMargin).toBeUndefined();
    expect(args.agingFactor).toBeUndefined();
  });

  it("should name only the missing keys when the project holds nothing", async () => {
    const { inner, wrapped } = setup(null);
    const out = await wrapped.execute(MODEL_INPUT, OPTS);
    const error = String(out.error);
    expect(error).toMatch(/systemVoltage/);
    expect(error).toMatch(/batteryType/);
    expect(error).not.toMatch(/temperature|designMargin/);
    // EBATT-BUGFIX-2475 (#2475): the refusal carries the needsInput marker and the same paths,
    // so the card can ask for input while the model keeps the exact instruction above.
    expect(out.needsInput).toBe(true);
    expect(out.missing).toEqual(["systemVoltage", "batteryType"]);
    expect(inner).not.toHaveBeenCalled();
  });

  it("should return a non-object output without projectBasis", async () => {
    const { wrapped } = setup(ZR108, "plain text");
    expect(await wrapped.execute(MODEL_INPUT, OPTS)).toBe("plain text");
  });

  it("should return tools without a rule by identity", () => {
    const foo = { execute: vi.fn() };
    expect(withProjectHeldInputs({ foo }, async () => ZR108).foo).toBe(foo);
  });

  it("should fill loadProfileSteps from the saved profile and not a scalar total", async () => {
    const steps = [
      { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
      { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
      { durationMinutes: 1, loadKw: 13.3002, label: "479-480min" },
    ];
    const record: ProjectRecord = { ...ZR108, values: { ...ZR108.values, loadProfile: { presetId: null, steps } } };
    const { inner, wrapped } = setup(record);
    const out = await wrapped.execute({}, OPTS);
    expect(inner.mock.calls[0][0]).toMatchObject({ loadProfileSteps: steps });
    expect((inner.mock.calls[0][0] as Record<string, unknown>).totalLoadWatts).toBeUndefined();
    expect((out.projectBasis as { fromProject: string[] }).fromProject).toContain("loadProfileSteps");
  });

  it("should accept an empty input when the project holds a profile", () => {
    const record: ProjectRecord = { ...ZR108, values: { ...ZR108.values, loadProfile: { presetId: null, steps: [
      { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
    ] } } };
    const { wrapped } = setup(record);
    expect(wrapped.inputSchema.safeParse({}).success).toBe(true);
  });
});

describe("sizingTemperatureC (D-7 parity)", () => {
  const DEFAULTS: IEEE485Hydration = {
    batteryType: "vrla", industry: "dataCenter", systemVoltage: "48", temperature: "25", designMargin: "1.15", loads: [],
  };
  const sizing = (t: number | null) => ({
    sizingTemperatureC: t, designMarginFactor: null, agingFactor: null, endOfDischargeVpc: null, designLifeYears: null,
  });
  const pc = (partial: Record<string, unknown>): ProjectContext =>
    ({ id: "p", stage: 9, name: "t", application: null, ...partial }) as unknown as ProjectContext;

  it.each([
    ["basis only", pc({ sizingInputs: sizing(15) })],
    ["range only", pc({ temperatureRangeC: { min: 10, max: 30 } })],
    ["basis 15 + range 10-30", pc({ sizingInputs: sizing(15), temperatureRangeC: { min: 10, max: 30 } })],
  ])("should match the IEEE 485 calculator pre-fill for %s", (_name, project) => {
    const expected = Number(hydrateIEEE485FromProject(project, DEFAULTS).temperature);
    expect(sizingTemperatureC(buildProjectRecord(project))).toBe(expected);
  });
});

describe("loadProjectRecord", () => {
  const DOCUMENTED: DocumentedDutyCycle = {
    voltageV: 108, continuousLoadKw: 2.5002,
    periods: [{ label: "0-1min", startMinute: 0, endMinute: 1, amps: 73.15, loadKw: 7.9002 }],
    momentary: [{ label: "CB tripping", loadKw: 5.4, startMinute: 0, durationMinutes: 1 }],
  };

  it("should attach documentedLoads beside the built record", async () => {
    mockGetProjectContext.mockResolvedValueOnce({
      id: "p-542", stage: 9, name: "t", application: null, systemVoltageV: 108,
      chemistryPreference: "VRLA", loadProfile: { presetId: null, steps: [] },
    });
    mockLoadDocumentedDutyCycle.mockResolvedValueOnce(DOCUMENTED);
    const record = await loadProjectRecord({} as D1Database, "p-542", "u1");
    expect(record?.projectId).toBe("p-542");
    expect(record?.documentedLoads).toEqual(DOCUMENTED);
    expect(mockLoadDocumentedDutyCycle).toHaveBeenCalledWith({}, "p-542", "u1");
  });

  it("should return null and log when getProjectContext throws", async () => {
    mockGetProjectContext.mockRejectedValueOnce(new Error("D1 down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await loadProjectRecord({} as D1Database, "p-542", "u1")).toBeNull();
      expect(log.mock.calls[0][0]).toContain("project_record_load_error");
    } finally {
      log.mockRestore();
    }
  });
});

const ZR108_FULL: ProjectRecord = {
  ...ZR108,
  values: {
    ...ZR108.values, application: "substation", redundancy: "2N", standards: ["IEEE-485"],
    loadProfile: { presetId: null, steps: [
      { durationMinutes: 1, loadKw: 6, label: "breaker trip" },
      { durationMinutes: 478, loadKw: 2.5, label: "continuous" },
      { durationMinutes: 1, loadKw: 4, label: "breaker close" },
    ] },
  },
  ieee485: { requiredCellCapacityAh: 320, cellsInSeries: 54, designMargin: 1.15, agingFactor: 1.25, temperatureFactor: 1.04 },
  h2Vent: { hydrogenProductionM3h: 0.0118, ventilationFlowM3h: 2.95, airChangesPerHour: 0.0205 },
  room: { lengthM: 6, widthM: 8, heightM: 3 },
};
const J11_LABELS = [
  "Total Continuous Load", "Required Backup Duration", "Momentary Peak Load (optional)",
  "Momentary Duration (if applicable)", "Ambient Temperature", "Design Margin", "Aging Factor (optional)",
];
const form = (labels: string[]) => ({
  mode: "fields", title: "Sizing inputs",
  fields: labels.map((label, i) => ({ id: `f${i + 1}`, label, type: "number" })),
});

/** The real form tool, wrapped the way route.ts wraps the project lane. */
function formTool(record: ProjectRecord): Wrapped {
  const inner = createInputTools({ ANTHROPIC_API_KEY: "k", DB: {} } as unknown as AIEnv).requestStructuredInput;
  return withProjectHeldInputs({ requestStructuredInput: inner }, async () => record)
    .requestStructuredInput as unknown as Wrapped;
}
type FormOut = { fields: Array<{ id: string; label: string }>; heldFromProject?: Array<{ label: string; value: string }> };

describe("requestStructuredInput drops held fields (EBATT-542 Sprint 4)", () => {
  it("should drop all seven J11 reply-1 fields the project holds", async () => {
    const out = (await formTool(ZR108_FULL).execute(form(J11_LABELS), OPTS)) as unknown as FormOut;
    expect(out.fields).toEqual([]);
    expect(out.heldFromProject).toHaveLength(7);
    expect(out.heldFromProject).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Ambient Temperature", value: "15 °C" }),
      expect.objectContaining({ label: "Required Backup Duration", value: "480 min" }),
      expect.objectContaining({ label: "Design Margin", value: "1.15" }),
    ]));
  });

  it("should keep only loadType from the ieee485_sizing template", async () => {
    const input = { mode: "fields", title: "Sizing", template: "ieee485_sizing" };
    const out = (await formTool(ZR108_FULL).execute(input, OPTS)) as unknown as FormOut;
    expect(out.fields.map((f) => f.id)).toEqual(["loadType"]);
    expect(out.heldFromProject).toHaveLength(10);
  });

  it("should return the form unchanged on an empty record", async () => {
    const empty: ProjectRecord = { ...ZR108_FULL, values: {}, ieee485: null, h2Vent: null, room: null };
    const out = (await formTool(empty).execute(form(J11_LABELS), OPTS)) as unknown as FormOut;
    expect(out.fields).toHaveLength(7);
    expect("heldFromProject" in out).toBe(false);
  });

  it("should keep fields the project does not hold (J11 reply 3)", async () => {
    const input = form(["Charging Current per String", "Site Altitude", "Operating Temperature"]);
    const out = (await formTool(ZR108_FULL).execute(input, OPTS)) as unknown as FormOut;
    expect(out.fields.map((f) => f.label)).toEqual(["Charging Current per String", "Site Altitude"]);
    expect(out.heldFromProject).toEqual([{ id: "f3", label: "Operating Temperature", value: "15–30 °C" }]);
  });

  it("should strip parenthesised text when normalising and pass a choice form by identity", () => {
    expect(normaliseFieldKey("Momentary Peak Load (optional)")).toBe("momentarypeakload");
    const choiceOut = { mode: "choice", title: "t", choices: [{ label: "VRLA", value: "VRLA" }] };
    expect(dropHeldFields(choiceOut, ZR108_FULL)).toBe(choiceOut);
  });

  it("should keep a form field whose id normalises to 'constructor', an Object.prototype key (L-1)", () => {
    const out = { mode: "fields", title: "t", fields: [{ id: "constructor", label: "Constructor", type: "text" }] };
    expect(dropHeldFields(out, ZR108_FULL)).toBe(out);
  });
});

const ZR108_S5: ProjectRecord = { ...ZR108_FULL, values: { ...ZR108_FULL.values, endOfDischargeVpc: 1.85 } };
const ENV = { ANTHROPIC_API_KEY: "k", DB: {} } as unknown as AIEnv;

/** The real factory tool with a spy execute, wrapped the way route.ts wraps the project lane. */
function wrapReal(tools: Record<string, unknown>, name: string, record: ProjectRecord) {
  const inner = vi.fn(async (_input: unknown, _options: unknown) => ({ ok: true }));
  const t = { ...(tools[name] as object), execute: inner };
  const wrapped = withProjectHeldInputs({ [name]: t }, async () => record)[name] as unknown as Wrapped;
  return { inner, wrapped, arg: () => inner.mock.calls[0][0] as Record<string, unknown> };
}
const basisOf = (out: Record<string, unknown>) => out.projectBasis as { fromProject: string[]; floors: unknown[] };

describe("selection and ventilation take the project's values (EBATT-542 Sprint 5)", () => {
  it("should raise recommendBatteries' capacity to the saved IEEE 485 requirement", async () => {
    const low = wrapReal(createBatteryTools(ENV, testActor()), "recommendBatteries", ZR108_S5);
    const out = await low.wrapped.execute({ requiredCapacityAh: 100 }, OPTS);
    expect(low.arg().requiredCapacityAh).toBe(320);
    expect(basisOf(out).floors).toEqual([{ key: "requiredCapacityAh", given: 100, floor: 320 }]);
    const high = wrapReal(createBatteryTools(ENV, testActor()), "recommendBatteries", ZR108_S5);
    const outHigh = await high.wrapped.execute({ requiredCapacityAh: 400 }, OPTS);
    expect(high.arg().requiredCapacityAh).toBe(400);
    expect(basisOf(outHigh).floors).toEqual([]);
  });

  it("should fill recommendBatteries from the project, and name capacity when neither is held", async () => {
    const full = wrapReal(createBatteryTools(ENV, testActor()), "recommendBatteries", ZR108_S5);
    await full.wrapped.execute({}, OPTS);
    expect(full.arg()).toMatchObject({
      systemVoltage: 108, chemistry: "VRLA", dischargeTimeMinutes: 480, endVoltagePerCell: 1.85, requiredCapacityAh: 320,
    });
    const bare = wrapReal(createBatteryTools(ENV, testActor()), "recommendBatteries", ZR108);
    const out = await bare.wrapped.execute({}, OPTS);
    expect(String(out.error)).toMatch(/requiredCapacityAh/);
    expect(bare.inner).not.toHaveBeenCalled();
  });

  it("should fill advancedBatterySearch's floor, application and site temperatures", async () => {
    const s = wrapReal(createBatteryTools(ENV, testActor()), "advancedBatterySearch", ZR108_S5);
    await s.wrapped.execute({ systemVoltage: 108 }, OPTS);
    expect(s.arg()).toMatchObject({
      minCapacityAh: 320, applicationType: "substation", temperatureMin: 15, temperatureMax: 30, backupTimeMinutes: 480,
    });
  });

  it("should fill recommendProjectBatteries' requirements", async () => {
    const s = wrapReal(createRecommendationTools(ENV, testActor("u")), "recommendProjectBatteries", ZR108_S5);
    await s.wrapped.execute({ requirements: {} }, OPTS);
    expect(s.arg().requirements).toMatchObject({
      requiredCapacityAh: 320, dcVoltage: 108, backupDuration: { hours: 8, minutes: 0 }, projectType: "substation",
    });
  });

  it.each([
    ["designVentilationSystem", () => createCalculationTools(ENV, testActor())],
    ["runVentilationDesign", () => createDesignTools(ENV, testActor("u"), "p")],
  ])("should fill %s from the project and name only altitude when it is missing", async (name, make) => {
    const missing = await wrapReal(make(), name, ZR108_S5).wrapped.execute({}, OPTS);
    expect(String(missing.error)).toMatch(/altitudeMeters/);
    expect(String(missing.error)).not.toMatch(/hydrogenProductionRate|ventilationFlow|roomHeight|temperatureCelsius/);
    const s = wrapReal(make(), name, ZR108_S5);
    await s.wrapped.execute({ altitudeMeters: 0 }, OPTS);
    expect(s.arg()).toMatchObject({ hydrogenProductionRate: 0.0118, ventilationFlow: 2.95, roomHeight: 3, temperatureCelsius: 30 });
  });

  it("should fill calculateH2Zones' room and H2 inputs but keep zone and ports required", async () => {
    const s = wrapReal(createCalculationTools(ENV, testActor()), "calculateH2Zones", ZR108_S5);
    const modelInput = { batteryZone: { x: 1, y: 1, width: 2, depth: 1 }, ventilationPorts: [] };
    expect(s.wrapped.inputSchema.safeParse(modelInput).success).toBe(true);
    expect(s.wrapped.inputSchema.safeParse({}).success).toBe(false);
    await s.wrapped.execute(modelInput, OPTS);
    expect(s.arg()).toMatchObject({
      room: { length: 6, width: 8, height: 3 }, hydrogenProductionRate: 0.0118, airChangesPerHour: 0.0205,
    });
  });
});

const WHATIF_STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
  { durationMinutes: 359, loadKw: 2.5002, label: "1-360min" },
];
const FULL_STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
  { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
  { durationMinutes: 1, loadKw: 13.3002, label: "479-480min" },
];
const GAP_STEPS = [{ ...FULL_STEPS[0], loadKw: 2.5002 }, FULL_STEPS[1], FULL_STEPS[2]];
const DOC_CLOSE: DocumentedDutyCycle = {
  voltageV: 108, continuousLoadKw: 2.5002, periods: [],
  momentary: [{ label: "Breaker close", loadKw: 10.8, startMinute: 479, durationMinutes: 1 }],
};
const DOC_TRIP: DocumentedDutyCycle = {
  voltageV: 108, continuousLoadKw: 2.5002, periods: [],
  momentary: [{ label: "CB tripping", loadKw: 5.4, startMinute: 0, durationMinutes: 1 }],
};
const DOC_FULL: DocumentedDutyCycle = {
  voltageV: 108, continuousLoadKw: 2.5002,
  periods: [
    { label: "0-1min", startMinute: 0, endMinute: 1, amps: 73.15, loadKw: 7.9002 },
    { label: "1-479min", startMinute: 1, endMinute: 479, amps: 23.15, loadKw: 2.5002 },
    { label: "479-480min", startMinute: 479, endMinute: 480, amps: 123.15, loadKw: 13.3002 },
  ],
  momentary: [{ label: "CB tripping", loadKw: 5.4, startMinute: 0, durationMinutes: 1 }],
};
const recordFor = (steps: typeof FULL_STEPS, documentedLoads: DocumentedDutyCycle, backupTimeMinutes = 480): ProjectRecord => ({
  ...ZR108, documentedLoads,
  values: { ...ZR108.values, backupTimeMinutes, loadProfile: { presetId: null, steps } },
});

describe("wrapper guard notes and refusal (EBATT-980)", () => {
  it("should merge the guard's exclusion notes into a successful result and keep projectBasis", async () => {
    const { inner, wrapped } = setup(recordFor(WHATIF_STEPS, DOC_CLOSE, 360));
    const out = await wrapped.execute({}, OPTS);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(out.documentedLoadExclusions).toHaveLength(1);
    expect(String(out.projectBasisNote)).toContain("Left out of this sizing");
    expect(String(out.projectBasisNote)).toContain("Breaker close");
    const fromProject = (out.projectBasis as { fromProject: string[] }).fromProject;
    expect(fromProject).toContain("autonomyMinutes");
    expect(fromProject).toContain("loadProfileSteps");
  });

  it("should refuse before execute on an in-span gap", async () => {
    const { inner, wrapped } = setup(recordFor(GAP_STEPS, DOC_TRIP));
    const out = await wrapped.execute({}, OPTS);
    expect(inner).not.toHaveBeenCalled();
    expect(out.needsInput).toBe(true);
    expect(out.missing).toEqual(["documentedLoad"]);
    expect(String(out.error)).toContain("Ask the user to add it");
    expect(String(out.detail)).toContain("CB tripping");
  });

  it("should not merge guard notes into an error result", async () => {
    const { wrapped } = setup(recordFor(WHATIF_STEPS, DOC_CLOSE, 360), { error: "boom" });
    const out = await wrapped.execute({}, OPTS);
    expect(out).toEqual({ error: "boom", projectBasis: expect.any(Object) });
    expect("documentedLoadExclusions" in out).toBe(false);
    expect(out.projectBasisNote).toBeUndefined();
  });

  it("should pass a non-object output through unchanged", async () => {
    const { wrapped } = setup(recordFor(WHATIF_STEPS, DOC_CLOSE, 360), "plain text");
    expect(await wrapped.execute({}, OPTS)).toBe("plain text");
  });

  it("should join the override note and the exclusion note", async () => {
    const { wrapped } = setup(recordFor(WHATIF_STEPS, DOC_CLOSE, 480));
    const out = await wrapped.execute({ autonomyMinutes: 360, confirmOverride: ["autonomyMinutes"] }, OPTS);
    expect(String(out.projectBasisNote)).toContain("Used backup time");
    expect(String(out.projectBasisNote)).toContain("Left out of this sizing");
  });

  it("should add no exclusion note on a complete 8-hour sizing", async () => {
    const { wrapped } = setup(recordFor(FULL_STEPS, DOC_FULL));
    const out = await wrapped.execute({}, OPTS);
    expect("documentedLoadExclusions" in out).toBe(false);
    expect(out.projectBasisNote).toBeUndefined();
  });
});
