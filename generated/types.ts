/**
 * TypeScript types originally generated from schema/definitions.json.
 *
 * NOT auto-generated any more: there is no `npm run generate:types` script and no
 * generator in the repo (#646). This file is maintained BY HAND like any other
 * source file — the old header said otherwise and cost real time, because a
 * reader who believes it will not look for the duplicate declarations that
 * belief allowed to accumulate.
 */

/**
 * #646: DutyCyclePeriod, LoadStep and IEEE485Result are NOT declared here.
 *
 * They were, identically, in this file AND in src/lib/calculations/shared/types.ts,
 * with no generator keeping the two in sync (this file is documented as
 * auto-generated but no generator exists — see #646). TypeScript compares the two
 * structurally where they meet, so adding one field to the shared copy during #638
 * broke an unrelated component with a type error naming neither change.
 *
 * The shared module owns them: it is real source, it is what the calculation engine
 * uses, and 10 files import from it against 2 from here. Imported as well as
 * re-exported because `export type { X } from` alone would not put X in this
 * file's scope, and declarations below reference them.
 *
 * ieee485-result-single-declaration.test.ts fails the build if either name is
 * declared in both files again.
 */
import type {
  DutyCyclePeriod,
  LoadStep,
  IEEE485Result,
} from "@/lib/calculations/shared/types";

export type { DutyCyclePeriod, LoadStep, IEEE485Result };

/** LFP-1 sizing vocabulary: owned by src/lib/calculations/shared/lithium-sizing-types.ts (EBATT-911, #646 pattern). */
export type {
  LfpMethodVersion, LithiumFactorSource, LithiumFactor, LithiumLoadStep, LithiumShortTimeTier,
  LithiumSizingFactors, LithiumSizingInput, LithiumSizingQuery, LithiumAmpereHourCheck,
  LithiumCurrentRun, LithiumCurrentCheck, LithiumLowChargeResult, LithiumStepResult,
  LithiumRackResult, LithiumGoverningCheck, LithiumWorkingLines, LithiumSizingResult,
} from "@/lib/calculations/shared/lithium-sizing-types";

/** The engine's lithium result block: owned by src/lib/calculations/shared/ieee485-lithium-result.ts (EBATT-912, #646 pattern). */
export type { IEEE485LithiumSizing } from "@/lib/calculations/shared/ieee485-lithium-result";

/** Organisation vocabularies and records: owned by src/lib/orgs/types.ts (EBATT-651, #646 pattern). */
export type {
  OrgKind, OrgStatus, MembershipRole, ProjectAccess, MembershipSource, Capability, GrantStatus,
  Organisation, Membership, CapabilityGrant,
} from "@/lib/orgs/types";

/** Product registry vocabularies and records: owned by src/lib/products/types.ts (EBATT-687, #646 pattern). */
export type {
  SpecTable, ProductCategory, ProductVisibility, TrustTier, BrandStatus, ProductStatus,
  ProductRow, ProductView, ProductViewer,
} from "@/lib/products/types";

/** Offer vocabularies and records: owned by src/lib/products/offer-types.ts (EBATT-689, #646 pattern). */
export type {
  OfferRow, OfferView, OfferTerritory, OfferStatus, OfferVisibility, PriceBasis, OfferCurrency,
} from "@/lib/products/offer-types";

/** RFQ invitation vocabularies and row: owned by src/lib/quotes/routing.ts (EBATT-659, #646 pattern). */
export type {
  InvitationRole, InvitationReason, InvitationStatus, RfqRoutingMode, RfqInvitation,
} from "@/lib/quotes/routing";

/** Generic quote vocabularies and records: owned by src/lib/quotes/quote-types.ts (EBATT-664, #646 pattern). */
export type {
  GenericQuoteStatus, QuoteLineKind, QuoteLineConfirmation, Firmness, EngineCheck, QuoteWriteRole,
  Market, Quote, QuoteLine, FirmnessReason, QuoteView, QuoteLineHistory, QuoteLineHistoryEntry,
} from "@/lib/quotes/quote-types";

/** Equipment RFQ source contract: owned by src/lib/quotes/equipment-rfq.ts (EBATT-666, #646 pattern). */
export type {
  EquipmentProvenance, EquipmentLineEnvelope, EquipmentLineIndicative, EquipmentRfqLine,
  EquipmentRfqSourceData,
} from "@/lib/quotes/equipment-rfq";

/** Interview-capture vocabularies, operator-side and respondent-side records: owned by src/lib/interviews/ (EBATT-701, #646 pattern). */
export type {
  InterviewGuideId, InterviewCohortKind, InterviewCohortStatus, InterviewChannelRole,
  InterviewSector, InterviewInvitationStatus, InterviewRespondentSource, InterviewRespondentStatus,
  InterviewConsentMode, InterviewConsentMethod, InterviewResponseKind, InterviewResponseStatus,
  InterviewCompletionBasis, InterviewAnswerDisposition, InterviewAnswerSource, InterviewVerdictValue,
  InterviewPaymentForm, InterviewCallMedium, InterviewMessageRole, InterviewArtefactStatus,
} from "@/lib/interviews/vocab";

export type { InterviewCohort, InterviewGateConfirmation, InterviewInvitation } from "@/lib/interviews/types";
export type { InterviewRespondent, InterviewResponse, InterviewAnswer, InterviewArtefact } from "@/lib/interviews/response-types";

/** Per-site settings: owned by src/lib/tenant/site-settings.ts (EBATT-892, #646 pattern). */
export type { HomeToolSlug, SiteSettings } from "@/lib/tenant/site-settings";

/** Engineering-charge vocabularies and rows: owned by src/lib/engineering-charge/ (EBATT-894, #646 pattern; $defs deferred, the EBATT-882 precedent). */
export type {
  EngineeringChargeStatus, EngineeringChargeAction, EngineeringChargeEvent, ChargeSide, WaiverBasis,
  NoticeStatus, EngineeringChargeRow, EngineeringChargeEventRow,
} from "@/lib/engineering-charge/types";

export type {
  BuyerChargeView, VendorChargeView, ChargeHistoryEntry, VendorHistoryEntry,
} from "@/lib/engineering-charge/view";

/** Public issue log rows and vocabularies: owned by src/lib/public-issues/types.ts (EBATT-921, #646 pattern). */
export type {
  PublicIssueKind, PublicIssueOrigin, PublicIssueState, PublicIssueVisibility,
  PublicIssueOverride, RedactionTermKind, PublicIssue, PublicIssueSource, RedactionTerm,
} from "@/lib/public-issues/types";

/** Testimonial rows and vocabularies: owned by src/lib/testimonials/types.ts (EBATT-961, #646 pattern). */
export type {
  TestimonialStatus, TestimonialNameStyle, TestimonialFeatureId, TestimonialFeature, TestimonialRow,
} from "@/lib/testimonials/types";

/** EBATT-713 (IC_S5) respondent-route view types: owned by src/lib/interviews/ (A9; $defs deferred under R-6). */
export type { RespondentInvitation } from "@/lib/interviews/respondent-access";
export type { RespondentMeView } from "@/lib/interviews/respondent-state";

/** EBATT-713 (IC_S5) respondent-route request and result types (A9; $defs deferred under R-6). */
export type {
  RespondentStartBody, RespondentAnswerBody,
  RespondentStartResult, RespondentAnswerResult, RespondentCompleteResult,
} from "@/lib/interviews/respondent-bodies";

/** EBATT-721 (IC_S8) operator review view types: owned by src/lib/interviews/ ($defs deferred under R-6). */
export type { ResponseListFilter, ReviewResponseSummary } from "@/lib/interviews/review-queries";
export type {
  ResponseDetail, ReviewArtefactSummary, ReviewRespondentIdentity,
} from "@/lib/interviews/response-detail";
export type { ReviewBody } from "@/lib/interviews/review-writer";
export type { VerdictBody } from "@/lib/interviews/verdict-queries";
export type {
  EvidenceBoard, HypothesisTally, Od35Counter, VerdictTallyCell,
} from "@/lib/interviews/evidence-tally";

export type { OperatorEntryInput, OperatorEntryResult } from "@/lib/interviews/operator-entry"; // EBATT-726 (A6)
export type { OperatorEntryBody } from "@/lib/interviews/operator-entry-schema"; // EBATT-726 (A6)
export type { ExportFilter, InterviewExportIdentity, InterviewExportRow } from "@/lib/interviews/export"; // EBATT-726 (A6)
export type { RespondentArtefactView, ArtefactListResult, ArtefactDeleteResult } from "@/lib/interviews/artefact-bodies"; // EBATT-727 (A5)

/** EBATT-728 (IC_S11) operator console request and view types: owned by src/lib/interviews/ (A11; $defs deferred under R-6). */
export type {
  CohortListResult, CreateCohortBody, CohortPatchBody, GateConfirmBody, InvitationInput, CreateInvitationsBody,
} from "@/lib/interviews/operator-api";
export type { CohortDetailResult } from "@/lib/interviews/operator-api"; // EBATT-728 Sprint 4 (A11)
export type {
  CohortSummary, GateView, GateViewChecklist, GateViewConsentText,
} from "@/lib/interviews/operator-api"; // EBATT-728 Sprint 5 (A11)
export type {
  InvitationListResult, InvitationResult, InvitationSendResult,
} from "@/lib/interviews/operator-api"; // EBATT-728 Sprint 8 (A11)
export type {
  LiveEntryRespondentDraft, LiveEntryAnswerDraft, LiveEntryBodyInput, LiveEntryBodyOutcome,
} from "@/lib/interviews/operator-entry-api"; // EBATT-731 Sprint 1 (A10)

/** EBATT-730 (IC_S12) console review request and view types: owned by src/lib/interviews/ ($defs deferred under R-6). */
export type { ResponseListResult } from "@/lib/interviews/operator-review-api"; // EBATT-730 Sprint 1 (A10)
export type { ResponseDetailResult } from "@/lib/interviews/operator-review-api"; // EBATT-730 Sprint 2 (A10)
export type { ResponseAnswerRow } from "@/lib/interviews/operator-review-api"; // EBATT-730 Sprint 3 (A10)
export type { ReviewFormInput, ReviewFormOutcome, ReviewResult } from "@/lib/interviews/operator-review-api"; // EBATT-730 Sprint 4 (A10)
export type { VerdictFormInput, VerdictFormOutcome, VerdictResult } from "@/lib/interviews/operator-evidence-api"; // EBATT-730 Sprint 7 (A10)
export type { EvidenceResult, ExportFormat } from "@/lib/interviews/operator-evidence-api"; // EBATT-730 Sprint 9 (A10)

/** /features entry contract: owned by src/lib/marketing/features/types.ts (EBATT-919, #646 pattern). */
export type {
  FeatureAccess, FeatureAction, FeatureActionKind, FeatureEntry, FeatureGate, FeatureSectionId,
  FeatureState, FeatureSwitchValues, ResolvedFeature,
} from "@/lib/marketing/features/types";

/**
 * Represents a phase in the battery calculation process
 */
