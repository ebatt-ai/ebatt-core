/**
 * AI tool definitions for battery catalog queries.
 * Factory pattern: createBatteryTools(env, ctx: ToolActor) returns tool set with D1 via closure.
 * KV cache: tool results are cached when AI_CACHE binding is available.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import type { ToolActor } from "./tool-actor";
import {
  searchBatteries as searchBatteriesQuery,
  getBatteryById,
  getManufacturers,
} from "@/lib/batteries/queries";
import { batteryVisibilityKey, lazyBatteryVisibility } from "@/lib/batteries/visibility";
import { BATTERY_CHEMISTRIES } from "@/lib/batteries/schemas";
import type { BatteryRow } from "@/lib/batteries/schemas";
import { selectBatteries, getWeightsForContext } from "@/lib/batteries/selection-engine";
import { offReferenceRatingNote } from "@/lib/batteries/selection-reasoning";
import { APPLICATION_TYPES, CRITICALITY_LEVELS, DEFAULT_END_VOLTAGE, dischargeCurrentCheckFields, selectionCountFields } from "@/lib/batteries/selection-schemas";
import type { SelectionResult } from "@/lib/batteries/selection-schemas";
import { normalizeTerm, findTermsByCategory, suggestTerms } from "@/lib/batteries/normalizer";
import { TAXONOMY_CATEGORIES } from "@/lib/batteries/taxonomy";
import type { TaxonomyCategory } from "@/lib/batteries/taxonomy";
import { getCached, generateCacheKey, CACHE_TTL, getCatalogVersion } from "../cache";
import { recommendationRefusal, selectionReadiness } from "@/lib/ai/readiness/recommendation";

/** Minimal battery summary for search results (token-efficient). */
function toBatterySummary(b: BatteryRow): {
  id: number;
  model_name: string;
  chemistry: string;
  nominal_voltage: number;
  nominal_capacity_ah: number;
  manufacturer: string;
  has_discharge_data?: boolean;
  deactivated?: boolean;
  /** EBATT-990: present only for a non-10-hour printed rating. */
  rating_note?: string;
} {
  // EBATT-319: forward the Sprint-1 derived flags only when defined, preserving
  // the token-lean payload and closed-contract discipline (old-shape/KV-cached
  // results never gain a stray field). getBatteryDetail/compareBatteries return a
  // { battery, discharge_rates } wrapper, so their flags live on the nested
  // battery row and the AI cards unwrap them there (battery-cards.tsx
  // DataFlagBadges) — only this hand-picked summary needed widening.
  // EBATT-990: emit `rating_note` only when the helper returns one, so a
  // 10-hour or basis-less summary stays byte-identical (KV cache, old shape).
  const ratingNote = offReferenceRatingNote(b);
  return {
    id: b.id,
    model_name: b.model_name,
    chemistry: b.chemistry,
    nominal_voltage: b.nominal_voltage,
    nominal_capacity_ah: b.nominal_capacity_ah,
    manufacturer: b.manufacturer,
    ...(b.has_discharge_data !== undefined ? { has_discharge_data: b.has_discharge_data } : {}),
    ...(b.deactivated !== undefined ? { deactivated: b.deactivated } : {}),
    ...(ratingNote !== null ? { rating_note: ratingNote } : {}),
  };
}

/**
 * How many excluded candidates are quoted verbatim in an AI tool result.
 * The engine deliberately does not truncate `excluded` (selection-engine.ts
 * §"Step 7"), and this output is token-budgeted, so the sample is capped here.
 */
const EXCLUDED_SAMPLE_LIMIT = 5;

/** EBATT-992: the catalogue withdrew its EverExceed NiCd cells; answer a NiCd request truthfully. */
export const NICD_NOT_OFFERED = "The catalogue has no NiCd batteries at present.";

function isWithdrawnNiCd(chemistry: string | undefined): boolean {
  return chemistry === "NiCd";
}

