/**
 * EBATT-535 (PRD D2, D8): the single write path for confirmed project
 * requirements. POST /api/v1/projects/{id}/requirements is its HTTP face;
 * server-side callers (P11's chat tools) call writeProjectRequirements directly.
 * Owner-scoped. Writes values plus per-field provenance. Never writes `stage`
 * or `stageStatuses` (D5).
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  ProjectContext,
  ProjectContextPatch,
  RequirementField,
  RequirementsProvenance,
  SizingInputs,
} from './types';
import type { RequirementsWriteInput } from './schemas';
import { hydrate, type ProjectContextRow } from './hydrate';
import { EMPTY_SIZING_INPUTS, REQUIREMENT_FIELDS, isSizingField } from './requirement-fields';
import { patchProjectContext } from './queries';

export interface RequirementsWriteResult {
  project: ProjectContext;
  /** Fields written by this call, in REQUIREMENT_FIELDS order. */
  saved: RequirementField[];
}

/** Pure: the patch for one write, merged onto the current (hydrated) record. */
export function buildRequirementsPatch(
  current: ProjectContext,
  input: RequirementsWriteInput,
  now: string,
): { patch: ProjectContextPatch; saved: RequirementField[] } {
  const values = input.values as Partial<Record<RequirementField, unknown>>;
  const saved = REQUIREMENT_FIELDS.filter((f) => Object.prototype.hasOwnProperty.call(values, f));
  const direct: Record<string, unknown> = {};
  const sizing: SizingInputs = { ...EMPTY_SIZING_INPUTS, ...current.sizingInputs };
  const provenance: RequirementsProvenance = { ...current.requirementsProvenance };
  for (const field of saved) {
    const value = values[field] ?? null;
    if (isSizingField(field)) sizing[field] = value as number | null;
    else direct[field] = value;
    provenance[field] = { source: input.fieldSources?.[field] ?? input.source, at: now, value };
  }
  const patch = { ...direct, requirementsProvenance: provenance } as ProjectContextPatch;
  if (saved.some(isSizingField)) patch.sizingInputs = sizing;
  return { patch, saved };
}

/** Returns null when the project does not exist or is not the caller's. */
export async function writeProjectRequirements(
  db: D1Database,
  projectId: string,
  userId: string,
  input: RequirementsWriteInput,
  now: string,
): Promise<RequirementsWriteResult | null> {
  const row = await db
    .prepare('SELECT * FROM project_contexts WHERE id = ? AND user_id = ?')
    .bind(projectId, userId)
    .first<ProjectContextRow>();
  if (!row) return null;
  const { patch, saved } = buildRequirementsPatch(hydrate(row), input, now);
  const project = await patchProjectContext(db, projectId, userId, patch);
  return project ? { project, saved } : null;
}
