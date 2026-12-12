/**
 * Tests for the native-output answer shape used by project-document extraction
 * (EBATT-BUGFIX-3359).
 */
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  buildAnswerSchema,
  decodeAnswer,
} from '@/lib/project-documents/extraction-answer';
import { extractionSchemasByType } from '@/lib/project-documents/extraction-schemas';
import type { ProjectType } from '@/lib/project-documents/types';

const PROJECT_TYPES: ProjectType[] = [
  'substation',
  'data_center',
  'telecom_ups',
  'renewable',
  'general',
];
const SCALAR_GROUPS = ['numbers', 'texts', 'flags'] as const;

type JSONNode = Record<string, unknown>;

/** Every object node in the JSON Schema, at every depth. */
function walkObjects(node: unknown, visit: (node: JSONNode) => void): void {
  if (Array.isArray(node)) {
    for (const child of node) walkObjects(child, visit);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  const object = node as JSONNode;
  visit(object);
  for (const value of Object.values(object)) walkObjects(value, visit);
}

/** The field names reachable through the answer schema, excluding the scalar-group keys. */
function reachableFields(type: ProjectType): string[] {
  const json = z.toJSONSchema(buildAnswerSchema(type)) as JSONNode;
  const properties = json.properties as Record<string, JSONNode>;
  const fields = new Set<string>();
  for (const [name, node] of Object.entries(properties)) {
    if ((SCALAR_GROUPS as readonly string[]).includes(name)) {
      const items = node.items as JSONNode;
      const itemProperties = items.properties as Record<string, JSONNode>;
      const fieldEnum = itemProperties.field.enum as string[];
      for (const field of fieldEnum) fields.add(field);
    } else {
      fields.add(name);
    }
  }
  return [...fields].sort();
}

function domainFields(type: ProjectType): string[] {
  return Object.keys(extractionSchemasByType[type].shape)
    .filter((name) => name !== 'projectType')
    .sort();
}

describe('buildAnswerSchema', () => {
  it.each(PROJECT_TYPES)(
    'should make every property required and contain no union or null at any object level (%s)',
    (type) => {
      const json = z.toJSONSchema(buildAnswerSchema(type));
      const unionKeys: unknown[] = [];
      walkObjects(json, (node) => {
        const properties = node.properties as Record<string, unknown> | undefined;
        if (properties) {
          expect(node.required).toEqual(Object.keys(properties));
        }
        for (const key of ['anyOf', 'oneOf']) {
          if (key in node) unionKeys.push(key);
        }
        if (node.type === 'null') unionKeys.push('null');
        if (node.nullable === true) unionKeys.push('nullable');
      });
      expect(unionKeys).toEqual([]);
    },
  );

  it.each(PROJECT_TYPES)(
    'should expose exactly the domain fields minus projectType (%s)',
    (type) => {
      expect(reachableFields(type)).toEqual(domainFields(type));
    },
  );

  it.each(PROJECT_TYPES)(
    'should carry every domain field description (%s)',
    (type) => {
      const json = z.toJSONSchema(buildAnswerSchema(type));
      for (const [name, field] of Object.entries(extractionSchemasByType[type].shape)) {
        if (name === 'projectType') continue;
        const typedField = field as z.ZodTypeAny;
        const inner = (typedField instanceof z.ZodOptional ? typedField.unwrap() : typedField) as z.ZodTypeAny;
        const description = typedField.description ?? inner.description ?? '';
        expect(description).not.toBe('');
        // Groups describe their members as `- name: description` lines; list
        // fields carry the description on the property itself.
        expect(JSON.stringify(json)).toContain(JSON.stringify(description).slice(1, -1));
      }
    },
  );
});

describe('decodeAnswer', () => {
  it('should round-trip a number, a text, a false flag, an enum, a string list and an enum list', () => {
    const { params, conflictingFields } = decodeAnswer(
      {
        numbers: [{ field: 'systemVoltage', value: 108 }],
        texts: [{ field: 'projectName', value: 'T1 Substation' }],
        flags: [{ field: 'temperatureCompensation', value: false }],
        stationType: ['distribution'],
        complianceStandards: ['IEEE 485'],
        preferredChemistry: ['VRLA'],
        acceptableChemistries: [],
      },
      'substation',
    );

    expect(conflictingFields).toEqual([]);
    expect(params.projectType).toBe('substation');
    expect(params.systemVoltage).toBe(108);
    expect(params.projectName).toBe('T1 Substation');
    expect(params.temperatureCompensation).toBe(false);
    expect(params.stationType).toBe('distribution');
    expect(params.complianceStandards).toEqual(['IEEE 485']);
    expect(params.preferredChemistry).toBe('VRLA');
    // Omitted fields are absent, not defaulted.
    expect(params).not.toHaveProperty('clientName');
    expect(params).not.toHaveProperty('backupDuration');
    expect(params).not.toHaveProperty('acceptableChemistries');
  });

  it('should keep the first value and report a field answered twice with different values', () => {
    const { params, conflictingFields } = decodeAnswer(
      {
        numbers: [
          { field: 'systemVoltage', value: 108 },
          { field: 'systemVoltage', value: 110 },
        ],
        texts: [],
        flags: [],
        stationType: [],
        preferredChemistry: [],
        acceptableChemistries: [],
        complianceStandards: [],
      },
      'substation',
    );

    expect(params.systemVoltage).toBe(108);
    expect(conflictingFields).toEqual(['systemVoltage']);
  });

  it('should not report a field answered twice with the same value', () => {
    const { params, conflictingFields } = decodeAnswer(
      {
        numbers: [
          { field: 'systemVoltage', value: 108 },
          { field: 'systemVoltage', value: 108 },
        ],
        texts: [],
        flags: [],
        stationType: [],
        preferredChemistry: [],
        acceptableChemistries: [],
        complianceStandards: [],
      },
      'substation',
    );

    expect(params.systemVoltage).toBe(108);
    expect(conflictingFields).toEqual([]);
  });

  it('should throw a ZodError when an enum value is outside the domain schema', () => {
    expect(() =>
      decodeAnswer(
        {
          numbers: [],
          texts: [],
          flags: [],
          stationType: ['transformer'],
          preferredChemistry: [],
          acceptableChemistries: [],
          complianceStandards: [],
        },
        'substation',
      ),
    ).toThrow(z.ZodError);
  });
});
