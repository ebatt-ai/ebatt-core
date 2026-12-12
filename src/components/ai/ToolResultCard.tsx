"use client";

/**
 * ToolResultCard — Router for AI chat tool result cards.
 * Delegates rendering to card components in ./cards/.
 */
import React from "react";
import {
  SearchBatteriesCard,
  BatteryDetailCard,
  CompareBatteriesCard,
} from "./cards/battery-summary-cards";
import type {
  BatteryDetail,
  SearchBatteriesOutput,
  CompareBatteriesOutput,
} from "./cards/battery-summary-cards";
import {
  ManufacturersCard,
  DischargeRateCard,
  RecommendBatteriesCard,
  AdvancedBatterySearchCard,
  NormalizeBatteryTermCard,
} from "./cards/battery-cards";
import type {
  RecommendBatteriesOutput,
  AdvancedBatterySearchOutput,
  NormalizationOutput,
  DischargeRateResult,
} from "./cards/battery-cards";
import { CalculationCard, H2ZoneCalculationCard, VentilationDesignCard, SubstationDesignCard, LoadProfileCard } from "./cards/calculation-cards";
import type { CalcResult, H2ZoneCalcOutput, VentilationDesignOutput, SubstationDesignOutput, LoadProfileOutput } from "./cards/calculation-cards";
import {
  WorkflowStartedCard,
  PhaseCompletedCard,
  ApprovalRequestedCard,
  WorkflowCompleteCard,
  GenerateQuoteRequestCard,
} from "./cards/workflow-cards";
import type {
  WorkflowStartedOutput,
  PhaseCompletedOutput,
  ApprovalRequestedOutput,
  GenerateQuoteRequestOutput,
} from "./cards/workflow-cards";
import { LoadingCard, ErrorCard, GenericCard } from "./cards/shared-cards";
import { ValidationResultCard } from "./cards/validation-cards";
import type { ValidationToolOutput } from "./cards/validation-cards";
import { ManufacturerMatchCard } from "./cards/match-card";
import type { MatchManufacturersCardOutput } from "./cards/match-card";
import { QuoteStatusCard } from "./cards/quote-cards";
import type { QuoteStatusOutput } from "./cards/quote-cards";
import { LogisticsCard } from "./cards/logistics-cards";
import type { LogisticsOutput } from "./cards/logistics-cards";
import { RiskAssessmentCard } from "./cards/risk-cards";
import type { RiskAssessmentOutput } from "./cards/risk-cards";
import { QuoteComparisonCard } from "./cards/comparison-cards";
import type { ComparisonOutput } from "./cards/comparison-cards";
import { UserBatteryExtractionCard, UserBatteryListCard } from "./cards/user-battery-cards";
import type { UserBatteryExtractionOutput, UserBatteryListOutput } from "./cards/user-battery-cards";
import { ProjectSpecCard } from "./cards/project-cards";
import type { ProjectSpecOutput } from "./cards/project-cards";
import { ClarifyingQuestionsCard } from "./cards/clarifying-cards";
import type { ClarifyingQuestionsOutput } from "./cards/clarifying-cards";
import { BatteryRecommendationCard } from "./cards/recommendation-cards";
import type { RecommendationOutput } from "./cards/recommendation-cards";
import { WorkflowProgressCard } from "./cards/workflow-progress-cards";
import type { WorkflowProgressOutput } from "./cards/workflow-progress-cards";
import { InputChoiceCard } from "./cards/input-choice-card";
import type { InputChoiceOutput } from "./cards/input-choice-card";
import { InputFieldCard } from "./cards/input-field-card";
import type { InputFieldOutput } from "./cards/input-field-card";
import { SuggestedActionsCard } from "./cards/suggested-actions-card";
import type { SuggestedActionsOutput } from "./cards/suggested-actions-card";
import { ErrorRecoveryCard, hasRecoveryInfo } from "./cards/error-recovery-card";
import type { ErrorRecoveryOutput } from "./cards/error-recovery-card";
import { AuthRequiredCard, SIGN_IN_REQUIRED_LABEL } from "./cards/auth-required-card";
import type { AuthRequiredResult } from "@/lib/ai/tools/auth-required";
import { ProjectExtractionCard, ProjectDocumentListCard } from "./cards/project-document-cards";
import type { ProjectExtractionOutput, ProjectDocumentListOutput } from "./cards/project-document-cards";
import { ProjectTemplateCard } from "./cards/project-template-card";
import type { ProjectTemplateOutput } from "./cards/project-template-card";
import { ContainerLoadingPlanCard } from "./cards/container-loading-card";
import type { ContainerLoadingPlanOutput } from "./cards/container-loading-card";
import { InstallDocsCard } from "./cards/install-docs-card";
import type { InstallationDocsOutput } from "./cards/install-docs-card";
import { LayoutOptimizationCard } from "./cards/layout-cards";
import type { LayoutOptimizationOutput } from "./cards/layout-cards";
import { RackLayoutOptimizationCard } from "./cards/rack-layout-cards";
import type { RackLayoutOptimizationOutput } from "./cards/rack-layout-cards";
import { DcSystemConfigurationCard } from "./cards/dc-system-cards";
import type { DcSystemConfigurationOutput } from "./cards/dc-system-cards";
import { MechanicalOptimizationCard } from "./cards/mechanical-cards";
import type { MechanicalOptimizationOutput } from "./cards/mechanical-cards";
import { DocRegisterCard } from "./cards/doc-register-cards";
import type { DocRegisterOutput } from "./cards/doc-register-cards";
import { CostAnalysisCard } from "./cards/cost-analysis-card";
import type { CostAnalysisOutput } from "./cards/cost-analysis-card";
import { LocalProductsCard, InstallerAvailabilityCard } from "./cards/vendor-match-cards";
import type {
  LocalProductsCardData,
  InstallerAvailabilityCardData,
} from "./cards/vendor-match-cards";
import { ToolActionFooter } from "./cards/tool-action-footer";
import { ProjectBasisNote } from "./cards/project-basis-note";
import { OverrideConfirmationCard } from "./cards/override-confirmation-card";
import { NeedsInputCard } from "./cards/needs-input-card";
import { isNeedsConfirmation, isNeedsInput } from "@/lib/ai/tools/held-input-model-facing";
import { AtlasRecommendationCard } from "./cards/atlas-recommendation-cards";
import type { AtlasRecommendationOutput } from "./cards/atlas-recommendation-cards";
import { PatchConfirmationCard, DesignActionResultCard } from "./cards/PatchConfirmationCard";
import type { ProposedPatchResultLike } from "./cards/PatchConfirmationCard";
import { SavedRequirementsCard, SelectedBatteryCard } from "./cards/project-write-cards";
import type { SavedRequirementsOutput, SelectedBatteryOutput } from "./cards/project-write-cards";
import { WriteReceiptCard, writeReceipt } from "./cards/write-receipt-cards";

