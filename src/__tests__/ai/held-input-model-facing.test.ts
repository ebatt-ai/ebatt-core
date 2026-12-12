/**
 * EBATT-553 (#1239): in a project chat the model is shown held keys with no default and an
 * "omit" instruction, and a model value that overrides a held one is written for the user as
 * `projectBasisNote`. T1/T2 read the JSON schema the AI SDK sends the provider (real `asSchema`);
 * T4/T5 run the wrapper over the real calculateIEEE485 schema with a spy execute.
 * EBATT-559 Sprint 1 (#1239 part 3): the confirmOverride contract (T3-T7); overrides run on the confirmed path.
 */
import { describe, it, expect, vi } from "vitest";
import type { FlexibleSchema } from "ai";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({ calculateIEEE485BatterySize: vi.fn(() => null) }));
vi.mock("ai", () => ({ tool: (t: unknown) => t }));

import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import { createBatteryTools } from "@/lib/ai/tools/battery-tools";
import { createDesignTools } from "@/lib/ai/tools/design-tools";
import { createRecommendationTools } from "@/lib/ai/tools/recommendation-tools";
import {
  withProjectHeldInputs, fillFrom, HELD_INPUT_RULES, HELD_KEY_NOTE, OVERRIDE_LABELS, overrideNote,
} from "@/lib/ai/tools/project-held-inputs";
import {
  CONFIRM_OVERRIDE_NOTE, confirmChoices, confirmationRequest, isNeedsConfirmation, isNeedsInput, missingInputLabel,
  pendingOverrides, sameHeldValue, splitConfirm,
} from "@/lib/ai/tools/held-input-model-facing";
import type { ProjectRecord } from "@/lib/ai/project-record";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
interface Wrapped { inputSchema: unknown; execute: Exec }
interface JsonProp { default?: unknown; description?: string; type?: string; items?: { enum?: string[] } }
interface ProviderSchema { properties: Record<string, JsonProp>; required?: string[] }

const ENV = { ANTHROPIC_API_KEY: "k", DB: {} } as unknown as AIEnv;
const OPTS = { toolCallId: "t1", messages: [] };
const MODEL_INPUT = { totalLoadWatts: 2500, autonomyMinutes: 480 };
const NOTE_25_15 = "Used sizing temperature 25 °C instead of the project's 15 °C.";
const ZR108: ProjectRecord = {
  projectId: "p-553", sources: {}, ieee485: null, h2Vent: null, selectedBattery: null, room: null, altitudeM: null,
  values: {
    systemVoltageV: 108, chemistryPreference: "VRLA", backupTimeMinutes: 480, temperatureRangeC: { min: 15, max: 30 },
    sizingTemperatureC: 15, designMarginFactor: 1.15, agingFactor: 1.25,
  },
};
/** A record that holds every value any fill reads. */
const FULL: ProjectRecord = {
  ...ZR108,
  values: { ...ZR108.values, application: "substation", endOfDischargeVpc: 1.85 },
  ieee485: { requiredCellCapacityAh: 320, cellsInSeries: 54, designMargin: 1.15, agingFactor: 1.25, temperatureFactor: 1.04 },
  h2Vent: { hydrogenProductionM3h: 0.0118, ventilationFlowM3h: 2.95, airChangesPerHour: 0.0205 },
  room: { lengthM: 6, widthM: 8, heightM: 3 },
  altitudeM: 0,
};

/** The JSON schema the AI SDK hands the provider for a tool's inputSchema. */
async function providerSchema(t: { inputSchema?: unknown }): Promise<ProviderSchema> {
  const { asSchema } = await vi.importActual<typeof import("ai")>("ai");
  return (await asSchema(t.inputSchema as FlexibleSchema).jsonSchema) as unknown as ProviderSchema;
}

function allTools(): Record<string, { inputSchema?: unknown }> {
  return { ...createCalculationTools(ENV, testActor()), ...createBatteryTools(ENV, testActor()), ...createDesignTools(ENV, testActor("u"), "p") } as
    unknown as Record<string, { inputSchema?: unknown }>;
}

