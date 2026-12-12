/**
 * EBATT-542 §8.A legs RA-542g (recommendBatteries floored to the saved requirement), RA-542h
 * (advancedBatterySearch floored) and RA-542i (ventilation filled from the project), for
 * scripts/verify-ebatt-542-assistant-held-values-runtime.ts. Split out only to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedent scripts/lib/ebatt-542-form-quote-legs.ts).
 *
 * Every leg builds the REAL tool factories and wraps them as route.ts wraps the project lane,
 * over real local D1. RA-542g/h rank the three seeded 12 V catalogue rows below and each carries
 * a non-vacuity check against the unwrapped tool. RA-542i reads the ventilation result back
 * through the preview's POST /api/v1/ventilation/design.
 */
import { localDb } from "./ebatt-542-local-d1";
import { probeFetch } from "./probe-fetch";
import type { LegContext } from "./ebatt-542-form-quote-legs";
import type { AIEnv } from "../../src/lib/ai/provider";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
type Candidate = { battery: { id: number; nominal_capacity_ah: number }; configuration: { stringsInParallel: number; providedCapacityAh: number } };
type Basis = { fromProject?: string[]; floors?: Array<{ key: string; given: number | null; floor: number }> };

const OPTS = { toolCallId: "ra542", messages: [] };
const env = (): AIEnv => ({ ANTHROPIC_API_KEY: "", DB: localDb() }) as unknown as AIEnv;
/** The fixture's saved IEEE 485 requirement (ieee485_result_json.requiredCellCapacity). */
const REQUIRED_AH = 320;

const MANUFACTURER_ID = 5420000;
const MANUFACTURER = "EBATT-542 Fixture Co";
/** 12 V VRLA monoblocs: 9 in series make 108 V. Capacities stay below 320 Ah so an unfloored call ranks under it. */
const CATALOGUE = [
  { id: 5420001, model: "EBATT-542 12V100", ah: 100 },
  { id: 5420002, model: "EBATT-542 12V120", ah: 120 },
  { id: 5420003, model: "EBATT-542 12V200", ah: 200 },
] as const;
/** SPEC §8.A fixture: discharge rates at 1.85 V/cell covering the project's 480 min. */
const RATE_VPC = 1.85;
const RATE_MINUTES = 480;

/**
 * The three catalogue rows RA-542g/h rank, delete-then-insert (child-first; the manufacturer by
 * id OR name because `manufacturers.name` is UNIQUE). Precedent scripts/seed-ebatt-443-eodv-e2e.ts.
 * `tenant_id` is explicit and `deactivated_at` stays NULL: getBatteries filters on both.
 */
export function catalogueSeedSql(): string {
  const ids = CATALOGUE.map((b) => b.id).join(", ");
  const batteries = CATALOGUE.map((b) =>
    `(${b.id}, ${MANUFACTURER_ID}, '${b.model}', 'EBATT-542 §8.A', 'VRLA', 12.0, 6, ${b.ah.toFixed(1)}, 30.0, 330, 173, 220, 10, 'ebatt')`);
  const rates = CATALOGUE.map((b) => `(${b.id}, ${RATE_VPC}, ${RATE_MINUTES}, ${(b.ah / (RATE_MINUTES / 60)).toFixed(2)})`);
  return `
DELETE FROM discharge_rates WHERE battery_id IN (${ids});
DELETE FROM batteries WHERE id IN (${ids});
DELETE FROM manufacturers WHERE id = ${MANUFACTURER_ID} OR name = '${MANUFACTURER}';
INSERT INTO manufacturers (id, name, country) VALUES (${MANUFACTURER_ID}, '${MANUFACTURER}', 'XX');
INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
  cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id)
VALUES ${batteries.join(",\n  ")};
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps)
VALUES ${rates.join(", ")};`.trim();
}

/** The real tool map from `make`, plus the same map wrapped as route.ts wraps a project chat. */
async function realAndWrapped(
  ctx: LegContext,
  make: (e: AIEnv) => Record<string, unknown>,
): Promise<{ bare: Record<string, unknown>; wrapped: Record<string, unknown> }> {
  const { withProjectHeldInputs, loadProjectRecord } = await import("../../src/lib/ai/tools/project-held-inputs");
  const bare = make(env());
  return { bare, wrapped: withProjectHeldInputs(bare, () => loadProjectRecord(localDb(), ctx.projectId, ctx.userId)) };
}

const run = (tools: Record<string, unknown>, name: string, input: unknown): Promise<Record<string, unknown>> =>
  (tools[name] as { execute: Exec }).execute(input, OPTS);

function candidates(out: Record<string, unknown>): Candidate[] {
  const rec = out.recommendation as Candidate | null | undefined;
  return [...(rec ? [rec] : []), ...((out.alternatives as Candidate[] | undefined) ?? [])];
}

const provided = (c: Candidate): number =>
  Math.min(c.configuration.providedCapacityAh, c.battery.nominal_capacity_ah * c.configuration.stringsInParallel);

/**
 * One floored selection leg: every wrapped candidate ≥ 320 Ah, the floor recorded, and the bare
 * tool below it. `bareInput` defaults to `input`; EBATT-936's `advancedBatterySearch` refuses an
 * incomplete request, so RA-542h gives the BARE call complete values while the WRAPPED call keeps
 * the model's bare input and is filled by the project wrapper.
 */
