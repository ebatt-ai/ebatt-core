/**
 * DC System Configurator persistence + mapping helpers (EBATT-330 Sprint 2).
 *
 * Pure, side-effect-free functions mapping live DCSC hook state to:
 *   - the persisted snapshot stored in `project_contexts.dc_system_result_json`,
 *   - a `ProjectContextPatch` that lights the E2 (Electrical) stage-3 slot, and
 *   - the props consumed by the Sprint-3 react-pdf producer.
 *
 * No D1, no React, no `server-only`: every import is `import type` (fully
 * erased at compile), so this stays a Worker-safe, dependency-free lib.
 * Timestamps are caller-supplied ISO strings (no `Date.now()` / `new Date()`
 * here) so callers and tests stay deterministic.
 *
 * Consumers: Sprint 3 (DCSC_REPORT react-pdf producer) reads `DcSystemReportProps`;
 * Sprint 4 (`CosmicDcSystemConfigurator` save wiring) calls all three functions.
 */
import type { DcSystemDisplayOutputs } from '@/lib/calculations/shared/dc-system-types';
import type {
  DcRecommendApiResult,
  DcConfiguratorFormState,
} from '@/lib/dc-systems/configurator-form';
import type { DcRecommendOptionPayload } from '@/lib/dc-systems/types';
import type { ProjectContextPatch, WorkflowStage } from '@/lib/project-context/types';
import type { SharedReportMetadata } from '@/lib/reports/types';

/**
 * EBATT-765 (ruling I, #701). Shown on the results panel and the DCSC report whenever the
 * result was computed with a momentary row. computeDcSystemDemand adds a momentary row's
 * watts × minutes to the energy demand and reads the rating factor and the load current from
 * the continuous row only (engine.ts:71-93). Referenced by symbol, never retyped.
 */
export const MOMENTARY_LOAD_NOTE =
  'Momentary loads count as energy only: their energy adds to the energy demand, but their ' +
  'discharge rate is not modelled. The capacity rating factor and the continuous load current ' +
  'come from the continuous load alone.';

/** True when any row is a momentary (non-continuous) load. */
export function hasMomentaryLoad(loads: readonly { isContinuous: boolean }[]): boolean {
  return loads.some((l) => !l.isContinuous);
}

/** Persisted DCSC snapshot stored in `project_contexts.dc_system_result_json`.
 *
 *  EBATT-462 Sprint 4: `requirement` is DcSystemDisplayOutputs, so a design saved
 *  at a sub-floor temperature keeps its clamp disclosure in the snapshot. No D1 or
 *  schema change is needed — the column is JSON, typed `z.unknown().nullable()` in
 *  `project-context/schemas.ts`. */
export interface DcSystemResultSnapshot {
  requirement: DcSystemDisplayOutputs;
  cheapest: DcRecommendOptionPayload | null;
  smallest: DcRecommendOptionPayload | null;
  candidateCount: number;
  /** Minimal input echo for downstream P14/P16 (no Date.now / no engine re-run). */
  input: {
    nominalBatteryVoltage: number;
    depthOfDischargePercent: number;
    futureGrowthContingencyPercent: number | '';
    designMarginPercent: number | '';
    rechargeRatePercent: number | '';
  };
  /** Caller-supplied ISO string (no Date.now in lib). */
  savedAt: string;
  /** EBATT-765: the loads this snapshot was computed from held a momentary row. Top level, not
   *  in `input`: the escalation schema holds `input` `.strict()` (escalation.ts:67-73). Absent on
   *  snapshots saved before EBATT-765 and on escalated ones; read as false. */
  momentaryLoadPresent?: boolean;
}

/** Props consumed by the Sprint-3 react-pdf producer + the client save path. */
export interface DcSystemReportProps {
  metadata: SharedReportMetadata;
  requirement: DcSystemDisplayOutputs;
  cheapest: DcRecommendOptionPayload | null;
  smallest: DcRecommendOptionPayload | null;
  input: DcSystemResultSnapshot['input'];
  /** EBATT-765: print MOMENTARY_LOAD_NOTE in the Sizing Requirement section. */
  momentaryLoadPresent?: boolean;
  /** When true, drops the DRAFT watermark. DCSC has no pro tier ⇒ always false. */
  pro?: boolean;
}

/**
 * Maps the live DCSC form + recommend-flow result into the persisted snapshot.
 *
 * `DcRecommendApiResult` nests the recommendations under `.recommendation`;
 * the snapshot stores `cheapest`/`smallest`/`candidateCount` flat at the top
 * level. Only the five engineering inputs are echoed — `loads`,
 * `batteryTemperatureDegreesC`, and `deliveryLocationId` are deliberately not
 * persisted here.
 */
export function buildDcSystemResult(
  form: DcConfiguratorFormState,
  result: DcRecommendApiResult,
  savedAt: string,
): DcSystemResultSnapshot {
  return {
    requirement: result.requirement,
    cheapest: result.recommendation.cheapest,
    smallest: result.recommendation.smallest,
    candidateCount: result.recommendation.candidateCount,
    input: {
      nominalBatteryVoltage: form.nominalBatteryVoltage,
      depthOfDischargePercent: form.depthOfDischargePercent,
      futureGrowthContingencyPercent: form.futureGrowthContingencyPercent,
      designMarginPercent: form.designMarginPercent,
      rechargeRatePercent: form.rechargeRatePercent,
    },
    savedAt,
    momentaryLoadPresent: hasMomentaryLoad(form.loads),
  };
}

/**
 * Builds the ProjectContext patch for a DCSC save. Advances the top-level stage
 * monotonically to ≥ 3 — it never regresses (the DB write is
 * `stage = MAX(stage, ?)`, so an always-present, never-lower value cannot move a
 * project backwards). Sends no stageStatuses (EBATT-550, D5: derived on read; a
 * DC system result is not D5 evidence).
 */
export function buildDcSystemPatch(input: {
  snapshot: DcSystemResultSnapshot;
  priorStage: number;
}): ProjectContextPatch {
  return {
    dcSystemResult: input.snapshot,
    stage: Math.max(3, input.priorStage) as WorkflowStage,
  };
}

/**
 * Maps a persisted snapshot + report metadata into the props consumed by the
 * Sprint-3 DCSC_REPORT react-pdf producer. `pro` is hard-defaulted to `false`:
 * DCSC has no paid/pro tier, so the DRAFT watermark is always retained
 * (claim↔effect parity — the report never claims a sealed/paid deliverable).
 */
export function buildDcReportProps(
  snapshot: DcSystemResultSnapshot,
  meta: {
    projectName?: string;
    engineerName?: string;
    generatedAt: string;
    reportId?: string;
  },
): DcSystemReportProps {
  return {
    metadata: {
      title: 'DC System Configuration',
      reportType: 'dc_system_configuration',
      generatedAt: meta.generatedAt,
      projectName: meta.projectName,
      engineerName: meta.engineerName,
      reportId: meta.reportId,
    },
    requirement: snapshot.requirement,
    cheapest: snapshot.cheapest,
    smallest: snapshot.smallest,
    input: snapshot.input,
    // EBATT-765: an absent flag (legacy or escalated snapshot) prints no line.
    momentaryLoadPresent: snapshot.momentaryLoadPresent === true,
    pro: false,
  };
}
