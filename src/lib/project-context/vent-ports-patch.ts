// EBATT-247 Sprint 5: ProjectContext patch for vent-port edits.
import type { ProjectContextPatch, WorkflowStage } from './types';
import type { VentilationPort } from '../h2-visualization/types';

interface BuildVentPortsPatchInput {
  ventPorts: VentilationPort[];
  priorStage: number;
}

/**
 * Builds a ProjectContextPatch after a vent-port edit. Mirrors buildH2ZonePatch
 * (calculator-hydrate.ts): stage advances to max(9, priorStage) and never
 * regresses. No stageStatuses (EBATT-550, D5: derived on read).
 */
export function buildVentPortsPatch(input: BuildVentPortsPatchInput): ProjectContextPatch {
  return {
    ventPorts: input.ventPorts,
    stage: Math.max(9, input.priorStage) as WorkflowStage,
  };
}
