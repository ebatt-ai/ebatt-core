/**
 * The answer shape the project-document extraction asks the model for (EBATT-BUGFIX-3359).
 *
 * Native structured output compiles the schema to a grammar, so the model cannot
 * return a malformed answer. The domain schemas do not compile as written: the
 * API allows 24 optional parameters and they have 26 to 32. This module derives
 * an equivalent shape with none: one list of { field, value } pairs per scalar
 * type, plus one list per enum or list field. A field the document does not
 * state is left out of its list. `decodeAnswer` turns the answer back into the
 * flat parameters and validates them against the domain schema.
 */
import { z } from 'zod';
import { extractionSchemasByType } from './extraction-schemas';
import type { ProjectType } from './types';

const SCALAR_GROUPS = {
  numbers: z.number(),
  texts: z.string(),
  flags: z.boolean(),
} as const;
type ScalarGroup = keyof typeof SCALAR_GROUPS;

const PAIRS_RULE =
  'One entry per field the document states; omit every field that is to be left undefined. Fields:';
const SINGLE_RULE = 'A list holding that one value; empty list when it is to be left undefined';
const LIST_RULE = 'Empty list when not stated';

interface FieldSpec {
  readonly name: string;
  readonly inner: z.ZodTypeAny;
  readonly description: string;
}

/** Every field of the domain schema except `projectType`, which the engine already knows. */
function fieldSpecs(projectType: ProjectType): FieldSpec[] {
  return Object.entries(extractionSchemasByType[projectType].shape)
    .filter(([name]) => name !== 'projectType')
    .map(([name, field]) => {
      const inner = field instanceof z.ZodOptional ? (field.unwrap() as z.ZodTypeAny) : (field as z.ZodTypeAny);
      const description = (field as z.ZodTypeAny).description ?? inner.description ?? '';
      return { name, inner, description };
    });
}

/** The scalar group a field belongs to, or null when it keeps a list of its own. */
function scalarGroup(inner: z.ZodTypeAny): ScalarGroup | null {
  if (inner instanceof z.ZodNumber) return 'numbers';
  if (inner instanceof z.ZodString) return 'texts';
  if (inner instanceof z.ZodBoolean) return 'flags';
  return null;
}

/** Build the native-output schema for one project type. It has no optional property. */
export function buildAnswerSchema(projectType: ProjectType): z.ZodObject<z.ZodRawShape> {
  const specs = fieldSpecs(projectType);
  const shape: Record<string, z.ZodTypeAny> = {};

  for (const { name, inner, description } of specs) {
    if (scalarGroup(inner) !== null) continue;
    shape[name] =
      inner instanceof z.ZodArray
        ? inner.describe(`${description} ${LIST_RULE}`)
        : z.array(inner).describe(`${description} ${SINGLE_RULE}`);
  }

  for (const group of Object.keys(SCALAR_GROUPS) as ScalarGroup[]) {
    const members = specs.filter((spec) => scalarGroup(spec.inner) === group);
    if (members.length === 0) continue;
    const names = members.map((spec) => spec.name) as [string, ...string[]];
    const lines = members.map((spec) => `- ${spec.name}: ${spec.description}`);
    shape[group] = z
      .array(z.object({ field: z.enum(names), value: SCALAR_GROUPS[group] }))
      .describe([PAIRS_RULE, ...lines].join('\n'));
  }

  return z.object(shape);
}

/** The flat parameters, plus the fields the model answered more than once with different values. */
export interface DecodedAnswer {
  readonly params: Record<string, unknown>;
  readonly conflictingFields: string[];
}

/**
 * Turn a grouped answer back into flat parameters.
 *
 * The first value wins when a field is answered twice, and the field is reported
 * so the caller can warn. Throws a ZodError when the result does not satisfy the
 * domain schema.
 */
export function decodeAnswer(answer: Record<string, unknown>, projectType: ProjectType): DecodedAnswer {
  const params: Record<string, unknown> = { projectType };
  const conflicting = new Set<string>();
  const assign = (name: string, value: unknown): void => {
    if (!(name in params)) params[name] = value;
    else if (params[name] !== value) conflicting.add(name);
  };

  for (const group of Object.keys(SCALAR_GROUPS) as ScalarGroup[]) {
    const pairs = (answer[group] ?? []) as Array<{ field: string; value: unknown }>;
    for (const { field, value } of pairs) assign(field, value);
  }
  for (const { name, inner } of fieldSpecs(projectType)) {
    if (scalarGroup(inner) !== null) continue;
    const values = (answer[name] ?? []) as unknown[];
    if (values.length === 0) continue;
    if (inner instanceof z.ZodArray) assign(name, values);
    else for (const value of values) assign(name, value);
  }

  return {
    params: extractionSchemasByType[projectType].parse(params) as Record<string, unknown>,
    conflictingFields: [...conflicting],
  };
}