/** Shape returned to the AI card / model for the excluded set. */
export interface ExcludedSummary {
  totalCount: number;
  byCause: Record<string, number>;
  sample: Array<{
    manufacturer: string;
    modelName: string;
    cause: string;
    reason: string;
  }>;
  /** EBATT-924: every excluded model name, for the reply check. The engine's 30 catalogue candidates plus the caller's user batteries. */
  modelNames: string[];
}

/**
 * Summarise the engine's excluded candidates for a token-budgeted tool result
 * (EBATT-423 Sprint 2, spec §3.4).
 *
 * `totalCount` and `byCause` are computed over the FULL array while `sample` is
 * capped — that combination is what lets the card and the model state the truth
 * about a capped list instead of implying only 5 were excluded. Dropping either
 * would recreate the silent cap §6 forbids.
 *
 * `batteryId`/`source`/`sourceId` are deliberately omitted: the model has no use
 * for them and this payload is explicitly token-lean.
 */
export function toExcludedSummary(excluded: SelectionResult["excluded"]): ExcludedSummary {
  const byCause: Record<string, number> = {};
  for (const e of excluded) {
    byCause[e.cause] = (byCause[e.cause] ?? 0) + 1;
  }
  return {
    totalCount: excluded.length,
    byCause,
    sample: excluded.slice(0, EXCLUDED_SAMPLE_LIMIT).map((e) => ({
      manufacturer: e.manufacturer,
      modelName: e.modelName,
      cause: e.cause,
      reason: e.reason,
    })),
    modelNames: excluded.map((e) => e.modelName),
  };
}

/**
 * Shape returned to the AI card / model for battery voltages ruled out by
 * ADR-0008's ±5% window (EBATT-509 Sprint 4, spec §3.3).
 *
 * `systemVoltage` rides along because the card's headline needs it and
 * `getToolCard` hands a card the tool OUTPUT only — the input is not passed.
 * It is the same value the tool gave `selectBatteries`.
 *
 * Each entry is projected to the fields the card renders. `ranges` and the fit
 * arithmetic are dropped: `reason` already names both, verbatim from the engine.
 * No `manufacturer` key, so the EBATT-479 surfaced-manufacturers walker is
 * unaffected.
 */
export interface VoltageExclusionSummary {
  systemVoltage: number;
  entries: Array<{ batteryVoltage: number; droppedCount: number; reason: string }>;
}

/**
 * Project the engine's aggregated voltage exclusions for a token-budgeted tool
 * result. Already bounded (≤ one entry per known battery voltage), so no cap.
 * `undefined` — a `SelectionResult` built before EBATT-509 — maps to no entries.
 */
export function toVoltageExclusionSummary(
  voltageExclusions: SelectionResult["voltageExclusions"],
  systemVoltage: number,
): VoltageExclusionSummary {
  return {
    systemVoltage,
    entries: (voltageExclusions ?? []).map((v) => ({
      batteryVoltage: v.batteryVoltage,
      droppedCount: v.droppedCount,
      reason: v.reason,
    })),
  };
}

/**
 * Create battery catalog tools with injected env bindings.
 * D1 is accessed via closure — not from request context.
 */
