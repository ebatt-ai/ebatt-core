/**
 * AI tools for local vendor product/installer matching (EBATT-230).
 * Factory pattern: createVendorMatchTools(env) returns the tool set with D1 + KV
 * bound via closure. Tool descriptions disambiguate against searchBatteries
 * (catalog tool) — see EBATT-230 §2.1: tool description language is load-bearing
 * for Anthropic's tool router.
 *
 * Anonymisation gate (§2.4): both tools project public-by-design fields only.
 * No vendor_leads.contact_details_json, no manufacturer login email — see
 * VendorMatchSummary / VendorServiceMatchSummary in vendor-listings/types.ts.
 *
 * No credit cost (§2.7): both are public-read symmetric to searchBatteries.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import { CACHE_TTL, generateCacheKey, getCached } from "../cache";
import { listActiveListingsWithManufacturerName } from "@/lib/vendor-listings/listings-queries";
import { listAvailableServices } from "@/lib/vendor-listings/services-queries";

const CATEGORIES = ["solar_pv", "battery", "inverter", "generator"] as const;
const SERVICE_TYPES = [
  "design",
  "installation",
  "commissioning",
  "maintenance",
  "warranty",
] as const;

export function createVendorMatchTools(env: AIEnv) {
  return {
    searchLocalVendorProducts: tool({
      description: [
        "Search local vendor product listings by country, region, and product category.",
        "USE THIS when the user asks about who sells, who supplies, who has stock,",
        "or local availability of solar PV panels, batteries, inverters, or generators.",
        "Example trigger phrases:",
        "  - 'who sells batteries near me'",
        "  - 'find me a local solar PV vendor in Auckland'",
        "  - 'where can I buy a hybrid inverter in Sydney'",
        "  - 'is there an installer in Wellington who stocks LiFePO4'",
        "DO NOT use this for questions about battery specifications, capacity, or chemistry comparisons",
        "— use searchBatteries for those.",
        "Call this tool ONCE per request. If the user mentioned a specific region, include it in regionCode. If not, omit it.",
      ].join(" "),
      inputSchema: z.object({
        countryCode: z
          .string()
          .length(2)
          .describe('ISO 3166-1 alpha-2 country code, e.g. "NZ", "AU", "US".'),
        regionCode: z
          .string()
          .optional()
          .describe('ISO 3166-2 region code (optional), e.g. "NZ-AUK" for Auckland.'),
        category: z
          .enum(CATEGORIES)
          .optional()
          .describe("Product category. Omit for all categories."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .default(5)
          .describe("Max matches to return (default 5, max 20)."),
      }),
      execute: async (params) => {
        try {
          const cacheKey = generateCacheKey("searchLocalVendorProducts", params);
          return await getCached(
            env.AI_CACHE,
            cacheKey,
            CACHE_TTL.BATTERY_SEARCH,
            async () => {
              const matches = await listActiveListingsWithManufacturerName(env.DB, {
                countryCode: params.countryCode,
                regionCode: params.regionCode,
                category: params.category,
                limit: params.limit,
              });
              return { matches, total: matches.length };
            },
          );
        } catch (err) {
          return {
            error:
              err instanceof Error ? err.message : "Vendor product search failed",
          };
        }
      },
    }),

    getInstallerAvailability: tool({
      description: [
        "Search local installer / commissioning / maintenance services by country, region, and service type.",
        "USE THIS when the user asks who can install, who can commission, who can service,",
        "or who provides design services for solar / battery / hybrid systems.",
        "Example trigger phrases:",
        "  - 'who can install my battery system'",
        "  - 'find me a commissioner in Brisbane'",
        "  - 'is there an MCS-certified installer in Manchester'",
        "DO NOT use this for product purchases — use searchLocalVendorProducts for products.",
        "DO NOT use this for design calculations — use designVentilationSystem / IEEE-485 tools for those.",
        "Call this tool ONCE per request. If the user mentioned a specific region, include it in regionCode. If not, omit it.",
      ].join(" "),
      inputSchema: z.object({
        countryCode: z
          .string()
          .length(2)
          .describe('ISO 3166-1 alpha-2 country code, e.g. "NZ", "AU", "US".'),
        regionCode: z
          .string()
          .optional()
          .describe('ISO 3166-2 region code (optional), e.g. "NZ-AUK" for Auckland.'),
        serviceType: z
          .enum(SERVICE_TYPES)
          .optional()
          .describe("Service type. Omit for all service types."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .default(5)
          .describe("Max matches to return (default 5, max 20)."),
      }),
      execute: async (params) => {
        try {
          const cacheKey = generateCacheKey("getInstallerAvailability", params);
          return await getCached(
            env.AI_CACHE,
            cacheKey,
            CACHE_TTL.BATTERY_SEARCH,
            async () => {
              const matches = await listAvailableServices(env.DB, {
                countryCode: params.countryCode,
                regionCode: params.regionCode,
                serviceType: params.serviceType,
                limit: params.limit,
              });
              return { matches, total: matches.length };
            },
          );
        } catch (err) {
          return {
            error:
              err instanceof Error
                ? err.message
                : "Installer availability search failed",
          };
        }
      },
    }),
  };
}