function setup(record: ProjectRecord | null, result: unknown = { requiredCapacityAh: 320 }) {
  const real = createCalculationTools(ENV, testActor()).calculateIEEE485;
  const inner = vi.fn(async (_input: unknown, _options: unknown) => result);
  const tools = { calculateIEEE485: { ...real, execute: inner } };
  const wrapped = withProjectHeldInputs(tools, async () => record).calculateIEEE485 as unknown as Wrapped;
  return { inner, wrapped };
}

const HELD_RULES = Object.entries(HELD_INPUT_RULES).filter(([, r]) => (r.optional?.length ?? 0) > 0);

describe("model-facing schema in a project chat (EBATT-553 #1239 part 1)", () => {
  it("should cover the six wrapped tools that hold keys", () => {
    expect(HELD_RULES.map(([name]) => name)).toHaveLength(6);
  });

  it.each(HELD_RULES)("should show %s's held keys with no default and the omit instruction", async (name, rule) => {
    const tools = allTools();
    expect(tools[name]).toBeDefined();
    const wrapped = withProjectHeldInputs(tools, async () => ZR108)[name];
    const json = await providerSchema(wrapped);
    for (const key of rule.optional ?? []) {
      const prop = json.properties[key];
      expect(prop, key).toBeDefined();
      expect("default" in prop, `${key} default`).toBe(false);
      expect(prop.description, key).toContain(HELD_KEY_NOTE);
      expect(prop.description, key).not.toMatch(/\(([^)]*\b)?default\b/i);
      expect(json.required ?? [], key).not.toContain(key);
    }
  });

  it("should keep the defaults outside a project chat and on keys the project does not hold", async () => {
    const tools = allTools();
    const plain = await providerSchema(tools.calculateIEEE485);
    expect(plain.properties.temperature.default).toBe(25);
    // EBATT-914: designMargin no longer carries a 1.15 default — the per-chemistry
    // resolver owns it, so the plain schema must show no default at all.
    expect("default" in plain.properties.designMargin).toBe(false);
    const wrapped = await providerSchema(withProjectHeldInputs(tools, async () => ZR108).calculateIEEE485);
    expect(wrapped.properties.loadType.default).toBe("dc");
    // EBATT-962 §4.3: the profile path makes the scalar sizing inputs optional, so the
    // held schema must not require totalLoadWatts/autonomyMinutes; the new multi-event
    // and saved-profile properties are present instead.
    expect((wrapped.required ?? []).filter((key) => ["totalLoadWatts", "autonomyMinutes"].includes(key))).toEqual([]);
    expect(wrapped.properties.momentaryEvents).toBeDefined();
    expect(wrapped.properties.loadProfileSteps).toBeDefined();
  });
});

describe("projectBasisNote on an override (EBATT-553 #1239 part 2)", () => {
  it("should compute a confirmed model temperature and write the override for the user", async () => {
    const { inner, wrapped } = setup(ZR108);
    const out = await wrapped.execute({ ...MODEL_INPUT, temperature: 25, confirmOverride: ["temperature"] }, OPTS);
    expect(inner.mock.calls[0][0]).toMatchObject({ temperature: 25 });
    expect("confirmOverride" in (inner.mock.calls[0][0] as object)).toBe(false);
    expect(out.projectBasisNote).toBe(NOTE_25_15);
  });

  it("should write no note when nothing is overridden", async () => {
    const out = await setup(ZR108).wrapped.execute(MODEL_INPUT, OPTS);
    expect("projectBasisNote" in out).toBe(false);
    expect(out.projectBasis).toBeDefined();
  });

  it("should write no note on an error output but keep projectBasis", async () => {
    const input = { ...MODEL_INPUT, temperature: 25, confirmOverride: ["temperature"] };
    const out = await setup(ZR108, { error: "x" }).wrapped.execute(input, OPTS);
    expect("projectBasisNote" in out).toBe(false);
    expect(out.projectBasis).toBeDefined();
  });

  it("should format overrides in plain language and skip case-only differences", () => {
    expect(overrideNote([])).toBeNull();
    expect(overrideNote([
      { key: "designMargin", project: 1.15, used: 1.25 },
      { key: "batteryType", project: "VRLA", used: "vrla" },
      { key: "room", project: { length: 6, width: 8, height: 3 }, used: { length: 5, width: 8, height: 3 } },
    ])).toBe(
      "Used design margin 1.25 instead of the project's 1.15. Used room size 5 × 8 × 3 m instead of the project's 6 × 8 × 3 m.",
    );
  });

  it("should label every key a fill can take from the project", () => {
    const keys = new Set<string>();
    for (const rule of Object.values(HELD_INPUT_RULES)) {
      for (const key of rule.fill?.({}, FULL).basis.fromProject ?? []) keys.add(key);
    }
    expect(keys.size).toBeGreaterThan(0);
    const unlabelled = [...keys].filter((k) => !Object.prototype.hasOwnProperty.call(OVERRIDE_LABELS, k));
    expect(unlabelled).toEqual([]);
  });
});