interface ToolResultCardProps {
  toolName: string;
  state: string;
  args: Record<string, unknown>;
  output: unknown;
  /**
   * EBATT-494 (#960). On an `output-error` part the AI SDK (ai@6.0.69) puts the
   * failure message HERE and leaves `output` absent (`output?: never`). Reading
   * it off `output` — as this component did until EBATT-494 — can only ever
   * yield "Unknown error". Optional so non-error call sites are unaffected.
   */
  errorText?: string;
  /**
   * EBATT-972: a later user turn exists in the loaded conversation, so
   * interactive cards on this turn render inert after a reload.
   */
  hasLaterUserTurn?: boolean;
}

/** Human-readable tool display names for loading indicators. */
export const TOOL_DISPLAY_NAMES: Record<string, string> = {
  searchBatteries: "Searching batteries",
  getBatteryDetail: "Loading battery details",
  compareBatteries: "Comparing batteries",
  listManufacturers: "Loading manufacturers",
  calculateIEEE485: "Running IEEE 485 calculation",
  getDischargeRate: "Looking up discharge rate",
  recommendBatteries: "Finding best batteries",
  advancedBatterySearch: "Searching with application context",
  normalizeBatteryTerm: "Resolving battery term",
  initiateBatteryDesign: "Creating battery design project",
  submitLoadProfile: "Submitting load profile",
  runIEEE485Calculation: "Running IEEE 485 sizing",
  searchBatteryOptions: "Searching battery options",
  generateSpatialLayout: "Generating spatial layout",
  calculateVentilation: "Calculating ventilation",
  requestPhaseApproval: "Requesting approval",
  generateDeliverables: "Generating deliverables",
  validateBatteryData: "Validating battery data",
  calculateH2Zones: "Calculating H2 concentration zones",
  designVentilationSystem: "Designing ventilation system",
  designSubstationBattery: "Designing substation battery system",
  getSubstationLoadProfile: "Loading substation profile",
  generateQuoteRequest: "Creating quote request",
  matchManufacturers: "Finding matching manufacturers",
  getQuoteStatus: "Checking quote status",
  calculateShippingLogistics: "Calculating shipping logistics",
  assessDesignRisk: "Assessing design risk",
  compareQuoteResponses: "Comparing quote responses",
  extractUserBatteryData: "Extracting battery data from PDF",
  listUserBatteries: "Loading your batteries",
  analyzeProjectSpec: "Analyzing project specification",
  askClarifyingQuestions: "Generating clarifying questions",
  recommendProjectBatteries: "Recommending batteries for project",
  runProjectWorkflow: "Starting design workflow",
  executeWorkflowSizing: "Running IEEE 485 sizing step",
  executeWorkflowSpatial: "Running spatial layout step",
  executeWorkflowFloorPlan: "Preparing floor plan data",
  executeWorkflowSld: "Preparing single-line diagram data",
  executeWorkflow3d: "Preparing 3D visualization data",
  executeWorkflowRfq: "Creating draft RFQ",
  updateWorkflowProgress: "Updating workflow progress",
  checkActiveWorkflow: "Checking for active workflow",
  requestStructuredInput: "Preparing input options",
  suggestNextActions: "Suggesting next steps",
  executeWorkflowRisk: "Running risk assessment",
  executeWorkflowLogistics: "Calculating shipping logistics",
  interpretProjectDocument: "Analyzing project document",
  listProjectDocuments: "Loading project documents",
  suggestProjectTemplate: "Suggesting project template",
  optimizeLayout: "Optimizing battery room layout",
  optimizeRackLayout: "Optimizing rack configuration",
  configureDcSystem: "Configuring DC power system",
  generateContainerLoadingPlan: "Generating container loading plan",
  generateInstallationDocs: "Generating installation documentation",
  optimizeMechanicalLayout: "Optimizing mechanical cabinet layout",
  manageDocumentRegister: "Managing document register",
  estimateSystemCost: "Estimating system cost",
  searchLocalVendorProducts: "Local Vendors",
  getInstallerAvailability: "Local Installers",
  recommendAtlasManufacturer: "Finding Atlas-backed recommendation",
  setSectorPreset: "Proposing sector preset",
  placeVentPorts: "Proposing ventilation ports",
  applyExtractedLoads: "Proposing extracted loads",
  generateDrawingSet: "Running drawing-set QA",
  assembleBundle: "Assembling drawing bundle",
};

