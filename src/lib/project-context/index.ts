// EBATT-200: ProjectContext Core — barrel export

export type {
  WorkflowStage,
  StageStatus,
  ApplicationCategory,
  StandardCode,
  ProjectLocation,
  LoadStep,
  LoadProfile,
  TemperatureRange,
  SelectedBattery,
  RoomDimensions,
  LayoutArtifacts,
  DrawingSetRef,
  SizingInputs,
  DirectRequirementField,
  RequirementField,
  RequirementSource,
  FieldProvenance,
  RequirementsProvenance,
  ProjectContext,
  ProjectContextPatch,
  ProjectContextSummary,
} from './types';

export {
  ProjectContextCreateSchema,
  ProjectContextPatchSchema,
  ProjectContextListSchema,
  APPLICATION_CATEGORIES,
  STANDARD_CODES,
  REDUNDANCY_OPTIONS,
  ESCALATION_STATUSES,
} from './schemas';
export type {
  ProjectContextCreateInput,
  ProjectContextPatchInput,
  ProjectContextListInput,
} from './schemas';

export {
  createProjectContext,
  getProjectContext,
  listProjectContexts,
  patchProjectContext,
  deleteProjectContext,
  archiveProjectContext,
  restoreProjectContext,
  updateStage,
  updateIeee485Result,
  updateH2VentResult,
  updateSelectedBattery,
  updateRiskAssessment,
  updateRfqStatus,
  updateRoomDimensions,
  updateLayoutResults,
} from './queries';
