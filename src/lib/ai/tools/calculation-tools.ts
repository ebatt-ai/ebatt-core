/**
 * AI tool definitions for battery engineering calculations.
 * Factory pattern: createCalculationTools(env, ctx: ToolActor) returns tool set.
 *
 * Note: calculateIEEE485BatterySize has `import 'server-only'`.
 * This is safe because tools execute server-side in the API route.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import type { ToolActor } from "./tool-actor";
// TODO(api-first): POST /api/v1/calculate/ieee485 already exposes this engine via HTTP
// with auth + Zod validation (ieee485InputSchema). When the external public API is
// published, migrate this tool to call that endpoint instead of importing the engine
// directly — making the AI Assistant the first consumer of the public API contract.
// Same applies to calculateConcentrationZones (h2-zones) and designVentilationSystem.
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { getBatteryById } from "@/lib/batteries/queries";
import { batteryVisibilityKey, lazyBatteryVisibility } from "@/lib/batteries/visibility";
import { calculateConcentrationZones } from "@/lib/h2-visualization/zone-calculator";
import { designVentilationSystem } from "@/lib/ventilation/ventilation-design";
import { getCached, generateCacheKey, CACHE_TTL } from "../cache";
import {
  buildDutyCycleForTool,
  dutyCycleEcho,
  momentaryEventsEcho,
  dutyCycleInputFields,
} from "./ieee485-duty-cycle-input";
import {
  normalizeBatteryType,
  SUPPORTED_BATTERY_TYPES,
} from "@/lib/calculations/shared/battery-type-normalizer";
import { lithiumInputSchema } from "@/lib/calculations/shared/lithium-schema";
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import { resolveDesignMargin } from "@/lib/calculations/shared/lithium-defaults";
import { LFP_METHOD_VERSION, type LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";

/**
 * Accepted `loadType` values. The IEEE 485 input template submits lowercase
 * (`input-templates.ts`), but a model transcribing a user's free-form "AC" must
 * not fail schema validation — EBATT-396 finding F1, the same template->tool
 * casing class as the chemistry mismatch. Both casings normalize to lowercase
 * in `execute`. Exported so the template->tool contract test can assert against
 * the live list rather than a hand-copied literal.
 */
export const LOAD_TYPE_VALUES = ["dc", "ac", "DC", "AC"] as const;

/**
 * Create calculation tools with injected env bindings.
 */
