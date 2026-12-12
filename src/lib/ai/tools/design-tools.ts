/**
 * AI tool definitions for the Design Studio (EBATT-255).
 * Factory pattern: createDesignTools(env, ctx: AuthedToolActor, activeProjectId).
 *
 * Three kinds of tool live here:
 *  - Pure-result tools (no write, no propose): `optimizeArrangement`,
 *    `runVentilationDesign` call the spatial/ventilation engines directly and
 *    return token-thin summaries.
 *  - Propose-only tools: `setSectorPreset`, `placeVentPorts` return
 *    `{ proposedPatch, summary[, rationale] }` and NEVER write ProjectContext
 *    directly (TARGET-UX-SPEC §4.5 — the confirmation-card UI that consumes
 *    `proposedPatch` lands in Sprint 5). `proposedPatch` keys are limited to
 *    exactly the field being changed so the Sprint-5 `.strict()` PATCH
 *    boundary stays clean (carried hazard from EBATT-249).
 *  - Write tools spread from `project-write-tools.ts`
 *    (`saveProjectRequirements`, `selectProjectBattery`), which write the open
 *    project only after the user states or picks a value (EBATT-542 D2).
 *
 * Registered in the chat route's authenticated `hasProject` block only
 * (route.ts), so anonymous and project-less requests never receive these tools.
 *
 * Sprint 3 ships the first four of seven tools; Sprint 4 appends
 * applyExtractedLoads / generateDrawingSet / assembleBundle to this same file
 * (hence activeProjectId and the actor's tenant are accepted now for signature parity).
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import type { AuthedToolActor } from "./tool-actor";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { resolveWeights, type SectorPresetId } from "@/lib/spatial/sector-presets";
import { designVentilationSystem } from "@/lib/ventilation/ventilation-design";
import type { LoadStep, ProjectContextPatch } from "@/lib/project-context/types";
import { parseLoadSchedule } from "@/lib/project-documents/load-bridge";
import { buildDutyCycleProfile } from "@/lib/project-documents/extraction-to-requirements";
import { getProjectContext } from "@/lib/project-context/queries";
import { buildProjectWriteTools } from "./project-write-tools";
import { runPreIssueQa } from "../design-qa";
import { getCached, generateCacheKey, CACHE_TTL } from "../cache";

/** Runtime tuple of sector-preset ids (kept in sync with SectorPresetId via `satisfies`). */
const SECTOR_PRESET_IDS = [
  "telecom",
  "data_center",
  "industrial",
  "utility",
  "balanced",
  "custom",
] as const satisfies readonly SectorPresetId[];

/** Patch-confirmation contract returned by propose-only tools (§4.6). */
interface ProposedPatchResult {
  proposedPatch: ProjectContextPatch;
  summary: string;
  rationale?: string;
}

/**
 * Create Design Studio AI tools with injected env bindings.
 * The EBATT-542 D-9 write tools `saveProjectRequirements` and
 * `selectProjectBattery` are spread first and write `activeProjectId` as
 * `userId`; `tenantId` scopes `selectProjectBattery`'s catalogue read.
 */
