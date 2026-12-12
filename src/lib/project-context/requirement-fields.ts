/**
 * EBATT-535: the requirement field set, the empty D8 sizing inputs, and the
 * provenance currency rule. Type-only imports, so hydrate.ts, schemas.ts and the
 * requirements writer all import it without a cycle.
 */
import type {
  FieldProvenance,
  ProjectContext,
  RequirementField,
  RequirementsProvenance,
  SizingInputs,
} from './types';

/** Keys of `sizing_inputs_json` (D8 + temperature-correction basis). */
export const SIZING_INPUT_FIELDS = [
  'agingFactor',
  'endOfDischargeVpc',
  'designMarginFactor',
  'designLifeYears',
  'sizingTemperatureC',
] as const satisfies readonly (keyof SizingInputs)[];

/** Every field the requirements route writes, in `saved` order. */
export const REQUIREMENT_FIELDS = [
  'application',
  'systemVoltageV',
  'backupTimeMinutes',
  'temperatureRangeC',
  'chemistryPreference',
  'loadProfile',
  'standards',
  'redundancy',
  ...SIZING_INPUT_FIELDS,
] as const satisfies readonly RequirementField[];

/** The D8 sizing inputs with every key unset. */
export const EMPTY_SIZING_INPUTS: SizingInputs = {
  agingFactor: null,
  endOfDischargeVpc: null,
  designMarginFactor: null,
  designLifeYears: null,
  sizingTemperatureC: null,
};

/** True when the field lives in `sizing_inputs_json` rather than its own column. */
export function isSizingField(field: RequirementField): field is keyof SizingInputs {
  return (SIZING_INPUT_FIELDS as readonly string[]).includes(field);
}

/** The field's value on a hydrated record, null when unset. */
export function requirementValue(project: ProjectContext, field: RequirementField): unknown {
  const value = isSizingField(field) ? project.sizingInputs?.[field] : project[field];
  return value ?? null;
}

/**
 * Currency rule (SPEC §2.2): keep an entry only while the field still holds the
 * value the entry recorded, so a later write through another path (a calculator's
 * PATCH) leaves the field with no provenance rather than a stale claim. Both write
 * paths validate with the same zod child schemas, so equal values serialise with
 * the same key order; a mismatch drops the entry (the safe direction).
 */
export function currentProvenance(
  stored: RequirementsProvenance,
  project: ProjectContext,
): RequirementsProvenance {
  const current: RequirementsProvenance = {};
  for (const field of REQUIREMENT_FIELDS) {
    const entry: FieldProvenance | undefined = stored[field];
    if (typeof entry !== 'object' || entry === null || typeof entry.source !== 'string') continue;
    if (JSON.stringify(entry.value ?? null) === JSON.stringify(requirementValue(project, field))) {
      current[field] = entry;
    }
  }
  return current;
}
