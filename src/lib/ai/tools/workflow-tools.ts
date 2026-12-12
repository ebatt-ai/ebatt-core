/**
 * AI tool definitions for workflow-guided battery system design.
 * Factory pattern: createWorkflowTools(env, ctx: ToolActor) returns tool set.
 * These tools call WorkflowOrchestrator directly (same D1 path as API routes).
 * Projects and workflow actions are attributed to the caller's userId/tenantId
 * (EBATT-508); an unauthenticated caller gets buildAuthRequiredResult from
 * initiateBatteryDesign instead of a project. The seven workflowId-keyed tools
 * resolve the workflow to its owning `projects` row via
 * verifyWorkflowProjectOwnership before any orchestrator call, returning
 * buildWorkflowNotFoundResult for a missing or unowned workflow and
 * buildAuthRequiredResult without a session.
 * No KV caching — all tools create or modify state.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import type { ToolActor } from "./tool-actor";
import { WorkflowOrchestrator } from "@/lib/workflow/orchestrator";
import { createProject } from "@/lib/workflow/queries";
import { verifyWorkflowProjectOwnership } from "@/lib/doc-register/ownership";
import { buildAuthRequiredResult, buildWorkflowNotFoundResult } from "./auth-required";

/**
 * Create workflow tools with injected env bindings.
 * D1 is accessed via closure — not from request context.
 *
 * `userId` is checked at EXECUTE time, not at factory time, like the
 * project-tier factories in index.ts. It stays `string | undefined` on
 * purpose: the chat route's anonymous branch passes "" and other callers may
 * pass nothing, so each tool decides what an absent identity means.
 */