/**
 * Mirrors `UNAVAILABLE_TOOL_STUB` in src/lib/ai/unregistered-tool-repair.ts. Kept as a literal
 * because that module pulls the server tool graph into this client bundle;
 * src/__tests__/ai/auth-required-label-stub-pin.test.ts pins the two equal.
 */
export const UNAVAILABLE_TOOL_STUB_NAME = "explainUnavailableTool";

const TOOL_IDENTIFIER = /^[A-Za-z][A-Za-z0-9]*$/;
const BLOCKED_ACTION_TOOL = /^use (\S+)$/;

/**
 * The tool the model asked for when it reached the stub: the call's `toolName` input, else the
 * stub's own `blockedAction` ("use <toolName>"). Only a plain identifier that is neither the stub
 * nor checkActiveWorkflow is accepted, since a model can call the stub directly with any input.
 */
function requestedToolName(
  output: Record<string, unknown>,
  args: Record<string, unknown> | undefined,
): string | null {
  const fromArgs = typeof args?.toolName === "string" ? args.toolName : null;
  const fromAction =
    typeof output.blockedAction === "string"
      ? (BLOCKED_ACTION_TOOL.exec(output.blockedAction)?.[1] ?? null)
      : null;
  const candidate = [fromArgs, fromAction].find(
    (name): name is string =>
      name !== null &&
      TOOL_IDENTIFIER.test(name) &&
      name !== UNAVAILABLE_TOOL_STUB_NAME &&
      name !== "checkActiveWorkflow",
  );
  return candidate ?? null;
}