export function createBatteryTools(env: AIEnv, ctx: ToolActor) {
  const { userId, tenantId } = ctx;
  // EBATT-BUGFIX-1531: catalogue reads honour the tenant's catalog_scope; resolved once, on first use.
  const visibility = lazyBatteryVisibility(tenantId, env);
  return {
    searchBatteries: tool({
      description:
        "Search the battery catalog by chemistry, voltage range, capacity range, or manufacturer. Returns minimal summaries — use getBatteryDetail for full specs.",
      inputSchema: z.object({
        chemistry: z
          .enum(BATTERY_CHEMISTRIES)
          .optional()
          .describe("Battery chemistry filter: VRLA, LiFePO4, VLA, or NiCd. NiCd is no longer offered in the catalogue."),
        minVoltage: z
          .number()
          
          .optional()
          .describe("Minimum nominal voltage in volts"),
        maxVoltage: z
          .number()
          
          .optional()
          .describe("Maximum nominal voltage in volts"),
        minCapacity: z
          .number()
          
          .optional()
          .describe("Minimum nominal capacity in Ah"),
        maxCapacity: z
          .number()
          
          .optional()
          .describe("Maximum nominal capacity in Ah"),
        manufacturer: z
          .string()
          .optional()
          .describe("Filter by manufacturer name (text search)"),
        limit: z
          .number()
          .int()
          .default(10)
          .describe("Max results to return (default 10, max 50)"),
      }),
      execute: async (params) => {
        if (isWithdrawnNiCd(params.chemistry)) {
          return { batteries: [], total: 0, note: NICD_NOT_OFFERED };
        }
        try {
          const catalogVersion = await getCatalogVersion(env.AI_CACHE);
          const v = await visibility();
          const cacheKey = generateCacheKey("searchBatteries", { ...params, visibility: batteryVisibilityKey(v), catalog_version: catalogVersion });
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.BATTERY_SEARCH, async () => {
            const { batteries, pagination } = await searchBatteriesQuery(env.DB, v, {
              chemistry: params.chemistry,
              query: params.manufacturer,
              min_voltage: params.minVoltage,
              max_voltage: params.maxVoltage,
              min_capacity: params.minCapacity,
              max_capacity: params.maxCapacity,
              page: 1,
              limit: params.limit,
            });
            return {
              batteries: batteries.map(toBatterySummary),
              total: pagination.total,
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Database query failed" };
        }
      },
    }),

    getBatteryDetail: tool({
      description:
        "Get full specifications and discharge rate table for a specific battery by ID. Use after searchBatteries to get complete details.",
      inputSchema: z.object({
        id: z
          .number()
          .int()
          
          .describe("Battery ID from a previous search result"),
      }),
      execute: async (params) => {
        try {
          const catalogVersion = await getCatalogVersion(env.AI_CACHE);
          const v = await visibility();
          const cacheKey = generateCacheKey("getBatteryDetail", { ...params, visibility: batteryVisibilityKey(v), catalog_version: catalogVersion });
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.BATTERY_DETAIL, async () => {
            const result = await getBatteryById(env.DB, v, params.id);
            if (!result) {
              return { error: `Battery with ID ${params.id} not found` };
            }
            return {
              battery: result.battery,
              discharge_rates: result.discharge_rates,
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Database query failed" };
        }
      },
    }),

    compareBatteries: tool({
      description:
        "Side-by-side comparison of 2-3 batteries by ID. Returns full specs for each, aligned for easy comparison.",
      inputSchema: z.object({
        ids: z
          .array(z.number().int())
          .describe("Array of 2-3 battery IDs to compare"),
      }),
      execute: async (params) => {
        try {
          const catalogVersion = await getCatalogVersion(env.AI_CACHE);
          const v = await visibility();
          const cacheKey = generateCacheKey("compareBatteries", { ids: params.ids.sort(), visibility: batteryVisibilityKey(v), catalog_version: catalogVersion });
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.COMPARE_BATTERIES, async () => {
            const results = await Promise.all(
              params.ids.map((id) => getBatteryById(env.DB, v, id)),
            );
            const batteries = results
              .filter((r): r is NonNullable<typeof r> => r !== null)
              .map((r) => ({
                battery: r.battery,
                discharge_rates: r.discharge_rates,
              }));

            const notFound = params.ids.filter(
              (id) => !batteries.some((b) => b.battery.id === id),
            );

            return {
              batteries,
              notFound: notFound.length > 0 ? notFound : undefined,
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Database query failed" };
        }
      },
    }),

    listManufacturers: tool({
      description:
        "List all battery manufacturers in the database with their country of origin.",
      inputSchema: z.object({}),
      execute: async () => {
        try {
          const catalogVersion = await getCatalogVersion(env.AI_CACHE);
          const cacheKey = generateCacheKey("listManufacturers", { catalog_version: catalogVersion });
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.MANUFACTURERS, async () => {
            const manufacturers = await getManufacturers(env.DB, tenantId);
            return { manufacturers };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Database query failed" };
        }
      },
    }),

    advancedBatterySearch: tool({
      description:
        "Search for batteries with application context (substation, telecom, UPS, industrial, renewable). Scoring weights adjust automatically based on application type and criticality. More flexible than recommendBatteries — does not require prior IEEE 485 calculation. Use when the user specifies an application type or asks for batteries for a specific use case.",
      inputSchema: z.object({
        systemVoltage: z
          .number()
          
          .describe("System DC voltage in volts (e.g. 48, 110, 125)"),
        chemistry: z
          .enum(BATTERY_CHEMISTRIES)
          .optional()
          .describe("Battery chemistry filter: VRLA, LiFePO4, VLA, or NiCd. NiCd is no longer offered in the catalogue. Required for a selection."),
        minCapacityAh: z
          .number()
          
          .optional()
          .describe("Minimum required capacity in Ah"),
        maxCapacityAh: z
          .number()
          
          .optional()
          .describe("Maximum capacity in Ah (upper bound)"),
        backupTimeMinutes: z
          .number()
          
          .optional()
          .describe("Required backup/discharge time in minutes"),
        peakCurrentA: z
          .number()
          
          .optional()
          .describe("Peak discharge current in amps"),
        applicationType: z
          .enum(APPLICATION_TYPES)
          .optional()
          .describe("Application context: substation, telecom, ups, industrial, or renewable"),
        temperatureMin: z
          .number()
          .optional()
          .describe("Minimum operating temperature in Celsius"),
        temperatureMax: z
          .number()
          .optional()
          .describe("Maximum operating temperature in Celsius"),
        criticality: z
          .enum(CRITICALITY_LEVELS)
          .optional()
          .describe("System criticality: critical, essential, or standard"),
        maxResults: z
          .number()
          .int()
          .default(5)
          .describe("Max results to return (default 5, max 10)"),
      }),
      execute: async (params) => {
        if (isWithdrawnNiCd(params.chemistry)) {
          return {
            recommendation: null,
            alternatives: [],
            note: NICD_NOT_OFFERED,
            // Declared addition to spec §4.6: the empty recommendation card reads
            // data.metadata (battery-cards.tsx:263), so a missing object throws.
            metadata: { candidatesEvaluated: 0, candidatesFiltered: 0, processingTimeMs: 0 },
          };
        }
        try {
          const catalogVersion = await getCatalogVersion(env.AI_CACHE);
          const v = await visibility();
          const cacheKey = generateCacheKey("advancedBatterySearch", { ...params, userId, visibility: batteryVisibilityKey(v), catalog_version: catalogVersion });
          // EBATT-936: no silent engineering default. A refusal is returned BEFORE the cache
          // read, so it is never stored as if it were a selection result.
          const readiness = selectionReadiness(
            {
              systemVoltage: params.systemVoltage,
              chemistry: params.chemistry ?? null,
              requiredCapacityAh: params.minCapacityAh ?? null,
              dischargeTimeMinutes: params.backupTimeMinutes ?? null,
            },
            null,
          );
          if (!readiness.ready) return recommendationRefusal(readiness);
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.CALCULATION, async () => {
            // Normalize chemistry and applicationType from user input
            const normalizedFrom: Record<string, string> = {};
            const chemistry = readiness.input.chemistry;
            let applicationType = params.applicationType;

            if (params.chemistry) {
              const chemNorm = normalizeTerm(params.chemistry);
              if (chemNorm.matched && chemNorm.mapTo?.field === "chemistry" && chemNorm.mapTo.value !== params.chemistry) {
                normalizedFrom.chemistry = `${params.chemistry} → ${chemNorm.mapTo.value}`;
              }
            }
            if (params.applicationType) {
              const appNorm = normalizeTerm(params.applicationType);
              if (appNorm.matched && appNorm.mapTo?.field === "applicationType") {
                if (appNorm.mapTo.value !== params.applicationType) {
                  normalizedFrom.applicationType = `${params.applicationType} → ${appNorm.mapTo.value}`;
                }
                applicationType = appNorm.mapTo.value as typeof applicationType;
              }
            }

            const requiredCapacityAh = readiness.input.requiredCapacityAh;
            const dischargeTimeMinutes = readiness.input.dischargeTimeMinutes;

            const result = await selectBatteries(env.DB, v, {
              requiredCapacityAh,
              systemVoltage: readiness.input.systemVoltage,
              chemistry,
              dischargeTimeMinutes,
              peakCurrentA: params.peakCurrentA,
              applicationType,
              temperatureMin: params.temperatureMin,
              temperatureMax: params.temperatureMax,
              criticality: params.criticality,
              maxResults: params.maxResults,
              userId,
            });

            const weights = getWeightsForContext(applicationType, params.criticality);

            const temperatureNotes: string[] = [];
            if (params.temperatureMin !== undefined && params.temperatureMin < 0) {
              temperatureNotes.push(`Cold environment (${params.temperatureMin}°C): consider derating factors for capacity reduction below 0°C.`);
            }
            if (params.temperatureMax !== undefined && params.temperatureMax > 40) {
              temperatureNotes.push(`High temperature (${params.temperatureMax}°C): battery life may be significantly shortened. Every 10°C above 25°C roughly halves design life.`);
            }

            const toRankedOutput = (r: (typeof result.alternatives)[number]) => ({
              battery: toBatterySummary(r.battery),
              score: r.score,
              configuration: r.configuration,
              reasoning: r.reasoning,
              ...(r.source ? { source: r.source, sourceId: r.sourceId } : {}),
              // EBATT-976: the catalogue data-quality caveat rides with the ranked entry.
              ...(r.dataQuality ? { dataQuality: r.dataQuality } : {}),
            });

            return {
              recommendation: result.recommendation
                ? toRankedOutput(result.recommendation)
                : null,
              alternatives: result.alternatives.map(toRankedOutput),
              // EBATT-423 §3.4: never return a short list without saying why.
              excluded: toExcludedSummary(result.excluded),
              // EBATT-509 §3.3 (ADR-0008 §Decision.1): a voltage drop is explained, not silent.
              voltageExclusions: toVoltageExclusionSummary(result.voltageExclusions, readiness.input.systemVoltage),
              applicationContext: {
                appliedWeights: weights,
                temperatureNotes,
                normalizedFrom: Object.keys(normalizedFrom).length > 0 ? normalizedFrom : undefined,
              },
              metadata: {
                ...selectionCountFields(result.metadata),
                processingTimeMs: result.metadata.processingTimeMs,
                voltageConfigurationsConsidered:
                  result.metadata.voltageConfigurationsConsidered,
              },
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Advanced search failed" };
        }
      },
    }),

    normalizeBatteryTerm: tool({
      description:
        "Resolve battery jargon, abbreviations, or synonyms to canonical terms. Use when a user mentions an unfamiliar battery term or asks 'what is AGM?' Returns the canonical term, category, description, IEEE reference, and related terms.",
      inputSchema: z.object({
        term: z
          .string()
          .describe("The battery term to normalize (e.g. 'AGM', 'flooded', 'data center', 'lfp')"),
        category: z
          .enum(TAXONOMY_CATEGORIES)
          .optional()
          .describe("Optional category filter: chemistry, application, voltage_class, form_factor, compliance, environment, electrical_params, safety, testing, logistics"),
      }),
      execute: async (params) => {
        try {
          const result = normalizeTerm(params.term);
          const relatedTerms = result.matched && result.category
            ? findTermsByCategory(result.category as TaxonomyCategory)
                .filter((t) => t.canonical !== result.canonical)
                .slice(0, 5)
            : suggestTerms(params.term, 5);

          return {
            result: {
              matched: result.matched,
              canonical: result.canonical,
              category: result.category,
              confidence: result.confidence,
              matchType: result.matchType,
              mapTo: result.mapTo,
            },
            relatedTerms: relatedTerms.map((t) => ({
              canonical: t.canonical,
              category: t.category,
              description: t.description,
              ieeeRef: t.ieeeRef,
              mapTo: t.mapTo,
            })),
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Normalization failed" };
        }
      },
    }),

    recommendBatteries: tool({
      description:
        "Recommend the best battery model(s) for given system requirements. Returns ranked candidates with scores, configuration details (cells in series, strings in parallel), and reasoning. Use after calculateIEEE485 for data-driven recommendations.",
      inputSchema: z.object({
        requiredCapacityAh: z
          .number()
          
          .describe("Required capacity in Ah (from IEEE 485 result or user input)"),
        systemVoltage: z
          .number()
          
          .describe("System DC voltage in volts (e.g. 48, 110, 125)"),
        chemistry: z
          .enum(BATTERY_CHEMISTRIES)
          .describe("Battery chemistry: VRLA, LiFePO4, VLA, or NiCd. NiCd is no longer offered in the catalogue."),
        dischargeTimeMinutes: z
          .number()
          
          .describe("Total discharge duration in minutes"),
        endVoltagePerCell: z
          .number()
          
          .optional()
          // EBATT-443: interpolated, never hardcoded. ADR-019's adjudicated default lives in
          // DEFAULT_EODV_VPC (voltage-tables.ts) and reaches here via DEFAULT_END_VOLTAGE. A
          // literal would be a fifth copy of the number — the EBATT-408 defect class this
          // spec exists to end. Omitting this param makes the selection engine call
          // defaultEndVoltageFor(chemistry), so this string is a claim about that default.
          .describe(
            `End voltage per cell in V. Omit to use the ADR-019 adjudicated per-chemistry default (${DEFAULT_END_VOLTAGE.VRLA} V/cell for VRLA).`,
          ),
        peakCurrentA: z
          .number()
          
          .optional()
          .describe("Peak discharge current in amps (from IEEE 485 result)"),
        ...dischargeCurrentCheckFields,
        maxResults: z
          .number()
          .int()
          .default(5)
          .describe("Max recommendations to return (default 5, max 10)"),
      }),
      execute: async (params) => {
        if (isWithdrawnNiCd(params.chemistry)) {
          return {
            recommendation: null,
            alternatives: [],
            note: NICD_NOT_OFFERED,
            // Declared addition to spec §4.6: the empty recommendation card reads
            // data.metadata (battery-cards.tsx:263), so a missing object throws.
            metadata: { candidatesEvaluated: 0, candidatesFiltered: 0, processingTimeMs: 0 },
          };
        }
        try {
          const catalogVersion = await getCatalogVersion(env.AI_CACHE);
          const v = await visibility();
          const cacheKey = generateCacheKey("recommendBatteries", { ...params, userId, visibility: batteryVisibilityKey(v), catalog_version: catalogVersion });
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.CALCULATION, async () => {
            const result = await selectBatteries(env.DB, v, { ...params, userId });

            // Token-efficient output: summaries + scores + config + reasoning
            // Omit full discharge rate maps (AI can use getBatteryDetail for deep-dives)
            const toRankedOutput = (r: (typeof result.alternatives)[number]) => ({
              battery: toBatterySummary(r.battery),
              score: r.score,
              configuration: r.configuration,
              reasoning: r.reasoning,
              ...(r.source ? { source: r.source, sourceId: r.sourceId } : {}),
              // EBATT-976: the catalogue data-quality caveat rides with the ranked entry.
              ...(r.dataQuality ? { dataQuality: r.dataQuality } : {}),
            });

            return {
              recommendation: result.recommendation
                ? toRankedOutput(result.recommendation)
                : null,
              alternatives: result.alternatives.map(toRankedOutput),
              // EBATT-423 §3.4: never return a short list without saying why.
              excluded: toExcludedSummary(result.excluded),
              // EBATT-509 §3.3 (ADR-0008 §Decision.1): a voltage drop is explained, not silent.
              voltageExclusions: toVoltageExclusionSummary(result.voltageExclusions, params.systemVoltage),
              metadata: {
                ...selectionCountFields(result.metadata),
                processingTimeMs: result.metadata.processingTimeMs,
                voltageConfigurationsConsidered:
                  result.metadata.voltageConfigurationsConsidered,
              },
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Selection failed" };
        }
      },
    }),
  };
}