export interface CalculationPhase {
  id: string;
  name: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  progress?: number;
  startTime?: string;
  endTime?: string;
  error?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-07-ieee485-calculator-implementation-13-04-2025-04-29-v5.0.md
 */
export interface LoadProfile {
  id: string;
  name: string;
  current: number;
  duration: number;
  type: "continuous" | "momentary" | "emergency";
  priority: "critical" | "essential" | "non-critical";
  temperatureCorrected?: number;
  peukertAdjusted?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-07-ieee485-calculator-implementation-13-04-2025-04-29-v5.0.md
 */
export interface BatteryModel {
  id: string;
  manufacturer: string;
  model: string;
  chemistry: "VRLA" | "VLA" | "NiCd" | "Li-ion";
  nominalCapacity: number;
  voltage: number;
  temperatureCoefficient: number;
  peukertExponent: number;
  operatingRange: {
    [k: string]: unknown;
  };
  max: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-testing-framework-spec.md
 */
export interface TransparencyRequirements {
  calculationTransparency: {
    [k: string]: unknown;
  };
  showFormula: {
    [k: string]: unknown;
  };
  showInputs: {
    [k: string]: unknown;
  };
  showSteps: {
    [k: string]: unknown;
  };
  showReference: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  confidenceScore: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-02-user-interface-component-library-2025-04-26-v2.0.md
 */
export interface ComponentLibraryState {
  registry: {
    [k: string]: unknown;
  };
  componentId: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-02-user-interface-component-library-2025-04-26-v2.0.md
 */
export interface ComponentInstance {
  id: string;
  componentId: string;
  userId: string;
  state: {
    [k: string]: unknown;
  };
  contextId: string;
  createdAt: string;
  lastUpdated: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-02-user-interface-component-library-2025-04-26-v2.0.md
 */
export interface LoadItem {
  name: string;
  power: number;
  quantity: number;
  duration: number;
  critical: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-02-user-interface-component-library-2025-04-26-v2.0.md
 */
export interface VentilationRequirements {
  batteryType: "VRLA" | "Flooded" | "LiFePO4";
  stringCount: number;
  cellsPerString: number;
  roomVolume: number;
  hydrogenRate: number;
  airChanges: number;
  fanCapacity: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-02-user-interface-component-library-2025-04-26-v2.0.md
 */
export interface ComponentMCPConfig {
  contextType: "uiComponent" | "componentState" | "componentPreferences";
  parentContextId?: string;
  memoryTier: "short" | "medium" | "long";
  ttl: number;
  syncStrategy: "optimistic" | "pessimistic";
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-02-user-interface-component-library-2025-04-26-v2.0.md
 */
export interface ComponentLifecycleEvent {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  componentId: string;
  instanceId: string;
  state?: {
    [k: string]: unknown;
  };
  mcpContextId?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-02-user-interface-component-library-2025-04-26-v2.0.md
 */
export interface ThemeSyncEvent {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  userId: string;
  theme: {
    [k: string]: unknown;
  };
  propagate: boolean;
  [k: string]: unknown;
}

/**
 * Generated from type in ebatt-specs/ebatt-spec-02-user-interface-component-library-2025-04-26-v2.0.md
 */
export type ComponentCategory = {
  [k: string]: unknown;
};

/**
 * Generated from interface in ebatt-specs/ebatt-spec-02-user-interface-component-library-2025-04-26-v2.0.md
 */
export interface ComponentEventStream {
  event: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-02-user-interface-component-library-2025-04-26-v2.0.md
 */
export interface ComponentTransparencyRequirements {
  componentDecisions: {
    [k: string]: unknown;
  };
  showSource: {
    [k: string]: unknown;
  };
  showDependencies: {
    [k: string]: unknown;
  };
  showPerformance: {
    [k: string]: unknown;
  };
  allowCustomization: {
    [k: string]: unknown;
  };
  offerExplanation: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-03-dc-systems-infrastructure-integration-models-2025-04-26-v3.0.md
 */
export interface BatterySystem {
  systemId: string;
  batteryType: "VRLA" | "VLA" | "NiCad" | "LithiumIon";
  capacityAh: number;
  numberOfCells: number;
  numberOfStrings: number;
  cellVoltage: number;
  temperatureRange: {
    [k: string]: unknown;
  };
  max: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-24-mcp-procurement-services-2025-04-30-v2.0.md
 */
export interface ContinuousLoad {
  name: string;
  current: number;
  duration: {
    [k: string]: unknown;
  };
  powerFactor?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-24-mcp-procurement-services-2025-04-30-v2.0.md
 */
export interface MomentaryLoad {
  name: string;
  current: number;
  duration: number;
  operations: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-03-dc-systems-infrastructure-integration-models-2025-04-26-v3.0.md
 */
export interface DCDistribution {
  distributionId: string;
  systemId: string;
  type: "Main" | "Sub" | "Emergency";
  ratedVoltage: number;
  ratedCurrent: number;
  numberOfCircuits: number;
  busbarConfiguration: "Single" | "Dual" | "Ring";
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-03-dc-systems-infrastructure-integration-models-2025-04-26-v3.0.md
 */
export interface ProtectionRelay {
  relayId: string;
  type: "Overcurrent" | "Undervoltage" | "Differential";
  pickupCurrent: number;
  timeDial: number;
  instantaneousElement: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-03-dc-systems-infrastructure-integration-models-2025-04-26-v3.0.md
 */
export interface ClearanceRule {
  ruleId: string;
  standard: "NEC-480" | "IEEE-946" | "IEEE-1635";
  description: string;
  constraint: {
    [k: string]: unknown;
  };
  type: "MinimumDistance" | "MinimumSeparation" | "AccessClearance";
  value: number;
  applicableTo: string[];
  direction?: "Front" | "Back" | "Vertical" | "Horizontal";
  severity: "Critical" | "Warning" | "Info";
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-03-dc-systems-infrastructure-integration-models-2025-04-26-v3.0.md
 */
export interface SpatialViolation {
  violationId: string;
  ruleId: string;
  severity: "Critical" | "Warning";
  components: string[];
  actualValue: number;
  requiredValue: number;
  description: string;
  recommendedAction: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-03-dc-systems-infrastructure-integration-models-2025-04-26-v3.0.md
 */
export interface ComplianceViolation {
  violationId: string;
  standard: string;
  section: string;
  description: string;
  severity: "Critical" | "Warning";
  affectedComponent: string;
  correctiveAction: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-03-dc-systems-infrastructure-integration-models-2025-04-26-v3.0.md
 */
export interface CalculationProgress {
  calculationId: string;
  type: "BatterySizing" | "VentilationCalc" | "ProtectionCoordination";
  status: "Queued" | "Running" | "Complete" | "Error";
  progress: number;
  currentStep: string;
  intermediateResults?: {
    [k: string]: unknown;
  };
  finalResult?: {
    [k: string]: unknown;
  };
  error?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-03-dc-systems-infrastructure-integration-models-2025-04-26-v3.0.md
 */
export interface Point3D {
  x: number;
  y: number;
  z: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-03-dc-systems-infrastructure-integration-models-2025-04-26-v3.0.md
 */
export interface Rotation3D {
  pitch: number;
  yaw: number;
  roll: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-03-dc-systems-infrastructure-integration-models-2025-04-26-v3.0.md
 */
export interface DCSystemsTransparency {
  calculationTransparency: {
    [k: string]: unknown;
  };
  showFormula: {
    [k: string]: unknown;
  };
  showInputs: {
    [k: string]: unknown;
  };
  showSteps: {
    [k: string]: unknown;
  };
  showReference: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-04-integration-architecture-specification-2025-04-26-v3.0.md
 */
export interface DCLoad {
  loadId: string;
  description: string;
  type: "CONTINUOUS" | "MOMENTARY" | "CYCLIC";
  continuousAmps: number;
  peakAmps: number;
  dutyCyclePercent: number;
  priority: "CRITICAL" | "ESSENTIAL" | "NON_ESSENTIAL";
  powerSource: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-04-integration-architecture-specification-2025-04-26-v3.0.md
 */
export interface MCPIntegrationContext {
  contextId: string;
  type: "integration_session" | "dc_system_connection" | "api_sync";
  properties: {
    [k: string]: unknown;
  };
  connectionId?: string;
  apiEndpoint?: string;
  integrationStatus: {
    [k: string]: unknown;
  };
  lastSync: string;
  errorCount: number;
  healthScore: number;
  alertLevel: "OK" | "WARNING" | "CRITICAL";
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-04-integration-architecture-specification-2025-04-26-v3.0.md
 */
export interface IntegrationEvent {
  eventId: string;
  timestamp: string;
  type: {
    [k: string]: unknown;
  };
  source: string;
  payload: {
    [k: string]: unknown;
  };
  metadata: {
    [k: string]: unknown;
  };
  causationId: string;
  userId?: string;
  retry: number;
  priority: "HIGH" | "MEDIUM" | "LOW";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface RateLimitConfig {
  enabled: boolean;
  windowMs: number;
  maxRequests: number;
  keyBy: "ip" | "userId" | "apiKey";
  durableObjectId?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-04-integration-architecture-specification-2025-04-26-v3.0.md
 */
export interface CachePolicy {
  enabled: boolean;
  ttl: number;
  staleWhileRevalidate: number;
  cacheKey: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-04-integration-architecture-specification-2025-04-26-v3.0.md
 */
export interface CircuitBreakerState {
  breakerId: string;
  state: "CLOSED" | "OPEN" | "HALF_OPEN";
  failureCount: number;
  successCount: number;
  lastFailureAt?: string;
  nextRetryAt?: string;
  threshold: number;
  timeout: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-04-integration-architecture-specification-2025-04-26-v3.0.md
 */
export interface IntegrationStreamEvent {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  status?: string;
  health?: number;
  approvalId?: string;
  message: string;
  [k: string]: unknown;
}

/**
 * Generated from type in ebatt-specs/ebatt-spec-04-integration-architecture-specification-2025-04-26-v3.0.md
 */
export type IntegrationAgentState = {
  [k: string]: unknown;
}[];

/**
 * Generated from interface in ebatt-specs/ebatt-spec-04-integration-architecture-specification-2025-04-26-v3.0.md
 */
export interface IntegrationReport {
  connectionDetails: {
    [k: string]: unknown;
  };
  substationId: string;
  protocol: string;
  endpoint: string;
  certificateFingerprint: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-04-integration-architecture-specification-2025-04-26-v3.0.md
 */
export interface ApprovalReport {
  criteria: {
    [k: string]: unknown;
  };
  securityReview: boolean;
  engineeringReview: boolean;
  managerReview: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-04-integration-architecture-specification-2025-04-26-v3.0.md
 */
export interface IntegrationSituation {
  connectionFailures: number;
  securityLevel: string;
  duration: number;
  circuitBreakerState: string;
  healthScore: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-20-ieee485-methodology-2025-04-30-v2.0.md
 */
export interface IEEE485Load {
  id: string;
  type: "dc" | "ac";
  power: number;
  powerFactor?: number;
  ADD: {
    [k: string]: unknown;
  };
  inverterEfficiency?: number;
  current: number;
  startTime: number;
  endTime: number;
  duration: number;
  calculated: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-05-mcp-client-implementation-guide-2025-04-30-v5.0.md
 */
export interface CalculationResult {
  calculationId: string;
  baseCapacity: {
    [k: string]: unknown;
  };
  kwh: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-05-mcp-client-implementation-guide-2025-04-30-v5.0.md
 */
export interface MemoryTierConfig {
  shortTerm: {
    [k: string]: unknown;
  };
  storage: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06A-battery-selection-algorithm-part-1-2025-04-29-v3.1.md
 */
export interface BatterySelectionCriteria {
  systemVoltage: number;
  requiredCapacity: number;
  dischargeTime: number;
  endVoltage: number;
  temperatureRange: {
    [k: string]: unknown;
  };
  min: number;
  max: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06A-battery-selection-algorithm-part-1-2025-04-29-v3.1.md
 */
export interface BatterySelectionResult {
  id: string;
  timestamp: string;
  projectId: string;
  recommendation: {
    [k: string]: unknown;
  };
  batteryModel: string;
  manufacturer: string;
  batteryType: "VRLA" | "VLA" | "NiCd" | "Li-Ion";
  capacity: number;
  voltage: number;
  configuration: {
    [k: string]: unknown;
  };
  stringsInParallel: number;
  cellsPerString: number;
  totalCells: number;
  rackConfiguration: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06A-battery-selection-algorithm-part-1-2025-04-29-v3.1.md
 */
export interface SelectionEventStream {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  progress: number;
  currentStep: string;
  matchesFound?: number;
  estimatedTime?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06B-battery-selection-algorithm-part-2-2025-04-30-v2.1.md
 */
export interface SpatialOptimizationRequirements {
  roomDimensions: {
    [k: string]: unknown;
  };
  width: number;
  length: number;
  height: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06B-battery-selection-algorithm-part-2-2025-04-30-v2.1.md
 */
export interface BatteryLayoutConfiguration {
  rackArrangement: "LINEAR" | "L_SHAPED" | "U_SHAPED" | "ISLAND";
  tierConfiguration: {
    [k: string]: unknown;
  };
  maxTiers: number;
  tierSpacing: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06B-battery-selection-algorithm-part-2-2025-04-30-v2.1.md
 */
export interface SpatialTransparencyRequirements {
  optimizationTransparency: {
    [k: string]: unknown;
  };
  showAlgorithm: {
    [k: string]: unknown;
  };
  showConstraints: {
    [k: string]: unknown;
  };
  showScoring: {
    [k: string]: unknown;
  };
  showAlternatives: {
    [k: string]: unknown;
  };
  allowOverride: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06C-battery-algorithm-search-criteria-implementation-and-mcp-integration-2025-04-29-v2.0.md
 */
export interface BatterySearchCriteria {
  technicalParameters: {
    [k: string]: unknown;
  };
  systemVoltage: "24" | "48" | "125" | "250";
  backupTime: {
    [k: string]: unknown;
  };
  minutes?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06C-battery-algorithm-search-criteria-implementation-and-mcp-integration-2025-04-29-v2.0.md
 */
export interface SearchResult {
  batteryId: string;
  matchScore: number;
  technicalFit: number;
  spatialFit?: number;
  ieee485Compliance: boolean;
  warnings?: string[];
  reportUrl?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06C-battery-algorithm-search-criteria-implementation-and-mcp-integration-2025-04-29-v2.0.md
 */
export interface SearchTransparencyRequirements {
  searchTransparency: {
    [k: string]: unknown;
  };
  showCriteria: {
    [k: string]: unknown;
  };
  showWeighting: {
    [k: string]: unknown;
  };
  showMatchScore: {
    [k: string]: unknown;
  };
  showExclusions: {
    [k: string]: unknown;
  };
  allowModification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06D-battery-algorithm-search-criteria-taxonomy-and-terminology-2025-04-29-v5.3.md
 */
export interface IEEEStandardRef {
  standard: "IEEE-485" | "IEEE-484" | "IEEE-1635" | "IEC-60896" | "IEC-62620";
  section?: string;
  requirement?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06D-battery-algorithm-search-criteria-taxonomy-and-terminology-2025-04-29-v5.3.md
 */
export interface SearchHistoryItem {
  term: string;
  normalized: string;
  timestamp: string;
  successful: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06D-battery-algorithm-search-criteria-taxonomy-and-terminology-2025-04-29-v5.3.md
 */
export interface TaxonomyUpdate {
  id: string;
  nodeId: string;
  updateType:
    | "add_synonym"
    | "add_translation"
    | "modify_hierarchy"
    | "add_node";
  payload: {
    [k: string]: unknown;
  };
  proposedBy: string;
  approvers: string[];
  status: "pending" | "approved" | "rejected";
  timestamp: string;
  [k: string]: unknown;
}

/**
 * Generated from type in ebatt-specs/ebatt-spec-06D-battery-algorithm-search-criteria-taxonomy-and-terminology-2025-04-29-v5.3.md
 */
export type TaxonomyCategory = {
  [k: string]: unknown;
};

/**
 * Generated from type in ebatt-specs/ebatt-spec-06D-battery-algorithm-search-criteria-taxonomy-and-terminology-2025-04-29-v5.3.md
 */
export type Language = "en" | "de" | "fr" | "es" | "cn";

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06D-battery-algorithm-search-criteria-taxonomy-and-terminology-2025-04-29-v5.3.md
 */
export interface TaxonomyEvent {
  type: string;
  data: {
    [k: string]: unknown;
  };
  timestamp: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06D-battery-algorithm-search-criteria-taxonomy-and-terminology-2025-04-29-v5.3.md
 */
export interface TaxonomyTransparencyRequirements {
  classificationTransparency: {
    [k: string]: unknown;
  };
  showHierarchy: {
    [k: string]: unknown;
  };
  showConfidenceScore: {
    [k: string]: unknown;
  };
  showAlternatives: {
    [k: string]: unknown;
  };
  showIEEEReference: {
    [k: string]: unknown;
  };
  allowManualOverride: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06D-battery-algorithm-search-criteria-taxonomy-and-terminology-2025-04-29-v5.3.md
 */
export interface HumanReviewResult {
  reviewed: boolean;
  reviewer: string;
  decision: "approved" | "rejected" | "needs_modification";
  comments: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06E-battery-algorithm-search-criteria-taxonomy-and-terminology-comprehensive-list-of-search-terms-2025-04-28-v5.3.md
 */
export interface TermCategory {
  id: string;
  name: string;
  parentId?: string;
  level: "0" | "1" | "2" | "3";
  termCount: number;
  lastUpdated: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-06E-battery-algorithm-search-criteria-taxonomy-and-terminology-comprehensive-list-of-search-terms-2025-04-28-v5.3.md
 */
export interface TermUpdateStream {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  termId: string;
  changes: {
    [k: string]: unknown;
  };
  user: string;
  timestamp: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-07-ieee485-calculator-implementation-13-04-2025-04-29-v5.0.md
 */
export interface IEEE485CalculatorState {
  phase: {
    [k: string]: unknown;
  };
  phaseProgress: number;
  overallProgress: number;
  temperature: {
    [k: string]: unknown;
  };
  ambient: number;
  design: number;
  operatingRange: {
    [k: string]: unknown;
  };
  max: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-07-ieee485-calculator-implementation-13-04-2025-04-29-v5.0.md
 */
export interface TemperatureDistribution {
  type: "normal" | "uniform" | "weibull" | "custom";
  parameters: {
    [k: string]: unknown;
  };
  mean?: number;
  stdDev?: number;
  min?: number;
  max?: number;
  shape?: number;
  scale?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-08-sea-freight-specification-2025-04-30-v4.0.md
 */
export interface HazmatRequirements {
  unNumber: "UN3480" | "UN3481" | "UN2794" | "UN2800";
  packingGroup: "I" | "II" | "III";
  properShippingName: string;
  hazardClass: number;
  labelingRequirements: string[];
  documentationRequired: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-08-sea-freight-specification-2025-04-30-v4.0.md
 */
export interface LandedCostBreakdown {
  baseCost: number;
  fuelSurcharge: number;
  insurance: number;
  duties: number;
  taxes: number;
  terminalCharges: number;
  customsClearance: number;
  lastMileDelivery: number;
  totalLandedCost: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-08-sea-freight-specification-2025-04-30-v4.0.md
 */
export interface FreightTransparencyRequirements {
  calculationTransparency: {
    [k: string]: unknown;
  };
  showFormula: {
    [k: string]: unknown;
  };
  showInputs: {
    [k: string]: unknown;
  };
  showSteps: {
    [k: string]: unknown;
  };
  showReference: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-09-data-import-export-specification-2025-04-29-v5.0.md
 */
export interface ImportContext {
  contextId: string;
  projectId: string;
  sourceId: string;
  importTime: string;
  validationStatus: "pending" | "valid" | "invalid" | "warning";
  ieee485CalculationId?: string;
  memoryTier: "short" | "medium" | "long";
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-09-data-import-export-specification-2025-04-29-v5.0.md
 */
export interface ImportApprovalFlow {
  trigger: "validation-warning" | "format-ambiguity" | "data-conflict";
  requiresApproval: boolean;
  escalationPath?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-09-data-import-export-specification-2025-04-29-v5.0.md
 */
export interface ImportExportTransparency {
  importTransparency: {
    [k: string]: unknown;
  };
  showSource: {
    [k: string]: unknown;
  };
  showFormat: {
    [k: string]: unknown;
  };
  showTransformations: {
    [k: string]: unknown;
  };
  showValidationRules: {
    [k: string]: unknown;
  };
  allowDataInspection: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-10-3D-visualization+reporting-system-2025-04-30-v4.0.md
 */
export interface VisualizationRequirements {
  modelType: "3d-battery" | "3d-substation" | "2d-drawing";
  performanceTargets: {
    [k: string]: unknown;
  };
  renderingFPS: {
    [k: string]: unknown;
  };
  drawingGenerationMs: {
    [k: string]: unknown;
  };
  exportTimeoutMs: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-10-3D-visualization+reporting-system-2025-04-30-v4.0.md
 */
export interface ReportConfiguration {
  format: "pdf" | "dwg" | "svg" | "png";
  standard: "IEEE-485" | "IEEE-484" | "custom";
  includeCalculations: boolean;
  include3DViews: boolean;
  include2DDrawings: boolean;
  templateId?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-11-mobile-experience-adaptation-2025-04-30-v2.1.md
 */
export interface MobileContext {
  viewport: {
    [k: string]: unknown;
  };
  width: number;
  height: number;
  orientation: "portrait" | "landscape";
  scale: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-13-offline-calculation-mode-2025-04-30-v5.0.md
 */
export interface OfflineStorage {
  batterySpecs: {
    [k: string]: unknown;
  };
  calculations: {
    [k: string]: unknown;
  };
  templates: {
    [k: string]: unknown;
  };
  pendingSync: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-11-mobile-experience-adaptation-2025-04-30-v2.1.md
 */
export interface MobileWrapperProps {
  children: {
    [k: string]: unknown;
  };
  breakpoint?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-11-mobile-experience-adaptation-2025-04-30-v2.1.md
 */
export interface MobileMCPTool {
  offlineCapable: boolean;
  touchOptimized: boolean;
  minViewport?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-11-mobile-experience-adaptation-2025-04-30-v2.1.md
 */
export interface MobileTransparency {
  mobileSpecific: {
    [k: string]: unknown;
  };
  touchTargets: {
    [k: string]: unknown;
  };
  minSize: {
    [k: string]: unknown;
  };
  spacing: {
    [k: string]: unknown;
  };
  visualFeedback: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-12-substation-modeling-tools-2025-04-28-v2.0.md
 */
export interface Violation {
  type: "clearance" | "access" | "ventilation" | "structural";
  severity: "critical" | "warning" | "info";
  standard: "IEEE-484" | "IEEE-1635" | "NEC-480";
  section: string;
  description: string;
  affectedComponents: string[];
  suggestedFix?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-12-substation-modeling-tools-2025-04-28-v2.0.md
 */
export interface SubstationTransparencyRequirements {
  calculationTransparency: {
    [k: string]: unknown;
  };
  showFormula: {
    [k: string]: unknown;
  };
  showInputs: {
    [k: string]: unknown;
  };
  showSteps: {
    [k: string]: unknown;
  };
  showReference: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from type in ebatt-specs/ebatt-spec-14-external-system-integration-2025-04-30-v2.0.md
 */
export type WebhookEventType = {
  [k: string]: unknown;
};

/**
 * Generated from interface in ebatt-specs/ebatt-spec-14-external-system-integration-2025-04-30-v2.0.md
 */
export interface IntegrationTransparency {
  connectionTransparency: {
    [k: string]: unknown;
  };
  showEndpoint: {
    [k: string]: unknown;
  };
  showAuthentication: {
    [k: string]: unknown;
  };
  showLatency: {
    [k: string]: unknown;
  };
  showRetries: {
    [k: string]: unknown;
  };
  allowManualOverride: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-15-administrative-interface-specification-2025-04-30-v2.0.md
 */
export interface CollaborationEventStream {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  sessionId: string;
  timestamp: string;
  actor: string;
  details: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-15-administrative-interface-specification-2025-04-30-v2.0.md
 */
export interface AdminTransparencyRequirements {
  rbacTransparency: {
    [k: string]: unknown;
  };
  showPermissions: {
    [k: string]: unknown;
  };
  showRoleHierarchy: {
    [k: string]: unknown;
  };
  showAccessPath: {
    [k: string]: unknown;
  };
  allowPermissionQuery: {
    [k: string]: unknown;
  };
  explainDenials: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-16-hydrogen-ventilation-visualization-2025-04-30-v2.0.md
 */
export interface HydrogenVentilationSystem {
  systemId: string;
  type: "Natural" | "Forced" | "Hybrid";
  safetyFactor: number;
  dilutionFactor: number;
  ieee485IntegrationEnabled: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.1-MERGED.md
 */
export interface VentilationCalculation {
  hydrogenRate: number;
  ventilationFlow: number;
  apertureArea: number;
  where: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-16-hydrogen-ventilation-visualization-2025-04-30-v2.0.md
 */
export interface Position3D {
  x: number;
  y: number;
  z: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-16-hydrogen-ventilation-visualization-2025-04-30-v2.0.md
 */
export interface ConcentrationGradient {
  dx: number;
  dy: number;
  dz: number;
  magnitude: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.0.md
 */
export interface VentilationAgentState {
  activeCalculation: string | null;
  complianceWarnings: string[];
  collaborators: string[];
  streamingProgress: number;
  approvalRequired: boolean;
  ieee485Integration: {
    [k: string]: unknown;
  };
  temperatureData?: {
    [k: string]: unknown;
  };
  batterySpecs?: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.1-MERGED.md
 */
export interface VentilationTransparency {
  calculationTransparency: {
    [k: string]: unknown;
  };
  showFormula: {
    [k: string]: unknown;
  };
  showInputs: {
    [k: string]: unknown;
  };
  showSteps: {
    [k: string]: unknown;
  };
  showReference: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  showEnvironmentalCorrections: {
    [k: string]: unknown;
  };
  showHybridSplit: {
    [k: string]: unknown;
  };
  showFanSystemDesign: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from type in ebatt-specs/ebatt-spec-19-algorithm-search-criteria-2025-04-28-v5.2.md
 */
export type SearchState =
  | "initializing"
  | "normalizing"
  | "validating"
  | "ready"
  | "processing"
  | "complete";

/**
 * Generated from type in ebatt-specs/ebatt-spec-19-algorithm-search-criteria-2025-04-28-v5.2.md
 */
export type LanguageCode = "EN" | "DE" | "FR" | "ES" | "CN";

/**
 * Generated from interface in ebatt-specs/ebatt-spec-19-algorithm-search-criteria-2025-04-28-v5.2.md
 */
export interface TaxonomyApprovalFlow {
  requestId: string;
  changeType: "add_term" | "modify_synonym" | "update_mapping";
  proposedChange: {
    [k: string]: unknown;
  };
  requester: string;
  approvers: string[];
  status: "pending" | "approved" | "rejected";
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-20-ieee485-methodology-2025-04-30-v2.0.md
 */
export interface IEEE485MethodologyState {
  calculation: {
    [k: string]: unknown;
  };
  status: "idle" | "calculating" | "validating" | "complete" | "error";
  progress: number;
  phase: "temperature" | "load_analysis" | "capacity" | "validation" | "report";
  contextId: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-20-ieee485-methodology-2025-04-30-v2.0.md
 */
export interface BatterySelection {
  manufacturer: string;
  model: string;
  capacity: number;
  cells: number;
  strings: number;
  totalWeight: number;
  footprint: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-20-ieee485-methodology-2025-04-30-v2.0.md
 */
export interface ReportMetadata {
  url: string;
  generatedAt: string;
  expiresAt: string;
  format: "pdf" | "excel" | "json";
  sections: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-20-ieee485-methodology-2025-04-30-v2.0.md
 */
export interface IEEE485StreamingProps {
  calculationId: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.1-MERGED.md
 */
export interface BatteryParameters {
  type: "VRLA" | "VLA" | "NiCad";
  capacity: number;
  cellCount: number;
  chargingMethod: "Float" | "Boost";
  temperature: number;
  altitude: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.0.md
 */
export interface GasEvolutionCurrents {
  VRLA: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.0.md
 */
export interface RoomDimensions {
  length: number;
  width: number;
  height: number;
  inletHeight: number;
  outletHeight: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.1-MERGED.md
 */
export interface VentilationGridData {
  id: string;
  batteryType: string;
  capacity: number;
  hydrogenRate: number;
  correctedHydrogenRate: number;
  ventilationFlow: number;
  apertureArea: number;
  naturalFlow: number;
  forcedFlow: number;
  fanSystemConfig: string;
  temperature: number;
  altitude: number;
  visualization3D: boolean;
  compliance: "COMPLIANT" | "WARNING" | "NON_COMPLIANT";
  timestamp: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.1-MERGED.md
 */
export interface EnvironmentalCorrections {
  volume: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.1-MERGED.md
 */
export interface HybridVentilationSplit {
  naturalPercentage: {
    [k: string]: unknown;
  };
  forcedPercentage: {
    [k: string]: unknown;
  };
  minimumAperture: {
    [k: string]: unknown;
  };
  totalFlow: {
    [k: string]: unknown;
  };
  natural: number;
  forced: number;
  residual: number;
  compliance: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.1-MERGED.md
 */
export interface FanSystemDesign {
  baseFans: number;
  redundancy: number;
  totalFans: number;
  perFanFlow: number;
  ductArea: {
    [k: string]: unknown;
  };
  ductDiameter: number;
  configuration: {
    [k: string]: unknown;
  };
  totalFlow: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.1-MERGED.md
 */
export interface VisualizationMode {
  type: "3d" | "2d" | "text";
  available: boolean;
  features: string[];
  fallbackReason?: string;
  developer?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-21-battery-room-ventilation-calculator-2025-04-30-v4.1-MERGED.md
 */
export interface ExternalVisualizationContract {
  developer: {
    [k: string]: unknown;
  };
  status: {
    [k: string]: unknown;
  };
  remainingWork: {
    [k: string]: unknown;
  };
  apiEndpoint: {
    [k: string]: unknown;
  };
  expectedCompletion: {
    [k: string]: unknown;
  };
  integrationMethod: {
    [k: string]: unknown;
  };
  fallbackStrategy: {
    [k: string]: unknown;
  };
  testEndpoint: {
    [k: string]: unknown;
  };
  renderEndpoint: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-22-battery-tables-2025-04-30-v2.0.md
 */
export interface BatteryTableState {
  repository: {
    [k: string]: unknown;
  };
  status: "idle" | "loading" | "syncing" | "ready";
  count: number;
  lastSync: string;
  version: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-22-battery-tables-2025-04-30-v2.0.md
 */
export interface BatterySpecification {
  id: string;
  manufacturer: string;
  modelNumber: string;
  chemistry: "VRLA" | "NiCd" | "Li-ion" | "Wet";
  nominalVoltage: number;
  capacity: {
    [k: string]: unknown;
  };
  nominal: number;
  rated: number;
  temperature: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-22-battery-tables-2025-04-30-v2.0.md
 */
export interface DischargeCharacteristic {
  temperature: number;
  durations: number[];
  currents: number[];
  endVoltages: number[];
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-22-battery-tables-2025-04-30-v2.0.md
 */
export interface BatteryTableProps {
  ieee485Mode?: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-23-mcp-battery-system-design-workflow-2025-04-30-v2.0.md
 */
export interface WorkflowPhase {
  name:
    | "load-profile"
    | "ieee485-calc"
    | "battery-select"
    | "spatial-layout"
    | "ventilation"
    | "documentation";
  status: "pending" | "in-progress" | "review" | "approved" | "rejected";
  startedAt?: string;
  completedAt?: string;
  assignee?: string;
  approver?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-23-mcp-battery-system-design-workflow-2025-04-30-v2.0.md
 */
export interface WorkflowEventStream {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  workflowId: string;
  phase: string;
  progress?: number;
  requiresApproval?: boolean;
  result?: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-23-mcp-battery-system-design-workflow-2025-04-30-v2.0.md
 */
export interface WorkflowTransparencyRequirements {
  workflowTransparency: {
    [k: string]: unknown;
  };
  showCurrentPhase: {
    [k: string]: unknown;
  };
  showPhaseProgress: {
    [k: string]: unknown;
  };
  showApprovalStatus: {
    [k: string]: unknown;
  };
  showBlockingFactors: {
    [k: string]: unknown;
  };
  allowPhaseSkip: {
    [k: string]: unknown;
  };
  providePhaseExplanation: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-24-mcp-procurement-services-2025-04-30-v2.0.md
 */
export interface SpatialConstraints {
  roomDimensions: {
    [k: string]: unknown;
  };
  length: number;
  width: number;
  height: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-24-mcp-procurement-services-2025-04-30-v2.0.md
 */
export interface TriggerEvent {
  triggerId: string;
  triggerType:
    | "spatial-complexity"
    | "non-standard-voltage"
    | "custom-requirements"
    | "high-capacity"
    | "environmental-extreme";
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  detectedAt: string;
  resolutionStatus: "pending" | "reviewed" | "resolved" | "escalated";
  assignedExpert?: string;
  expertNotes?: string;
  resolvedAt?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-24-mcp-procurement-services-2025-04-30-v2.0.md
 */
export interface BatteryConfiguration {
  manufacturer: string;
  model: string;
  type: "VRLA" | "VLA" | "Lithium" | "NiCd";
  nominalVoltage: number;
  capacityAh: number;
  cellsPerString: number;
  stringsCount: number;
  totalCapacityKwh: number;
  physicalDimensions: {
    [k: string]: unknown;
  };
  length: number;
  width: number;
  height: number;
  weight: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-24-mcp-procurement-services-2025-04-30-v2.0.md
 */
export interface ClearanceValidation {
  frontClearance: {
    [k: string]: unknown;
  };
  actual: number;
  compliant: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-24-mcp-procurement-services-2025-04-30-v2.0.md
 */
export interface ProcurementAgentState {
  procurement: {
    [k: string]: unknown;
  };
  procurementId: string;
  status: string;
  progress: number;
  currentPhase: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-24-mcp-procurement-services-2025-04-30-v2.0.md
 */
export interface VendorQuoteGridProps {
  procurementId: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-24-mcp-procurement-services-2025-04-30-v2.0.md
 */
export interface ProcurementTransparencyRequirements {
  calculationTransparency: {
    [k: string]: unknown;
  };
  showIEEE485Formula: {
    [k: string]: unknown;
  };
  showInputParameters: {
    [k: string]: unknown;
  };
  showCompensationFactors: {
    [k: string]: unknown;
  };
  showCalculationSteps: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  providePDFReport: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-25-mcp-triggers-2025-04-30-v2.0.md
 */
export interface TriggerThreshold {
  thresholdId: string;
  triggerId: string;
  parameter: string;
  baseValue: number;
  criticalMultiplier: number;
  standardMultiplier: number;
  unit: string;
  utilityOverride?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-25-mcp-triggers-2025-04-30-v2.0.md
 */
export interface ApplicationProfile {
  profileId: string;
  applicationType: "Substation" | "Industrial" | "Commercial" | "Datacenter";
  criticality: "Critical" | "High" | "Normal";
  dcSystemClass: "Protection" | "Control" | "Auxiliary";
  isUtility: boolean;
  isSubstation: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-25-mcp-triggers-2025-04-30-v2.0.md
 */
export interface ResolutionAction {
  actionId: string;
  actionType: "adjust" | "review" | "escalate" | "override";
  description: string;
  expertRequired: boolean;
  status: "pending" | "approved" | "rejected";
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-25-mcp-triggers-2025-04-30-v2.0.md
 */
export interface TriggerGridProps {
  projectId: string;
  highlightSeverity?: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-25-mcp-triggers-2025-04-30-v2.0.md
 */
export interface TriggerTransparencyRequirements {
  evaluationTransparency: {
    [k: string]: unknown;
  };
  showRules: {
    [k: string]: unknown;
  };
  showThresholds: {
    [k: string]: unknown;
  };
  showCalculations: {
    [k: string]: unknown;
  };
  showDataSource: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-26-risk-management-workflow-2025-04-30-v2.0.md
 */
export interface MitigationStrategy {
  id: string;
  riskId: string;
  description: string;
  status: "proposed" | "approved" | "implementing" | "completed";
  implementationSteps: string[];
  effectiveness: number;
  requiredApproval: boolean;
  approvedBy?: string;
  approvedAt?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-26-risk-management-workflow-2025-04-30-v2.0.md
 */
export interface DCSystemRiskParams {
  systemVoltage: number;
  batteryType: string;
  capacity: number;
  backupTime: number;
  environmentalFactors: {
    [k: string]: unknown;
  };
  minTemperature: number;
  maxTemperature: number;
  ventilation: "natural" | "forced";
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-26-risk-management-workflow-2025-04-30-v2.0.md
 */
export interface RiskMatrixProps {
  assessmentId: string;
  agentHighlights?: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-26-risk-management-workflow-2025-04-30-v2.0.md
 */
export interface RiskTransparencyRequirements {
  riskAssessmentTransparency: {
    [k: string]: unknown;
  };
  showMethodology: {
    [k: string]: unknown;
  };
  showDataSources: {
    [k: string]: unknown;
  };
  showCalculations: {
    [k: string]: unknown;
  };
  showAssumptions: {
    [k: string]: unknown;
  };
  showConfidenceLevel: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-27-procurement-support-services-2025-04-30-v2.0.md
 */
export interface ProcurementRequest {
  projectId: string;
  dcSystemType: "UPS" | "Telecom" | "Railway" | "Datacenter";
  systemVoltage: "12" | "24" | "48" | "110" | "125" | "220" | "380";
  requiredCapacity: number;
  batteryType: "VRLA" | "VLA" | "NiCd" | "Li-ion";
  environmentalConditions: {
    [k: string]: unknown;
  };
  minTemperature: number;
  maxTemperature: number;
  humidity: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-29-mcp-document-processes-2025-04-30-v4.0.md
 */
export interface DocumentRequirements {
  documentType: "dcSystemSpecification" | "batteryReport" | "complianceDoc";
  linkedCalculations: string[];
  reportFormat: "pdf" | "docx" | "json" | "iec61850";
  collaborativeEditing: boolean;
  versionControl: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-29-mcp-document-processes-2025-04-30-v4.0.md
 */
export interface DocumentConstraints {
  maxSizeMB: {
    [k: string]: unknown;
  };
  maxVersions: {
    [k: string]: unknown;
  };
  maxConcurrentEditors: {
    [k: string]: unknown;
  };
  responseTimeMs: {
    [k: string]: unknown;
  };
  pdfGenerationTimeMs: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-29-mcp-document-processes-2025-04-30-v4.0.md
 */
export interface DocumentFormulas {
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-29-mcp-document-processes-2025-04-30-v4.0.md
 */
export interface DocumentContext {
  projectId: string;
  documentId: string;
  documentType: string;
  ieeeStandards: string[];
  linkedCalculations: string[];
  calculatorContext?: {
    [k: string]: unknown;
  };
  activeCalculation: string;
  calculatorType: {
    [k: string]: unknown;
  };
  reportGenerated: boolean;
  reportUrl?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-29-mcp-document-processes-2025-04-30-v4.0.md
 */
export interface DocumentEventStream {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  documentId: string;
  progress?: number;
  status?: string;
  result?: {
    [k: string]: unknown;
  };
  pdfUrl?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-29-mcp-document-processes-2025-04-30-v4.0.md
 */
export interface DocumentTransparencyRequirements {
  documentOperations: {
    [k: string]: unknown;
  };
  showCreationContext: {
    [k: string]: unknown;
  };
  showModificationHistory: {
    [k: string]: unknown;
  };
  showCollaborators: {
    [k: string]: unknown;
  };
  showValidationStatus: {
    [k: string]: unknown;
  };
  allowAuditTrail: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-30-api-integration-2025-04-30-v3.0.md
 */
export interface APIIntegrationRequirements {
  endpoints: {
    [k: string]: unknown;
  };
  batteries: {
    [k: string]: unknown;
  };
  calculations: {
    [k: string]: unknown;
  };
  reports: {
    [k: string]: unknown;
  };
  webhooks: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-30-api-integration-2025-04-30-v3.0.md
 */
export interface APIGatewayConfig {
  versioning: "uri" | "header" | "query";
  deprecationPolicy: {
    [k: string]: unknown;
  };
  noticeMonths: {
    [k: string]: unknown;
  };
  sunsetMonths: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-30-api-integration-2025-04-30-v3.0.md
 */
export interface APIControlPlane {
  id: string;
  type: {
    [k: string]: unknown;
  };
  routingTable: {
    [k: string]: unknown;
  };
  rateLimiters: {
    [k: string]: unknown;
  };
  circuitBreakers: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface APITransparencyRequirements {
  requestTransparency: {
    [k: string]: unknown;
  };
  showHeaders: {
    [k: string]: unknown;
  };
  showMethod: {
    [k: string]: unknown;
  };
  showPath: {
    [k: string]: unknown;
  };
  showBody: {
    [k: string]: unknown;
  };
  showAuth: {
    [k: string]: unknown;
  };
  allowInspection: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-31-security-implementation-2025-04-30-v2.0.md
 */
export interface SecurityRequirements {
  authentication: {
    [k: string]: unknown;
  };
  sessionTimeout: number;
  maxFailedAttempts: number;
  lockoutDuration: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-31-security-implementation-2025-04-30-v2.0.md
 */
export interface AuthenticationContext {
  userId: string;
  username: string;
  roles: string[];
  permissions: string[];
  sessionId: string;
  mfaVerified: boolean;
  expiresAt: string;
  ipAddress: string;
  userAgent: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-31-security-implementation-2025-04-30-v2.0.md
 */
export interface ThreatDetectionEvent {
  type: "brute_force" | "suspicious_location" | "anomaly" | "policy_violation";
  severity: "low" | "medium" | "high" | "critical";
  userId?: string;
  ipAddress: string;
  timestamp: string;
  details: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-31-security-implementation-2025-04-30-v2.0.md
 */
export interface CalculatorSecurityContext {
  calculationId: string;
  userId: string;
  projectId: string;
  batteryType: string;
  accessLevel: "read" | "write" | "admin";
  encryptResults: boolean;
  auditRequired: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-31-security-implementation-2025-04-30-v2.0.md
 */
export interface SecurityTransparencyRequirements {
  authenticationTransparency: {
    [k: string]: unknown;
  };
  showMethod: {
    [k: string]: unknown;
  };
  showStrength: {
    [k: string]: unknown;
  };
  showHistory: {
    [k: string]: unknown;
  };
  showDevices: {
    [k: string]: unknown;
  };
  allowManagement: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-32-performance-optimization-2025-04-30-v2.0.md
 */
export interface PerformanceRequirements {
  calculations: {
    [k: string]: unknown;
  };
  ieee485MaxTime: {
    [k: string]: unknown;
  };
  uiResponseTime: {
    [k: string]: unknown;
  };
  monitoringOverhead: {
    [k: string]: unknown;
  };
  cacheHitRate: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-32-performance-optimization-2025-04-30-v2.0.md
 */
export interface OptimizationStrategy {
  strategyId: string;
  targetComponent: string;
  priority: "low" | "medium" | "high" | "critical";
  parameters: {
    [k: string]: unknown;
  };
  memoization?: boolean;
  parallelization?: boolean;
  progressiveLoading?: boolean;
  resourcePreAllocation?: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-32-performance-optimization-2025-04-30-v2.0.md
 */
export interface IEEE485PerformanceContext {
  calculationId: string;
  cells: number;
  loadProfileSize: number;
  estimatedComplexity: "low" | "medium" | "high";
  optimizationApplied: {
    [k: string]: unknown;
  };
  chunking: boolean;
  memoization: boolean;
  webWorkers: boolean;
  progressiveFeedback: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-32-performance-optimization-2025-04-30-v2.0.md
 */
export interface PerformanceTransparencyRequirements {
  metricsTransparency: {
    [k: string]: unknown;
  };
  showMetrics: {
    [k: string]: unknown;
  };
  showCalculation: {
    [k: string]: unknown;
  };
  showThresholds: {
    [k: string]: unknown;
  };
  allowExport: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-33-data-validation-framework-2025-04-27-v2.0.md
 */
export interface ValidationRuleResult {
  ruleId: string;
  ruleName: string;
  passed: boolean;
  severity: "critical" | "error" | "warning" | "info";
  executionTime: number;
  message?: string;
  metadata?: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-33-data-validation-framework-2025-04-27-v2.0.md
 */
export interface ValidationIssue {
  id: string;
  ruleId: string;
  ruleName: string;
  severity: "critical" | "error" | "warning" | "info";
  message: string;
  path?: string;
  field?: string;
  value?: {
    [k: string]: unknown;
  };
  requiresApproval: boolean;
  suggestedFix?: string;
  alternatives?: {
    [k: string]: unknown;
  }[];
  standards: string[];
  referenceUrl?: string;
  contextId?: string;
  timestamp: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-33-data-validation-framework-2025-04-27-v2.0.md
 */
export interface ImportValidationContext {
  sourceType: string;
  formatVersion: string;
  importOperation: string;
  validationPhases: {
    [k: string]: unknown;
  };
  preImport: boolean;
  duringImport: boolean;
  postImport: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-33-data-validation-framework-2025-04-27-v2.0.md
 */
export interface OptimisticValidationState {
  dataId: string;
  predictedValid: boolean;
  actualValid?: boolean;
  confidence: number;
  rollbackData?: {
    [k: string]: unknown;
  };
  validationStarted: string;
  validationCompleted?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-33-data-validation-framework-2025-04-27-v2.0.md
 */
export interface ThreeTierConfig {
  shortTerm: {
    [k: string]: unknown;
  };
  ttl: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-33-data-validation-framework-2025-04-27-v2.0.md
 */
export interface ValidationTransparencyRequirements {
  validationTransparency: {
    [k: string]: unknown;
  };
  showRuleDetails: {
    [k: string]: unknown;
  };
  showExecutionSteps: {
    [k: string]: unknown;
  };
  showPassedRules: {
    [k: string]: unknown;
  };
  showFailedRules: {
    [k: string]: unknown;
  };
  showWarningRules: {
    [k: string]: unknown;
  };
  showPerformanceMetrics: {
    [k: string]: unknown;
  };
  allowManualReview: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-33-data-validation-framework-2025-04-27-v2.0.md
 */
export interface EnhancedValidationResult {
  transparency: {
    [k: string]: unknown;
  };
  rulesApplied: {
    [k: string]: unknown;
  }[];
  standardsUsed: string[];
  performanceMetrics: {
    [k: string]: unknown;
  };
  manualReviewAvailable: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-33-data-validation-framework-2025-04-27-v2.0.md
 */
export interface TransparentRecommendation {
  issue: string;
  reasoning: string;
  suggestedFixes: string[];
  confidence: number;
  similarCases: {
    [k: string]: unknown;
  }[];
  standardsReference: {
    [k: string]: unknown;
  };
  standards: string[];
  sections: string[];
  documentLinks: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-34-user-authentication-system-2025-04-30-v2.0.md
 */
export interface TechnicalProfile {
  expertise: string[];
  certifications: string[];
  yearsExperience: number;
  companyRole: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-34-user-authentication-system-2025-04-30-v2.0.md
 */
export interface CalculationPermission {
  type: "ieee485" | "ventilation" | "sizing" | "thermal";
  level: "view" | "execute" | "approve";
  requiresApproval: boolean;
  approvalThreshold?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface DeviceInfo {
  type: "desktop" | "mobile" | "tablet";
  os: string;
  browser: string;
  userAgent: string;
  fingerprint: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-34-user-authentication-system-2025-04-30-v2.0.md
 */
export interface MFAChallenge {
  challengeId: string;
  userId: string;
  method: "totp" | "sms" | "email" | "push";
  operation: "login" | "calculation-approval" | "sensitive-operation";
  expiresAt: string;
  attempts: number;
  maxAttempts: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-34-user-authentication-system-2025-04-30-v2.0.md
 */
export interface IEEE485AuthResult {
  success: boolean;
  contextId: string;
  calculationToken: string;
  expiresAt: string;
  approvalRequired: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-34-user-authentication-system-2025-04-30-v2.0.md
 */
export interface ReportOptions {
  includeLoadProfile: boolean;
  includeThermalAnalysis: boolean;
  digitalSignature: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-34-user-authentication-system-2025-04-30-v2.0.md
 */
export interface AuthEvent {
  eventType: {
    [k: string]: unknown;
  };
  userId: string;
  sessionId: string;
  timestamp: string;
  metadata: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-34-user-authentication-system-2025-04-30-v2.0.md
 */
export interface MCPAuthToolResult {
  success: boolean;
  contextId?: string;
  token?: string;
  expiresAt?: string;
  error?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-34-user-authentication-system-2025-04-30-v2.0.md
 */
export interface OAuth2Config {
  introspectionUrl: string;
  clientId: string;
  clientSecret: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-34-user-authentication-system-2025-04-30-v2.0.md
 */
export interface TokenValidation {
  active: boolean;
  scope?: string;
  aud?: string[];
  exp?: number;
  iat?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-34-user-authentication-system-2025-04-30-v2.0.md
 */
export interface MCPToolResult {
  success: boolean;
  key: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-35-executive-summary-of-technical-specs-2025-04-28-v6.0.md
 */
export interface PlatformCapabilities {
  calculations: {
    [k: string]: unknown;
  };
  ieee485Sizing: {
    [k: string]: unknown;
  };
  ventilationHybrid: {
    [k: string]: unknown;
  };
  thermalDerating: {
    [k: string]: unknown;
  };
  seismicQualification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-35-executive-summary-of-technical-specs-2025-04-28-v6.0.md
 */
export interface PlatformControlPlane {
  id: string;
  type: {
    [k: string]: unknown;
  };
  registeredSubsystems: {
    [k: string]: unknown;
  };
  platformRoutingTable: {
    [k: string]: unknown;
  };
  calculations: {
    [k: string]: unknown;
  };
  visualizations: {
    [k: string]: unknown;
  };
  mcp: {
    [k: string]: unknown;
  };
  procurement: {
    [k: string]: unknown;
  };
  admin: {
    [k: string]: unknown;
  };
  integration: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-35-executive-summary-of-technical-specs-2025-04-28-v6.0.md
 */
export interface PlatformDashboardState {
  activeSpecs: number;
  runningCalculations: number;
  activeUsers: number;
  systemHealth: "healthy" | "degraded" | "critical";
  performanceMetrics: {
    [k: string]: unknown;
  };
  avgResponseTime: number;
  errorRate: number;
  throughput: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-35-executive-summary-of-technical-specs-2025-04-28-v6.0.md
 */
export interface PlatformEventStream {
  calculationEvents: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/ebatt-spec-35-executive-summary-of-technical-specs-2025-04-28-v6.0.md
 */
export interface PlatformTransparencyRequirements {
  calculationTransparency: {
    [k: string]: unknown;
  };
  showFormula: {
    [k: string]: unknown;
  };
  showInputs: {
    [k: string]: unknown;
  };
  showSteps: {
    [k: string]: unknown;
  };
  showReference: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in ebatt-specs/en50272-2d-first-strategy.md
 */
export interface VentilationVisualizer {
  data: {
    [k: string]: unknown;
  };
  changes: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface PlatformFeature {
  name: string;
  enabled: boolean;
  requiresConsent: boolean;
  complianceGates: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface DataFilter {
  field: string;
  action: "remove" | "anonymize" | "encrypt" | "audit";
  reason: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface UnifiedAuthResponse {
  success: boolean;
  results: {
    [k: string]: unknown;
  };
  globalSession: {
    [k: string]: unknown;
  };
  sessionId: string;
  token: string;
  expiresAt: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface EBattProfile {
  role: "engineer" | "sales" | "admin";
  batteryProjects: string[];
  certifications: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface CoachGrowProfile {
  role: "coach" | "client" | "admin";
  coachingPlans: string[];
  specializations: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface OneSongProfile {
  role: "member" | "leader" | "admin";
  communityGroups: string[];
  faithTraditions: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface AccessibilityPreferences {
  screenReader: boolean;
  highContrast: boolean;
  fontSize: "small" | "medium" | "large" | "extra-large";
  keyboardNav: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface EventPayload {
  version: string;
  data: {
    [k: string]: unknown;
  };
  metadata: {
    [k: string]: unknown;
  };
  createdAt: string;
  source: string;
  schema: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface ConsentAuditEntry {
  timestamp: string;
  action: "granted" | "revoked" | "expired" | "renewed";
  triggeredBy: "user" | "system" | "admin";
  reason?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-003-v2.0.md
 */
export interface PerformanceMetrics {
  accuracy: number;
  pace: number;
  engagement: number;
  weakAreas: string[];
  strongAreas: string[];
  recommendationScore: number;
  [k: string]: unknown;
}

/**
 * Generated from enum in shared-specs/UNIFIED-002-error-handling-v5.0.md
 */
export type Platform =
  | "ebatt"
  | "Safety"
  | "critical"
  | "battery"
  | "systems"
  | "coachgrow"
  | "Multi"
  | "tenant"
  | "coaching"
  | "platform"
  | "onesong"
  | "Privacy"
  | "first"
  | "faith"
  | "community";

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface CrossPlatformUser {
  userId: string;
  email: string;
  name: string;
  ebattAccess: boolean;
  ebattRole?: "engineer" | "sales" | "admin";
  coachgrowAccess: boolean;
  coachgrowRole?: "coach" | "client" | "admin";
  onesongAccess: boolean;
  onesongRole?: "member" | "leader" | "admin";
  globalPermissions: string[];
  lastPlatformSwitch?: string;
  consentStatus: "granted" | "pending" | "revoked";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/CROSSPLATFORM-001-v1.0.md
 */
export interface CrossPlatformTransparencyRequirements {
  routingTransparency: {
    [k: string]: unknown;
  };
  showSourcePlatform: {
    [k: string]: unknown;
  };
  showTargetPlatform: {
    [k: string]: unknown;
  };
  showComplianceChecks: {
    [k: string]: unknown;
  };
  showDataFilters: {
    [k: string]: unknown;
  };
  allowUserAudit: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface GeoLocation {
  country: string;
  region?: string;
  city?: string;
  latitude: number;
  longitude: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface APIVersion {
  major: number;
  minor: number;
  patch: number;
  deprecated: boolean;
  sunset?: string;
  successor?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface ResponseMetadata {
  requestId: string;
  duration: number;
  cached: boolean;
  edgeLocation?: string;
  warnings?: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface HALLinks {
  self: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface RecoveryAction {
  type: "retry" | "redirect" | "escalate" | "manual";
  description: string;
  url?: string;
  delay?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface HealthCheck {
  name: string;
  status: "pass" | "warn" | "fail";
  duration: number;
  message?: string;
  [k: string]: unknown;
}

/**
 * Generated from type in shared-specs/UNIFIED-001-v1.0.md
 */
export type HTTPMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS";

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface CacheStrategy {
  enabled: boolean;
  ttl: number;
  cacheControl: "public" | "private" | "no-cache" | "no-store";
  varyHeaders: string[];
  edgeCache: boolean;
  originBypass?: boolean;
  [k: string]: unknown;
}

/**
 * Generated from enum in shared-specs/UNIFIED-001-v1.0.md
 */
export type APIErrorCode =
  | "Client"
  | "errors"
  | "4xx"
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "VALIDATION_ERROR"
  | "Server"
  | "5xx"
  | "INTERNAL_ERROR"
  | "SERVICE_UNAVAILABLE"
  | "TIMEOUT"
  | "GATEWAY_ERROR"
  | "Platform"
  | "specific"
  | "EBATT_SAFETY_VIOLATION"
  | "COACHGROW_GDPR_VIOLATION"
  | "ONESONG_PRIVACY_VIOLATION";

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfter?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface TestResult {
  status: number;
  duration: number;
  headers: {
    [k: string]: unknown;
  };
  body: string;
  success: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface MetricsArgs {
  platform: "Platform" | "all";
  endpoint?: string;
  timeRange: "1h" | "24h" | "7d" | "30d";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface APIMetrics {
  platform: string;
  timeRange: string;
  requests: {
    [k: string]: unknown;
  };
  total: number;
  success: number;
  errors: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface DeployResult {
  deploymentId: string;
  status: "pending_approval" | "deploying" | "deployed" | "failed";
  requiresHumanReview: boolean;
  approvalUrl?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface TokenValidationResult {
  valid: boolean;
  userId?: string;
  scopes?: string[];
  resourceIndicators?: string[];
  expiresAt?: number;
  error?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface PredictiveAPIHealth {
  current: {
    [k: string]: unknown;
  };
  status: "healthy" | "degraded" | "critical";
  latency_p95: number;
  errorRate: number;
  throughput: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface TransparencyResult {
  compliant: boolean;
  missing: string[];
  passed: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface LoadTestConfig {
  url: string;
  rps: number;
  duration: number;
  method: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface LoadTestResults {
  successRate: number;
  latency_p50: number;
  latency_p95: number;
  latency_p99: number;
  totalRequests: number;
  errors: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface OpenAPISpec {
  paths: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-001-v1.0.md
 */
export interface OpenAPIValidator {
  valid: boolean;
  errors: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-002-error-handling-v5.0.md
 */
export interface ErrorContext {
  userVisible: {
    [k: string]: unknown;
  };
  summary: string;
  impact: string;
  estimatedResolution: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-002-error-handling-v5.0.md
 */
export interface RecoveryStep {
  order: number;
  action: string;
  automated: boolean;
  estimatedDuration: number;
  successIndicators: string[];
  failureConditions: string[];
  [k: string]: unknown;
}

/**
 * Generated from type in shared-specs/UNIFIED-002-error-handling-v5.0.md
 */
export type RecoveryStrategy = {
  [k: string]: unknown;
};

/**
 * Generated from enum in shared-specs/UNIFIED-002-error-handling-v5.0.md
 */
export type ErrorCategory =
  | "AUTH"
  | "AUTHZ"
  | "VAL"
  | "BIZ"
  | "INT"
  | "INFRA"
  | "COMP"
  | "SAFE"
  | "eBatt"
  | "ai"
  | "IEEE"
  | "485"
  | "specific";

/**
 * Generated from enum in shared-specs/UNIFIED-002-error-handling-v5.0.md
 */
export type ErrorSeverity =
  | "critical"
  | "System"
  | "wide"
  | "impact"
  | "immediate"
  | "action"
  | "high"
  | "Service"
  | "degradation"
  | "urgent"
  | "medium"
  | "Isolated"
  | "issue"
  | "planned"
  | "low"
  | "Minor"
  | "monitoring";

/**
 * Generated from interface in shared-specs/UNIFIED-002-error-handling-v5.0.md
 */
export interface ErrorHandlingPerformance {
  edgeClassification: number;
  Target: {
    [k: string]: unknown;
  };
  recoveryGuidance: number;
  crossPlatformCoordination: number;
  patternLearning: number;
  bulkAnalysis: {
    [k: string]: unknown;
  };
  errorCount: number;
  maxDuration: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-002-error-handling-v5.0.md
 */
export interface GlobalErrorState {
  activeErrors: {
    [k: string]: unknown;
  };
  recoveryInProgress: unknown[];
  escalatedErrors: unknown[];
  resolvedErrors: {
    [k: string]: unknown;
  };
  platformStatus: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-002-error-handling-v5.0.md
 */
export interface ErrorTransparencyRequirements {
  errorClassificationTransparency: {
    [k: string]: unknown;
  };
  showCategory: {
    [k: string]: unknown;
  };
  showSeverity: {
    [k: string]: unknown;
  };
  showPlatform: {
    [k: string]: unknown;
  };
  showFingerprint: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-003-v2.0.md
 */
export interface ModuleState {
  id: string;
  title: string;
  type: "video" | "interactive" | "assessment" | "simulation";
  status: "not_started" | "in_progress" | "completed" | "blocked";
  duration: number;
  requiredFor?: string[];
  complianceLevel: "standard" | "gdpr" | "privacy" | "safety_critical";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-003-v2.0.md
 */
export interface GDPRLearningData {
  userId: string;
  consentGiven: boolean;
  consentDate: string;
  dataMinimization: {
    [k: string]: unknown;
  };
  required: string[];
  optional: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-003-v2.0.md
 */
export interface CompetencyValidation {
  userId: string;
  skill: string;
  level: "novice" | "intermediate" | "advanced" | "expert";
  validatedBy: string;
  validationDate: string;
  expiryDate?: string;
  blockchainAudit: {
    [k: string]: unknown;
  };
  transactionId: string;
  timestamp: string;
  verifier: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-003-v2.0.md
 */
export interface FaithFilter {
  beliefSystem: string;
  contentRestrictions: string[];
  communityGuidelines: string[];
  privacyLevel: "anonymous" | "community" | "public";
  localOnly: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-003-v2.0.md
 */
export interface LearningContent {
  moduleId: string;
  title: string;
  type: "video" | "interactive" | "assessment" | "simulation";
  duration: number;
  completion: number;
  status: "not_started" | "in_progress" | "completed" | "blocked";
  requiredFor?: string[];
  complianceLevel: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-003-v2.0.md
 */
export interface LearningGridProps {
  courseId: string;
  platform: "coachgrow" | "onesong" | "ebatt";
  userId: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-003-v2.0.md
 */
export interface TokenPayload {
  sub: string;
  scope?: string;
  resources?: string[];
  exp: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-003-v2.0.md
 */
export interface ChromaClient {
  params: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-003-v2.0.md
 */
export interface LearningTransparency {
  progressTransparency: {
    [k: string]: unknown;
  };
  showCalculation: {
    [k: string]: unknown;
  };
  showHistory: {
    [k: string]: unknown;
  };
  showPrediction: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface BiometricData {
  type: "fingerprint" | "face" | "voice";
  hash: string;
  confidence: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface PermissionCondition {
  type: "time" | "location" | "ip" | "device" | "risk-score";
  operator: "equals" | "contains" | "greater-than" | "less-than";
  value: string | number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface RiskFactor {
  type:
    | "new-device"
    | "new-location"
    | "suspicious-ip"
    | "unusual-time"
    | "rapid-requests"
    | "failed-attempts";
  severity: "low" | "medium" | "high" | "critical";
  weight: number;
  details: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface OAuthTokenRequest {
  grant_type: "authorization_code" | "refresh_token" | "client_credentials";
  code?: string;
  refresh_token?: string;
  client_id: string;
  client_secret?: string;
  redirect_uri?: string;
  scope?: string;
  resource?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface OAuthTokenResponse {
  access_token: string;
  token_type: {
    [k: string]: unknown;
  };
  expires_in: number;
  refresh_token?: string;
  scope: string;
  resource?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface ConsentAudit {
  timestamp: string;
  action: "granted" | "withdrawn" | "modified";
  ipAddress: string;
  userAgent: string;
  reason?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface DeviceFingerprint {
  id: string;
  userAgent: string;
  screenResolution: string;
  timezone: string;
  language: string;
  platform: string;
  vendor: string;
  plugins: string[];
  canvas: string;
  webgl: string;
  trusted: boolean;
  registeredAt?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface IdentityFederationEvent {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  userId: string;
  platform: "coachgrow" | "onesong" | "ebatt";
  timestamp: string;
  syncStatus: "synced" | "pending" | "conflict";
  [k: string]: unknown;
}

/**
 * Generated from type in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export type MFAMethod =
  | "sms"
  | "authenticator"
  | "biometric"
  | "security-key"
  | "admin-approval";

/**
 * Generated from interface in shared-specs/unified-ag-ui-infrastructure-patterns.md
 */
export interface ResourceQuota {
  cpu: number;
  memory: number;
  storage: number;
  requestsPerSecond: number;
  concurrentConnections: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface UserGridProps {
  tenantId: string;
  platform: "coachgrow" | "onesong" | "ebatt" | "unified";
  agentHighlights?: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface RoleGridProps {
  tenantId: string;
  platform: "coachgrow" | "onesong" | "ebatt" | "unified";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface ApprovalPanelProps {
  adminId: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/UNIFIED-007-authentication-system-v3.0.md
 */
export interface HumanInLoopApprovalProps {
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export interface SessionEvents {
  SESSION_START: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export interface StreamingEvents {
  DATA_STREAM: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export interface InteractionEvents {
  USER_INPUT: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export interface ToolEvents {
  TOOL_CALL: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export interface BatteryCalculationEvent {
  subtype: "BATTERY_CALCULATION" | "SAFETY_CHECK" | "EMERGENCY_SHUTDOWN";
  metadata: {
    [k: string]: unknown;
  };
  safetyValidated: boolean;
  ieee485Compliant: boolean;
  auditTrail: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export interface CoachingSessionEvent {
  subtype: "SESSION_START" | "GOAL_UPDATE" | "TENANT_ISOLATION";
  metadata: {
    [k: string]: unknown;
  };
  tenantId: string;
  gdprConsent: boolean;
  dataMinimized: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export interface PerformanceTargets {
  eBatt: {
    [k: string]: unknown;
  };
  safetyValidation: {
    [k: string]: unknown;
  };
  calculations: {
    [k: string]: unknown;
  };
  emergencyShutdown: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from type in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export type WorkerPattern = {
  [k: string]: unknown;
};

/**
 * Generated from type in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export type PrivacyLevel = "anonymous" | "community" | "trusted";

/**
 * Generated from type in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export type AgUiEventType = {
  [k: string]: unknown;
};

/**
 * Generated from interface in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export interface AgUiRoutingTable {
  routes: {
    [k: string]: unknown;
  };
  platformOverrides: {
    [k: string]: unknown;
  };
  workerPatterns: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from type in shared-specs/unified-ag-ui-architecture-spec-v4.1.md
 */
export interface FormField {
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-ag-ui-infrastructure-patterns.md
 */
export interface HealthCheckResult {
  status: "healthy" | "degraded" | "critical" | "unknown";
  metrics: {
    [k: string]: unknown;
  };
  cpu: number;
  memory: number;
  latency: number;
  errorRate: number;
  requestRate: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-ag-ui-infrastructure-patterns.md
 */
export interface InfrastructureConfig {
  deployment: {
    [k: string]: unknown;
  };
  autoRollback: boolean;
  healthCheckTimeout: number;
  [k: string]: unknown;
}

/**
 * Generated from type in shared-specs/unified-ag-ui-infrastructure-patterns.md
 */
export type DeploymentEventType = {
  [k: string]: unknown;
};

/**
 * Generated from type in shared-specs/unified-ag-ui-infrastructure-patterns.md
 */
export type HealthEventType = {
  [k: string]: unknown;
};

/**
 * Generated from type in shared-specs/unified-ag-ui-infrastructure-patterns.md
 */
export type ScalingEventType = {
  [k: string]: unknown;
};

/**
 * Generated from interface in shared-specs/unified-ag-ui-infrastructure-patterns.md
 */
export interface InfraDashboardState {
  deployment: {
    [k: string]: unknown;
  };
  pipelineId: string | null;
  stage: string;
  progress: number;
  eta: number | null;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-ag-ui-infrastructure-patterns.md
 */
export interface InfrastructureTransparencyRequirements {
  deploymentTransparency: {
    [k: string]: unknown;
  };
  showPipelineSteps: {
    [k: string]: unknown;
  };
  showHealthChecks: {
    [k: string]: unknown;
  };
  showRollbackTriggers: {
    [k: string]: unknown;
  };
  allowManualRollback: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface AuthPolicy {
  type: "oauth2" | "api-key" | "jwt" | "none";
  resource?: string;
  scopes: string[];
  tenantIsolation: boolean;
  multiFactorRequired?: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface RateLimitStrategy {
  algorithm: "token-bucket" | "sliding-window" | "fixed-window";
  limit: number;
  window: number;
  burst?: number;
  distributed: boolean;
  userOverrides?: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface CircuitBreakerConfig {
  failureThreshold: number;
  successThreshold: number;
  timeout: number;
  halfOpenRequests: number;
  fallbackRoute?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface LoadBalancingPolicy {
  strategy: "round-robin" | "least-connection" | "weighted" | "ip-hash";
  healthCheck: {
    [k: string]: unknown;
  };
  endpoint: string;
  interval: number;
  timeout: number;
  unhealthyThreshold: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface LoadBalancingTarget {
  id: string;
  host: string;
  port: number;
  weight?: number;
  priority?: number;
  region?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface GatewayMetrics {
  timestamp: string;
  requestRate: number;
  avgLatency: number;
  p99Latency: number;
  errorRate: number;
  cacheHitRate: number;
  circuitBreakerStatus: {
    [k: string]: unknown;
  };
  activeConnections: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface TrafficPrediction {
  horizon: number;
  predictedRate: number;
  confidence: number;
  capacityNeeded: number;
  scalingRecommendation: "scale-up" | "scale-down" | "maintain";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface SecurityException {
  id: string;
  type: "rate-limit-override" | "auth-bypass" | "circuit-breaker-force-close";
  requestedBy: string;
  reason: string;
  duration?: number;
  approvalStatus: "pending" | "approved" | "rejected";
  approvedBy?: string;
  expiresAt?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface DistributedRateLimitState {
  userId: string;
  route: string;
  tokens: number;
  windowStart: string;
  lastRequest: string;
  overrideActive: boolean;
  regions: {
    [k: string]: unknown;
  };
  timestamp: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface GatewayMonitoringProps {
  controlPlaneUrl: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-api-gateway-spec.md
 */
export interface GatewayTransparencyRequirements {
  routingTransparency: {
    [k: string]: unknown;
  };
  showMatchedRoute: {
    [k: string]: unknown;
  };
  showAuthDecision: {
    [k: string]: unknown;
  };
  showRateLimitStatus: {
    [k: string]: unknown;
  };
  showCircuitBreakerState: {
    [k: string]: unknown;
  };
  allowRouteOverride: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export interface ChatChannel {
  id: string;
  tenantId: string;
  name: string;
  type: "direct" | "group" | "support" | "broadcast" | "ephemeral";
  members: string[];
  isPrivate: boolean;
  platform: "eBatt" | "CoachGROW" | "OneSong";
  lastActivity: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export interface VideoFeatures {
  recording: boolean;
  transcription: boolean;
  breakoutRooms: boolean;
  screenSharing: boolean;
  meditationTimer?: boolean;
  annotations?: boolean;
  coachingNotes?: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export interface Participant {
  id: string;
  userId: string;
  name: string;
  role: "moderator" | "presenter" | "participant";
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  joinedAt: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export interface DeviceCapabilities {
  video: boolean;
  audio: boolean;
  notifications: boolean;
  preferredQuality: "low" | "medium" | "high";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export interface MCPVideoTool {
  name: "create_room" | "join_room" | "send_message" | "update_presence";
  description: string;
  inputSchema: {
    [k: string]: unknown;
  };
  tenantIsolation: boolean;
  consentRequired: boolean;
  [k: string]: unknown;
}

/**
 * Generated from type in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export type CommunicationEvent = {
  [k: string]: unknown;
};

/**
 * Generated from interface in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export interface ChatAgentState {
  activeChannel: string;
  unreadCount: number;
  typingUsers: string[];
  connectionStatus: "connecting" | "connected" | "error";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export interface ConsentRequest {
  requestId: string;
  action: string;
  description: string;
  data?: {
    [k: string]: unknown;
  };
  expiresIn: number;
  [k: string]: unknown;
}

/**
 * Generated from type in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export type CommunicationAgentState = {
  [k: string]: unknown;
}[];

/**
 * Generated from interface in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export interface CommunicationTransparency {
  messagingTransparency: {
    [k: string]: unknown;
  };
  showDeliveryStatus: {
    [k: string]: unknown;
  };
  showReadReceipts: {
    [k: string]: unknown;
  };
  showTypingIndicators: {
    [k: string]: unknown;
  };
  showEditHistory: {
    [k: string]: unknown;
  };
  allowMessageDeletion: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-chat-&-video-conferencing-specification.md
 */
export interface TransparencyContext {
  recordingWithoutConsent: boolean;
  dataRetentionViolation: boolean;
  thirdPartyDataSharing: boolean;
  consentRevocationFailed: boolean;
  transparencyRequirementFailed: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface ContentMetadata {
  language: string;
  audience: string[];
  skillLevel: "beginner" | "intermediate" | "advanced" | "expert";
  duration?: number;
  keywords: string[];
  authors: string[];
  sources: string[];
  relatedContent: string[];
  customMetadata: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface ContentPermissions {
  visibility: "public" | "registered" | "tenant" | "role_based" | "private";
  tenantAccess: "tenant_only" | "shared" | "platform_wide" | "global";
  roles: string[];
  licensingModel: "standard" | "premium" | "pay_per_use" | "custom";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface CoachingContent {
  coaching: {
    [k: string]: unknown;
  };
  growPhase?: "goal" | "reality" | "options" | "way_forward";
  coachingApproach: string[];
  competencies: string[];
  outcomeMetrics: string[];
  suggestedFollowUp: string[];
  applicationScenarios: string[];
  exerciseInstructions?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface SpiritualContent {
  spiritual: {
    [k: string]: unknown;
  };
  tradition?: string;
  practiceType?: string;
  guidanceLevel: string;
  contemplativeElements: string[];
  intentionSetting?: string;
  spiritualQualities: string[];
  historicalContext?: string;
  practiceInstructions?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface TechnicalContent {
  technical: {
    [k: string]: unknown;
  };
  specificationCategory?: string;
  industryStandards?: string[];
  technicalParameters?: {
    [k: string]: unknown;
  };
  calculationMethodology?: string;
  applicationScenarios: string[];
  technicalDiagrams?: string[];
  revisionHistory?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface CollaborativeEditingState {
  contentId: string;
  activeEditors: {
    [k: string]: unknown;
  };
  userId: string;
  userName: string;
  cursorPosition: number;
  lastActivity: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface ApprovalDecision {
  approvalRequestId: string;
  reviewerId: string;
  decision: "approved" | "rejected" | "changes_requested";
  comments?: string;
  conditions?: string[];
  decidedAt: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface TermRelation {
  termId: string;
  relationType: "broader" | "narrower" | "related" | "synonym" | "antonym";
  weight?: number;
  [k: string]: unknown;
}

/**
 * Generated from enum in shared-specs/unified-content-management-spec.md
 */
export type ContentType =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "document"
  | "interactive"
  | "template"
  | "assessment"
  | "form"
  | "composite";

/**
 * Generated from enum in shared-specs/unified-content-management-spec.md
 */
export type ContentStatus =
  | "draft"
  | "review"
  | "approved"
  | "published"
  | "archived"
  | "rejected";

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface ContentGridProps {
  platformType: "coachgrow" | "onesong" | "ebatt" | "shared";
  tenantId: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface TaxonomyFilterPanelProps {
  platformType: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface ContentSearchUIProps {
  query: string;
  taxonomyTerms: string[];
  contentTypes: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-content-management-spec.md
 */
export interface ContentTransparencyRequirements {
  taxonomyTransparency: {
    [k: string]: unknown;
  };
  showTermHierarchy: {
    [k: string]: unknown;
  };
  showTermDefinitions: {
    [k: string]: unknown;
  };
  showApplicability: {
    [k: string]: unknown;
  };
  allowManualOverride: {
    [k: string]: unknown;
  };
  provideAlternatives: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-data-privacy-compliance-framework.md
 */
export interface CoachingConsent {
  healthDataConsent: boolean;
  sessionRecordingConsent: boolean;
  notesSharingConsent: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-data-privacy-compliance-framework.md
 */
export interface SpiritualConsent {
  communitySharing: boolean;
  sensitiveContentAccess: boolean;
  anonymousPosting: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-data-privacy-compliance-framework.md
 */
export interface TechnicalConsent {
  technicalDataUsage: boolean;
  calculationSharing: boolean;
  quoteRetention: boolean;
  [k: string]: unknown;
}

/**
 * Generated from enum in shared-specs/unified-data-privacy-compliance-framework.md
 */
export type DataClassificationLevel =
  | "public"
  | "No"
  | "restrictions"
  | "internal"
  | "Tenant"
  | "only"
  | "access"
  | "confidential"
  | "Role"
  | "based"
  | "regulated"
  | "Special"
  | "handling"
  | "HIPAA"
  | "GDPR"
  | "Article"
  | "9"
  | "restricted"
  | "Maximum"
  | "protection";

/**
 * Generated from enum in shared-specs/unified-data-privacy-compliance-framework.md
 */
export type PIIType =
  | "none"
  | "basic"
  | "Name"
  | "email"
  | "phone"
  | "sensitive"
  | "Health"
  | "financial"
  | "biometric"
  | "special"
  | "Article"
  | "9"
  | "race"
  | "religion"
  | "health"
  | "sexual"
  | "orientation";

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type ConsentType =
  | "essential"
  | "Essential"
  | "service"
  | "consent"
  | "no"
  | "opt"
  | "out"
  | "marketing"
  | "Marketing"
  | "communications"
  | "analytics"
  | "Analytics"
  | "and"
  | "tracking"
  | "profiling"
  | "Automated"
  | "third_party"
  | "Third"
  | "party"
  | "data"
  | "sharing"
  | "special_category"
  | "GDPR"
  | "Article"
  | "9"
  | "special"
  | "category";

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type ConsentStatus =
  | "granted"
  | "Actively"
  | "denied"
  | "Explicitly"
  | "withdrawn"
  | "Previously"
  | "now"
  | "expired"
  | "Expired"
  | "if"
  | "time"
  | "limited"
  | "pending"
  | "Awaiting"
  | "user"
  | "decision";

/**
 * Generated from enum in shared-specs/unified-data-privacy-compliance-framework.md
 */
export type DataSubjectRequestType =
  | "access"
  | "Article"
  | "15"
  | "Right"
  | "to"
  | "rectification"
  | "16"
  | "erasure"
  | "17"
  | "right"
  | "be"
  | "forgotten"
  | "restriction"
  | "18"
  | "portability"
  | "20"
  | "data"
  | "objection"
  | "21"
  | "object"
  | "automated"
  | "22"
  | "Automated"
  | "decision"
  | "making";

/**
 * Generated from enum in shared-specs/unified-data-privacy-compliance-framework.md
 */
export type RequestStatus =
  | "submitted"
  | "verified"
  | "Identity"
  | "in_progress"
  | "completed"
  | "rejected"
  | "appealed";

/**
 * Generated from enum in shared-specs/unified-data-privacy-compliance-framework.md
 */
export type TransferMechanism =
  | "adequacy"
  | "Article"
  | "45"
  | "EU"
  | "approved"
  | "country"
  | "scc"
  | "46"
  | "Standard"
  | "Contractual"
  | "Clauses"
  | "bcr"
  | "47"
  | "Binding"
  | "Corporate"
  | "Rules"
  | "derogation"
  | "49"
  | "Specific"
  | "derogations"
  | "us_dpf"
  | "US"
  | "Data"
  | "Privacy"
  | "Framework"
  | "formerly"
  | "Shield";

/**
 * Generated from enum in shared-specs/unified-data-privacy-compliance-framework.md
 */
export type BreachSeverity =
  | "low"
  | "Minimal"
  | "risk"
  | "medium"
  | "Potential"
  | "impact"
  | "high"
  | "Likely"
  | "rights"
  | "violations"
  | "critical"
  | "Immediate"
  | "danger";

/**
 * Generated from enum in shared-specs/unified-data-privacy-compliance-framework.md
 */
export type DataResidencyRegion =
  | "eu-west"
  | "Western"
  | "Europe"
  | "GDPR"
  | "us-east"
  | "United"
  | "States"
  | "CCPA"
  | "us-west"
  | "California"
  | "ap-southeast"
  | "Singapore"
  | "PDPA"
  | "uk"
  | "Kingdom"
  | "UK";

/**
 * Generated from interface in shared-specs/unified-data-privacy-compliance-framework.md
 */
export interface ConsentGridProps {
  tenantId: string;
  userId?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-data-privacy-compliance-framework.md
 */
export interface AuditGridProps {
  tenantId: string;
  startDate?: string;
  endDate?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface MatrixDimension {
  dimension: {
    [k: string]: unknown;
  };
  weight: number;
  competencyLevel: "1" | "2" | "3" | "4" | "5";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface EnrollmentProgress {
  overallPercentage: number;
  modulesCompleted: string[];
  lessonsCompleted: string[];
  assessmentsCompleted: string[];
  lastActivityDate: string;
  estimatedCompletionDate: string;
  timeSpent: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface QuizQuestion {
  id: string;
  type: "multiple_choice" | "true_false" | "short_answer" | "essay" | "code";
  question: string;
  options?: string[];
  correctAnswer?: string | string[];
  points: number;
  explanation?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface RubricLevel {
  level: number;
  description: string;
  points: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface InstructorGrade {
  instructorId: string;
  score: number;
  feedback: string;
  rubricScores: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface EvidenceArtifact {
  id: string;
  userId: string;
  tenantId: string;
  type:
    | "reflection"
    | "project"
    | "assessment_result"
    | "peer_feedback"
    | "certification";
  title: string;
  content:
    | string
    | {
        [k: string]: unknown;
      };
  matrixDimension: {
    [k: string]: unknown;
  };
  evidenceLevel: "1" | "2" | "3" | "4" | "5";
  created: string;
  verified: boolean;
  verifiedBy?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface CertificationRequirement {
  type:
    | "course_completion"
    | "assessment_score"
    | "matrix_level"
    | "project_submission";
  target: string;
  minimumScore?: number;
  minimumLevel?: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface IssuedCertificate {
  id: string;
  userId: string;
  tenantId: string;
  certificationId: string;
  issuedDate: string;
  expiryDate?: string;
  credentials: {
    [k: string]: unknown;
  };
  certificateNumber: string;
  verificationUrl: string;
  blockchainProof?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface SCORMPackage {
  version: {
    [k: string]: unknown;
  };
  manifestUrl: string;
  launchUrl: string;
  assets: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface XAPIStatement {
  actor: {
    [k: string]: unknown;
  };
  email: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface LearningResource {
  type: "article" | "video" | "exercise" | "documentation";
  title: string;
  url: string;
  relevanceScore: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface GroupProject {
  id: string;
  courseId: string;
  tenantId: string;
  title: string;
  description: string;
  members: string[];
  roles: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface ProjectDeliverable {
  id: string;
  title: string;
  description: string;
  assignedTo: string[];
  status: "todo" | "in_progress" | "review" | "completed";
  artifacts: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface LearningAnalytics {
  userId: string;
  tenantId: string;
  timeframe: "day" | "week" | "month" | "year" | "all_time";
  metrics: {
    [k: string]: unknown;
  };
  totalTimeSpent: number;
  experiencesCompleted: number;
  coursesEnrolled: number;
  coursesCompleted: number;
  assessmentsPassed: number;
  averageScore: number;
  certificationsEarned: number;
  matrixProgression: number;
  streakDays: number;
  peakLearningTime: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface CourseCatalogProps {
  tenantId: string;
  userId: string;
  agentHighlights?: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface AITutoringChatProps {
  userId: string;
  courseId: string;
  currentLesson: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface GroupProjectBoardProps {
  projectId: string;
  members: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface LMSTransparencyRequirements {
  learningTransparency: {
    [k: string]: unknown;
  };
  showProgress: {
    [k: string]: unknown;
  };
  showExpectations: {
    [k: string]: unknown;
  };
  showAssessmentCriteria: {
    [k: string]: unknown;
  };
  showTimeline: {
    [k: string]: unknown;
  };
  allowSelfAssessment: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-learning-management-system-LMS.md
 */
export interface TransparencyAudit {
  timestamp: string;
  aiAssisted: boolean;
  confidenceLevel: number | null;
  disclosed: boolean;
  humanReviewAvailable: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mcp-spec.md
 */
export interface MCPCoreRequirements {
  contextManagement: {
    [k: string]: unknown;
  };
  conversationHistory: {
    [k: string]: unknown;
  };
  sessionContinuity: {
    [k: string]: unknown;
  };
  crossSessionMemory: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mcp-spec.md
 */
export interface MCPResource {
  uri: string;
  coaching: {
    [k: string]: unknown;
  };
  name: string;
  description: string;
  mimeType: string;
  metadata?: {
    [k: string]: unknown;
  };
  domain: "ebatt" | "coachgrow" | "onesong";
  accessLevel: "public" | "private" | "restricted";
  cachePolicy: "aggressive" | "moderate" | "none";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mcp-spec.md
 */
export interface MCPTool {
  name: string;
  description: string;
  inputSchema: {
    [k: string]: unknown;
  };
  type: {
    [k: string]: unknown;
  };
  properties: {
    [k: string]: unknown;
  };
  required: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mcp-spec.md
 */
export interface MCPPrompt {
  name: string;
  description: string;
  arguments: {
    [k: string]: unknown;
  };
  required: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mcp-spec.md
 */
export interface CoachContext {
  domain: {
    [k: string]: unknown;
  };
  growPhase: "goal" | "reality" | "options" | "way_forward";
  clientGoals: {
    [k: string]: unknown;
  };
  area: string;
  specific: string;
  measurable: string;
  achievable: boolean;
  relevant: boolean;
  timeBound: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mcp-spec.md
 */
export interface SpiritualContext {
  domain: {
    [k: string]: unknown;
  };
  currentFocus: "scripture" | "prayer" | "community" | "service";
  scriptureStudy: {
    [k: string]: unknown;
  };
  currentBook: string;
  passages: string[];
  reflections: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mcp-spec.md
 */
export interface MCPToolDisplay {
  name: string;
  domain: "ebatt" | "coachgrow" | "onesong";
  description: string;
  status: "available" | "executing" | "error";
  lastUsed?: string;
  successRate: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mcp-spec.md
 */
export interface MCPToolGridProps {
  domain?: "ebatt" | "coachgrow" | "onesong";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mcp-spec.md
 */
export interface MCPAgentState {
  domain: "ebatt" | "coachgrow" | "onesong" | "null";
  sessionId: string | null;
  context: "MCPContext" | "null";
  activeTools: string[];
  pendingApprovals: {
    [k: string]: unknown;
  };
  tool: string;
  scopes: string[];
  status: "pending" | "approved" | "denied";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mobile-experience-spec.md
 */
export interface MobileDeviceCapabilities {
  camera: {
    [k: string]: unknown;
  };
  available: boolean;
  permissions: "granted" | "denied" | "prompt";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mobile-experience-spec.md
 */
export interface MobileOfflineSyncQueue {
  id: string;
  timestamp: number;
  action: {
    [k: string]: unknown;
  };
  type: "create" | "update" | "delete";
  entity: string;
  data: {
    [k: string]: unknown;
  };
  metadata: {
    [k: string]: unknown;
  };
  userId: string;
  tenantId: string;
  deviceId: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mobile-experience-spec.md
 */
export interface MobileCommunicationSession {
  sessionId: string;
  type: "coaching" | "meditation" | "technical-consultation";
  participants: string[];
  media: {
    [k: string]: unknown;
  };
  audio: boolean;
  video: boolean;
  screenShare: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mobile-experience-spec.md
 */
export interface MobileAgUiEvent {
  type: "tap" | "swipe" | "pinch" | "longPress";
  subtype?:
    | "TOUCH_GESTURE"
    | "DEVICE_ORIENTATION"
    | "VOICE_INPUT"
    | "BIOMETRIC_AUTH";
  data: {
    [k: string]: unknown;
  };
  gesture?: {
    [k: string]: unknown;
  };
  coordinates: {
    [k: string]: unknown;
  };
  y: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mobile-experience-spec.md
 */
export interface MobileTenantContext {
  tenantId: string;
  userId: string;
  deviceId: string;
  platform: "coachgrow" | "onesong" | "ebatt";
  branding: {
    [k: string]: unknown;
  };
  logo: string;
  colors: {
    [k: string]: unknown;
  };
  fonts: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-mobile-experience-spec.md
 */
export interface MobileTransparencyRequirements {
  devicePermissions: {
    [k: string]: unknown;
  };
  showRationale: {
    [k: string]: unknown;
  };
  showAlternatives: {
    [k: string]: unknown;
  };
  allowDenial: {
    [k: string]: unknown;
  };
  explainConsequences: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-notification-communication-framework-spec.md
 */
export interface UserNotificationPreferences {
  userId: string;
  tenantId: string;
  globalSettings: {
    [k: string]: unknown;
  };
  notificationsEnabled: boolean;
  marketingEnabled: boolean;
  digestEnabled: boolean;
  digestFrequency: "daily" | "weekly";
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-notification-communication-framework-spec.md
 */
export interface DeliveryPrediction {
  notificationId: string;
  estimatedDeliveryTime: string;
  confidence: number;
  userAvailability: {
    [k: string]: unknown;
  };
  online: boolean;
  lastSeen: string;
  deviceType?: "mobile" | "desktop" | "tablet";
  timezone: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-notification-communication-framework-spec.md
 */
export interface NotificationState {
  readStatus: {
    [k: string]: unknown;
  };
  readAt: string;
  deviceType: "mobile" | "desktop" | "tablet";
  [k: string]: unknown;
}

/**
 * Generated from type in shared-specs/unified-notification-communication-framework-spec.md
 */
export type PlatformType = "coaching" | "spiritual" | "technical";

/**
 * Generated from enum in shared-specs/unified-notification-communication-framework-spec.md
 */
export type ImportanceLevel =
  | "critical"
  | "Security"
  | "alerts"
  | "system"
  | "failures"
  | "1s"
  | "delivery"
  | "high"
  | "Session"
  | "reminders"
  | "quote"
  | "ready"
  | "30s"
  | "medium"
  | "Content"
  | "updates"
  | "progress"
  | "milestones"
  | "5m"
  | "low"
  | "Promotional"
  | "content"
  | "digests"
  | "1h";

/**
 * Generated from enum in shared-specs/unified-notification-communication-framework-spec.md
 */
export type DeliveryChannel = "in_app" | "email" | "sms" | "push" | "webhook";

/**
 * Generated from enum in shared-specs/unified-notification-communication-framework-spec.md
 */
export type CoachingEventType =
  | "coaching.session.booked"
  | "coaching.session.reminder"
  | "coaching.session.cancelled"
  | "coaching.goal.updated"
  | "coaching.assessment.ready"
  | "coaching.milestone.achieved";

/**
 * Generated from enum in shared-specs/unified-notification-communication-framework-spec.md
 */
export type SpiritualEventType =
  | "spiritual.practice.scheduled"
  | "spiritual.community.event"
  | "spiritual.resource.shared"
  | "spiritual.reflection.reminder"
  | "spiritual.gathering.reminder";

/**
 * Generated from enum in shared-specs/unified-notification-communication-framework-spec.md
 */
export type TechnicalEventType =
  | "technical.quote.ready"
  | "technical.quote.expiring"
  | "technical.quote.approved"
  | "technical.clarification.requested"
  | "technical.spec.updated";

/**
 * Generated from enum in shared-specs/unified-notification-communication-framework-spec.md
 */
export type DeliveryStatus =
  | "pending"
  | "queued"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "bounced"
  | "rejected";

/**
 * Generated from enum in shared-specs/unified-notification-communication-framework-spec.md
 */
export type NotificationAnalyticsEvent =
  | "generated"
  | "delivery_attempted"
  | "delivery_succeeded"
  | "delivery_failed"
  | "opened"
  | "clicked"
  | "responded"
  | "dismissed"
  | "unsubscribed"
  | "snoozed";

/**
 * Generated from interface in shared-specs/unified-notification-communication-framework-spec.md
 */
export interface NotificationHistoryGridProps {
  tenantId: string;
  userId: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-notification-communication-framework-spec.md
 */
export interface NotificationTransparencyRequirements {
  deliveryTransparency: {
    [k: string]: unknown;
  };
  showChannels: {
    [k: string]: unknown;
  };
  showAttempts: {
    [k: string]: unknown;
  };
  showTimestamps: {
    [k: string]: unknown;
  };
  showStatus: {
    [k: string]: unknown;
  };
  showRetries: {
    [k: string]: unknown;
  };
  allowVerification: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-testing-framework-spec.md
 */
export interface TestPyramid {
  staticAnalysis: {
    [k: string]: unknown;
  };
  tools: {
    [k: string]: unknown;
  };
  coverage: {
    [k: string]: unknown;
  };
  runtime: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-testing-framework-spec.md
 */
export interface TransparencyValidation {
  valid: boolean;
  violations: string[];
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface PlatformAccessFlags {
  coachgrow: boolean;
  onesong: boolean;
  ebatt: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface UserPreferences {
  notifications: {
    [k: string]: unknown;
  };
  email: boolean;
  sms: boolean;
  push: boolean;
  inApp: boolean;
  [k: string]: unknown;
}

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type UserStatus =
  | "pending"
  | "Account"
  | "created"
  | "awaiting"
  | "email"
  | "verification"
  | "active"
  | "Active"
  | "account"
  | "full"
  | "access"
  | "suspended"
  | "Temporarily"
  | "admin"
  | "action"
  | "deactivated"
  | "User"
  | "initiated"
  | "deactivation"
  | "reversible"
  | "30"
  | "days"
  | "locked"
  | "Security"
  | "lock"
  | "5"
  | "failed"
  | "auth"
  | "attempts"
  | "unlock"
  | "after"
  | "15"
  | "min"
  | "deletion_pending"
  | "GDPR"
  | "deletion"
  | "requested"
  | "day"
  | "grace"
  | "period";

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type VerificationMethodType =
  | "email"
  | "Email"
  | "OTP"
  | "verification"
  | "6"
  | "digits"
  | "10"
  | "min"
  | "expiry"
  | "sms"
  | "SMS"
  | "5"
  | "authenticator"
  | "TOTP"
  | "app"
  | "RFC"
  | "6238"
  | "Google"
  | "Authenticator"
  | "Authy"
  | "recovery_codes"
  | "Backup"
  | "recovery"
  | "codes"
  | "single"
  | "use"
  | "security_key"
  | "WebAuthn"
  | "FIDO2"
  | "hardware"
  | "key"
  | "YubiKey"
  | "etc"
  | "biometric"
  | "Platform"
  | "Touch"
  | "ID"
  | "Face";

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type GDPRLawfulBasis =
  | "consent"
  | "Article"
  | "6"
  | "1"
  | "a"
  | "explicit"
  | "contract"
  | "b"
  | "contractual"
  | "necessity"
  | "legal_obligation"
  | "c"
  | "legal"
  | "obligation"
  | "vital_interests"
  | "d"
  | "vital"
  | "interests"
  | "public_task"
  | "e"
  | "public"
  | "task"
  | "legitimate_interests"
  | "f"
  | "legitimate";

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type SessionStatus =
  | "active"
  | "Active"
  | "session"
  | "expired"
  | "Expired"
  | "time"
  | "based"
  | "revoked"
  | "Manually"
  | "user"
  | "admin"
  | "action"
  | "invalidated"
  | "Invalidated"
  | "security"
  | "event";

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type AuthenticationError =
  | "invalid_credentials"
  | "Email"
  | "password"
  | "mismatch"
  | "account_locked"
  | "Account"
  | "locked"
  | "5"
  | "failed"
  | "attempts"
  | "account_suspended"
  | "suspended"
  | "by"
  | "admin"
  | "account_deactivated"
  | "deactivated"
  | "user"
  | "mfa_required"
  | "MFA"
  | "token"
  | "required"
  | "mfa_invalid"
  | "invalid"
  | "approval_required"
  | "Admin"
  | "approval"
  | "pending"
  | "email_not_verified"
  | "verification"
  | "rate_limited"
  | "Too"
  | "many"
  | "15"
  | "min"
  | "cooldown"
  | "unknown_error"
  | "Unexpected"
  | "error";

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface PermissionScope {
  type: "global" | "platform" | "tenant" | "self";
  platformId?: string;
  tenantId?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface UserRoleAssignment {
  id: string;
  userId: string;
  roleId: string;
  tenantId: string;
  assignedBy: string;
  assignedAt: string;
  expiresAt?: string;
  [k: string]: unknown;
}

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type RoleLevel =
  | "SUPER_ADMIN"
  | "0"
  | "Global"
  | "administrator"
  | "all"
  | "platforms"
  | "tenants"
  | "PLATFORM_ADMIN"
  | "1"
  | "Platform"
  | "single"
  | "platform"
  | "TENANT_ADMIN"
  | "2"
  | "Tenant"
  | "tenant"
  | "users"
  | "TEAM_LEAD"
  | "3"
  | "Team"
  | "leader"
  | "subset"
  | "of"
  | "TEAM_MEMBER"
  | "4"
  | "member"
  | "standard"
  | "access"
  | "USER"
  | "5"
  | "Standard"
  | "user"
  | "basic";

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type Action =
  | "create"
  | "Create"
  | "new"
  | "resource"
  | "read"
  | "Read"
  | "update"
  | "Update"
  | "delete"
  | "Delete"
  | "execute"
  | "Execute"
  | "action"
  | "e"
  | "g"
  | "approve"
  | "revoke";

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type DSRRequestType =
  | "access"
  | "GDPR"
  | "Article"
  | "15"
  | "Right"
  | "to"
  | "rectification"
  | "16"
  | "erasure"
  | "17"
  | "right"
  | "be"
  | "forgotten"
  | "restriction"
  | "18"
  | "of"
  | "processing"
  | "portability"
  | "20"
  | "data"
  | "objection"
  | "21"
  | "object"
  | "automated_decision"
  | "22"
  | "Rights"
  | "related"
  | "automated"
  | "decision"
  | "making";

/**
 * Generated from enum in shared-specs/unified-user-management-authentication-spec.md
 */
export type DSRStatus =
  | "submitted"
  | "Request"
  | "awaiting"
  | "verification"
  | "verified"
  | "Identity"
  | "processing"
  | "in_progress"
  | "Processing"
  | "in"
  | "progress"
  | "completed"
  | "rejected"
  | "with"
  | "reason"
  | "expired"
  | "deadline"
  | "missed";

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface UserSupportChatEvent {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  userId: string;
  message?: string;
  resolution?: string;
  escalationReason?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface AccountApprovalEvent {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  userId: string;
  action: "high_risk_login" | "role_elevation" | "data_access";
  requestedBy: string;
  approvedBy?: string;
  reason?: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface UserProfileUpdateEvent {
  event: {
    [k: string]: unknown;
  };
  data: {
    [k: string]: unknown;
  };
  userId: string;
  fields: {
    [k: string]: unknown;
  };
  updatedBy: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface UserManagementTransparency {
  authentication: {
    [k: string]: unknown;
  };
  showLoginAttempt: {
    [k: string]: unknown;
  };
  showRiskScore: {
    [k: string]: unknown;
  };
  showMFAStatus: {
    [k: string]: unknown;
  };
  showApprovalReason: {
    [k: string]: unknown;
  };
  allowAppeal: {
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-user-management-authentication-spec.md
 */
export interface TransparencyValidationResult {
  valid: boolean;
  errors: string[];
  requiresHumanReview: boolean;
  [k: string]: unknown;
}

/**
 * Generated from type in shared-specs/unified-white-labeling-spec.md
 */
export type Tenant = "CoachingTenant" | "SpiritualTenant" | "TechnicalTenant";

/**
 * Generated from interface in shared-specs/unified-white-labeling-spec.md
 */
export interface TenantBranding {
  colors: {
    [k: string]: unknown;
  };
  primary: string;
  secondary: string;
  accent: string;
  text: string;
  background: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-white-labeling-spec.md
 */
export interface AssetReference {
  url: string;
  width: number;
  height: number;
  fileSize: number;
  mimeType: string;
  uploadedAt: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-white-labeling-spec.md
 */
export interface TenantDomain {
  id: string;
  domain: string;
  isPrimary: boolean;
  verificationStatus: "pending" | "verified" | "failed";
  sslCertificate?: {
    [k: string]: unknown;
  };
  issuer: string;
  expiresAt: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-white-labeling-spec.md
 */
export interface BaseTenantTerminology {
  platform: {
    [k: string]: unknown;
  };
  dashboard: string;
  resources: string;
  settings: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-white-labeling-spec.md
 */
export interface CoachingTerminology {
  coaching: {
    [k: string]: unknown;
  };
  coach: string;
  client: string;
  session: string;
  goal: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-white-labeling-spec.md
 */
export interface SpiritualTerminology {
  spiritual: {
    [k: string]: unknown;
  };
  practitioner: string;
  seeker: string;
  practice: string;
  guidance: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-white-labeling-spec.md
 */
export interface TechnicalTerminology {
  technical: {
    [k: string]: unknown;
  };
  specialist: string;
  customer: string;
  quote: string;
  configuration: string;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-white-labeling-spec.md
 */
export interface TenantFeatures {
  aiAssistance: boolean;
  videoConferencing: boolean;
  resourceLibrary: boolean;
  analytics: boolean;
  apiAccess: boolean;
  customDomain: boolean;
  ssoIntegration: boolean;
  whiteLabeling: boolean;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-white-labeling-spec.md
 */
export interface TenantQuota {
  maxUsers: number;
  maxStorage: number;
  maxSessions: number;
  maxTeams: number;
  maxApiCalls: number;
  maxAssets: number;
  maxDomains: number;
  [k: string]: unknown;
}

/**
 * Generated from interface in shared-specs/unified-white-labeling-spec.md
 */
export interface TenantTransparencyRequirements {
  dataAccess: {
    [k: string]: unknown;
  };
  logAllReads: boolean;
  logAllWrites: boolean;
  showDataSource: boolean;
  allowCrossTenantAudit: boolean;
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface AGUIPrimitive {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface AccessPath {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface AdminAction {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface AggregatedMetrics {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface AlternativePath {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Annotation3D {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ApprovalGate {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ApprovalRecord {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ApprovalType {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ArrayBuffer {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface AuditEntry {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface AuditLogger {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface AuthenticationConfig {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface AuthenticationRequirement {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface BatteryComparison {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface BatteryPosition {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface BatterySystemSpecs {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface BatteryType {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface BoundingBox3D {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface COMTRADEParser {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface COPPA {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Canvas {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface CarbonFootprint {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface CategoryPath {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Certificate {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Certification {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ChangeRecord {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ClearanceApproval {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ColDef {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface CompensationFactors {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ComplianceApproval {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ComplianceRequirement {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ComplianceValidation {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ComponentPropDefinition {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ConnectionStatus {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Content {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ContextDelta {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ContextManagerConfig {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface CourseGrade {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface CriticalChangeApproval {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Custom {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface D1Database {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DCSystemContext {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DCSystemPermission {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DNP3Parser {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DataAccessRequirement {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Decision {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DeliveryTimeline {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DimensionSet {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DocumentRoutingTable {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DocumentVersion {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DrawingAnnotation {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DurableObjectNamespace {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface DutyCycleInfo {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface EN50272ComplianceEngine {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface EmbeddableContent {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Engineer {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface EnvironmentalConditions {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface EnvironmentalFactors {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface EnvironmentalParameters {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ErrorBoundary {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ErrorPatternRegistry {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface EventSource {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ExpertAssignment {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ExpertRequirement {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ExpertReview {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ExpertiseArea {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Fetcher {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Float32Array {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface GeneratedDocuments {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface HTMLElement {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface HealthCheckConfig {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface HybridVentilationResult {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface IEC61850Parser {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface IEEE485CalculationResult {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface IEEE485Calculator {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface IEEE485IntegrationData {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface IEEEReference {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface IEEEValidator {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ImportError {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ImportResult {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ImportSession {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface InfraEventType {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface IntegrationMetrics {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface InteractiveContent {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface JSONSchema {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface KVNamespace {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Layout3D {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface LayoutComponent {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface LessonContent {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Location {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface LocationData {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface LocationHint {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface MB {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface MCPToolConfig {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface MM {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ManifestIcon {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Marker {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface MediaAttachment {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface MediaContent {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Message {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Milestone {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ModbusParser {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface MonitoringConfig {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface OAuthConfig {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface OAuthProvider {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Obstacle3D {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface OperationCycle {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface OptimizationRecommendation {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface PDFReport {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface PerformanceAlert {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface PricingStructure {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ProgressMetrics {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Queue {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface R2Bucket {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface RBACEngine {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface RTCIceServer {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Reaction {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface RecoveryResult {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface RecoveryState {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface RegExp {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface RegulatoryData {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface RequiredDocuments {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface RouteDetails {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface RoutingTable {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SSEConnection {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SVGElement {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SafetyProtocol {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SearchCriteria {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SeismicValidator {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Service {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SessionToken {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ShippingPreferences {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SpatialDesign {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SpatialLayout {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SpatialValidation {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface StateTransition {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface StreamMetrics {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface StructuredContent {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SubmissionAnswer {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SyncItem {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface SystemCapabilities {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface T {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface TechnicalParameter {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface TextContent {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ThermalAnalyzer {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface TouchPoint {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface TransformPipeline {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface TripCoil {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ValidationApproval {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ValidationCheck {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ValidationRuleSet {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface ValidationSchema {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface Vector3 {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface VentilationCalculator {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface VentilationDesign {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface VentilationResults {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface VentilationRoutingTable {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface VersionManager {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface VoltageParameters {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface WarrantyTerms {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface WebSocket {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface WebhookManager {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface WebhookSubscription {
  [k: string]: unknown;
}

/**
 * STUB: Referenced but not defined - requires implementation
 */
export interface X509Certificate {
  [k: string]: unknown;
}

/**
 * 2D Point for spatial calculations
 */
export interface Point2D {
  /**
   * X coordinate for spatial calculations
   */
  x: number;
  /**
   * Y coordinate for spatial calculations
   */
  y: number;
}

/**
 * Rectangle representing battery or room dimensions
 */
export interface Rectangle {
  /**
   * X position of rectangle origin
   */
  x: number;
  /**
   * Y position of rectangle origin
   */
  y: number;
  /**
   * Width of rectangle
   */
  width: number;
  /**
   * Height of rectangle
   */
  height: number;
}

/**
 * 3D Clearance zone for IEEE 484/NEC Article 480 compliance
 */
export interface ClearanceZone {
  /**
   * IEEE 484: minimum 914mm (36 inches)
   */
  workingSpace: number;
  /**
   * IEEE 484: minimum 610mm (24 inches)
   */
  maintenanceAccess: number;
  /**
   * NEC Article 480: air circulation
   */
  ventilationClearance: number;
  /**
   * Ceiling clearance for safety
   */
  overheadClearance: number;
}

/**
 * Room characteristics analysis for spatial optimization
 */
export interface RoomAnalysis {
  /**
   * Room length to width ratio
   */
  aspectRatio: number;
  /**
   * Total floor area in square meters
   */
  totalArea: number;
  /**
   * Usable area after clearances
   */
  usableArea: number;
  /**
   * Recommended battery arrangement based on room characteristics
   */
  recommendedArrangement: "LINEAR" | "L_SHAPED" | "U_SHAPED" | "ISLAND";
  /**
   * Estimated maximum battery count
   */
  maxBatteryCount: number;
}

export interface SpatialEngineResult {
  success: boolean;
  optimizationId: string;
  alternativeLayouts: {
    [k: string]: unknown;
  }[];
  optimalLayout?: {
    [k: string]: unknown;
  };
  candidateCount: number;
  progress?: {
    phase?: string;
    completion?: number;
    [k: string]: unknown;
  };
  executionTime: number;
  status: "completed" | "failed";
  error?: string;
}

/**
 * IEEE 484 working space validation result
 */
export interface IEEE484ValidationResult {
  /**
   * IEEE 484 compliance status
   */
  isCompliant: boolean;
  /**
   * Required working space in meters
   */
  requiredWorkingSpace: number;
  /**
   * Actual minimum space available
   */
  actualMinimumSpace: number;
  /**
   * Number of violations found
   */
  violationCount: number;
  /**
   * Array of affected battery indices
   */
  affectedBatteries: number[];
  /**
   * Compliance percentage
   */
  compliancePercentage: number;
  /**
   * Working space clearance in meters
   */
  workingSpaceClearance?: number;
  /**
   * Overhead clearance in meters
   */
  overheadClearance?: number;
  /**
   * Compliance score from 0 to 1
   */
  complianceScore?: number;
}

/**
 * NEC Article 480 maintenance access validation result
 */
export interface NEC480ValidationResult {
  /**
   * NEC Article 480 compliance status
   */
  isCompliant: boolean;
  /**
   * Required maintenance access in meters. Omitted above 1000 V, where NEC 110.26(A)(1) does not
   * apply and the deeper NEC 110.34(A) table is not modelled.
   */
  requiredMaintenanceAccess?: number;
  /**
   * Actual minimum access available
   */
  actualMinimumAccess: number;
  /**
   * Number of violations found
   */
  violationCount: number;
  /**
   * Array of affected battery indices
   */
  affectedBatteries: number[];
  /**
   * Compliance percentage
   */
  compliancePercentage: number;
  /**
   * Maintenance access clearance in meters
   */
  maintenanceAccess?: number;
  /**
   * Cell spacing clearance in meters
   */
  cellSpacing?: number;
  /**
   * Compliance score from 0 to 1
   */
  complianceScore?: number;
  /**
   * NEC 110.26(A)(1) working-space Condition applied (1, 2 or 3)
   */
  condition?: number;
  /**
   * OD-7 basis: nominal voltage used as voltage to ground; above-1000 V limitation when it applies
   */
  voltageBasisNote?: string;
  /**
   * True when the system voltage exceeds NEC 110.26(A)(1)'s 1000 V scope; the deeper table is not modelled
   */
  aboveWorkingSpaceScope?: boolean;
}

/**
 * Ventilation clearance validation result
 */
export interface VentilationValidationResult {
  /**
   * Ventilation compliance status
   */
  isCompliant: boolean;
  /**
   * Required ventilation clearance in meters
   */
  requiredVentilationClearance: number;
  /**
   * Actual ventilation space available
   */
  actualVentilationSpace: number;
  /**
   * Whether hydrogen ventilation is required
   */
  hydrogenVentilationRequired: boolean;
  /**
   * Whether thermal management is adequate
   */
  thermalManagementAdequate: boolean;
  /**
   * Compliance percentage
   */
  compliancePercentage: number;
  /**
   * Whether ventilation is adequate
   */
  isAdequate?: boolean;
  /**
   * Available clearance space for ventilation
   */
  clearanceSpace?: number;
}

/**
 * Accessibility validation result
 */
export interface AccessibilityValidationResult {
  /**
   * Accessibility compliance status
   */
  isCompliant: boolean;
  /**
   * Emergency exit access available
   */
  emergencyExitAccess: boolean;
  /**
   * 0-1 score for maintenance accessibility
   */
  maintenanceAccessibility: number;
  /**
   * 0-1 score for equipment reachability
   */
  equipmentReachability: number;
  /**
   * Overall accessibility score
   */
  overallAccessibilityScore: number;
  /**
   * Whether access is adequate
   */
  hasAdequateAccess?: boolean;
  /**
   * Whether emergency egress is clear
   */
  emergencyEgressClear?: boolean;
  /**
   * Width of access pathways in meters
   */
  pathwayWidth?: number;
}

// ===== Calculator Interfaces (moved from inline definitions) =====

export interface CalculationDetails {
  temperatureFactors: {
    Kt: number;
    adjustedPeukertN: number;
    tempRateFactor: number;
  };
  loadAnalysis: {
    totalDuration: number;
    avgCurrent: number;
    peakCurrent: number;
    peakToAverageRatio: number;
  };
  capacityFactors: {
    tempMarginAdjustment: number;
    effectiveAgingFactor: number;
    effectiveEfficiency: number;
    totalMargin: number;
  };
  finalCapacity: number;
}

export interface LoadProfileDataPoint {
  time: number;
  total: number;
  [key: string]: number | string;
}

// ===== Quote Engine Types (EBATT-040) =====

/** Delivery regions supported for RFQ delivery */
export type DeliveryRegion =
  | "north_america"
  | "europe"
  | "asia_pacific"
  | "middle_east"
  | "latin_america"
  | "africa";

/** Quote request lifecycle status */
export type QuoteStatus =
  | "draft"
  | "submitted"
  | "sent"
  | "responses_received"
  | "completed"
  | "expired"
  | "cancelled";

/** Source type for quote request origin */
export type QuoteSourceType =
  | "ieee485_calculator"
  | "h2_venting_calculator"
  | "ai_design"
  | "manual";

/** Chemistry options for quote requests (includes 'any' for flexible requests) */
export type QuoteChemistry = "VRLA" | "LiFePO4" | "NiCd" | "VLA" | "any";

/** Urgency level for quote requests */
export type QuoteUrgency = "urgent" | "standard" | "flexible";

/** Supported currencies for pricing */
export type PriceCurrency = "USD" | "EUR" | "GBP" | "CNY" | "AUD" | "NZD";

/** Manufacturer profile status */
export type ManufacturerProfileStatus = "pending" | "active" | "suspended";

/** Manufacturer user role in the portal */
export type ManufacturerUserRole = "sales_rep" | "admin" | "viewer";

/** Manufacturer user account status */
export type ManufacturerAccountStatus = "active" | "suspended" | "deleted";

/** Quote response status from manufacturer */
export type QuoteResponseStatus =
  | "submitted"
  | "under_review"
  | "accepted"
  | "rejected"
  | "withdrawn"
  | "expired";

/** Junction table status for RFQ-manufacturer tracking */
export type QuoteManufacturerStatus =
  | "pending"
  | "sent"
  | "viewed"
  | "responded"
  | "declined"
  | "expired";

/**
 * Manufacturer profile extending the base manufacturers table with procurement fields.
 * Linked 1:1 to manufacturers table via manufacturer_id FK.
 */
export interface ManufacturerProfile {
  id: number;
  manufacturerId: number;
  regionsServed: DeliveryRegion[];
  chemistriesOffered: ("VRLA" | "LiFePO4" | "NiCd" | "VLA")[];
  minOrderValueUsd: number | null;
  typicalLeadTimeDays: number | null;
  acceptsRfq: boolean;
  maxCapacityAh: number | null;
  minCapacityAh: number | null;
  voltageRanges: number[];
  certifications: string[];
  profileStatus: ManufacturerProfileStatus;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * Manufacturer portal user. Separate auth pool from main users table.
 */
export interface ManufacturerUser {
  id: string;
  manufacturerId: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: ManufacturerUserRole;
  emailVerified: boolean;
  lastLogin: number | null;
  accountStatus: ManufacturerAccountStatus;
  verificationToken: string | null;
  verificationExpires: number | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * Manufacturer portal session. Separate from user_sessions table.
 */
export interface ManufacturerSession {
  id: string;
  manufacturerUserId: string;
  expiresAt: number;
  lastAccessed: number;
  userAgent: string | null;
  ipAddress: string | null;
  isActive: boolean;
  createdAt: number;
}

/**
 * Quote request representing an RFQ from an engineer to manufacturers.
 */
export interface QuoteRequest {
  id: string;
  userId: string;
  orgId: string | null;
  siteId: string | null;
  standardSystemId: number | null;
  standardSystemVersion: number | null;
  title: string;
  sourceType: QuoteSourceType;
  sourceDataJson: string | null;
  chemistry: QuoteChemistry | null;
  systemVoltage: number | null;
  minCapacityAh: number | null;
  quantity: number;
  cellsPerString: number | null;
  applicationType: string | null;
  deliveryRegion: DeliveryRegion | null;
  deliveryCountry: string | null;
  deliveryCity: string | null;
  requiredByDate: string | null;
  urgency: QuoteUrgency;
  requirementsText: string | null;
  designConstraintsJson: string | null;
  status: QuoteStatus;
  sentAt: number | null;
  expiresAt: number | null;
  responseCount: number;
  createdAt: number;
  updatedAt: number;
  /** The buyer's stored public identity snapshot; null on a legacy row (EBATT-866). */
  buyerName: string | null;
  buyerCompany: string | null;
}

/**
 * Quote response from a manufacturer with immutable battery snapshot.
 */
export interface QuoteResponse {
  id: string;
  quoteRequestId: string;
  manufacturerId: number;
  manufacturerUserId: string | null;
  batteryId: number | null;
  batterySnapshotJson: string;
  offeredModelName: string;
  offeredChemistry: string;
  offeredCapacityAh: number;
  offeredVoltage: number;
  unitPriceAmount: number;
  unitPriceCurrency: PriceCurrency;
  totalPriceAmount: number | null;
  quantityOffered: number;
  leadTimeDays: number;
  shippingCostAmount: number | null;
  shippingCostCurrency: string | null;
  shippingMethod: string | null;
  warrantyYears: number | null;
  warrantyTerms: string | null;
  paymentTerms: string | null;
  validUntil: number | null;
  conditionsText: string | null;
  meetsSpec: boolean | null;
  complianceNotes: string | null;
  status: QuoteResponseStatus;
  submittedAt: number;
  reviewedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * Result of manufacturer matching for an RFQ.
 */
export interface ManufacturerMatch {
  manufacturerId: number;
  manufacturerName: string;
  /** Stage 1 fit, 0-1; null when no ranking criterion was applied (EBATT-773, OD-4). */
  relevanceScore: number | null;
  matchReasons: string[];
  concerns: string[];
}

/**
 * Authentication result for manufacturer portal.
 */
export interface ManufacturerAuthResult {
  manufacturerId: number;
  manufacturerUserId: string;
  email: string;
  role: ManufacturerUserRole;
}

/**
 * Manufacturer-facing RFQ row. Excludes source_data_json and user_id for IP protection.
 */
export interface ManufacturerRfqRow {
  id: string;
  title: string;
  sourceType: string;
  chemistry: string | null;
  systemVoltage: number | null;
  minCapacityAh: number | null;
  quantity: number;
  cellsPerString: number | null;
  applicationType: string | null;
  deliveryRegion: string | null;
  deliveryCountry: string | null;
  deliveryCity: string | null;
  requiredByDate: string | null;
  urgency: string;
  requirementsText: string | null;
  designConstraintsJson: string | null;
  quoteStatus: string;
  expiresAt: number | null;
  createdAt: number;
  /** The buyer's stored public identity snapshot; null on a legacy row (EBATT-866). */
  buyerName: string | null;
  buyerCompany: string | null;
  junctionStatus: string;
  sentAt: number | null;
  viewedAt: number | null;
}

/**
 * Pagination metadata for manufacturer RFQ list responses.
 */
export interface ManufacturerRfqPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/**
 * Status counts for manufacturer RFQ tab badges.
 */
export interface ManufacturerRfqCounts {
  sent: number;
  viewed: number;
  responded: number;
  declined: number;
  expired: number;
  total: number;
}

/**
 * Battery snapshot frozen at quote response time. Immutable after INSERT.
 */
export interface BatterySnapshot {
  id?: number;
  modelName: string;
  manufacturer: string;
  chemistry: string;
  nominalVoltage: number;
  nominalCapacityAh: number;
  weightKg?: number;
  dimensions?: {
    lengthMm: number;
    widthMm: number;
    heightMm: number;
  };
  designLifeYears?: number;
  snapshotTimestamp: number;
}

/**
 * Design constraints attached to a quote request.
 */
export interface DesignConstraints {
  spatial?: Record<string, unknown>;
  environmental?: Record<string, unknown>;
  seismic?: Record<string, unknown>;
}

// ===== Datasheet Extraction Types (EBATT-038) =====

/** D1 row shape for the datasheet_extractions table. */
export interface DatasheetExtractionRow {
  id: number;
  manufacturer_id: number;
  r2_key: string;
  filename: string;
  file_size_bytes: number;
  page_count: number | null;
  extraction_model: string;
  extraction_confidence: number | null;
  batteries_extracted: number;
  discharge_rates_extracted: number;
  status: 'pending' | 'extracting' | 'review' | 'approved' | 'rejected' | 'failed';
  extracted_data_json: string | null;
  error_message: string | null;
  reviewed_by: string | null;
  reviewed_at: number | null;
  created_at: number;
  updated_at: number;
}

/** A single battery extracted from a PDF datasheet by AI. */
export interface ExtractedBatteryData {
  model_name: string;
  product_range?: string;
  chemistry: 'VRLA' | 'VLA' | 'LiFePO4' | 'NiCd';
  nominal_voltage: number;
  cell_count: number;
  nominal_capacity_ah: number;
  weight_kg?: number;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  design_life_years?: number;
  source_page?: number;
  extraction_notes?: string;
}

/** A single discharge rate extracted from a PDF datasheet by AI. */
export interface ExtractedDischargeRate {
  model_name: string;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
  source_page?: number;
}

/** Full AI extraction result from a manufacturer datasheet. */
export interface DatasheetExtractionResult {
  manufacturer: {
    name: string;
    country?: string;
    website_url?: string;
  };
  batteries: ExtractedBatteryData[];
  dischargeRates: ExtractedDischargeRate[];
  confidence: number;
  warnings: string[];
  pageCount?: number;
}

// ===== UI Component Interfaces (shared between calculators) =====

export interface AccordionProps {
  title: string;
  icon: any; // LucideIcon type - imported in component files
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

export interface SelectInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  note?: string;
}

export interface NumberInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit?: string;
  placeholder?: string;
  note?: string;
  disabled?: boolean;
  min?: number;
  step?: number | string;
}

export interface ResultCardProps {
  label: string;
  value: string;
  unit?: string;
  note?: string;
  highlight?: boolean;
  warning?: boolean;
}

// --- EBATT-041: Manufacturer Registration Types ---

/** Input for manufacturer self-serve registration form. */
export interface ManufacturerRegistrationInput {
  companyName: string;
  country: string;
  websiteUrl?: string;
  email: string;
  firstName: string;
  lastName: string;
  chemistriesOffered: ("VRLA" | "LiFePO4" | "NiCd" | "VLA")[];
  regionsServed: DeliveryRegion[];
}

/** Pending registration displayed in admin approval UI. */
export interface PendingRegistration {
  id: number;
  manufacturerId: number;
  companyName: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  chemistriesOffered: string;
  regionsServed: string;
  registeredAt: number;
  emailVerified: boolean;
}

/** Result of checking for existing registration (idempotency guard). */
export interface RegistrationCheck {
  emailExists: boolean;
  companyExists: boolean;
}

/** Result of successful manufacturer registration. */
export interface RegistrationResult {
  userId: string;
  verificationToken: string;
}