export function createWorkflowTools(env: AIEnv, ctx: ToolActor) {
  const { userId, tenantId } = ctx;
  const getOrchestrator = (): WorkflowOrchestrator =>
    new WorkflowOrchestrator({ db: env.DB, tenantId });

  /**
   * Ownership gate for the seven workflowId-keyed tools (EBATT-508 §4.4).
   * Returns null when the caller owns the workflow's project, otherwise the
   * value the tool must return: a sign-in card without a session, or the same
   * "Workflow not found" value for a missing and an unowned workflow.
   */
  const denyWorkflow = async (
    workflowId: string,
    blockedAction: string,
  ): Promise<Record<string, unknown> | null> => {
    if (!userId) return { ...buildAuthRequiredResult(blockedAction) };
    const owns = await verifyWorkflowProjectOwnership(
      env.DB,
      tenantId,
      workflowId,
      userId,
    );
    return owns ? null : { ...buildWorkflowNotFoundResult(workflowId) };
  };

  // Actor recorded on phase_history / approvals. Every orchestrator call sits
  // behind denyWorkflow, which returns null only for a truthy userId, so this
  // never throws today. If a future tool skips the gate, it throws inside that
  // tool's try/catch and returns an error before any write, instead of
  // recording a made-up actor.
  const actor = (): string => {
    if (!userId) {
      throw new Error(
        "workflow tool reached the orchestrator without a caller identity",
      );
    }
    return userId;
  };

  return {
    initiateBatteryDesign: tool({
      description:
        "Create a new battery system design project and start the 6-phase workflow. Call this when the user wants to begin a new battery design.",
      inputSchema: z.object({
        name: z.string().describe("Project name"),
        description: z
          .string()
          .optional()
          .describe("Project description"),
        applicationType: z
          .enum(["substation", "telecom", "ups", "industrial", "renewable"])
          .optional()
          .describe("Application type for scoring weight profiles"),
        systemVoltage: z
          .number()
          
          .optional()
          .describe("System voltage in volts (e.g., 48, 125, 250)"),
      }),
      execute: async (params): Promise<Record<string, unknown>> => {
        if (!userId) {
          return { ...buildAuthRequiredResult("start a new battery design") };
        }
        try {
          const orchestrator = getOrchestrator();
          const project = await createProject(env.DB, {
            tenantId,
            userId,
            name: params.name,
            description: params.description,
            applicationType: params.applicationType,
            systemVoltage: params.systemVoltage,
          });
          const workflow = await orchestrator.startWorkflow(
            project.id,
            userId,
          );
          return {
            projectId: project.id,
            workflowId: workflow.id,
            name: project.name,
            applicationType: params.applicationType ?? "not specified",
            systemVoltage: params.systemVoltage ?? "not specified",
            currentPhase: "load-profile",
            status: "created",
            message:
              "Project created. Next: submit a load profile with submitLoadProfile.",
          };
        } catch (err) {
          return {
            error: `Failed to create project: ${(err as Error).message}`,
          };
        }
      },
    }),

    submitLoadProfile: tool({
      description:
        "Submit the DC load profile for a battery design project. Phase 1 of 6. Each load has a name, power in watts, duration in minutes, and priority (1=essential, 2=important, 3=deferrable).",
      inputSchema: z.object({
        workflowId: z
          .string()
          .describe("Workflow ID from initiateBatteryDesign"),
        loads: z
          .array(
            z.object({
              name: z.string().describe('Load name (e.g., "Emergency lighting")'),
              powerWatts: z
                .number()
                
                .describe("Power consumption in watts"),
              durationMinutes: z
                .number()
                
                .describe("Duration in minutes"),
              priority: z
                .number()
                .int()
                .describe("1=essential, 2=important, 3=deferrable"),
            }),
          )
          .describe("Array of DC loads"),
        ambientTemperatureC: z
          .number()
          .describe("Ambient temperature in Celsius"),
        designAutonomyMinutes: z
          .number()
          
          .describe("Required autonomy in minutes"),
        agingFactor: z
          .number()
          .default(1.25)
          .optional()
          .describe("Battery aging factor (default 1.25)"),
        designMargin: z
          .number()
          .default(0.1)
          .optional()
          .describe("Design margin as decimal (default 0.10 = 10%)"),
      }),
      execute: async (params): Promise<Record<string, unknown>> => {
        try {
          const denied = await denyWorkflow(params.workflowId, "submit a load profile");
          if (denied) return denied;
          const orchestrator = getOrchestrator();
          const loadProfile = {
            loads: params.loads,
            ambientTemperatureC: params.ambientTemperatureC,
            designAutonomyMinutes: params.designAutonomyMinutes,
            agingFactor: params.agingFactor ?? 1.25,
            designMargin: params.designMargin ?? 0.1,
          };
          const result = await orchestrator.executePhase(
            params.workflowId,
            loadProfile,
          );
          if (!result.success) {
            return { error: result.error ?? "Load profile submission failed" };
          }
          return {
            phase: "load-profile",
            status: "completed",
            totalLoads: params.loads.length,
            totalPowerW: params.loads.reduce((sum, l) => sum + l.powerWatts, 0),
            maxDurationMin: Math.max(
              ...params.loads.map((l) => l.durationMinutes),
            ),
            temperature: params.ambientTemperatureC,
            autonomy: params.designAutonomyMinutes,
            message:
              "Load profile submitted. Next: run IEEE 485 calculation with runIEEE485Calculation.",
          };
        } catch (err) {
          return {
            error: `Load profile failed: ${(err as Error).message}`,
          };
        }
      },
    }),

    runIEEE485Calculation: tool({
      description:
        "Run IEEE 485 battery sizing calculation based on the submitted load profile. Phase 2 of 6. Requires load profile to be submitted first.",
      inputSchema: z.object({
        workflowId: z.string().describe("Workflow ID"),
      }),
      execute: async (params): Promise<Record<string, unknown>> => {
        try {
          const denied = await denyWorkflow(params.workflowId, "run an IEEE 485 calculation");
          if (denied) return denied;
          const orchestrator = getOrchestrator();
          const advance = await orchestrator.advanceToNextPhase(
            params.workflowId,
            actor(),
          );
          if (!advance.success) {
            return {
              error: advance.error ?? "Cannot advance to IEEE 485 phase",
            };
          }
          const result = await orchestrator.executePhase(params.workflowId);
          if (!result.success) {
            return { error: result.error ?? "IEEE 485 calculation failed" };
          }
          const data = result.data as Record<string, unknown> | undefined;
          return {
            phase: "ieee485-calc",
            status: "completed",
            requiredCellCapacity: data?.requiredCellCapacity,
            cellsInSeries: data?.cellsInSeries,
            stringCapacity: data?.stringCapacity,
            // EBATT-434 (#790): the engine emits KILOWATT-hours
            // (engine-ieee485.ts:338 `(stringCapacity * voltage) / 1000`,
            // rounded to 1 dp at :368). The key carries the unit because this
            // payload is read by a language model with no output schema to
            // consult — the same mapping calculation-tools.ts:153 and
            // design-engine.ts:281 already make. `PhaseCompletedCard` does not
            // read this key, so nothing rendered changes.
            energyCapacityKwh: data?.energyCapacity,
            peakCurrent: data?.peakCurrent,
            warnings: (data?.warnings as unknown[]) ?? [],
            complianceNotes: (data?.complianceNotes as unknown[]) ?? [],
            requiresApproval: true,
            message:
              "IEEE 485 sizing complete. This phase requires approval. Use requestPhaseApproval to request review.",
          };
        } catch (err) {
          return {
            error: `IEEE 485 calculation failed: ${(err as Error).message}`,
          };
        }
      },
    }),

    searchBatteryOptions: tool({
      description:
        "Search for compatible batteries based on IEEE 485 sizing results. Phase 3 (battery-select). Requires IEEE 485 to be completed and approved first.",
      inputSchema: z.object({
        workflowId: z.string().describe("Workflow ID"),
        applicationType: z
          .enum(["substation", "telecom", "ups", "industrial", "renewable"])
          .optional()
          .describe("Application type for scoring weights"),
        criticality: z
          .enum(["standard", "critical"])
          .optional()
          .describe("Criticality level (critical shifts weight from capacity fit to discharge rate)"),
      }),
      execute: async (params): Promise<Record<string, unknown>> => {
        try {
          const denied = await denyWorkflow(params.workflowId, "search battery options");
          if (denied) return denied;
          const orchestrator = getOrchestrator();
          const advance = await orchestrator.advanceToNextPhase(
            params.workflowId,
            actor(),
          );
          if (!advance.success) {
            return {
              error:
                advance.error ?? "Cannot advance to battery selection phase",
            };
          }
          const result = await orchestrator.executePhase(params.workflowId, {
            applicationType: params.applicationType,
            criticality: params.criticality,
          });
          if (!result.success) {
            return { error: result.error ?? "Battery selection failed" };
          }
          const data = result.data as Record<string, unknown> | undefined;
          const rec = data?.recommendation as Record<string, unknown> | undefined;
          const battery = rec?.battery as Record<string, unknown> | undefined;
          const score = rec?.score as Record<string, unknown> | undefined;
          return {
            phase: "battery-select",
            status: "completed",
            recommendation: rec
              ? {
                  model: battery?.model,
                  manufacturer: battery?.manufacturer_name,
                  chemistry: battery?.chemistry,
                  voltage: battery?.nominal_voltage,
                  capacity: battery?.capacity_ah,
                  compositeScore: score?.composite,
                  configuration: rec.configuration,
                }
              : null,
            alternativeCount:
              ((data?.alternatives as unknown[])?.length ?? 0),
            requiresApproval: true,
            message:
              "Battery selection complete. This phase requires approval before proceeding to spatial layout.",
          };
        } catch (err) {
          return {
            error: `Battery selection failed: ${(err as Error).message}`,
          };
        }
      },
    }),

    generateSpatialLayout: tool({
      description:
        "Generate optimized spatial layout for selected batteries in the battery room. Phase 4 (spatial-layout). Requires battery selection to be completed and approved.",
      inputSchema: z.object({
        workflowId: z.string().describe("Workflow ID"),
        roomLength: z
          .number()
          
          .describe("Room length in meters"),
        roomWidth: z.number().describe("Room width in meters"),
        roomHeight: z.number().describe("Room height in meters"),
      }),
      execute: async (params): Promise<Record<string, unknown>> => {
        try {
          const denied = await denyWorkflow(params.workflowId, "generate a spatial layout");
          if (denied) return denied;
          const orchestrator = getOrchestrator();
          const advance = await orchestrator.advanceToNextPhase(
            params.workflowId,
            actor(),
          );
          if (!advance.success) {
            return {
              error: advance.error ?? "Cannot advance to spatial layout phase",
            };
          }
          const result = await orchestrator.executePhase(params.workflowId, {
            length: params.roomLength,
            width: params.roomWidth,
            height: params.roomHeight,
          });
          if (!result.success) {
            return { error: result.error ?? "Spatial layout failed" };
          }
          const data = result.data as Record<string, unknown> | undefined;
          const best = data?.bestCandidate as Record<string, unknown> | undefined;
          const scores = best?.scores as Record<string, unknown> | undefined;
          const violations = best?.violations as unknown[] | undefined;
          return {
            phase: "spatial-layout",
            status: "completed",
            bestLayout: best
              ? {
                  arrangement: best.arrangement,
                  rackCount: best.rackCount,
                  compositeScore: scores?.composite,
                  spaceUtilization: scores?.spaceUtilization,
                  compliance: scores?.compliance,
                  violationCount: violations?.length ?? 0,
                }
              : null,
            alternativeCount:
              (((data?.candidates as unknown[])?.length ?? 1) - 1),
            roomAnalysis: data?.roomAnalysis,
            message:
              "Spatial layout generated. Next: calculate ventilation with calculateVentilation.",
          };
        } catch (err) {
          return {
            error: `Spatial layout failed: ${(err as Error).message}`,
          };
        }
      },
    }),

    calculateVentilation: tool({
      description:
        "Calculate hydrogen venting requirements for the battery room per EN 50272-2. Phase 5 (ventilation). Requires spatial layout to be completed.",
      inputSchema: z.object({
        workflowId: z.string().describe("Workflow ID"),
      }),
      execute: async (params): Promise<Record<string, unknown>> => {
        try {
          const denied = await denyWorkflow(params.workflowId, "calculate ventilation");
          if (denied) return denied;
          const orchestrator = getOrchestrator();
          const advance = await orchestrator.advanceToNextPhase(
            params.workflowId,
            actor(),
          );
          if (!advance.success) {
            return {
              error:
                advance.error ?? "Cannot advance to ventilation phase",
            };
          }
          const result = await orchestrator.executePhase(params.workflowId);
          if (!result.success) {
            return {
              error: result.error ?? "Ventilation calculation failed",
            };
          }
          const data = result.data as Record<string, unknown> | undefined;
          const note = (data?.note as string) ?? "";
          return {
            phase: "ventilation",
            status: "completed",
            hydrogenProduction: data?.hydrogenProduction,
            ventilationFlow: data?.ventilationFlow,
            apertureArea: data?.apertureAreaStandard,
            equivalentDiameter: data?.equivalentDiameter,
            airChangesPerHour: data?.airChangesPerHour,
            recommendations: (data?.recommendations as unknown[]) ?? [],
            complianceNotes: (data?.complianceNotes as unknown[]) ?? [],
            isLithium: note.includes("LiFePO4"),
            message:
              "Ventilation analysis complete. Next: generate deliverables with generateDeliverables.",
          };
        } catch (err) {
          return {
            error: `Ventilation calculation failed: ${(err as Error).message}`,
          };
        }
      },
    }),

    requestPhaseApproval: tool({
      description:
        "Request human approval for the current workflow phase. Required for ieee485-calc, battery-select, and spatial-layout phases before advancing.",
      inputSchema: z.object({
        workflowId: z.string().describe("Workflow ID"),
        comments: z
          .string()
          .optional()
          .describe("Comments for the reviewer"),
      }),
      execute: async (params): Promise<Record<string, unknown>> => {
        try {
          const denied = await denyWorkflow(params.workflowId, "request phase approval");
          if (denied) return denied;
          const orchestrator = getOrchestrator();
          const status = await orchestrator.getWorkflowStatus(
            params.workflowId,
          );
          if (!status) {
            return { error: "Workflow not found" };
          }
          const result = await orchestrator.requestApproval(
            params.workflowId,
            actor(),
          );
          if (!result.success) {
            return { error: result.error ?? "Approval request failed" };
          }
          return {
            phase: status.currentPhase,
            status: "review",
            message: `Approval requested for ${status.currentPhase}. The user must approve or reject before the workflow can advance.`,
            comments: params.comments,
          };
        } catch (err) {
          return {
            error: `Approval request failed: ${(err as Error).message}`,
          };
        }
      },
    }),

    generateDeliverables: tool({
      description:
        "Generate the final documentation package summarizing all design phases. Phase 6 (documentation). Requires all prior phases to be completed.",
      inputSchema: z.object({
        workflowId: z.string().describe("Workflow ID"),
      }),
      execute: async (params): Promise<Record<string, unknown>> => {
        try {
          const denied = await denyWorkflow(params.workflowId, "generate deliverables");
          if (denied) return denied;
          const orchestrator = getOrchestrator();
          const advance = await orchestrator.advanceToNextPhase(
            params.workflowId,
            actor(),
          );
          if (!advance.success) {
            return {
              error:
                advance.error ?? "Cannot advance to documentation phase",
            };
          }
          const result = await orchestrator.executePhase(params.workflowId);
          if (!result.success) {
            return {
              error: result.error ?? "Documentation generation failed",
            };
          }
          const data = result.data as Record<string, unknown> | undefined;
          const phases = data?.phases as Record<string, unknown> | undefined;
          return {
            phase: "documentation",
            status: "completed",
            generatedAt: data?.generatedAt,
            phasesIncluded: phases ? Object.keys(phases) : [],
            complianceNoteCount:
              ((data?.complianceNotes as unknown[])?.length ?? 0),
            warningCount: ((data?.warnings as unknown[])?.length ?? 0),
            workflowComplete: true,
            message:
              "Design documentation generated. The battery system design workflow is complete.",
          };
        } catch (err) {
          return {
            error: `Documentation generation failed: ${(err as Error).message}`,
          };
        }
      },
    }),
  };
}