export function createDesignTools(
  env: AIEnv,
  ctx: AuthedToolActor,
  activeProjectId: string | null = null,
) {
  const { userId, tenantId } = ctx;
  return {
    ...buildProjectWriteTools(env, userId, activeProjectId, tenantId),
    optimizeArrangement: tool({
      description:
        "Optimize battery room layout with an optional sector preset. Places batteries in rows respecting IEEE 484/NEC 480 clearances and returns ranked candidates. A sectorPreset (telecom/data_center optimise for footprint; industrial/utility for maintenance access) selects the scoring weights. Pure — does not save.",
      inputSchema: z.object({
        room: z.object({
          length: z.number().describe("Room length in meters"),
          width: z.number().describe("Room width in meters"),
          height: z.number().describe("Room height in meters"),
          obstacles: z
            .array(z.object({ x: z.number(), y: z.number(), width: z.number(), depth: z.number() }))
            .default([])
            .describe("Fixed obstacles in the room"),
        }),
        batteryWidth: z.number().describe("Battery rack width in meters"),
        batteryDepth: z.number().describe("Battery rack depth in meters"),
        batteryHeight: z.number().describe("Battery rack height in meters"),
        batteryCount: z.number().int().describe("Number of batteries to place"),
        systemVoltage: z.number().describe("System DC voltage in volts"),
        sectorPreset: z
          .enum(SECTOR_PRESET_IDS)
          .optional()
          .describe("Sector optimisation profile selecting scoring weights (default: balanced)"),
      }),
      execute: async (params) => {
        try {
          const cacheKey = generateCacheKey("optimizeArrangement", params);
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
              weights: resolveWeights(params.sectorPreset ?? "balanced"),
            });

            // Token-efficient summary for AI (mirrors spatial-tools optimizeLayout).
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

    runVentilationDesign: tool({
      description:
        "Design the room ventilation system from H2 venting rate and room geometry. Returns required airflow, natural/forced split, fan count, aperture area. Pure — does not save; pair with a confirmation if persisting.",
      inputSchema: z.object({
        hydrogenProductionRate: z.number().describe("H2 production rate (m3/h)"),
        ventilationFlow: z.number().describe("Required ventilation flow (m3/h)"),
        roomHeight: z.number().describe("Room height (m)"),
        heightDifference: z
          .number()
          .optional()
          .describe("Inlet/outlet height difference for stack effect (m)"),
        temperatureCelsius: z.number().describe("Operating temperature (C)"),
        altitudeMeters: z.number().describe("Site altitude above sea level (m)"),
      }),
      execute: async (input) => {
        try {
          return designVentilationSystem(input);
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Ventilation design failed" };
        }
      },
    }),

    setSectorPreset: tool({
      description:
        "Propose setting the project's sector preset (optimisation profile). Returns a proposed ProjectContext patch for user confirmation — does NOT save.",
      inputSchema: z.object({
        preset: z.enum(SECTOR_PRESET_IDS).describe("Sector preset to apply"),
      }),
      execute: async ({ preset }): Promise<ProposedPatchResult> => {
        return {
          proposedPatch: { sectorPreset: preset },
          summary: `Set sector preset to ${preset}`,
        };
      },
    }),

    placeVentPorts: tool({
      description:
        "Propose ventilation inlet/outlet port placements. In 'auto' mode applies the EN 50272-2 cross-flow rule (inlet low on the longest free wall, outlet high on the opposite wall). In 'manual' mode echoes the provided ports. Returns a proposed ProjectContext patch for user confirmation — does NOT save.",
      inputSchema: z.object({
        mode: z.enum(["auto", "manual"]).default("auto").describe("Placement mode"),
        room: z
          .object({
            length: z.number().describe("Room length in meters"),
            width: z.number().describe("Room width in meters"),
            height: z.number().describe("Room height in meters"),
          })
          .optional()
          .describe("Room dimensions (required for auto mode)"),
        ports: z
          .array(z.object({
            kind: z.enum(["inlet", "outlet"]),
            x: z.number(),
            y: z.number(),
            z: z.number(),
            wall: z.string().optional(),
          }))
          .optional()
          .describe("Explicit ports (required for manual mode)"),
      }),
      execute: async ({ mode, room, ports }): Promise<ProposedPatchResult> => {
        if (mode === "manual") {
          const manualPorts = ports ?? [];
          return {
            proposedPatch: { ventPorts: manualPorts },
            summary: `Place ${manualPorts.length} ventilation port(s) (manual)`,
            rationale: "Manual placement — ports supplied by the user/assistant verbatim.",
          };
        }

        // Auto: EN 50272-2 cross-flow — inlet low on the longest free wall,
        // outlet high on the opposite wall to drive H2 across the room.
        //
        // Ports anchor the two diagonal corners of the floor plan: the inlet at
        // the (0,0) origin corner, the outlet at the far (length,width) corner.
        // Only the `wall` label flips with orientation — it selects which of the
        // two walls meeting at each corner the port mounts on, so the port always
        // sits on a *longest* wall and the inlet/outlet stay on opposing planes:
        //   landscape (length >= width): inlet south (y=0) ↔ outlet north (y=width)
        //   portrait  (width  >  length): inlet west  (x=0) ↔ outlet east  (x=length)
        const length = room?.length ?? 0;
        const width = room?.width ?? 0;
        const height = room?.height ?? 0;
        const longestIsLength = length >= width;
        const inlet = {
          kind: "inlet" as const,
          x: 0,
          y: 0,
          z: 0,
          wall: longestIsLength ? "south" : "west",
        };
        const outlet = {
          kind: "outlet" as const,
          x: length,
          y: width,
          z: height,
          wall: longestIsLength ? "north" : "east",
        };
        return {
          proposedPatch: { ventPorts: [inlet, outlet] },
          summary: "Auto-place cross-flow ventilation ports (1 inlet, 1 outlet)",
          rationale:
            "EN 50272-2 cross-flow: low inlet on the longest free wall and high outlet on the opposite wall maximise sweep of hydrogen across the room.",
        };
      },
    }),

    // ----- Sprint 4 action tools -----------------------------------------

    applyExtractedLoads: tool({
      description:
        "Parse an extracted load schedule string into the flattened IEEE 485 duty cycle and propose it as a ProjectContext patch for user confirmation. Entries are ';'-separated: 'name, continuous|momentary, rating[, duration[, startMinute]]' or 'start-endmin: loadA'. The same builder Confirm & Save uses reads both grammars; an entry that cannot be placed yields no proposal. Amps-only loads need the DC system voltage to convert (kW = A × V / 1000); when the voltage is unknown this returns a typed needsVoltage gap instead of guessing — does NOT save.",
      inputSchema: z.object({
        scheduleText: z
          .string()
          .describe(
            "Flattened load string: ';'-separated entries of 'name, type, rating[, duration]' or 'start-endmin: loadA'",
          ),
        systemVoltageV: z
          .number()
          .nullable()
          .describe("DC system voltage in volts, or null if unknown (gates amps→kW conversion)"),
      }),
      execute: async ({
        scheduleText,
        systemVoltageV,
      }): Promise<
        | ProposedPatchResult
        | { needsVoltage: true; ampsOnlyCount: number; skippedCount: number; summary: string }
        | { summary: string; skippedCount: number }
        | { error: string }
      > => {
        try {
          // L2 (#3343): the ONE builder, tried under each grammar key; no grammar detector and no
          // second parser. parseLoadSchedule tries PERIOD_ENTRY first on EVERY entry whichever key
          // the string came under (load-bridge.ts:120-137), so the key selects only the PLACEMENT
          // rule (extraction-to-requirements.ts:163): the summary key places a continuous entry at
          // minute 0 and a momentary entry at its stated minute; the schedule key places every
          // entry at its stated start minute, whatever its type. A period string under the summary
          // key parses cleanly but is refused there — a period step carries no `kind`, so
          // summaryRow returns null — and the schedule attempt places it. Symmetrically, the
          // schedule key accepts a comma entry that states its start minute, whatever its type.
          const profile =
            buildDutyCycleProfile({ systemVoltage: systemVoltageV, loadSummary: scheduleText }) ??
            buildDutyCycleProfile({
              systemVoltage: systemVoltageV,
              loadScheduleSummary: scheduleText,
            });

          if (profile !== null) {
            // EXPLICIT field mapping — never spread a step (in-memory `source`/`startMinute`
            // would breach the .strict() PATCH boundary; EBATT-249 hazard).
            const steps: LoadStep[] = profile.steps.map((s) => ({
              durationMinutes: s.durationMinutes,
              loadKw: s.loadKw,
              label: s.label,
            }));
            return {
              proposedPatch: { loadProfile: { presetId: null, steps } },
              summary: `Apply ${steps.length} extracted load step(s)`,
            };
          }

          // No complete profile. Classify the gap with the existing parser (one parser, not a
          // second) and return NO proposedPatch: a partial profile would undercount, and L1's
          // all-or-nothing rule makes Confirm & Save refuse it anyway.
          const parsed = parseLoadSchedule(scheduleText, systemVoltageV);
          if (parsed.status === "empty") return { error: "No parseable load steps." };
          if (parsed.status === "needsVoltage") {
            return {
              needsVoltage: true,
              ampsOnlyCount: parsed.ampsOnlyCount,
              skippedCount: parsed.skippedCount,
              summary: `${parsed.ampsOnlyCount} load step(s) are amps-only; provide the DC system voltage to convert.`,
            };
          }
          // The parser cannot tell a period entry from a typeless summary entry without a second
          // grammar detector (forbidden here), so name the accepted forms instead of guessing the
          // cause. Plain words: the card prints this string to the user (amendment A3).
          const skipped = parsed.skippedCount;
          const unreadable =
            skipped > 0
              ? ` ${skipped} ${skipped === 1 ? "entry could" : "entries could"} not be read.`
              : "";
          return {
            summary:
              `Could not build one complete duty cycle from these loads.${unreadable} ` +
              "Nothing is proposed. Each load needs a size, a duration and a type " +
              "(continuous or momentary), and a momentary load also needs the minute it starts. " +
              "There must be a load at every minute of the discharge.",
            skippedCount: skipped,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Load schedule parse failed" };
        }
      },
    }),

    generateDrawingSet: tool({
      description:
        "Run the pre-issue QA gate for the project's Design Studio drawing set (title " +
        "block complete, zero unwaived violations, topology not stale, ventilation result " +
        "present) and report the pass/fail verdict with deep-link fixes for any failed " +
        "check. This evaluates readiness ONLY: it does not render, number, revision-control, " +
        "or persist any drawing. To actually generate and save the drawing set, the user " +
        "compiles it in the Design Studio (the Drawings panel renders the PDFs client-side " +
        "and saves them at S0). Returns { qa, note }.",
      inputSchema: z.object({
        titleBlockComplete: z
          .boolean()
          .describe("Title block (project name/code, issue date, doc number) is complete"),
        unwaivedViolationCount: z
          .number()
          .int()
          .min(0)
          .describe("Number of clearance/safety violations not yet waived"),
        topologyStale: z
          .boolean()
          .describe("Battery topology is stale relative to the current layout"),
        ventilationResultPresent: z
          .boolean()
          .describe("A ventilation design result exists for the room"),
      }),
      execute: async (input) => {
        if (activeProjectId == null) {
          return { error: "Open a project first." };
        }
        const qa = runPreIssueQa(input);
        return {
          qa,
          note:
            "Pre-issue QA evaluated. This assistant checks readiness only — it does not " +
            "render, number, or issue documents. To produce and save the drawing set, open " +
            "the Design Studio and use the Drawings panel’s “Generate drawings” action.",
        };
      },
    }),

    assembleBundle: tool({
      description:
        "List the project's already-compiled Design Studio drawing documents as a read-only bundle manifest. Does NOT compile or re-compile anything — it surfaces the persisted drawing set so the user can review what has been issued.",
      inputSchema: z.object({}),
      execute: async () => {
        if (activeProjectId == null) {
          return { error: "Open a project first." };
        }
        try {
          const context = await getProjectContext(env.DB, activeProjectId, userId);
          if (!context) {
            return { error: "Project not found." };
          }
          const ds = context.drawingSet;
          const manifest = ds
            ? (
                [
                  { docType: "FLOOR", docId: ds.floorDocId },
                  { docType: "ELEVATION_2D", docId: ds.elevationDocId },
                  { docType: "FLOOR3D", docId: ds.floor3dDocId },
                ] as const
              )
                .filter((e) => e.docId != null)
                .map((e) => ({ docType: e.docType, docId: e.docId as string }))
            : [];
          if (manifest.length === 0) {
            return { manifest: [], note: "No compiled design docs found for this project yet." };
          }
          return {
            manifest,
            generatedAt: ds?.generatedAt ?? null,
            note: `Bundle manifest of ${manifest.length} issued drawing document(s).`,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : "Bundle manifest failed" };
        }
      },
    }),
  };
}
