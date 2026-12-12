/**
 * Multi-document extraction merge engine (EBATT-052 Sprint 2).
 * Merges extraction results from multiple project documents with:
 *   - Field-level merge (incoming non-null overwrites existing)
 *   - Source tracking per field
 *   - Conflict detection when both documents provide different values
 *   - Gap recalculation after merge
 */
import { identifyGaps } from './extraction-schemas';
import { normaliseStandard } from './extraction-to-requirements';
import type {
  ExtractionResult,
  ProjectType,
  FieldSource,
  ExtractionConflict,
  MergedExtractionResult,
} from './types';

/** Fields to skip during merge (metadata, not user data). */
const SKIP_FIELDS = new Set(['projectType']);

/** Fields that contain arrays and should be concatenated rather than overwritten. */
const ARRAY_MERGE_FIELDS = new Set([
  'complianceStandards',
]);

/**
 * Label for a source the previous context did not record (EBATT-981). The
 * single-document tool result omits `sourceMap`, so the normal second-upload
 * path attributes the existing value to this label, never to an empty filename.
 */
export const PREVIOUS_EXTRACTION_SOURCE = 'previous extraction';
const PREVIOUS_EXTRACTION_UPLOAD_ID = 'previous';

/**
 * Check whether two values are meaningfully different (a conflict).
 * Handles primitives, arrays, and simple objects.
 */
function valuesConflict(a: unknown, b: unknown): boolean {
  if (a === b) return false;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (typeof a !== typeof b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return JSON.stringify(a) !== JSON.stringify(b);
  }
  if (typeof a === 'object' && typeof b === 'object') {
    return JSON.stringify(a) !== JSON.stringify(b);
  }
  return a !== b;
}

/**
 * Determine if a value is "empty" (null, undefined, empty array, empty string).
 */
function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

/** Merge an array field by concatenating incoming onto existing. */
function mergeArrayField(
  mergedParams: Record<string, unknown>,
  sourceMap: Record<string, FieldSource>,
  field: string,
  incomingValue: unknown[],
  source: FieldSource,
): void {
  const existing = Array.isArray(mergedParams[field]) ? (mergedParams[field] as unknown[]) : [];
  const seen = new Set<string>();
  const merged: unknown[] = [];
  for (const value of [...existing, ...incomingValue]) {
    const key = arrayItemKey(field, value);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(value);
  }
  mergedParams[field] = merged;
  sourceMap[field] = { ...source, value: merged };
}

/** Identity of an array item: a standard by its normalised code, anything else by value. */
function arrayItemKey(field: string, value: unknown): string {
  return field === 'complianceStandards' ? normaliseStandard(String(value)) : JSON.stringify(value);
}

/**
 * Whether two values are the same for conflict purposes (EBATT-981): two spellings
 * of the same standard are one standard, two strings compare trimmed, anything else
 * compares as before.
 */
function sameValue(field: string, a: unknown, b: unknown): boolean {
  if (field === 'complianceStandards' && Array.isArray(a) && Array.isArray(b)) {
    const codes = (values: unknown[]): string =>
      [...new Set(values.map((value) => normaliseStandard(String(value))))].sort().join('|');
    return codes(a) === codes(b);
  }
  if (typeof a === 'string' && typeof b === 'string') return a.trim() === b.trim();
  return !valuesConflict(a, b);
}

/** The previous context's source for a field; an absent or empty record falls back to its value. */
function previousSourceFor(
  sourceMap: Record<string, FieldSource>,
  field: string,
  existingValue: unknown,
): FieldSource {
  const known = sourceMap[field];
  if (!known) {
    return {
      value: existingValue,
      source: PREVIOUS_EXTRACTION_SOURCE,
      uploadId: PREVIOUS_EXTRACTION_UPLOAD_ID,
    };
  }
  return {
    value: isEmpty(known.value) ? existingValue : known.value,
    source: known.source?.trim() ? known.source : PREVIOUS_EXTRACTION_SOURCE,
    uploadId: known.uploadId?.trim() ? known.uploadId : PREVIOUS_EXTRACTION_UPLOAD_ID,
  };
}