async function flooredSelection(
  ctx: LegContext, name: string, input: Record<string, unknown>, key: string, given: number | null,
  bareInput: Record<string, unknown> = input,
): Promise<string | null> {
  const { createBatteryTools } = await import("../../src/lib/ai/tools/battery-tools");
  const { bare, wrapped } = await realAndWrapped(ctx, (e) => createBatteryTools(e, { userId: ctx.userId, tenantId: "ebatt", actor: null }));
  // EBATT-BUGFIX-1194: a tool `{ error }` is reported as itself, never as a vacuous selection.
  const bareOut = await run(bare, name, bareInput);
  if (typeof bareOut.error === "string") return `bare ${name} errored: ${bareOut.error}`;
  const bareFound = candidates(bareOut);
  const under = bareFound.filter((c) => provided(c) < REQUIRED_AH);
  if (under.length === 0) {
    const lowest = bareFound.length > 0 ? Math.min(...bareFound.map(provided)) : null;
    return `non-vacuity: bare ${name} returned ${bareFound.length} candidates, ` +
      `lowest ${lowest ?? "n/a"} Ah (none below ${REQUIRED_AH})`;
  }
  const out = await run(wrapped, name, input);
  if (typeof out.error === "string") return `wrapped ${name} errored: ${out.error}`;
  const found = candidates(out);
  if (found.length === 0) return `wrapped ${name} returned no candidate: ${JSON.stringify(out).slice(0, 300)}`;
  const low = found.find((c) => provided(c) < REQUIRED_AH);
  if (low) return `battery ${low.battery.id} provides ${provided(low)} Ah < ${REQUIRED_AH} Ah`;
  const floor = (out.projectBasis as Basis | undefined)?.floors?.[0];
  if (floor?.key !== key || floor.given !== given || floor.floor !== REQUIRED_AH) {
    return `projectBasis.floors[0] ${JSON.stringify(floor)}, expected {key:"${key}",given:${given},floor:${REQUIRED_AH}}`;
  }
  return null;
}

/** RA-542g: recommendBatteries with the model's 100 Ah ranks against the saved 320 Ah. */
export function ra542g(ctx: LegContext): Promise<string | null> {
  const input = { requiredCapacityAh: 100, systemVoltage: 108, chemistry: "VRLA", dischargeTimeMinutes: 480 };
  return flooredSelection(ctx, "recommendBatteries", input, "requiredCapacityAh", 100);
}

/**
 * RA-542h: advancedBatterySearch with no capacity is floored to 320 Ah. The model gave none, so the
 * floor records `given: null`; unwrapped, the tool searches from the supplied 100 Ah (EBATT-936
 * removed its silent 100 Ah / 480 min fallback, so the bare call supplies those values itself).
 */
export function ra542h(ctx: LegContext): Promise<string | null> {
  return flooredSelection(
    ctx, "advancedBatterySearch", { systemVoltage: 108 }, "minCapacityAh", null,
    { systemVoltage: 108, chemistry: "VRLA", minCapacityAh: 100, backupTimeMinutes: 480 },
  );
}

const VENT_HELD = ["hydrogenProductionRate", "ventilationFlow", "roomHeight", "temperatureCelsius"];
/** The fixture's H2 result, room height and site maximum temperature (D-7), with the altitude the model supplies. */
const VENT_BODY = { hydrogenProductionRate: 0.0118, ventilationFlow: 2.95, roomHeight: 3, temperatureCelsius: 30, altitudeMeters: 0 };

type VentOut = { environmentalCorrections?: { temperatureFactor?: number }; projectBasis?: Basis; error?: string };

/** RA-542i: runVentilationDesign asks only for altitude, fills 30 °C, and matches the preview's route. */
export async function ra542i(ctx: LegContext): Promise<string | null> {
  const { createDesignTools } = await import("../../src/lib/ai/tools/design-tools");
  const { wrapped } = await realAndWrapped(ctx, (e) => createDesignTools(e, { userId: ctx.userId, tenantId: "ebatt", actor: null }, ctx.projectId));
  const missing = String((await run(wrapped, "runVentilationDesign", {})).error ?? "");
  const named = VENT_HELD.filter((k) => missing.includes(k));
  if (!missing.includes("altitudeMeters") || named.length > 0) return `missing-inputs error "${missing}" (held keys named: ${named.join(", ")})`;
  const out = (await run(wrapped, "runVentilationDesign", { altitudeMeters: 0 })) as VentOut;
  const factor = out.environmentalCorrections?.temperatureFactor;
  if (typeof factor !== "number") return `no environmentalCorrections.temperatureFactor: ${JSON.stringify(out).slice(0, 300)}`;
  const fromProject = out.projectBasis?.fromProject ?? [];
  const notFilled = VENT_HELD.find((k) => !fromProject.includes(k));
  if (notFilled) return `projectBasis.fromProject lacks ${notFilled}: ${JSON.stringify(fromProject)}`;
  const res = await probeFetch(
    `${ctx.baseUrl}/api/v1/ventilation/design`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ebatt_session=${ctx.sessionId}` },
      body: JSON.stringify(VENT_BODY),
    },
    { retries: 0, label: "EBATT-542 RA-542i POST /api/v1/ventilation/design" },
  );
  if (res.status < 200 || res.status >= 300) return `status ${res.status}: ${res.text.slice(0, 300)}`;
  const routeFactor = (JSON.parse(res.text) as { result?: VentOut }).result?.environmentalCorrections?.temperatureFactor;
  // Equal factors at the same H2, flow, height and altitude mean the fill used the site maximum, 30 °C (D-7).
  return routeFactor === factor ? null : `preview temperatureFactor ${String(routeFactor)} at 30 °C != in-process ${factor}`;
}