/**
 * Screen-reader label for the sign-in card (#2311): the producing tool's display name (or raw
 * name), or for the stub the requested tool's; the neutral label when no name is available.
 */
export function authRequiredLabel(
  toolName: string,
  output: Record<string, unknown>,
  args?: Record<string, unknown>,
): string {
  const source = toolName === UNAVAILABLE_TOOL_STUB_NAME ? requestedToolName(output, args) : toolName;
  return source ? (TOOL_DISPLAY_NAMES[source] ?? source) : SIGN_IN_REQUIRED_LABEL;
}

/**
 * Render the appropriate card for a tool invocation part.
 * Exported for testing the data-to-display mapping.
 */
export function getToolCard(
  toolName: string,
  output: unknown,
  args?: Record<string, unknown>,
  opts?: { hasLaterUserTurn?: boolean },
): React.ReactElement {
  const data = output as Record<string, unknown>;

  // EBATT-277 (#241): the unauthenticated resume path returns a structured
  // authRequired signal (no `error` key) — route it to the sign-in card BEFORE
  // the error branch and before the checkActiveWorkflow→WorkflowProgressCard
  // switch case below, where it would otherwise (incorrectly) land.
  if (data && typeof data === "object" && data.authRequired === true) {
    return (
      <AuthRequiredCard
        data={data as unknown as AuthRequiredResult}
        toolLabel={authRequiredLabel(toolName, data, args)}
      />
    );
  }

  // EBATT-559 (#1239 part 3): a project-chat tool that did not compute because a model value differs from the
  // project's saved sizing basis. Ask the user here, before the per-tool switch draws an empty result card.
  if (isNeedsConfirmation(data)) {
    return <OverrideConfirmationCard data={data} hasLaterUserTurn={opts?.hasLaterUserTurn === true} />;
  }

  // EBATT-BUGFIX-2475 (#2475): the project-held-inputs wrapper declined to compute because the project
  // lacks an input. A request for information, not a failure — routed BEFORE the error branch.
  if (isNeedsInput(data)) {
    return <NeedsInputCard data={data} toolName={toolName} />;
  }

  if (data && typeof data === "object" && "error" in data) {
    const errorData = data as Record<string, unknown>;
    if (hasRecoveryInfo(errorData)) {
      return <ErrorRecoveryCard data={{ ...errorData, toolName, error: String(errorData.error) } as ErrorRecoveryOutput} />;
    }
    return <ErrorCard toolName={toolName} error={String(errorData.error)} />;
  }

  switch (toolName) {
    case "searchBatteries":
      return <SearchBatteriesCard data={data as unknown as SearchBatteriesOutput} />;
    case "getBatteryDetail":
      return <BatteryDetailCard data={data as unknown as BatteryDetail} />;
    case "compareBatteries":
      return <CompareBatteriesCard data={data as unknown as CompareBatteriesOutput} />;
    case "listManufacturers":
      return <ManufacturersCard data={data as unknown as { manufacturers: { name: string; battery_count: number }[] }} />;
    case "calculateIEEE485":
      return <CalculationCard data={data as unknown as CalcResult} />;
    case "getDischargeRate":
      return <DischargeRateCard data={data as unknown as DischargeRateResult} />;
    case "recommendBatteries":
      return <RecommendBatteriesCard data={data as unknown as RecommendBatteriesOutput} />;
    case "advancedBatterySearch":
      return <AdvancedBatterySearchCard data={data as unknown as AdvancedBatterySearchOutput} />;
    case "normalizeBatteryTerm":
      return <NormalizeBatteryTermCard data={data as unknown as NormalizationOutput} />;
    case "initiateBatteryDesign":
      return <WorkflowStartedCard data={data as unknown as WorkflowStartedOutput} />;
    case "submitLoadProfile":
    case "runIEEE485Calculation":
    case "searchBatteryOptions":
    case "generateSpatialLayout":
    case "calculateVentilation":
      return <PhaseCompletedCard data={data as unknown as PhaseCompletedOutput} />;
    case "requestPhaseApproval":
      return <ApprovalRequestedCard data={data as unknown as ApprovalRequestedOutput} />;
    case "generateDeliverables":
      return (data as Record<string, unknown>).workflowComplete
        ? <WorkflowCompleteCard data={data as unknown as PhaseCompletedOutput} />
        : <PhaseCompletedCard data={data as unknown as PhaseCompletedOutput} />;
    case "validateBatteryData":
      return <ValidationResultCard data={data as unknown as ValidationToolOutput} />;
    case "calculateH2Zones":
      return <H2ZoneCalculationCard data={data as unknown as H2ZoneCalcOutput} />;
    case "designVentilationSystem":
      return <VentilationDesignCard data={data as unknown as VentilationDesignOutput} />;
    case "designSubstationBattery":
      return <SubstationDesignCard data={data as unknown as SubstationDesignOutput} />;
    case "getSubstationLoadProfile":
      return <LoadProfileCard data={data as unknown as LoadProfileOutput} />;
    case "generateQuoteRequest":
      return <GenerateQuoteRequestCard data={data as unknown as GenerateQuoteRequestOutput} />;
    case "matchManufacturers":
      return <ManufacturerMatchCard data={data as unknown as MatchManufacturersCardOutput} />;
    case "getQuoteStatus":
      return <QuoteStatusCard data={data as unknown as QuoteStatusOutput} />;
    case "calculateShippingLogistics":
      return <LogisticsCard data={data as unknown as LogisticsOutput} />;
    case "assessDesignRisk":
      return <RiskAssessmentCard data={data as unknown as RiskAssessmentOutput} />;
    case "compareQuoteResponses":
      return <QuoteComparisonCard data={data as unknown as ComparisonOutput} />;
    case "extractUserBatteryData":
      return <UserBatteryExtractionCard data={data as unknown as UserBatteryExtractionOutput} />;
    case "listUserBatteries":
      return <UserBatteryListCard data={data as unknown as UserBatteryListOutput} />;
    case "analyzeProjectSpec":
      return <ProjectSpecCard data={data as unknown as ProjectSpecOutput} />;
    case "askClarifyingQuestions":
      return <ClarifyingQuestionsCard data={data as unknown as ClarifyingQuestionsOutput} />;
    case "recommendProjectBatteries":
      return <BatteryRecommendationCard data={data as unknown as RecommendationOutput} />;
    case "runProjectWorkflow":
    case "executeWorkflowSizing":
    case "executeWorkflowSpatial":
    case "executeWorkflowFloorPlan":
    case "executeWorkflowSld":
    case "executeWorkflow3d":
    case "executeWorkflowRfq":
    case "executeWorkflowRisk":
    case "executeWorkflowLogistics":
    case "updateWorkflowProgress":
    case "checkActiveWorkflow":
      return <WorkflowProgressCard data={data as unknown as WorkflowProgressOutput} />;
    case "suggestNextActions":
      return <SuggestedActionsCard data={data as unknown as SuggestedActionsOutput} />;
    case "interpretProjectDocument":
      return <ProjectExtractionCard data={data as unknown as ProjectExtractionOutput} />;
    case "listProjectDocuments":
      return <ProjectDocumentListCard data={data as unknown as ProjectDocumentListOutput} />;
    case "suggestProjectTemplate":
      return <ProjectTemplateCard data={data as unknown as ProjectTemplateOutput} />;
    case "optimizeLayout":
      return <LayoutOptimizationCard data={data as unknown as LayoutOptimizationOutput} />;
    case "optimizeRackLayout":
      return <RackLayoutOptimizationCard data={data as unknown as RackLayoutOptimizationOutput} />;
    case "configureDcSystem":
      return <DcSystemConfigurationCard data={data as unknown as DcSystemConfigurationOutput} />;
    case "optimizeMechanicalLayout":
      return <MechanicalOptimizationCard data={data as unknown as MechanicalOptimizationOutput} />;
    case "generateContainerLoadingPlan":
      return <ContainerLoadingPlanCard data={data as unknown as ContainerLoadingPlanOutput} />;
    case "generateInstallationDocs":
      return <InstallDocsCard data={data as unknown as InstallationDocsOutput} />;
    case "manageDocumentRegister":
      return <DocRegisterCard data={data as unknown as DocRegisterOutput} />;
    case "estimateSystemCost":
      return <CostAnalysisCard data={data as unknown as CostAnalysisOutput} />;
    case "searchLocalVendorProducts":
      return <LocalProductsCard data={data as unknown as LocalProductsCardData} />;
    case "getInstallerAvailability":
      return <InstallerAvailabilityCard data={data as unknown as InstallerAvailabilityCardData} />;
    case "recommendAtlasManufacturer":
      return <AtlasRecommendationCard data={data as unknown as AtlasRecommendationOutput} />;
    case "setSectorPreset":
    case "placeVentPorts":
    case "applyExtractedLoads":
      return <PatchConfirmationCard data={data as unknown as ProposedPatchResultLike} />;
    case "generateDrawingSet":
    case "assembleBundle":
      return <DesignActionResultCard toolName={toolName} data={data} />;
    case "saveProjectRequirements":
      return <SavedRequirementsCard data={data as unknown as SavedRequirementsOutput} />;
    case "selectProjectBattery":
      return <SelectedBatteryCard data={data as unknown as SelectedBatteryOutput} />;
    case "saveDeliverableToRegister":
    case "createTransmittal":
    case "manageRFI":
    case "retryDocumentExtraction": {
      // EBATT-556 (#1236): a write names what it wrote; a non-write (manageRFI list) or an
      // unrecognisable stored result falls back to GenericCard.
      const receipt = data !== null && typeof data === "object" ? writeReceipt(toolName, data) : null;
      return receipt ? <WriteReceiptCard toolName={toolName} receipt={receipt} /> : <GenericCard toolName={toolName} data={data} />;
    }
    case "requestStructuredInput": {
      const inputData = data as Record<string, unknown>;
      if (inputData.mode === "fields") {
        return <InputFieldCard data={inputData as unknown as InputFieldOutput} />;
      }
      return <InputChoiceCard data={inputData as unknown as InputChoiceOutput} />;
    }
    default:
      return <GenericCard toolName={toolName} data={data} />;
  }
}

