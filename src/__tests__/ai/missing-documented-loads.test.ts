/**
 * EBATT-962 Sprint 5 (§4.9): a document-stated load the saved profile misses refuses before the
 * engine runs. The inner tool is the real calculateIEEE485 schema with a spy execute; no D1.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({ calculateIEEE485BatterySize: vi.fn(() => null) }));
vi.mock("ai", () => ({ tool: (t: unknown) => t }));

import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import { withProjectHeldInputs } from "@/lib/ai/tools/project-held-inputs";
import type { ProjectRecord } from "@/lib/ai/project-record";
import type { DocumentedDutyCycle } from "@/lib/project-documents/documented-loads";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
interface Wrapped { execute: Exec }

const STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
  { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
  { durationMinutes: 1, loadKw: 13.3002, label: "479-480min" },
];
const MISSING_STEPS = [{ ...STEPS[0], loadKw: 2.5002 }, STEPS[1], STEPS[2]];
const DOCUMENTED: DocumentedDutyCycle = {
  voltageV: 108,
  continuousLoadKw: 2.5002,
  periods: [
    { label: "0-1min", startMinute: 0, endMinute: 1, amps: 73.15, loadKw: 7.9002 },
    { label: "1-479min", startMinute: 1, endMinute: 479, amps: 23.15, loadKw: 2.5002 },
    { label: "479-480min", startMinute: 479, endMinute: 480, amps: 123.15, loadKw: 13.3002 },
  ],
  momentary: [{ label: "CB tripping", loadKw: 5.4, startMinute: 0, durationMinutes: 1 }],
};
const OPTS = { toolCallId: "t1", messages: [] };

const record = (steps: typeof STEPS, documentedLoads?: DocumentedDutyCycle | null): ProjectRecord => ({
  projectId: "p-962",
  sources: {},
  ieee485: null,
  h2Vent: null,
  selectedBattery: null,
  room: null,
  altitudeM: null,
  documentedLoads,
  values: {
    systemVoltageV: 108,
    chemistryPreference: "VRLA",
    backupTimeMinutes: 480,
    temperatureRangeC: { min: 15, max: 30 },
    sizingTemperatureC: 15,
    designMarginFactor: 1.15,
    agingFactor: 1.25,
    loadProfile: { presetId: null, steps },
  },
});

function setup(rec: ProjectRecord, result: unknown = { requiredCapacityAh: 320 }) {
  const real = createCalculationTools({ ANTHROPIC_API_KEY: "k", DB: {} } as unknown as AIEnv, testActor()).calculateIEEE485;
  const inner = vi.fn(async (_input: unknown, _options: unknown) => result);
  const wrapped = withProjectHeldInputs(
    { calculateIEEE485: { ...real, execute: inner } },
    async () => rec,
  ).calculateIEEE485 as unknown as Wrapped;
  return { inner, wrapped };
}

describe("calculateIEEE485 refuses an incomplete documented cycle (EBATT-962 Sprint 5)", () => {
  it("should refuse without calling the engine when a document-stated load is missing", async () => {
    const { inner, wrapped } = setup(record(MISSING_STEPS, DOCUMENTED));
    const out = await wrapped.execute({}, OPTS);
    expect(out.needsInput).toBe(true);
    expect(out.missing).toEqual(["documentedLoad"]);
    expect(String(out.error)).toContain("CB tripping");
    expect(String(out.error)).toContain("A missing");
    expect(String(out.detail)).toContain("CB tripping");
    expect(String(out.detail)).not.toContain("Ask the user");
    expect(inner).not.toHaveBeenCalled();
  });

  it("should size from the filled profile when the cycle is complete", async () => {
    const { inner, wrapped } = setup(record(STEPS, DOCUMENTED));
    await wrapped.execute({}, OPTS);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(inner.mock.calls[0][0]).toMatchObject({ loadProfileSteps: STEPS });
  });

  it("should call the engine unchanged when the project has no documented cycle", async () => {
    const { inner, wrapped } = setup(record(MISSING_STEPS));
    await wrapped.execute({}, OPTS);
    expect(inner).toHaveBeenCalledTimes(1);
  });
});
