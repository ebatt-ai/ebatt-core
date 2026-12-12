/**
 * AI tool definitions for battery room spatial analysis.
 * Factory pattern: createSpatialTools(env) returns tool set.
 * analyzeRoom/validateClearances/optimizeLayout are pure calculation;
 * optimizeRackLayout (EBATT-300) reads the D1 cabinet catalog and imports
 * the server-only rack engine, making this module transitively server-only.
 * All tools use env.AI_CACHE for optional KV result caching.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import { analyzeRoom } from "@/lib/spatial/room-analysis";
import { validateClearances } from "@/lib/spatial/clearance-validator";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import type { ClearanceValidationInput } from "@/lib/spatial/schemas";
import { optimizeRackConfigurations } from "@/lib/calculations/server/engine-rack-config";
import { SEISMIC_CLASSES } from "@/lib/calculations/shared/rack-config-schemas";
import { rackFrameFromCabinetRow } from "@/lib/calculations/shared/rack-config-types";
import { listCabinets } from "@/lib/cabinets/queries";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import { getCached, generateCacheKey, CACHE_TTL } from "../cache";

/**
 * Create spatial analysis tools with injected env bindings.
 * Room analysis, clearance validation, and layout optimization are pure
 * math; optimizeRackLayout loads open-frame catalog rows via env.DB.
 * env.AI_CACHE is used for optional result caching.
 */