export default function ToolResultCard({ toolName, state, args, output, errorText, hasLaterUserTurn }: ToolResultCardProps): React.ReactElement {
  const displayName = TOOL_DISPLAY_NAMES[toolName] ?? toolName;

  // Tool errored. EBATT-494 (#960): ai@6 puts the message on the PART
  // (`errorText`), and leaves `output` absent (`output?: never`) — so the old
  // `output?.errorText` read could only ever yield "Unknown error".
  if (state === "output-error") {
    // Precedence: the ai@6 part field, then the pre-EBATT-494 `output.errorText`
    // shape (kept for assistant turns rehydrated from stored history), then the
    // literal. `??` alone would render an empty DETAIL row for errorText: "".
    const legacyErrorText = (output as Record<string, unknown> | undefined)?.errorText;
    const resolved = [errorText, legacyErrorText].find(
      (c): c is string => typeof c === "string" && c.trim().length > 0,
    );
    return <ErrorCard toolName={toolName} error={resolved ?? "Unknown error"} />;
  }

  // Output check FIRST — if we have output, render the card + footer regardless
  // of state. AI SDK v6 may leave state as "input-available" after tool completion;
  // checking state first would show LoadingCard even when output is ready.
  if (output !== undefined && output !== null) {
    return (
      <>
        {getToolCard(toolName, output, args, { hasLaterUserTurn })}
        <ProjectBasisNote output={output} />
        <ToolActionFooter toolName={toolName} args={args} output={output} />
      </>
    );
  }

  // Tool is still executing (no output yet) — show loading indicator
  // v6 states: "input-streaming", "input-available" (waiting for execution)
  // v5 states (kept for backward compat): "partial-call", "call"
  if (state === "input-streaming" || state === "input-available" || state === "partial-call" || state === "call") {
    return <LoadingCard toolName={toolName} displayName={displayName} />;
  }

  // Fallback: show loading if no output yet
  return <LoadingCard toolName={toolName} displayName={displayName} />;
}
