/**
 * Tests for extraction schemas (EBATT-052 Sprint 1 deferred).
 * Validates Zod schemas for all 5 domain types and the base schema.
 */
import { describe, it, expect } from 'vitest';
import {
  projectExtractionBaseSchema,
  substationExtractionSchema,
  dataCenterExtractionSchema,
  telecomUpsExtractionSchema,
  renewableExtractionSchema,
  generalExtractionSchema,
  projectTypeClassificationSchema,
  extractionSchemasByType,
  identifyGaps,
} from '@/lib/project-documents/extraction-schemas';

describe('extraction-schemas', () => {
  describe('projectExtractionBaseSchema', () => {
    it('should accept valid base extraction', () => {
      const result = projectExtractionBaseSchema.safeParse({
        projectType: 'substation',
        systemVoltage: 125,
        backupDuration: 4,
      });
      expect(result.success).toBe(true);
    });

    it('should require projectType', () => {
      const result = projectExtractionBaseSchema.safeParse({
        systemVoltage: 125,
      });
      expect(result.success).toBe(false);
    });

    it('should reject invalid projectType', () => {
      const result = projectExtractionBaseSchema.safeParse({
        projectType: 'invalid_type',
      });
      expect(result.success).toBe(false);
    });

    it('should accept all optional fields as undefined', () => {
      const result = projectExtractionBaseSchema.safeParse({
        projectType: 'general',
      });
      expect(result.success).toBe(true);
    });

    it('should accept loadSummary as string', () => {
      const result = projectExtractionBaseSchema.safeParse({
        projectType: 'substation',
        loadSummary: 'Protection relays, continuous, 5A; CB tripping, momentary, 200A, 0.1min',
      });
      expect(result.success).toBe(true);
    });

    it('should document the optional start minute in loadSummary (EBATT-962)', () => {
      const description = projectExtractionBaseSchema.shape.loadSummary.description ?? '';
      expect(description).toContain('start minute');
      expect(description).toContain('50A, 1min, 0');
    });

    it('should accept totalLoadAmps and peakLoadAmps', () => {
      const result = projectExtractionBaseSchema.safeParse({
        projectType: 'substation',
        totalLoadAmps: 50,
        peakLoadAmps: 200,
      });
      expect(result.success).toBe(true);
    });

    it('should validate chemistry enum', () => {
      const result = projectExtractionBaseSchema.safeParse({
        projectType: 'general',
        preferredChemistry: 'VRLA',
      });
      expect(result.success).toBe(true);
    });

    it('should reject invalid chemistry', () => {
      const result = projectExtractionBaseSchema.safeParse({
        projectType: 'general',
        preferredChemistry: 'LeadAcid',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('substationExtractionSchema', () => {
    it('should accept substation-specific fields', () => {
      const result = substationExtractionSchema.safeParse({
        projectType: 'substation',
        stationType: 'transmission',
        switchgearType: 'GIS',
        protectionRelays: 12,
        loadScheduleSummary: '0-1min: 350A; 1-60min: 150A; 60-240min: 120A',
      });
      expect(result.success).toBe(true);
    });

    it('should reject wrong projectType', () => {
      const result = substationExtractionSchema.safeParse({
        projectType: 'data_center',
      });
      expect(result.success).toBe(false);
    });

    it('should state the four optional-field rules in the descriptions (EBATT-BUGFIX-3284)', () => {
      const shape = substationExtractionSchema.shape;
      expect(shape.stationType.description).toContain('A DC distribution board, panel or system is not a station type');
      expect(shape.protectionRelays.description).toContain('Never derive it from breaker, feeder or bay counts');
      expect(shape.switchgearType.description).toContain('Never use a description of a DC switch or a bus-tie');
      expect(shape.circuitBreakerTripping.description).toContain('one sentence of at most 150 characters');
      expect(shape.circuitBreakerTripping.description).toContain('Pole count, interrupting capacity, coordination and breaker ratings are not tripping requirements');
      expect(shape.circuitBreakerTripping.description).toContain('trip-coil current, voltage, count or duration');
    });

    it('should document a period start as its absolute start minute (EBATT-962)', () => {
      expect(substationExtractionSchema.shape.loadScheduleSummary.description).toContain(
        'absolute start minute',
      );
    });
  });

  describe('dataCenterExtractionSchema', () => {
    it('should accept data center fields', () => {
      const result = dataCenterExtractionSchema.safeParse({
        projectType: 'data_center',
        tierLevel: 3,
        rackCount: 100,
        redundancy: '2N',
      });
      expect(result.success).toBe(true);
    });

    it('should accept redundancy enum values', () => {
      for (const r of ['N', 'N+1', '2N']) {
        const result = dataCenterExtractionSchema.safeParse({
          projectType: 'data_center',
          redundancy: r,
        });
        expect(result.success).toBe(true);
      }
    });
  });

  describe('telecomUpsExtractionSchema', () => {
    it('should accept telecom fields', () => {
      const result = telecomUpsExtractionSchema.safeParse({
        projectType: 'telecom_ups',
        siteType: 'cell_tower',
        equipmentLoad: 2000,
        outdoorEnclosure: true,
      });
      expect(result.success).toBe(true);
    });
  });

  describe('renewableExtractionSchema', () => {
    it('should accept renewable fields', () => {
      const result = renewableExtractionSchema.safeParse({
        projectType: 'renewable',
        solarCapacity: 500,
        gridConnected: false,
        cyclesPerDay: 2,
        depthOfDischarge: 0.8,
      });
      expect(result.success).toBe(true);
    });
  });

  describe('generalExtractionSchema', () => {
    it('should accept general with only base fields', () => {
      const result = generalExtractionSchema.safeParse({
        projectType: 'general',
        systemVoltage: 48,
      });
      expect(result.success).toBe(true);
    });
  });

  describe('projectTypeClassificationSchema', () => {
    it('should accept valid classification', () => {
      const result = projectTypeClassificationSchema.safeParse({
        projectType: 'substation',
        confidence: 0.95,
        reasoning: 'Document mentions switchgear and protection relays',
      });
      expect(result.success).toBe(true);
    });

    it('should reject confidence out of range', () => {
      const result = projectTypeClassificationSchema.safeParse({
        projectType: 'substation',
        confidence: 1.5,
        reasoning: 'Test',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('extractionSchemasByType', () => {
    it('should have entries for all 5 project types', () => {
      const types = ['substation', 'data_center', 'telecom_ups', 'renewable', 'general'] as const;
      for (const t of types) {
        expect(extractionSchemasByType[t]).toBeDefined();
      }
    });
  });

  describe('identifyGaps', () => {
    it('should return all critical fields for empty params', () => {
      const gaps = identifyGaps({});
      expect(gaps).toContain('systemVoltage');
      expect(gaps).toContain('backupDuration');
      expect(gaps).toContain('totalContinuousLoad');
      expect(gaps).toContain('roomLength');
      expect(gaps).toContain('preferredChemistry');
      expect(gaps).toHaveLength(8);
    });

    it('should return fewer gaps when fields present', () => {
      const gaps = identifyGaps({
        systemVoltage: 125,
        backupDuration: 4,
        totalContinuousLoad: 50,
      });
      expect(gaps).not.toContain('systemVoltage');
      expect(gaps).not.toContain('backupDuration');
      expect(gaps).toHaveLength(5);
    });

    it('should return zero gaps when all critical fields present', () => {
      const gaps = identifyGaps({
        systemVoltage: 125,
        backupDuration: 4,
        totalContinuousLoad: 50,
        roomLength: 6,
        roomWidth: 4,
        roomHeight: 3,
        ambientTemperature: 25,
        preferredChemistry: 'VRLA',
      });
      expect(gaps).toHaveLength(0);
    });

    it('should treat null as missing', () => {
      const gaps = identifyGaps({ systemVoltage: null });
      expect(gaps).toContain('systemVoltage');
    });

    // EBATT-778: a list of permitted chemistries states the chemistry requirement; an empty one does not.
    it('should not mark preferredChemistry missing when several chemistries are acceptable', () => {
      expect(identifyGaps({ acceptableChemistries: ['VRLA', 'VLA', 'NiCd'] })).not.toContain('preferredChemistry');
    });

    it('should mark preferredChemistry missing when the acceptable list is empty', () => {
      expect(identifyGaps({ acceptableChemistries: [] })).toContain('preferredChemistry');
    });
  });

  describe('acceptableChemistries (EBATT-778)', () => {
    it('should parse a chemistry list and reject an unknown chemistry in every extraction schema', () => {
      const table = [[projectExtractionBaseSchema, 'substation'], [substationExtractionSchema, 'substation'],
        [dataCenterExtractionSchema, 'data_center'], [telecomUpsExtractionSchema, 'telecom_ups'],
        [renewableExtractionSchema, 'renewable'], [generalExtractionSchema, 'general']] as const;
      for (const [schema, projectType] of table) {
        const ok = schema.safeParse({ projectType, acceptableChemistries: ['VRLA', 'VLA', 'NiCd'] });
        expect(ok.success).toBe(true);
        expect(schema.safeParse({ projectType, acceptableChemistries: ['LeadAcid'] }).success).toBe(false);
      }
    });

    it('should tell the model preferredChemistry is undefined when several are permitted', () => {
      expect(projectExtractionBaseSchema.shape.preferredChemistry.description).toContain('prefers none');
    });
  });

  describe('schema complexity regression guard', () => {
    it('should not contain nested z.array(z.object()) in any extraction schema', () => {
      // Convert each schema to JSON Schema and check for nested array-of-object patterns.
      // This guards against reintroducing the "Schema is too complex" Anthropic API error.
      const schemas = [
        { name: 'base', schema: projectExtractionBaseSchema },
        { name: 'substation', schema: substationExtractionSchema },
        { name: 'data_center', schema: dataCenterExtractionSchema },
        { name: 'telecom_ups', schema: telecomUpsExtractionSchema },
        { name: 'renewable', schema: renewableExtractionSchema },
        { name: 'general', schema: generalExtractionSchema },
      ];

      for (const { name, schema } of schemas) {
        const shape = schema.shape;
        for (const [fieldName, fieldSchema] of Object.entries(shape)) {
          const inner = (fieldSchema as any)._def;
          // Check: if it's an optional wrapping an array, unwrap
          const typeName = inner?.typeName;
          let arrayDef = null;
          if (typeName === 'ZodArray') {
            arrayDef = inner;
          } else if (typeName === 'ZodOptional' && inner?.innerType?._def?.typeName === 'ZodArray') {
            arrayDef = inner.innerType._def;
          }
          if (arrayDef) {
            const elementTypeName = arrayDef.type?._def?.typeName;
            expect(elementTypeName).not.toBe('ZodObject');
            if (elementTypeName === 'ZodObject') {
              throw new Error(
                `Schema "${name}" field "${fieldName}" has nested z.array(z.object()) — ` +
                'this will trigger "Schema is too complex" errors with the Anthropic API',
              );
            }
          }
        }
      }
    });
  });
});
