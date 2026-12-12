// EBATT-251 Sprint 4: ProjectContext patch for the Safety/Ventilation panel.
//
// Mirrors buildVentPortsPatch / buildH2ZonePatch: stage advances to max(9, priorStage) and
// never regresses. EBATT-550 (D5): no stageStatuses — derived on read (EBATT-545).
//
// Critical invariant (program no-grid-persistence NFR, spec §7): the full
// H2VisualizationResult carries up to ~2,500 grid cells (~200 KB). It is NEVER
// persisted — summariseH2ZoneResult reduces it to the <2 KB H2ZoneSummary
// before write. ventilationResult is stored verbatim in ventilation_result_json.
import type { ProjectContextPatch, WorkflowStage } from './types';
import type { H2VisualizationResult } from '../h2-visualization/types';
import { summariseH2ZoneResult } from './h2-zone-summary';

interface BuildSafetyVentilationPatchInput {
  /** Full result; reduced to summary via summariseH2ZoneResult before write. */
  h2ZoneResult?: H2VisualizationResult | null;
  /** EN 50272-2 design result; stored verbatim in ventilation_result_json. */
  ventilationResult?: unknown | null;
  inputsHash?: string;
  priorStage: number;
}

export function buildSafetyVentilationPatch(
  input: BuildSafetyVentilationPatchInput,
): ProjectContextPatch {
  const patch: ProjectContextPatch = {
    stage: Math.max(9, input.priorStage) as WorkflowStage,
  };

  if (input.h2ZoneResult) {
    patch.h2ZoneResult = summariseH2ZoneResult(input.h2ZoneResult, input.inputsHash);
  }
  if (input.ventilationResult !== undefined) {
    patch.ventilationResult = input.ventilationResult;
  }

  return patch;
}
