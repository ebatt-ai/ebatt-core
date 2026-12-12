/**
 * Zod validation schemas for eBatt.ai calculation API inputs.
 * Single source of truth for runtime validation.
 * Used by API endpoints to validate incoming requests.
 */

import { z } from "zod";

import { TEMPERATURE_INPUT_LABEL } from "./temperature-basis-copy";
import { addLithiumIssues, lithiumInputSchema } from "./lithium-schema";
import { checkVoltageInputsAdmissible } from "./voltage-window";
import {
  buildVoltageWindowInputs,
  hasAnyVoltageWindowInput,
  totalDurationMinutesFromLoads,
} from "./voltage-window-inputs";

// ============== IEEE 485 INPUT SCHEMA ==============

/**
 * #769. The `power` field is kW for a DC load and kVA for an AC load; a caller
 * who sends watts is out by 1000x. A supplied `current` is the caller's own
 * statement of the unit they meant, so a disagreement this large is a unit
 * error, not a rounding error. 10x is far below the 1000x it targets and far
 * above any legitimate modelling slack.
 */
export const POWER_CURRENT_DISAGREEMENT_FACTOR = 10;

/**
 * #769 backstop, for the caller who sends watts AND omits `current`.
 *
 * 20 000 A is an ENGINEERING ESTIMATE recorded in the review, NOT a figure
 * measured from the catalogue. It trips nothing in this repo today: the largest
 * derived per-load current across every payload that reaches this schema is
 * 10 416.67 A (spec §3.2), 1.92x of headroom. If a real fixture, probe or UI
 * payload ever trips it, that is a HALT-AND-REPORT condition for the owner.
 * DO NOT RAISE IT SILENTLY.
 */
export const MAX_DERIVED_LOAD_CURRENT_A = 20_000;

/**
 * BUGFIX-769. The engine reads an AC load's `power` as APPARENT power and applies
 * `powerFactor` and `inverterEfficiency` itself (search: `convertLoadToDCCurrent`
 * in engine-ieee485.ts), so its unit is kVA; a DC load's is kW. Used only to word
 * the two #769 messages below. The DC strings are pinned by the EBATT-488 probe.
 */
function powerUnit(type: "dc" | "ac"): { symbol: "kW" | "kVA"; name: string } {
  return type === "ac"
    ? { symbol: "kVA", name: "KILOVOLT-AMPERES (kVA) for an AC load" }
    : { symbol: "kW", name: "KILOWATTS (kW)" };
}

const loadStepSchema = z.object({
  id: z.number(),
  type: z.enum(["dc", "ac"]),
  power: z.number().positive("Power must be greater than 0").describe(
    "Real power in KILOWATTS (kW) when `type` is \"dc\"; apparent power in " +
    "KILOVOLT-AMPERES (kVA) when `type` is \"ac\" (the engine applies `powerFactor` " +
    "and `inverterEfficiency`). Never watts: a 500 W DC load is 0.5, not 500.",
  ),
  current: z.number().nonnegative().default(0).describe(
    "Load current in AMPERES (A). Optional: the engine recomputes it from `power` " +
    "and never reads this field. When supplied and non-zero it is cross-checked " +
    "against `power` and rejected on a >=10x disagreement (#769).",
  ),
  startTime: z.number().nonnegative("Start time must be >= 0"),
  endTime: z.number().positive("End time must be > 0"),
  duration: z.number().positive("Duration must be > 0"),
  powerFactor: z.number().min(0).max(1).default(1),
  inverterEfficiency: z.number().min(0.1).max(1).default(0.92),
  description: z.string().default(""),
});