export function createSpatialTools(env: AIEnv) {
  return {
    analyzeRoom: tool({
      description:
        "Analyze a battery room's dimensions and characteristics. Returns recommended arrangement (LINEAR, L_SHAPED, U_SHAPED, ISLAND), usable area after clearances, and estimated maximum battery count. Use this before layout optimization.",
      inputSchema: z.object({
        length: z.number().describe("Room length in meters"),
        width: z.number().describe("Room width in meters"),
        height: z.number().describe("Room height in meters"),
        obstacles: z
          .array(z.object({
            x: z.number().describe("X position in meters"),
            y: z.number().describe("Y position in meters"),
            width: z.number().describe("Obstacle width in meters"),
            depth: z.number().describe("Obstacle depth in meters"),
            label: z.string().optional(),
          }))
          .default([])
          .describe("Fixed obstacles in the room (columns, equipment)"),
        batteryWidth: z
          .number().optional()
          .describe("Battery rack width in meters (default 0.6m)"),
        batteryDepth: z
          .number().optional()
          .describe("Battery rack depth in meters (default 0.4m)"),
      }),
      execute: async (params) => {
        try {
          const cacheKey = generateCacheKey("analyzeRoom", params);
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.CALCULATION, async () => {
            const result = analyzeRoom(
              {
                length: params.length,
                width: params.width,
                height: params.height,
                doors: [],
                obstacles: params.obstacles ?? [],
              },
              {
                batteryWidth: params.batteryWidth,
                batteryDepth: params.batteryDepth,
              },
            );
            return result;
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Room analysis failed" };
        }
      },
    }),

    validateClearances: tool({
      description:
        "Validate battery rack placements against IEEE 484 and NEC Article 480 clearance requirements. Returns compliance status, violation details with fix suggestions, and ventilation adequacy. Provide rack positions (x, y, width, depth, height) within the room.",
      inputSchema: z.object({
        room: z.object({
          length: z.number().describe("Room length in meters"),
          width: z.number().describe("Room width in meters"),
          height: z.number().describe("Room height in meters"),
        }),
        placements: z
          .array(z.object({
            x: z.number().describe("X position from room origin in meters"),
            y: z.number().describe("Y position from room origin in meters"),
            width: z.number().describe("Rack width in meters"),
            depth: z.number().describe("Rack depth in meters"),
            height: z.number().describe("Rack height in meters"),
            label: z.string().optional().describe("Rack label"),
          }))
          .describe("Battery rack positions to validate"),
        systemVoltage: z
          .number()
          .describe("System DC voltage in volts (affects NEC 480 requirements)"),
        condition: z
          .union([z.literal(1), z.literal(2), z.literal(3)])
          .optional()
          .describe("NEC 110.26(A)(1) working-space Condition (1, 2 or 3); default 3"),
      }),
      execute: async (params) => {
        try {
          const cacheKey = generateCacheKey("validateClearances", params);
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.CALCULATION, async () => {
            const input: ClearanceValidationInput = {
              room: { ...params.room, doors: [], obstacles: [] },
              placements: params.placements,
              systemVoltage: params.systemVoltage,
              ...(params.condition === undefined ? {} : { condition: params.condition }),
            };
            const result = validateClearances(input);

            // Token-efficient summary for AI
            return {
              ieee484: {
                isCompliant: result.ieee484.isCompliant,
                violationCount: result.ieee484.violationCount,
                compliancePercentage: result.ieee484.compliancePercentage,
                actualMinimumSpace: result.ieee484.actualMinimumSpace,
              },
              nec480: {
                isCompliant: result.nec480.isCompliant,
                violationCount: result.nec480.violationCount,
                compliancePercentage: result.nec480.compliancePercentage,
                requiredMaintenanceAccess: result.nec480.requiredMaintenanceAccess,
                condition: result.nec480.condition,
                voltageBasisNote: result.nec480.voltageBasisNote,
                aboveWorkingSpaceScope: result.nec480.aboveWorkingSpaceScope,
              },
              ventilation: {
                isCompliant: result.ventilation.isCompliant,
                isAdequate: result.ventilation.isAdequate,
                actualVentilationSpace: result.ventilation.actualVentilationSpace,
              },
              violations: result.violations.map((v) => ({
                type: v.type,
                standard: v.standard,
                rack: v.placementLabel,
                required: v.requiredClearance,
                actual: v.actualClearance,
                suggestion: v.suggestion,
              })),
              overallCompliant: result.ieee484.isCompliant &&
                result.nec480.isCompliant &&
                result.ventilation.isCompliant,
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Clearance validation failed" };
        }
      },
    }),

    optimizeLayout: tool({
      description:
        "Optimize battery room layout — places batteries in rows respecting IEEE 484/NEC 480 clearances, returns ranked layout candidates with positions, scores, and compliance status. Provide room dimensions, battery specs, count, and system voltage.",
      inputSchema: z.object({
        room: z.object({
          length: z.number().describe("Room length in meters"),
          width: z.number().describe("Room width in meters"),
          height: z.number().describe("Room height in meters"),
          obstacles: z
            .array(z.object({
              x: z.number(),
              y: z.number(),
              width: z.number(),
              depth: z.number(),
            }))
            .default([])
            .describe("Fixed obstacles in the room"),
        }),
        batteryWidth: z.number().describe("Battery rack width in meters"),
        batteryDepth: z.number().describe("Battery rack depth in meters"),
        batteryHeight: z.number().describe("Battery rack height in meters"),
        batteryCount: z.number().int().describe("Number of batteries to place"),
        systemVoltage: z.number().describe("System DC voltage in volts"),
        condition: z
          .union([z.literal(1), z.literal(2), z.literal(3)])
          .optional()
          .describe("NEC 110.26(A)(1) working-space Condition (1, 2 or 3); default 3"),
        batteryId: z.union([z.number().int().positive(), z.string()]).optional()
          .describe("Catalogue battery id (the id a battery recommendation returned) when the layout is for that catalogue battery. Only carried into the Design Studio link, so the studio uses that battery's block voltage and model."),
      }),
      execute: async (params) => {
        try {
          const cacheKey = generateCacheKey("optimizeLayout", params);
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.CALCULATION, async () => {
            const result = optimizeLayout({
              room: {
                length: params.room.length,
                width: params.room.width,
                height: params.room.height,
                obstacles: params.room.obstacles ?? [],
              },
              batteryWidth: params.batteryWidth,
              batteryDepth: params.batteryDepth,
              batteryHeight: params.batteryHeight,
              batteryCount: params.batteryCount,
              systemVoltage: params.systemVoltage,
              ...(params.condition === undefined ? {} : { condition: params.condition }),
            });

            // Token-efficient summary for AI
            return {
              candidateCount: result.candidates.length,
              roomAnalysis: {
                arrangement: result.roomAnalysis.recommendedArrangement,
                usableArea: result.roomAnalysis.usableArea,
                maxBatteryCount: result.roomAnalysis.maxBatteryCount,
              },
              bestCandidate: result.bestCandidate
                ? {
                    id: result.bestCandidate.id,
                    rackCount: result.bestCandidate.rackCount,
                    batteriesPerRow: result.bestCandidate.batteriesPerRow,
                    isValid: result.bestCandidate.isValid,
                    scores: result.bestCandidate.scores,
                    violationCount: result.bestCandidate.violations.length,
                  }
                : null,
              alternatives: result.candidates.slice(1).map((c) => ({
                id: c.id,
                rackCount: c.rackCount,
                isValid: c.isValid,
                composite: c.scores.composite,
                violationCount: c.violations.length,
              })),
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Layout optimization failed" };
        }
      },
    }),

    optimizeRackLayout: tool({
      description:
        "Enumerate and rank open-frame battery rack configurations from the manufacturer " +
        "catalog for a given battery and room. Returns ranked feasible configurations " +
        "(tier count, racks needed, footprint, total weight, seismic rating, scores) from " +
        "the deterministic server-side engine, plus enumeration stats explaining pruned " +
        "frames. Results come only from real catalog rack frames — never invent rack " +
        "dimensions or geometry. Use for multi-tier rack, battery stand, or seismic-rated " +
        "rack questions. When presenting results, explain trade-offs (more tiers = smaller " +
        "footprint but lower service accessibility) and mention the data review status.",
      inputSchema: z.object({
        battery: z.object({
          widthMm: z.number().min(50).max(2000).describe("Battery unit width in millimeters"),
          depthMm: z.number().min(50).max(2000).describe("Battery unit depth in millimeters"),
          heightMm: z.number().min(50).max(1000).describe("Battery unit height in millimeters"),
          weightKg: z.number().positive().max(1000)
            .describe("Battery unit weight in kilograms. Required — rack sizing refuses unweighted batteries rather than guess"),
          count: z.number().int().positive().max(MAX_DESIGN_BATTERY_COUNT)
            .describe("Number of battery units to seat"),
        }),
        room: z.object({
          lengthM: z.number().positive().max(100).describe("Room length in meters"),
          widthM: z.number().positive().max(100).describe("Room width in meters"),
          heightM: z.number().positive().max(20).describe("Room height in meters"),
        }),
        systemVoltage: z.number().positive().describe("System DC voltage in volts"),
        seismicRequirement: z.enum(SEISMIC_CLASSES).optional()
          .describe("Optional seismic demand class (UBC zone or IEEE 693 level). Only rack families rated at or above this are returned"),
        maxCandidates: z.number().int().min(1).max(25).optional()
          .describe("Cap on returned configurations (default 10)"),
      }),
      execute: async (params) => {
        try {
          const cacheKey = generateCacheKey("optimizeRackLayout", params);
          return await getCached(env.AI_CACHE, cacheKey, CACHE_TTL.CALCULATION, async () => {
            const rows = await listCabinets(env.DB, undefined, true); // open-frame only
            const frames = rows
              .map(rackFrameFromCabinetRow)
              .filter((f): f is NonNullable<typeof f> => f !== null);
            const result = optimizeRackConfigurations(params, frames);
            const [best, ...rest] = result.candidates;
            return {
              configurationCount: result.candidates.length,
              requestedCount: result.requestedCount,
              stats: result.stats,
              bestConfiguration: best
                ? {
                    id: best.id,
                    frameName: best.frameName,
                    tierCount: best.tierCount,
                    racksNeeded: best.racksNeeded,
                    rackCapacity: best.rackCapacity,
                    unusedPositions: best.unusedPositions,
                    footprintAreaM2: best.footprint.totalAreaM2,
                    totalWeightKg: best.totalWeightKg,
                    seismicRating: best.seismicRating,
                    reviewStatus: best.reviewStatus,
                    scores: best.scores,
                  }
                : null,
              alternatives: rest.map((c) => ({
                id: c.id,
                frameName: c.frameName,
                tierCount: c.tierCount,
                racksNeeded: c.racksNeeded,
                footprintAreaM2: c.footprint.totalAreaM2,
                seismicRating: c.seismicRating,
                reviewStatus: c.reviewStatus,
                composite: c.scores.composite,
              })),
            };
          });
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Rack layout optimization failed" };
        }
      },
    }),
  };
}
