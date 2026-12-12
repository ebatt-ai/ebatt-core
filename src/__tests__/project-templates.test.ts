/**
 * Tests for project template data, registry, classification, and tool handler (EBATT-052 Sprint 3).
 */
import { describe, it, expect } from 'vitest';
import {
  getTemplateByType,
  getAllTemplates,
  getTemplateSummaries,
  classifyProjectType,
} from '@/lib/project-documents/templates';
import { projectExtractionBaseSchema } from '@/lib/project-documents/extraction-schemas';
import type { ProjectType } from '@/lib/project-documents/types';

describe('Project Template Registry', () => {
  describe('getAllTemplates', () => {
    it('should return exactly 5 templates', () => {
      const templates = getAllTemplates();
      expect(templates).toHaveLength(5);
    });

    it('should include all 5 project types', () => {
      const types = getAllTemplates().map((t) => t.templateType);
      expect(types).toContain('substation');
      expect(types).toContain('data_center');
      expect(types).toContain('telecom_ups');
      expect(types).toContain('renewable');
      expect(types).toContain('general');
    });

    it('should have non-empty metadata for all templates', () => {
      for (const template of getAllTemplates()) {
        expect(template.templateName.length).toBeGreaterThan(0);
        expect(template.description.length).toBeGreaterThan(0);
        expect(template.recommendedFor.length).toBeGreaterThan(0);
        expect(Object.keys(template.defaults).length).toBeGreaterThan(0);
        expect(template.editableFields.length).toBeGreaterThan(0);
      }
    });
  });

  describe('getTemplateByType', () => {
    const types: ProjectType[] = ['substation', 'data_center', 'telecom_ups', 'renewable', 'general'];

    for (const type of types) {
      it(`should return correct template for ${type}`, () => {
        const template = getTemplateByType(type);
        expect(template.templateType).toBe(type);
        expect(template.defaults.projectType).toBe(type);
      });
    }
  });

  describe('getTemplateSummaries', () => {
    it('should return summaries without defaults', () => {
      const summaries = getTemplateSummaries();
      expect(summaries).toHaveLength(5);
      for (const summary of summaries) {
        expect(summary).not.toHaveProperty('defaults');
        expect(summary).not.toHaveProperty('editableFields');
        expect(summary.templateType).toBeDefined();
        expect(summary.templateName).toBeDefined();
      }
    });
  });

  describe('Template Zod Schema Validation', () => {
    it('should pass base schema validation for all templates', () => {
      for (const template of getAllTemplates()) {
        const result = projectExtractionBaseSchema.safeParse(template.defaults);
        expect(result.success).toBe(true);
      }
    });

    it('substation template should have valid system voltage', () => {
      const template = getTemplateByType('substation');
      expect(template.defaults.systemVoltage).toBe(125);
    });

    it('data center template should have short backup duration', () => {
      const template = getTemplateByType('data_center');
      expect(template.defaults.backupDuration).toBe(0.25);
    });

    it('telecom template should have 8h backup', () => {
      const template = getTemplateByType('telecom_ups');
      expect(template.defaults.backupDuration).toBe(8);
    });

    it('renewable template should use LiFePO4', () => {
      const template = getTemplateByType('renewable');
      expect(template.defaults.preferredChemistry).toBe('LiFePO4');
    });

    it('general template should use conservative VRLA defaults', () => {
      const template = getTemplateByType('general');
      expect(template.defaults.preferredChemistry).toBe('VRLA');
      expect(template.defaults.agingFactor).toBe(1.25);
    });
  });

  describe('Template Load Summaries', () => {
    it('substation template should have loadSummary including breaker trip coils', () => {
      const template = getTemplateByType('substation');
      const summary = template.defaults.loadSummary as string;
      expect(typeof summary).toBe('string');
      expect(summary.length).toBeGreaterThan(0);
      expect(summary.toLowerCase()).toContain('breaker');
      expect(summary.toLowerCase()).toContain('momentary');
    });

    it('all templates should have a non-empty loadSummary string', () => {
      for (const template of getAllTemplates()) {
        const summary = template.defaults.loadSummary;
        expect(typeof summary).toBe('string');
        expect((summary as string).length).toBeGreaterThan(0);
      }
    });
  });

  describe('Template Editable Fields', () => {
    it('all templates should include core editable fields', () => {
      const coreFields = ['systemVoltage', 'backupDuration', 'preferredChemistry'];
      for (const template of getAllTemplates()) {
        for (const field of coreFields) {
          expect(template.editableFields).toContain(field);
        }
      }
    });

    it('editable fields should reference fields that exist in defaults', () => {
      for (const template of getAllTemplates()) {
        for (const field of template.editableFields) {
          expect(template.defaults).toHaveProperty(field);
        }
      }
    });
  });
});

describe('classifyProjectType', () => {
  it('should classify substation descriptions', () => {
    expect(classifyProjectType('I need a battery for a 132kV substation')).toBe('substation');
    expect(classifyProjectType('protection relay backup power')).toBe('substation');
    expect(classifyProjectType('circuit breaker tripping system')).toBe('substation');
  });

  it('should classify data center descriptions', () => {
    expect(classifyProjectType('data center UPS battery backup')).toBe('data_center');
    expect(classifyProjectType('server room Tier 3 battery')).toBe('data_center');
    expect(classifyProjectType('colocation facility battery system')).toBe('data_center');
  });

  it('should classify telecom descriptions', () => {
    expect(classifyProjectType('cell tower battery backup')).toBe('telecom_ups');
    expect(classifyProjectType('telecom base station power')).toBe('telecom_ups');
    expect(classifyProjectType('central office battery system')).toBe('telecom_ups');
  });

  it('should classify renewable descriptions', () => {
    expect(classifyProjectType('solar PV energy storage system')).toBe('renewable');
    expect(classifyProjectType('off-grid wind farm battery')).toBe('renewable');
    expect(classifyProjectType('microgrid BESS installation')).toBe('renewable');
  });

  it('should return general for ambiguous descriptions', () => {
    expect(classifyProjectType('I need a battery system')).toBe('general');
    expect(classifyProjectType('backup power for my building')).toBe('general');
  });

  it('should be case-insensitive', () => {
    expect(classifyProjectType('SUBSTATION battery')).toBe('substation');
    expect(classifyProjectType('Data Center UPS')).toBe('data_center');
  });
});
