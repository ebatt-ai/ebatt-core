/**
 * AI tool definitions for mechanical layout optimization.
 * Factory pattern: createMechanicalTools(env) returns tool set.
 * Composes Sprint 1-3 libraries: profiles, room-handshake, cabinet-selector.
 *
 * EBATT-055 Sprint 4.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import { listCabinets } from "@/lib/cabinets/queries";
import { rankCabinets } from "@/lib/mechanical/cabinet-selector";
import { generateProfilesForCabinet } from "@/lib/mechanical/profiles";
import { validateLayoutsAgainstRoom } from "@/lib/mechanical/room-handshake";
import type { CabinetCategory } from "@/lib/cabinets/types";
import type {
  MechanicalOptimizationInput,
  MechanicalProfile,
} from "@/lib/mechanical/types";

/** Strip sceneData/layoutResult/roomLayoutCandidate for token efficiency. */
function stripProfile(p: MechanicalProfile): Record<string, unknown> {
  return {
    mode: p.mode,
    cabinetName: p.cabinet.name,
    cabinetsRequired: p.cabinetsRequired,
    blocksPerCabinet: p.blocksPerCabinet,
    cabinetFootprintMeters: p.cabinetFootprintMeters,
    clearances: p.clearances,
    roomCompliant: p.roomCompliant,
    roomWarnings: p.roomWarnings,
    fallbackAttempts: p.fallbackAttempts,
    failedCabinets: p.failedCabinets,
  };
}

/**
 * Create mechanical optimization tools with injected env bindings.
 * Requires env.DB for D1 cabinet catalog queries.
 */
export function createMechanicalTools(env: AIEnv) {
  return {
    optimizeMechanicalLayout: tool({
      description:
        "Optimize mechanical cabinet layout for a battery system. Ranks cabinets from the D1 catalog, generates tight/optimal/generous packing profiles, and validates each against the room using IEEE 484/NEC 480 clearances. Use after sizing and spatial steps to determine cabinet selection and packing density.",
      inputSchema: z.object({
        batteryWidth: z.number().positive().describe("Battery width in mm"),
        batteryHeight: z.number().positive().describe("Battery height in mm"),
        batteryDepth: z.number().positive().describe("Battery depth in mm"),
        batteryName: z.string().optional().describe("Battery model name"),
        totalBatteryCount: z
          .number()
          .int()
          .positive()
          .describe("Total number of batteries to house"),
        roomLength: z.number().positive().describe("Room length in meters"),
        roomWidth: z.number().positive().describe("Room width in meters"),
        roomHeight: z.number().positive().describe("Room height in meters"),
        systemVoltage: z
          .number()
          .positive()
          .describe("System DC voltage in volts"),
        validationMode: z
          .enum(["strict", "auto_resolve"])
          .default("auto_resolve")
          .describe("strict = flag violations; auto_resolve = try alternative cabinets on failure"),
        applicationCategory: z
          .enum(["telecom", "substation", "outdoor", "rack_mount"])
          .optional()
          .describe("Preferred cabinet category for scoring bonus"),
      }),
      execute: async (params) => {
        const startMs = Date.now();

        try {
          // 1. Query D1 cabinet catalog
          const cabinetRows = await listCabinets(env.DB);

          if (cabinetRows.length === 0) {
            return {
              success: false,
              error: "No cabinets found in catalog",
              processingTimeMs: Date.now() - startMs,
            };
          }

          // 2. Rank cabinets by fit/count/category
          const battery = {
            width: params.batteryWidth,
            height: params.batteryHeight,
            depth: params.batteryDepth,
          };
          const ranked = rankCabinets(
            cabinetRows,
            battery,
            params.totalBatteryCount,
            params.applicationCategory as CabinetCategory | undefined,
          );

          if (ranked.length === 0) {
            return {
              success: false,
              error: "No cabinets can fit the specified battery dimensions",
              processingTimeMs: Date.now() - startMs,
            };
          }

          // 3. Generate 3 profiles for the top-ranked cabinet
          const topCabinet = ranked[0].template;
          const profiles = generateProfilesForCabinet(
            topCabinet,
            {
              width: params.batteryWidth,
              height: params.batteryHeight,
              depth: params.batteryDepth,
              name: params.batteryName,
            },
            params.totalBatteryCount,
          );

          // 4. Room handshake — validate profiles against room constraints
          const input: MechanicalOptimizationInput = {
            battery: {
              width: params.batteryWidth,
              height: params.batteryHeight,
              depth: params.batteryDepth,
              name: params.batteryName,
            },
            room: {
              length: params.roomLength,
              width: params.roomWidth,
              height: params.roomHeight,
            },
            totalBatteryCount: params.totalBatteryCount,
            systemVoltage: params.systemVoltage,
            validationMode: params.validationMode,
            applicationCategory: params.applicationCategory,
          };

          // Candidate cabinets for auto-resolve fallback (skip top, already used)
          const fallbackTemplates = ranked.slice(1).map((r) => r.template);
          validateLayoutsAgainstRoom(profiles, input, fallbackTemplates);

          // 5. Pick best compliant profile (prefer optimal > generous > tight)
          const preferenceOrder: Array<"optimal" | "generous" | "tight"> = [
            "optimal",
            "generous",
            "tight",
          ];
          const bestProfile =
            preferenceOrder
              .map((mode) => profiles.find((p) => p.mode === mode && p.roomCompliant))
              .find(Boolean) ?? null;

          return {
            success: true,
            profiles: profiles.map(stripProfile),
            bestProfileMode: bestProfile?.mode ?? null,
            candidateCabinetsEvaluated: ranked.length,
            validationMode: params.validationMode,
            processingTimeMs: Date.now() - startMs,
          };
        } catch (err) {
          return {
            success: false,
            error: err instanceof Error ? err.message : "Mechanical optimization failed",
            processingTimeMs: Date.now() - startMs,
          };
        }
      },
    }),
  };
}
