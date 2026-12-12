/**
 * AI tool registry — merges tool sets for streamText().
 * Supports conditional loading to reduce prompt size and TTFT.
 */
import type { AIEnv } from "../provider";
import { createBatteryTools } from "./battery-tools";
import { createCalculationTools } from "./calculation-tools";
import { createSpatialTools } from "./spatial-tools";
import { createDcSystemTools } from "./dc-system-tools";
import { createWorkflowTools } from "./workflow-tools";
import { createWorkflowProjectTools } from "./workflow-project-tools";
import { createWorkflowOptionalTools } from "./workflow-optional-tools";
import { createValidationTools } from "./validation-tools";
import { createSubstationTools } from "./substation-tools";
import { createLogisticsTools } from "./logistics-tools";
import { createRiskTools } from "./risk-tools";
import { createProjectTools } from "./project-tools";
import { createClarifyingTools } from "./clarifying-tools";
import { createInputTools } from "./input-tools";
import { createActionTools } from "./action-tools";
import { createProjectDocumentTools } from "./project-document-tools";
import { createProjectTemplateTools } from "./project-template-tools";
import { createMechanicalTools } from "./mechanical-tools";
import { createDocRegisterTools } from "./doc-register-tools";
import { createCommsTools } from "./comms-tools";
import { createProjectContextTools } from "./project-context-tools";
import { createCostAnalysisTools } from "./cost-analysis-tools";
import { createExpertAdviceTools } from "./expert-advice-tools";
import { createSaveDeliverableTool } from "./save-deliverable-tool";
import { createAtlasRecommendationTools } from "./atlas-recommendation-tools";
import type { ToolActor } from "./tool-actor";

// EBATT-215 Sprint 4: barrel re-export only. The tool requires a userId +
// tenantId closure and is registered directly in the chat-route tools map,
// following the userId-gated convention documented above.
export { createSaveDeliverableTool };

interface ToolOptions {
  /**
   * Include the PROJECT tier — tools scoped to an open project rather than to
   * the legacy 6-phase workflow. Gated on an authenticated `projectId` in the
   * chat route, which is the condition that actually holds in production
   * (EBATT-497 §2.2). Defaults to true for backward compatibility with the
   * pre-EBATT-497 two-argument call shape, now `createAllTools(env, ctx)`.
   */
  includeProject?: boolean;
  /**
   * The RETIRED legacy workflow tier (PRD D1, EBATT-552). Defaults to FALSE. After
   * EBATT-552 Sprint 5 no chat lane sets it; only the EBATT-530 census builds it, so
   * its tools stay ownership-probed until the modules are deleted.
   */
  includeWorkflow?: boolean;
}

/**
 * Tool names in the project tier — registered when an authed projectId exists.
 * Asserted against the live factory output by
 * `src/__tests__/ai/tool-tier-registry.test.ts` (T2), so this array cannot
 * drift from the factories it describes.
 */
export const PROJECT_TIER_TOOL_NAMES = [
  "calculateShippingLogistics",
  "assessDesignRisk",
  "analyzeProjectSpec",
  "interpretProjectDocument",
  "listProjectDocuments",
  "retryDocumentExtraction",
  "suggestProjectTemplate",
  "optimizeMechanicalLayout",
  "manageDocumentRegister",
  "createTransmittal",
  "manageRFI",
  "searchProjectDocuments",
  "getProjectFact",
  "listProjectFacts",
  "getProjectSummary",
  "estimateSystemCost",
  "readExpertAdvice",
] as const;

/**
 * The retired legacy workflow tier (EBATT-552): registered only when
 * `includeWorkflow` is set.
 */
export const WORKFLOW_TIER_TOOL_NAMES = [
  "initiateBatteryDesign",
  "submitLoadProfile",
  "runIEEE485Calculation",
  "searchBatteryOptions",
  "generateSpatialLayout",
  "calculateVentilation",
  "requestPhaseApproval",
  "generateDeliverables",
  // EBATT-552 Sprint 4: moved here from the chat route's hasWorkflow spread.
  "runProjectWorkflow",
  "executeWorkflowSizing",
  "executeWorkflowSpatial",
  "executeWorkflowFloorPlan",
  "executeWorkflowSld",
  "executeWorkflow3d",
  "executeWorkflowRfq",
  "updateWorkflowProgress",
  "executeWorkflowRisk",
  "executeWorkflowLogistics",
] as const;