/** Merge a scalar field: detect conflicts, then incoming wins. */
function mergeScalarField(
  mergedParams: Record<string, unknown>,
  sourceMap: Record<string, FieldSource>,
  conflicts: ExtractionConflict[],
  field: string,
  incomingValue: unknown,
  source: FieldSource,
): void {
  const existingValue = mergedParams[field];
  if (!isEmpty(existingValue) && !sameValue(field, existingValue, incomingValue)) {
    const incomingSource: FieldSource = { ...source, value: incomingValue };
    const existing = conflicts.find((c) => c.field === field);
    if (existing) {
      existing.sources.push(incomingSource);
    } else {
      conflicts.push({
        field,
        sources: [previousSourceFor(sourceMap, field, existingValue), incomingSource],
      });
    }
  }
  mergedParams[field] = incomingValue;
  sourceMap[field] = { ...source, value: incomingValue };
}

/**
 * Merge two extraction results into a single merged result.
 * The `incoming` extraction is applied on top of `existing`.
 *
 * @param existing - Previous merged result (or null for first document)
 * @param incoming - New extraction result from the latest document
 * @param incomingFilename - Filename of the incoming document
 * @param incomingUploadId - Upload ID of the incoming document
 * @returns MergedExtractionResult with merged params, source map, conflicts, gaps
 */
export function mergeExtractionResults(
  existing: MergedExtractionResult | null,
  incoming: ExtractionResult,
  incomingFilename: string,
  incomingUploadId: string,
): MergedExtractionResult {
  const mergedParams: Record<string, unknown> = existing
    ? { ...existing.params }
    : {};
  const sourceMap: Record<string, FieldSource> = existing
    ? { ...existing.sourceMap }
    : {};
  const conflicts: ExtractionConflict[] = existing
    ? [...existing.conflicts]
    : [];
  const projectTypes: ProjectType[] = existing
    ? [...existing.projectTypes]
    : [];

  // Track incoming project type
  if (!projectTypes.includes(incoming.projectType)) {
    projectTypes.push(incoming.projectType);
  }

  // Merge each field from incoming params
  const source: FieldSource = {
    value: null,
    source: incomingFilename,
    uploadId: incomingUploadId,
  };
  for (const [field, incomingValue] of Object.entries(incoming.params)) {
    if (SKIP_FIELDS.has(field)) continue;
    if (isEmpty(incomingValue)) continue;

    if (ARRAY_MERGE_FIELDS.has(field) && Array.isArray(incomingValue)) {
      mergeArrayField(mergedParams, sourceMap, field, incomingValue, source);
    } else {
      mergeScalarField(mergedParams, sourceMap, conflicts, field, incomingValue, source);
    }
  }

  // Recalculate gaps on the merged result
  const gaps = identifyGaps(mergedParams);

  // EBATT-981: a conflict is only real when at least two non-empty sources disagree
  // after the field's own equality rule; a carried conflict whose spellings normalise
  // to the same value, or whose only value came from the old empty source, is dropped.
  const realConflicts: ExtractionConflict[] = conflicts
    .map((conflict) => ({
      field: conflict.field,
      sources: conflict.sources.filter((source) => !isEmpty(source.value)),
    }))
    .filter((conflict) => {
      const [first] = conflict.sources;
      if (!first) return false;
      return (
        conflict.sources.length >= 2 &&
        conflict.sources.some((source) => !sameValue(conflict.field, first.value, source.value))
      );
    });

  return {
    params: mergedParams,
    sourceMap,
    conflicts: realConflicts,
    gaps,
    projectTypes,
  };
}

/**
 * Create an initial MergedExtractionResult from a single extraction.
 * Convenience wrapper for the first document in a multi-document flow.
 */
export function createInitialMergedResult(
  extraction: ExtractionResult,
  filename: string,
  uploadId: string,
): MergedExtractionResult {
  return mergeExtractionResults(null, extraction, filename, uploadId);
}

/**
 * Create a MergedExtractionResult from a template as the base context.
 * Template values populate the params and source map with 'template' attribution.
 * Use this before merging document extractions so extraction values override template defaults.
 */
export function createTemplateBaseMergedResult(
  templateDefaults: Record<string, unknown>,
  templateType: ProjectType,
  templateName: string,
): MergedExtractionResult {
  const params: Record<string, unknown> = {};
  const sourceMap: Record<string, FieldSource> = {};

  for (const [field, value] of Object.entries(templateDefaults)) {
    if (SKIP_FIELDS.has(field)) continue;
    if (isEmpty(value)) continue;
    params[field] = value;
    sourceMap[field] = { value, source: templateName, uploadId: 'template' };
  }

  const gaps = identifyGaps(params);

  return {
    params,
    sourceMap,
    conflicts: [],
    gaps,
    projectTypes: [templateType],
  };
}