export const ieee485InputSchema = z.object({
  loads: z
    .array(loadStepSchema)
    .min(1, "At least one load step is required")
    .max(50, "Maximum 50 load steps allowed"),
  batteryType: z.enum(["vrla", "vla", "lithium", "nicad"]),
  // EBATT-787 (ruling G): the wire key stays `temperature`; the description is its basis.
  temperature: z.number().min(-40).max(60).default(25).describe(
    `${TEMPERATURE_INPUT_LABEL} in °C. IEEE 485 Table 1 is referenced to 25 °C and the ` +
      "capacity correction is applied at this temperature. For lead-acid, float and equalize " +
      "are also reported compensated to it in chargeVoltageCompensation (ADR-019 (b.2)).",
  ),
  // EBATT-912: no Zod default. The route resolves 10 % for lithium and 15 %
  // otherwise from the config mirror (`resolveDesignMargin`).
  designMargin: z.number().min(1.0).max(2.0).optional(),
  systemVoltage: z.number().min(12).max(1000).default(48).describe(
    "Nominal DC system voltage in VOLTS (V).",
  ),
  // #638: optional. Omitted keeps the chemistry default, so every existing
  // caller is unaffected. Bounds mirror designMargin's and the AI tool's, and
  // exist because this value multiplies required capacity directly.
  agingFactor: z.number().min(1.0).max(2.0).optional(),
  /**
   * ADR-019 (a). Optional: omitted selects DEFAULT_EODV_VPC[batteryType].
   * Bounds are per-chemistry and enforced in the superRefine below, not here,
   * because they depend on `batteryType`.
   */
  endOfDischargeVoltage: z.number().positive().optional(),
  /** ADR-019 (b). No default: the engine never picks a construction (see §4.1). */
  equalizeVoltage: z.number().positive().optional().describe(
    "Equalizing voltage per cell at the 25 °C reference. For lead-acid it is also reported " +
      "compensated to the request temperature in chargeVoltageCompensation (ADR-019 (b.2)).",
  ),
  /** ADR-019 (c). The window is an INPUT; a percentage of nominal is REJECTED. */
  minOperatingVoltage: z.number().positive().optional(),
  maxChargeVoltage: z.number().positive().optional(),
  /** IEEE 485 §6.2.2 rule 2's cable term. 0 = not modelled, and disclosed. */
  cableVoltageDrop: z.number().nonnegative().default(0),
  /**
   * EBATT-454 (P23b3). The CATALOGUE battery id of a selected model. Optional:
   * omitted is the normal case and resolves the aggregate envelope exactly as
   * before. Never a model NAME and never a resolved CLASS — a client-supplied
   * class is a client-supplied battery size (spec §4.4). The server resolves the
   * construction class itself, from a tenant-scoped read keyed on this id.
   *
   * Sprint 1 is transport only: no route or engine code reads this field yet.
   */
  batteryId: z.number().int().positive().optional(),
  /**
   * ADR-077 LFP-1 options. Optional; refused on every non-lithium chemistry.
   * `designMargin` no longer has a Zod default: the route resolves 10 % for
   * lithium and 15 % otherwise from the config mirror.
   */
  lithium: lithiumInputSchema.optional(),
}).refine(
  (data) => data.loads.every((load) => load.endTime > load.startTime),
  { message: "Each load's endTime must be greater than its startTime", path: ["loads"] },
).superRefine((data, ctx) => {
  // #769 (EBATT-488). `power` is kW (DC) or kVA (AC) and the engine multiplies it
  // by 1000 (search: `convertLoadToDCCurrent`). A caller who sends watts gets a
  // silent 1000x oversize. The engine RECOMPUTES current and never reads `load.current`
  // (spec §2.3), so a supplied `current` is free evidence of the intended unit.
  //
  // THIS BLOCK RUNS FIRST, BEFORE the `hasAnyVoltageWindowInput` gate below.
  // That gate early-returns for every payload that omits the four voltage
  // inputs, which is nearly all of them; a check placed after it never fires.
  for (const [i, load] of data.loads.entries()) {
    const derived =
      load.type === "dc"
        ? (load.power * 1000) / data.systemVoltage
        : (load.power * load.powerFactor * 1000) /
          (data.systemVoltage * load.inverterEfficiency);
    const unit = powerUnit(load.type);

    if (derived > MAX_DERIVED_LOAD_CURRENT_A) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          `Load ${load.id}: power ${load.power} implies ${Math.round(derived)} A at ` +
          `${data.systemVoltage} V, above the ${MAX_DERIVED_LOAD_CURRENT_A} A ceiling. ` +
          `\`power\` is ${unit.name}, not watts.`,
        path: ["loads", i, "power"],
      });
      continue;
    }

    // Skipped at zero, DELIBERATELY: an omitted `current` defaults to 0 (:22),
    // and the UI seeds new rows at `current: 0`
    // (useIEEE485CalculatorState.ts:604) before filling them with this exact
    // formula (:302-306). Not a loophole — the thing that keeps the UI working.
    if (load.current <= 0) continue;

    const ratio = Math.max(derived / load.current, load.current / derived);
    if (ratio >= POWER_CURRENT_DISAGREEMENT_FACTOR) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          `Load ${load.id}: \`power\` of ${load.power} ${unit.symbol} implies ` +
          `${derived.toFixed(2)} A at ${data.systemVoltage} V, but \`current\` is ` +
          `${load.current} A — a ${Math.round(ratio)}x disagreement. \`power\` is ` +
          (load.type === "ac"
            ? `${unit.name}, not watts: a 500 VA load is 0.5, not 500.`
            : `${unit.name}: a 500 W load is 0.5, not 500.`),
        path: ["loads", i, "current"],
      });
    }
  }

  // ADR-077 (EBATT-912). MUST run before the `hasAnyVoltageWindowInput` gate
  // below, for the same reason the #769 loop does (see the comment at :128-130).
  addLithiumIssues(data, ctx);

  // ADR-019 (d) HARD-REJECT tier (:141-147). It lives here and not in the engine
  // because the engine has no error channel (engine-ieee485.ts:373-375, spec §2.6).
  //
  // GATED on the four voltages. A request supplying none of them must be
  // byte-identical to its pre-EBATT-441 self (spec Journey A). The gate is not
  // observable through this schema TODAY — every DEFAULT_EODV_VPC value is inside
  // its own bounds and carries no `maxDurationMinutes`, so an ungated check would
  // also pass. It is here because Sprint 4's engine gate is load-bearing (it
  // protects the spec §7.4 exact-array pins) and ONE shared predicate is what
  // stops the two layers drifting. Tested directly, as a unit, rather than
  // pretended to be observable here.
  if (!hasAnyVoltageWindowInput(data)) return;

  const inputs = buildVoltageWindowInputs({
    batteryType: data.batteryType,
    systemVoltage: data.systemVoltage,
    totalDurationMinutes: totalDurationMinutesFromLoads(data.loads),
    fields: data,
  });
  for (const message of checkVoltageInputsAdmissible(inputs)) {
    // path: [] — FORM LEVEL, not field level. `checkVoltageInputsAdmissible`
    // returns plain strings with no field attribution, and sniffing a field name
    // out of the message text would couple to wording ADR-019 (d) requires kept
    // verbatim. The route surfaces the message under details.issues[] either way
    // (route.ts:100-108).
    ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [] });
  }
});

export type IEEE485Input = z.infer<typeof ieee485InputSchema>;

// ============== H2 VENTING INPUT SCHEMA ==============

export const h2VentingInputSchema = z.object({
  batteryType: z.enum(["VRLA", "VLA", "NiCad"]),
  chargingMethod: z.enum(["Float", "Boost"]),
  numCells: z.number().int().min(1).max(1000),
  capacityC10: z.number().min(1).max(100000),
  targetConcentration: z
    .number()
    .min(0.1)
    .max(4.0)
    .default(2.0)
    .describe(
      "Accepted for backward compatibility and ignored: the ventilation flow does not depend on it (EN 50272-2:2001 cl. 8.2).",
    ),
  roomVolume: z.number().positive().optional(),
  batteryVolume: z.number().nonnegative().optional(),
  heightDifference: z.number().positive().optional(),
  temperatureDifference: z.number().positive().optional(),
});

export type H2VentingInput = z.infer<typeof h2VentingInputSchema>;
