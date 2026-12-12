/**
 * AI tool for DC power system configuration (EBATT-307, PRD FR-405).
 * Factory pattern: createDcSystemTools(env) returns the tool set.
 * configureDcSystem runs the shared /recommend pipeline —
 * runDcSystemRecommendation (src/lib/dc-systems/recommend-service.ts) — against
 * env.DB with 300 s KV caching, so the assistant ranks exactly what
 * POST /api/v1/dc-systems/recommend ranks, the delivery-country market filter
 * and the price-age rule included (EBATT-698, #1880). Its result is the route's
 * payload, so ranked options and price-on-request rows reach the model too. The
 * service is server-only, so this module is too — never import it from client code.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import { getCached, generateCacheKey, CACHE_TTL } from "../cache";
import { dcSystemCalculateInputSchema } from "@/lib/calculations/shared/dc-system-schemas";
import { DC_SUPPORTED_CURRENCIES, deliveryCountrySchema } from "@/lib/dc-systems/schemas";
import { DC_DELIVERY_LOCATIONS } from "@/lib/dc-systems/delivery-locations";
import { runDcSystemRecommendation } from "@/lib/dc-systems/recommend-service";
import type { DcRecommendApiResult } from "@/lib/dc-systems/configurator-form";
// EBATT-466 Sprint 3 / ADR-017 ruling (e), owner 2026-09-02. Referenced BY
// SYMBOL below, never pasted as prose: spec §4.5 registers this file against
// DESIGN_AID_NOTE and a retyped sentence would drift silently.
import { DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";

// z.enum needs a non-empty tuple; DC_DELIVERY_LOCATIONS is a readonly array,
// hence the structural cast. Runtime values are the 12 ids ("sg-singapore", …).
const DELIVERY_LOCATION_IDS = DC_DELIVERY_LOCATIONS.map((l) => l.id) as [string, ...string[]];

/** Cache namespace for configureDcSystem results. The suffix changes whenever the
 *  result shape changes, so results cached under an older shape (5-min TTL) are
 *  never served: v698 is the shared service's payload, which adds `options` and
 *  `recommendation.deliveryCountry` (EBATT-698). */
export const CONFIGURE_DC_SYSTEM_CACHE_NAME = "configureDcSystem:v698";

/**
 * Create DC power system tools with injected env bindings.
 * configureDcSystem reads the dc_systems catalog via env.DB through the shared
 * recommend service; env.AI_CACHE is used for optional result caching.
 */
export function createDcSystemTools(env: AIEnv) {
  return {
    configureDcSystem: tool({
      description:
        "Size a DC power system (charger + battery) from a load profile and environment " +
        "inputs, then recommend real catalog systems: returns the computed requirement " +
        "(optimum battery capacity Ah, optimum charger rating A), the cheapest and the " +
        "smallest-footprint matching systems and up to five ranked options, with surplus " +
        "capacities, typical heat load, enclosure dimensions and estimated landed cost. " +
        "Results come only from real catalog rows — never invent systems or prices. " +
        "Prices are indicative catalog data, not quotes. Each system carries its own data " +
        "vintage and review status: quote both for every system you present. An option " +
        "with priceOnRequest has no price: say so and never estimate one. " +
        "cheapest is chosen only among systems whose price is shown and is null when none has one. " +
        "A pick or option that carries priceOnRequest has no price. The options list the systems " +
        "that fit. " +
        "When the user " +
        "names the delivery country, pass it as deliveryCountry so only systems offered " +
        "in that market are returned. Exactly one load must be continuous. Battery " +
        "temperature must be one of -5, 0, 5, 10, 15, 20, 25, 30, 35 °C. " +
        "Depth-of-discharge presets: Deep 95, Optimum 85, Shallow 75. Catalog voltages " +
        "are 24, 48 and 108 V. When presenting results, explain trade-offs (cheapest vs " +
        "smallest footprint, surplus margins, heat load). " +
        // Each clause below ends in a full stop on purpose: the attribution scan's
        // windows are bounded by a full stop, so the appended disclosure cannot
        // form a frame with the sizing prose above it.
        "ADR-017 (e): the optimum battery capacity this tool returns is a design aid, " +
        "not the figure to order against. State this whenever you quote it. " +
        DESIGN_AID_NOTE,
      inputSchema: z.object({
        calculation: dcSystemCalculateInputSchema.describe(
          "DC load and environment inputs. Exactly one load must have isContinuous=true. " +
          "batteryTemperatureDegreesC must be one of -5, 0, 5, 10, 15, 20, 25, 30, 35. " +
          "depthOfDischargePercent presets: Deep 95, Optimum 85, Shallow 75. " +
          "Catalog voltages are 24, 48 and 108 V.",
        ),
        landedCostCurrency: z.enum(DC_SUPPORTED_CURRENCIES).default("USD")
          .describe("Currency for landed-cost ranking (USD or AUD). Conversion is a static indicative rate."),
        deliveryLocationId: z.enum(DELIVERY_LOCATION_IDS).optional()
          .describe("Optional delivery destination for the static delivery-cost band. Omit for a list-price comparison with no delivery estimate."),
        deliveryCountry: deliveryCountrySchema.optional()
          .describe("Optional ISO 3166-1 alpha-2 delivery country, upper case (e.g. \"NZ\"). Only systems offered in that market are returned. Defaults to the deliveryLocationId's country."),
      }),
      execute: async (params) => {
        try {
          const cacheKey = generateCacheKey(CONFIGURE_DC_SYSTEM_CACHE_NAME, params);
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.CALCULATION, async () => {
            const location = DC_DELIVERY_LOCATIONS.find((l) => l.id === params.deliveryLocationId);
            // The configurator wizard sends a location's country as its market
            // (configurator-form.ts:189); an explicit deliveryCountry wins.
            const { payload } = await runDcSystemRecommendation(env.DB, {
              calculation: params.calculation,
              landedCostCurrency: params.landedCostCurrency,
              delivery: location
                ? { latitudeDeg: location.latitudeDeg, longitudeDeg: location.longitudeDeg }
                : undefined,
              deliveryCountry: params.deliveryCountry ?? location?.countryCode,
            });
            return payload satisfies DcRecommendApiResult;
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "DC system configuration failed" };
        }
      },
    }),
  };
}