export function createCalculationTools(env: AIEnv, ctx: ToolActor) {
  const { tenantId } = ctx;
  // EBATT-BUGFIX-1531: catalogue reads honour the tenant's catalog_scope; resolved once, on first use.
  const visibility = lazyBatteryVisibility(tenantId, env);
  return {
    calculateIEEE485: tool({
      description:
        `Run a standby battery sizing calculation. Lead-acid (VRLA, VLA) uses IEEE 485-2020; NiCd uses IEEE Std 1115-2025 (6.5.3 section method, 20 °C rating basis with manufacturer derating, 6.3.2), so quote the result's own complianceNotes for the NiCd method; lithium (LiFePO4/LFP) uses the ${LFP_METHOD_VERSION} method from ADR-077. For lithium, ask for the cell count, the warranty end-of-life figure, the capacity at the coldest cell temperature, and the BMS continuous and short-time ratings. For lithium, also ask for the minimum operating voltage and the cable drop; never assume either. For lithium, also ask for the bus float voltage and the cell charge maximum, cut-off and float-window limits per cell; never assume them. For lithium, also ask for the recharge time, the charge current limit per module and the charge temperature window; never assume any of them. Omit designMargin to use the chemistry default (10 % lithium, 15 % lead-acid/NiCd).`,
      inputSchema: z.object({
        totalLoadWatts: z.number().positive().optional().describe(
          "Continuous load power in watts, carried for the full autonomy period. Omit when loadProfileSteps supplies the saved profile.",
        ),
        autonomyMinutes: z.number().optional().describe(
          "Required backup duration in minutes. Omit when loadProfileSteps supplies the saved profile.",
        ),
        ...dutyCycleInputFields,
        systemVoltage: z
          .number()
          .describe("System DC voltage in volts (e.g. 48, 110, 125)"),
        batteryType: z
          .string()
          .describe(
            `Battery chemistry — ${SUPPORTED_BATTERY_TYPES}. Template labels such as VRLA, LiFePO4 and NiCd are accepted and normalized server-side.`,
          ),
        loadType: z
          .enum(LOAD_TYPE_VALUES)
          .default("dc")
          .describe("Load coupling; AC applies power factor and inverter efficiency"),
        temperature: z
          .number()
          .default(25)
          .describe("Lowest expected electrolyte temperature in Celsius (default 25). Lead-acid correction (IEEE 485 Table 1) is referenced to 25 °C; NiCd is rated on a 20 °C basis, with no credit above 20 °C (IEEE Std 1115-2025 6.3.2)."),
        designMargin: z
          .number()
          .min(1.0)
          .max(2.0)
          .optional()
          .describe(
            "Optional design margin multiplier. Omit to use the chemistry default: " +
              `1.10 (10 %) for lithium ${LFP_METHOD_VERSION}, 1.15 (15 %) for VRLA, VLA and NiCd.`,
          ),
        // #638: the ieee485_sizing template has collected this since it was
        // written, and the tool discarded it. Aging factor scales capacity
        // linearly, so the loss was a silent undersize. Range mirrors the
        // template field (min 1.0 / max 2.0) so a transcription error is a
        // schema failure the model can see, not a clamp it cannot.
        agingFactor: z
          .number()
          .min(1.0)
          .max(2.0)
          .optional()
          .describe(
            "Optional capacity aging factor (IEEE 485 default 1.25 for lead-acid). Pass the user's value when they give one; omit to use the chemistry default.",
          ),
        // ADR-077 rule 6 (EBATT-939): the bus-voltage check is an INPUT, never a
        // default. Sent top-level (not inside `lithium`) because the request
        // schema's voltage-window fields live at the root; omitted leaves the
        // engine's "not checked" disclosure intact.
        minOperatingVoltage: z
          .number()
          .positive()
          .optional()
          .describe(
            "Minimum operating voltage at the load end of the DC bus, in total volts (not per cell). For lithium, ask the user for it and pass it; never assume a value.",
          ),
        cableVoltageDrop: z
          .number()
          .nonnegative()
          .optional()
          .describe(
            "Cable voltage drop in volts. For lithium, ask the user; never assume it. Omit when not given: the bus check then models no cable drop and says so.",
          ),
        lithium: lithiumInputSchema.optional().describe(
          `Lithium ${LFP_METHOD_VERSION} figures. Ask for the cell count, the warranty end-of-life figure, ` +
            "the capacity at the coldest cell temperature, and the BMS continuous and " +
            "short-time ratings. The schema also accepts the LFP-2 figures — current rating " +
            "by temperature, maximum discharge temperature, starting charge, and the LFP-only " +
            `chemistry. Omitted values use the ${LFP_METHOD_VERSION} defaults. The schema also accepts the recharge time, the charge current limit per module and the charge temperature window; never assume any of them.`,
        ),
      }),
      execute: async (params) => {
        try {
          const batteryType = normalizeBatteryType(params.batteryType);
          if (!batteryType) {
            return {
              error: `Unsupported battery type "${params.batteryType}" — use ${SUPPORTED_BATTERY_TYPES}`,
            };
          }

          // Case-normalize: the schema accepts "DC"/"AC" for model tolerance, and
          // callers that invoke execute() directly bypass Zod's .default() — so
          // loadType can legitimately be undefined here (EBATT-396 F1).
          const loadType = (params.loadType?.toLowerCase() ?? "dc") as "dc" | "ac";

          // Built server-side (EBATT-396, #502): the model previously authored the
          // duty cycle itself and placed the momentary load at t=0, oversizing 15.7x.
          // EBATT-962 (#3185): every event keeps its own start minute, and a saved
          // profile is the sizing source when supplied.
          const built = buildDutyCycleForTool({ ...params, loadType });
          if (!built.ok) return { error: built.error };
          const loads = built.loads;
          if (loads.length === 0) {
            return {
              error:
                "Invalid duty cycle — systemVoltage must be positive and autonomyMinutes or loadProfileSteps must describe a discharge",
            };
          }

          // EBATT-939 / ADR-077 rule 6: a supplied bus voltage is validated and
          // then threaded to the engine's 7th slot. Undefined only when BOTH
          // fields are absent, so today's six-argument call is unchanged and the
          // engine keeps its "not checked" disclosure. Never synthesise one.
          const voltageInputs =
            params.minOperatingVoltage === undefined && params.cableVoltageDrop === undefined
              ? undefined
              : {
                  minOperatingVoltage: params.minOperatingVoltage,
                  cableVoltageDrop: params.cableVoltageDrop,
                };

          // EBATT-914: the same request schema the public route enforces, so a
          // lithium object on a lead-acid chemistry (or a temperature below the
          // lithium floor) is a model-visible error rather than a silent
          // mis-size. Runs before the cache so an invalid call is never cached.
          const validated = ieee485InputSchema.safeParse({
            loads,
            batteryType,
            temperature: params.temperature,
            designMargin: params.designMargin,
            systemVoltage: params.systemVoltage,
            agingFactor: params.agingFactor,
            minOperatingVoltage: params.minOperatingVoltage,
            cableVoltageDrop: params.cableVoltageDrop,
            lithium: params.lithium,
          });
          if (!validated.success) {
            return {
              error: validated.error.issues
                .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
                .join("; "),
            };
          }

          // EBATT-914 / ADR-077: the per-chemistry margin resolver owns the
          // default now that the tool no longer carries `1.15`. `designMarginSource`
          // is "default" only when the model omitted the field.
          const resolvedDesignMargin = resolveDesignMargin(
            batteryType,
            params.designMargin,
          );
          const lithiumQuery: LithiumSizingQuery | undefined =
            batteryType === "lithium"
              ? {
                  ...(params.lithium ?? {}),
                  designMarginSource:
                    params.designMargin === undefined ? "default" : "entered",
                }
              : undefined;

          // Key on the NORMALIZED chemistry and load type so "VRLA"/"vrla" and
          // "DC"/"dc" each share one entry instead of splitting the cache.
          const cacheKey = generateCacheKey("calculateIEEE485", {
            ...params,
            batteryType,
            loadType,
          });
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.CALCULATION, async () => {
            // ADR-077 (EBATT-912): the 11th positional parameter. Non-lithium
            // keeps the six-argument call byte-for-byte unless a bus voltage was
            // supplied, in which case it is appended (never validated then dropped).
            const result = lithiumQuery
              ? calculateIEEE485BatterySize(
                  loads,
                  batteryType,
                  params.temperature,
                  resolvedDesignMargin,
                  params.systemVoltage,
                  params.agingFactor,
                  voltageInputs,
                  undefined,
                  undefined,
                  undefined,
                  lithiumQuery,
                )
              : voltageInputs === undefined
                ? calculateIEEE485BatterySize(
                    loads,
                    batteryType,
                    params.temperature,
                    resolvedDesignMargin,
                    params.systemVoltage,
                    params.agingFactor,
                  )
                : calculateIEEE485BatterySize(
                    loads,
                    batteryType,
                    params.temperature,
                    resolvedDesignMargin,
                    params.systemVoltage,
                    params.agingFactor,
                    voltageInputs,
                  );

            if (!result) {
              return { error: "Calculation returned no result — check load inputs" };
            }

            return {
              requiredCapacityAh: result.requiredCellCapacity,
              cellsInSeries: result.cellsInSeries,
              stringCapacityAh: result.stringCapacity,
              energyCapacityKwh: result.energyCapacity,
              temperatureFactor: result.temperatureFactor,
              agingFactor: result.agingFactor,
              designMargin: result.designMargin,
              peakCurrentA: result.peakCurrent,
              avgCurrentA: result.avgCurrent,
              totalDurationHours: result.totalDurationHours,
              warnings: result.warnings,
              complianceNotes: result.complianceNotes,
              // EBATT-914: surface the LFP-1 block so the model does not infer it.
              governingCheck: result.lithiumSizing?.governedBy ?? null,
              racks: result.lithiumSizing
                ? {
                    required: result.lithiumSizing.racks.racksRequired,
                    installed: result.lithiumSizing.racks.racksInstalled,
                    cRateOnRequiredRacks:
                      result.lithiumSizing.racks.cRateOnRequiredRacks,
                  }
                : null,
              provisional: result.lithiumSizing?.provisional ?? null,
              // EBATT-BUGFIX-3044: the result card switches its standard label
              // on the engine's lithiumSizing block, never on the input
              // chemistry (ADR-077). This tool deliberately projects the block
              // — governingCheck/racks/provisional below are the model-facing
              // parts — so forward presence plus the method version, not the
              // whole block (which would undo the tool's token minimisation).
              lithiumSizing: result.lithiumSizing
                ? {
                    methodVersion: result.lithiumSizing.methodVersion,
                    ampereHourVoltage: result.lithiumSizing.ampereHourVoltage,
                    // EBATT-939: the engine's own bus-voltage disclosure, verbatim
                    // ("not checked" when no minimum voltage was supplied).
                    voltageNote: result.lithiumSizing.voltageNote,
                    // EBATT-942: the advisory cell-count block; null on a result without it.
                    stringDesign: result.lithiumSizing.stringDesign ?? null,
                    // EBATT-945: the recharge and charge-temperature block; null on a result without it.
                    recharge: result.lithiumSizing.recharge ?? null,
                  }
                : null,
              // Echo the constructed timings so the assistant can explain the
              // sizing from what was actually calculated, not reconstruct it.
              dutyCycle: dutyCycleEcho(loads),
              loadSource: built.source,
              ...(params.momentaryEvents?.length
                ? {
                    momentaryEvents: momentaryEventsEcho(
                      params.momentaryEvents,
                      params.systemVoltage,
                    ),
                  }
                : {}),
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Calculation failed" };
        }
      },
    }),

    getDischargeRate: tool({
      description:
        "Look up the discharge rate (amps) for a specific battery at a given duration and end voltage per cell. Useful for verifying if a battery can deliver required current.",
      inputSchema: z.object({
        batteryId: z
          .number()
          .int()
          
          .describe("Battery ID from a previous search result"),
        durationMinutes: z
          .number()
          
          .describe("Discharge duration in minutes"),
        endVoltageVpc: z
          .number()
          // EBATT-443: NOT a default. This value is used verbatim as a key into the battery's
          // published discharge_rates map (see the voltKey lookup below), so 1.75/1.80/1.85 are
          // real lead-acid datasheet columns. Do not "modernise" this to the ADR-019 selection
          // default of 1.85 — that would make the lookup miss on every battery whose datasheet
          // publishes a 1.75 column. The defect here was framing, not the number.
          .describe(
            "End voltage per cell in volts. Required, with no default: it must match a column the battery's datasheet actually publishes (commonly 1.75, 1.80 or 1.85 for lead-acid). If the lookup misses, the tool returns the available end voltages — use one of those.",
          ),
      }),
      execute: async (params) => {
        try {
          const v = await visibility();
          const cacheKey = generateCacheKey("getDischargeRate", { ...params, visibility: batteryVisibilityKey(v) });
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.DISCHARGE_RATE, async () => {
            const result = await getBatteryById(env.DB, v, params.batteryId);
            if (!result) {
              return { error: `Battery with ID ${params.batteryId} not found` };
            }

            const voltKey = String(params.endVoltageVpc);
            const durationKey = String(params.durationMinutes);
            const ratesAtVoltage = result.discharge_rates[voltKey];

            if (!ratesAtVoltage) {
              const availableVoltages = Object.keys(result.discharge_rates);
              return {
                error: `No discharge data at ${params.endVoltageVpc} V/cell`,
                availableEndVoltages: availableVoltages,
                battery_model: result.battery.model_name,
              };
            }

            const amps = ratesAtVoltage[durationKey];
            if (amps === undefined) {
              const availableDurations = Object.keys(ratesAtVoltage).map(Number);
              return {
                error: `No data for ${params.durationMinutes} min at ${params.endVoltageVpc} V/cell`,
                availableDurationsMinutes: availableDurations,
                battery_model: result.battery.model_name,
              };
            }

            return {
              amps,
              battery_model: result.battery.model_name,
              durationMinutes: params.durationMinutes,
              endVoltageVpc: params.endVoltageVpc,
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Database query failed" };
        }
      },
    }),

    calculateH2Zones: tool({
      description:
        "Calculate hydrogen concentration zones in a battery room. Generates a 2D grid model showing H2 concentration distribution based on room dimensions, battery zone, ventilation ports, H2 production rate, and air changes per hour. Returns compliance status per EN 50272-2 (safe <1.0%, caution 1.0-1.5%, warning 1.5-2.0%, danger >=2.0% H2). Use this when users ask about hydrogen concentration, battery room ventilation zones, or EN 50272-2 zone compliance.",
      inputSchema: z.object({
        room: z.object({
          length: z.number().describe("Room length in meters (X axis)"),
          width: z.number().describe("Room width in meters (Y axis)"),
          height: z.number().describe("Room height in meters"),
        }),
        batteryZone: z.object({
          x: z.number().describe("X position from room origin in meters"),
          y: z.number().describe("Y position from room origin in meters"),
          width: z.number().describe("Battery zone width in meters"),
          depth: z.number().describe("Battery zone depth in meters"),
        }),
        ventilationPorts: z
          .array(
            z.object({
              id: z.string().describe("Unique port identifier"),
              wall: z.enum(["north", "south", "east", "west"]).describe("Wall the port is on"),
              offset: z.number().describe("Distance from left/bottom corner of wall in meters"),
              type: z.enum(["inlet", "outlet"]).describe("Port type: inlet or outlet"),
            }),
          )
          .describe("Ventilation port positions (1-4 ports)"),
        hydrogenProductionRate: z
          .number()
          .describe("Hydrogen production rate from H2 engine (m3/h)"),
        airChangesPerHour: z
          .number()
          .describe("Air changes per hour from H2 engine"),
      }),
      execute: async (params) => {
        try {
          const cacheKey = generateCacheKey("calculateH2Zones", params);
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.CALCULATION, async () => {
            const result = calculateConcentrationZones(params);

            return {
              isCompliant: result.isCompliant,
              safeAreaPercent: result.safeAreaPercent,
              dangerAreaPercent: result.dangerAreaPercent,
              maxConcentration: result.grid.maxConcentration,
              minConcentration: result.grid.minConcentration,
              gridSize: { rows: result.grid.rows, cols: result.grid.cols },
              zoneSummary: result.zoneSummary,
              recommendations: result.recommendations,
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "H2 zone calculation failed" };
        }
      },
    }),

    designVentilationSystem: tool({
      description:
        "Design a complete ventilation system for a battery room per EN 50272-2. Takes H2 production rate and base ventilation flow (from the H2 venting calculator) and returns hybrid natural/forced split (30%/70%), environmental corrections for temperature and altitude, fan system sizing with N+1 redundancy, natural aperture calculation, and multi-standard compliance checks (EN 50272-2, IEEE 1635, IEEE 484). Use this when users ask about ventilation system design, fan sizing, hybrid ventilation, or environmental corrections for battery rooms.",
      inputSchema: z.object({
        hydrogenProductionRate: z
          .number()
          .describe("H2 production rate from H2 venting engine (m3/h)"),
        ventilationFlow: z
          .number()
          .describe("Required ventilation flow from H2 venting engine (m3/h)"),
        roomHeight: z
          .number()
          .describe("Room height in meters"),
        heightDifference: z
          .number()
          .optional()
          .describe("Height difference between inlet and outlet for stack effect (m)"),
        temperatureCelsius: z
          .number()
          .describe("Operating temperature in Celsius"),
        altitudeMeters: z
          .number()
          .describe("Site altitude above sea level in meters"),
      }),
      execute: async (params) => {
        try {
          const result = designVentilationSystem(params);

          return {
            hybridSplit: {
              naturalPercentage: result.hybridSplit.naturalPercentage,
              forcedPercentage: result.hybridSplit.forcedPercentage,
              naturalFlow: result.hybridSplit.naturalFlow,
              forcedFlow: result.hybridSplit.forcedFlow,
              minimumAperture: result.hybridSplit.minimumAperture,
              isCompliant: result.hybridSplit.isCompliant,
            },
            environmentalCorrections: {
              temperatureFactor: result.environmentalCorrections.temperatureFactor,
              pressureFactor: result.environmentalCorrections.pressureFactor,
              combinedFactor: result.environmentalCorrections.combinedFactor,
            },
            correctedVentilationFlow: result.correctedVentilationFlow,
            fanSystem: result.fanSystem,
            apertureArea: result.apertureArea,
            equivalentDiameter: result.equivalentDiameter,
            compliance: result.compliance,
            recommendations: result.recommendations,
            warnings: result.warnings,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Ventilation design failed" };
        }
      },
    }),
  };
}