/*
 * ADDING A TOOL? If its input takes a project, workflow, document, quote, upload or
 * simulation id, list it in ./tool-ownership-registry.ts. CI enumerates every factory
 * this file and the chat route register (EBATT-530) and fails on an owned id that has
 * neither a probe nor a file:line-cited exemption.
 */
/**
 * Create AI tools with injected env bindings.
 * By default includes all tools for backward compatibility.
 *
 * NOTE: Quote tools, quote status tools, comparison tools, recommendation tools,
 * user battery tools, the workflow resume tool, package tools, and
 * deliverable tools are NOT included here — they require userId and are
 * merged separately in the chat route handler.
 */
export function createAllTools(env: AIEnv, ctx: ToolActor, options?: ToolOptions) {
  const { userId } = ctx;
  // `includeProject` defaults to true: the bare call shape `createAllTools(env, ctx)`
  // still means "core + project tier"
  // (src/__tests__/atlas/atlas-recommendation-tool.test.ts). DANGER: because
  // that default is true, every caller that wants a RESTRICTED set must pass
  // it. Both chat-route call sites already do so as of EBATT-497 —
  // `includeProject: false` on the anon branch (route.ts) and
  // `includeProject: hasProject` on the authed branch (Sprint 2, #961: the
  // authed branch passed `hasWorkflow` for one sprint as a transitional
  // no-op; it now keys off projectId). Do not "simplify" either of those
  // away: dropping one silently widens that lane to the whole project tier,
  // including the document, cost and expert-advice tools.
  //
  // `includeWorkflow` defaults to FALSE (EBATT-552 Sprint 4): fail-closed, so a
  // bare call registers no tool of the retired workflow tier.
  const includeProject = options?.includeProject ?? true;
  const includeWorkflow = options?.includeWorkflow ?? false;

  // Core tools — always loaded (battery search, calculations, clarifying)
  const core = {
    ...createBatteryTools(env, ctx),
    ...createCalculationTools(env, ctx),
    ...createSpatialTools(env),
    ...createDcSystemTools(env),
    ...createClarifyingTools(env),
    ...createInputTools(env),
    ...createActionTools(env),
    ...createSubstationTools(env),
    ...createValidationTools(env),
    ...createAtlasRecommendationTools(env), // EBATT-238
  };

  // EBATT-497: the project tier is gated on an authenticated projectId, NOT on
  // workflowId. The production transport never sends workflowId
  // (useBatteryAssistantState.prepareSendMessagesRequest), so the old single
  // `includeWorkflow` gate left all 17 of these unregistered in every real
  // chat while the system prompt kept advertising them (#961). These factories
  // take a userId and check it at EXECUTE time, not at factory time, so
  // constructing them for an authenticated caller changes no auth boundary.
  const project = includeProject
    ? {
        ...createLogisticsTools(env),
        ...createRiskTools(env),
        ...createProjectTools(env),
        ...createProjectDocumentTools(env, userId),
        ...createProjectTemplateTools(),
        ...createMechanicalTools(env),
        ...createDocRegisterTools(env, ctx),
        ...createCommsTools(env, ctx),
        ...createProjectContextTools(env, ctx),
        ...createCostAnalysisTools(env, userId),
        ...createExpertAdviceTools(env, ctx),
      }
    : {};

  // The legacy 6-phase workflow tier — the phase tools, the workflow project
  // tools and the optional workflow steps (EBATT-552 Sprint 4 moved the last
  // two here from the chat route). Retired from chat (PRD D1): only an explicit
  // `includeWorkflow` builds it. All three factories receive the caller's
  // identity (EBATT-508) and check userId at EXECUTE time, like the
  // project-tier factories above, so an empty userId gets an auth-required
  // result rather than a widened boundary.
  const workflow = includeWorkflow
    ? {
        ...createWorkflowTools(env, ctx),
        ...createWorkflowProjectTools(env, userId ?? ""),
        ...createWorkflowOptionalTools(env, userId ?? ""),
      }
    : {};

  return { ...core, ...project, ...workflow };
}
