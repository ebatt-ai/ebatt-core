/**
 * EBATT-545 (PRD D5, #1136): stage statuses derived on read from evidence, never persisted.
 * E1 = requirements record + spec document; E2 = IEEE 485 + H2 results; E3 = selected battery;
 * E4 = saved layout AND drawings; E5 = RFQ sent; E6 = package assembled. getProjectContext
 * calls deriveStageStatuses on every read and never consults the stored map. The file keeps
 * its EBATT-327 name; it no longer back-fills under stored statuses.
 */
import type { ProjectContext, StageStatus, WorkflowStage } from './types';
import { PHASE_META, PHASE_ORDER, type EngineerPhase } from '@/lib/project-workspace/phase-model';

/** Evidence held outside project_contexts, read by getProjectContext in the same statement. */
export interface EvidenceFacts {
  /** Distinct doc types filed to the project; archived (S5) documents excluded. */
  filedDocTypes: readonly string[];
  /** A quote request for the project was sent (sent_at set) and not cancelled. */
  rfqSent: boolean;
  /** A design package for the project reached COMPLETE. */
  packageComplete: boolean;
  /** The saved layout was generated against a different IEEE 485 result or battery selection. */
  layoutStale: boolean;
}

export type EvidenceKey =
  | 'requirementsRecord'
  | 'specDocument'
  | 'ieee485Result'
  | 'h2Result'
  | 'selectedBattery'
  | 'savedLayout'
  | 'drawings'
  | 'rfqSent'
  | 'packageAssembled';

/** D5, phase by phase. A phase is complete only when every item is held. */
export const PHASE_EVIDENCE: Readonly<Record<EngineerPhase, readonly EvidenceKey[]>> = {
  E1: ['requirementsRecord', 'specDocument'],
  E2: ['ieee485Result', 'h2Result'],
  E3: ['selectedBattery'],
  E4: ['savedLayout', 'drawings'],
  E5: ['rfqSent'],
  E6: ['packageAssembled'],
};

/** Which D5 evidence the project holds. Pure. */
export function deriveEvidence(
  p: ProjectContext,
  facts: EvidenceFacts,
): Record<EvidenceKey, boolean> {
  const filed = new Set(facts.filedDocTypes);
  return {
    // Confirmed by the user or supplied by a spec; calculator write-backs are not a record.
    requirementsRecord: Object.values(p.requirementsProvenance ?? {}).some(
      (entry) =>
        entry !== undefined && (entry.source === 'user' || entry.source.startsWith('spec:')),
    ),
    specDocument: PHASE_META.E1.docTypes.some((docType) => filed.has(docType)),
    ieee485Result: p.ieee485Result != null,
    // The H2 calculator's result or the EN 50272-2 ventilation design.
    h2Result: p.h2VentResult != null || p.ventilationResult != null,
    selectedBattery:
      p.selectedBattery.batteryId != null || p.selectedBattery.userBatteryId != null,
    savedLayout: p.cabinetPlacements.length > 0,
    drawings: p.drawingSet != null,
    rfqSent: facts.rfqSent,
    // EBATT-547 (D5 E6): an assembled project package that is filed and not withdrawn
    // (S5 rows never reach filedDocTypes), or a design package that reached COMPLETE.
    packageAssembled: facts.packageComplete || filed.has('PROJECT_PACKAGE'),
  };
}

/**
 * ProjectContext.stageStatuses. With k of a phase's n evidence items held, and m member
 * stages: k = n → every stage 'complete'; k = 0 → absent; otherwise the LAST floor(k·m/n)
 * stages 'complete' and the rest 'touched', so the rail's rollup (aggregate.ts) reads
 * in-progress with the evidence count (E1, E2: 1/2). A stale saved layout marks E4 'stale'.
 */
export function deriveStageStatuses(
  p: ProjectContext,
  facts: EvidenceFacts,
): Partial<Record<WorkflowStage, StageStatus>> {
  const evidence = deriveEvidence(p, facts);
  const result: Record<string, StageStatus> = {};
  for (const phase of PHASE_ORDER) {
    const keys = PHASE_EVIDENCE[phase];
    const stages = PHASE_META[phase].stages;
    const held = keys.filter((key) => evidence[key]).length;
    if (held === 0) continue;
    const completeStages =
      held === keys.length ? stages.length : Math.floor((held * stages.length) / keys.length);
    stages.forEach((stage, index) => {
      result[String(stage)] = index >= stages.length - completeStages ? 'complete' : 'touched';
    });
  }
  if (evidence.savedLayout && facts.layoutStale) {
    for (const stage of PHASE_META.E4.stages) result[String(stage)] = 'stale';
  }
  return result as Partial<Record<WorkflowStage, StageStatus>>;
}