/** D-559-1: the closed per-tool lists of sizing-basis keys. */
const GATED: Readonly<Record<string, readonly string[]>> = {
  calculateIEEE485: ["systemVoltage", "batteryType", "autonomyMinutes", "temperature", "designMargin", "agingFactor"],
  recommendBatteries: ["systemVoltage", "chemistry", "dischargeTimeMinutes", "endVoltagePerCell"],
  advancedBatterySearch: ["systemVoltage", "chemistry", "backupTimeMinutes"],
  recommendProjectBatteries: ["dcVoltage", "chemistryPreference", "backupDuration"],
};
const UNGATED_WRAPPED = ["designVentilationSystem", "runVentilationDesign", "calculateH2Zones"];
const T_15_25 = { key: "temperature", project: 15, proposed: 25 };

describe("confirmOverride contract (EBATT-559 #1239 part 3, Sprint 1)", () => {
  it("should gate only the sizing-basis keys each tool fills from the project (T3)", () => {
    for (const [name, keys] of Object.entries(GATED)) {
      const rule = HELD_INPUT_RULES[name];
      expect(rule.confirm, name).toEqual(keys);
      const fromProject = rule.fill!({}, FULL).basis.fromProject;
      for (const key of keys) {
        expect(fromProject, `${name}.${key}`).toContain(key);
        expect(Object.prototype.hasOwnProperty.call(OVERRIDE_LABELS, key), key).toBe(true);
      }
    }
    for (const name of [...UNGATED_WRAPPED, "requestStructuredInput"]) expect(HELD_INPUT_RULES[name].confirm, name).toBeUndefined();
  });

  it("should show confirmOverride as an optional closed enum on the gated tools only (T4)", async () => {
    const tools = { ...allTools(), ...createRecommendationTools(ENV, testActor("u")) } as Record<string, { inputSchema?: unknown }>;
    const wrapped = withProjectHeldInputs(tools, async () => ZR108);
    for (const [name, keys] of Object.entries(GATED)) {
      const json = await providerSchema(wrapped[name]);
      const prop = json.properties.confirmOverride;
      expect(prop, name).toBeDefined();
      expect(prop.type, name).toBe("array");
      expect([...(prop.items?.enum ?? [])].sort(), name).toEqual([...keys].sort());
      expect(prop.description, name).toBe(CONFIRM_OVERRIDE_NOTE);
      expect(json.required ?? [], name).not.toContain("confirmOverride");
    }
    for (const name of UNGATED_WRAPPED) {
      expect((await providerSchema(wrapped[name])).properties.confirmOverride, name).toBeUndefined();
    }
    expect((await providerSchema(tools.calculateIEEE485)).properties.confirmOverride).toBeUndefined();
  });

  it("should leave only unconfirmed, non-case-only overrides on gated keys pending (T5)", () => {
    const gated = GATED.calculateIEEE485;
    const temp = { key: "temperature", project: 15, used: 25 };
    expect(pendingOverrides([temp], gated, [])).toEqual([T_15_25]);
    expect(pendingOverrides([temp], gated, ["temperature"])).toEqual([]);
    expect(pendingOverrides([{ key: "temperatureCelsius", project: 30, used: 40 }], gated, [])).toEqual([]);
    expect(pendingOverrides([{ key: "batteryType", project: "VRLA", used: "vrla" }], gated, [])).toEqual([]);
    const margin = { key: "designMargin", project: 1.15, used: 1.25 };
    expect(pendingOverrides([temp, margin], gated, ["temperature"])).toEqual([{ key: "designMargin", project: 1.15, proposed: 1.25 }]);
  });

  it("should compare held objects regardless of key order and strip the confirm flag (T6)", () => {
    const held = { backupDuration: { hours: 8, minutes: 0 } };
    expect(fillFrom({ backupDuration: { minutes: 0, hours: 8 } }, held).basis.overridden).toEqual([]);
    expect(fillFrom({ backupDuration: { hours: 4, minutes: 0 } }, held).basis.overridden).toHaveLength(1);
    expect(sameHeldValue({ hours: 8, minutes: 0 }, { minutes: 0, hours: 8 })).toBe(true);
    expect(sameHeldValue(5, "5")).toBe(false);
    expect(splitConfirm({ a: 1, confirmOverride: ["x", 2] })).toEqual({ input: { a: 1 }, confirmed: ["x"] });
    expect(splitConfirm("s").input).toBe("s");
  });

  it("should word the question and both replies exactly (T7)", () => {
    expect(confirmChoices([T_15_25])).toEqual({
      use: "Use sizing temperature 25 °C for this calculation",
      keep: "Keep the project's sizing temperature 15 °C",
    });
    expect(confirmationRequest([T_15_25]).message).toBe(
      "Not calculated: sizing temperature 25 °C differs from the project's 15 °C. Ask the user whether to " +
      "\"Use sizing temperature 25 °C for this calculation\" or \"Keep the project's sizing temperature 15 °C\". " +
      "Call again with confirmOverride [\"temperature\"] only after the user explicitly agrees in this conversation; " +
      "to keep the project's values, call again without temperature. Never set confirmOverride on your own.",
    );
    expect(confirmChoices([
      { key: "systemVoltage", project: 108, proposed: 125 },
      { key: "backupDuration", project: { hours: 8, minutes: 0 }, proposed: { hours: 4, minutes: 0 } },
    ]).use).toBe("Use system voltage 125 V and backup time 4 h 0 min for this calculation");
  });

  it("should recognise a needsConfirmation output and nothing else (T7)", () => {
    expect(isNeedsConfirmation(confirmationRequest([T_15_25]))).toBe(true);
    expect(isNeedsConfirmation({ needsConfirmation: true })).toBe(false);
    expect(isNeedsConfirmation(null)).toBe(false);
    expect(isNeedsConfirmation("x")).toBe(false);
  });
});

describe("missing-input card wording (EBATT-BUGFIX-2475)", () => {
  it("should name every key a refusal can report in the user's words", () => {
    expect(missingInputLabel("batteryType")).toBe("battery chemistry");
    expect(missingInputLabel("chemistry")).toBe("battery chemistry");
    expect(missingInputLabel("totalLoadWatts")).toBe("total load");
    expect(missingInputLabel("requiredCapacityAh")).toBe("required capacity");
    expect(missingInputLabel("room")).toBe("room size");
    expect(missingInputLabel("room.height")).toBe("room height");
    expect(missingInputLabel("batteryZone")).toBe("battery zone");
    expect(missingInputLabel("ventilationPorts")).toBe("ventilation ports");
    expect(missingInputLabel("altitudeMeters")).toBe("site altitude");
    expect(missingInputLabel("hydrogenProductionRate")).toBe("hydrogen production");
    expect(missingInputLabel("systemVoltage")).toBe("system voltage");
    expect(missingInputLabel("dischargeTimeMinutes")).toBe("backup time");
    expect(missingInputLabel("airChangesPerHour")).toBe("air changes per hour");
    expect(missingInputLabel("(input)")).toBe("input");
  });

  it("should recognise a needsInput output and nothing else (RA-2475c)", () => {
    expect(isNeedsInput({ needsInput: true, missing: ["batteryType"], error: "x" })).toBe(true);
    expect(isNeedsInput({ needsInput: true })).toBe(false);
    expect(isNeedsInput({ needsInput: true, missing: "batteryType" })).toBe(false);
    expect(isNeedsInput({ error: "boom" })).toBe(false);
    expect(isNeedsInput(confirmationRequest([T_15_25]))).toBe(false);
    expect(isNeedsInput(null)).toBe(false);
  });
});
