/**
 * Tests for template + extraction merge (EBATT-052 Sprint 3).
 */
import { describe, it, expect } from 'vitest';
import {
  mergeExtractionResults,
  createTemplateBaseMergedResult,
} from '@/lib/project-documents/merge-engine';
import { getTemplateByType } from '@/lib/project-documents/templates';
import type { ExtractionResult, ProjectType } from '@/lib/project-documents/types';

describe('createTemplateBaseMergedResult', () => {
  it('should create a merged result from substation template', () => {
    const template = getTemplateByType('substation');
    const result = createTemplateBaseMergedResult(
      template.defaults,
      'substation',
      'Substation Battery System',
    );

    expect(result.projectTypes).toEqual(['substation']);
    expect(result.conflicts).toEqual([]);
    expect(result.params.systemVoltage).toBe(125);
    expect(result.params.backupDuration).toBe(4);
    expect(result.params.preferredChemistry).toBe('VRLA');
  });

  it('should attribute all fields to the template name', () => {
    const template = getTemplateByType('data_center');
    const result = createTemplateBaseMergedResult(
      template.defaults,
      'data_center',
      'Data Center UPS Battery',
    );

    expect(result.sourceMap.systemVoltage.source).toBe('Data Center UPS Battery');
    expect(result.sourceMap.systemVoltage.uploadId).toBe('template');
    expect(result.sourceMap.backupDuration.source).toBe('Data Center UPS Battery');
  });

  it('should skip projectType in params (metadata field)', () => {
    const template = getTemplateByType('general');
    const result = createTemplateBaseMergedResult(
      template.defaults,
      'general',
      'General Battery System',
    );

    expect(result.params).not.toHaveProperty('projectType');
  });

  it('should calculate gaps based on template defaults', () => {
    const template = getTemplateByType('substation');
    const result = createTemplateBaseMergedResult(
      template.defaults,
      'substation',
      'Substation Battery System',
    );

    // Substation template fills all critical base fields
    expect(result.gaps).not.toContain('systemVoltage');
    expect(result.gaps).not.toContain('backupDuration');
    expect(result.gaps).not.toContain('totalContinuousLoad');
  });

  it('should work for all 5 template types', () => {
    const types: ProjectType[] = ['substation', 'data_center', 'telecom_ups', 'renewable', 'general'];
    for (const type of types) {
      const template = getTemplateByType(type);
      const result = createTemplateBaseMergedResult(
        template.defaults,
        type,
        template.templateName,
      );
      expect(result.projectTypes).toEqual([type]);
      expect(result.conflicts).toEqual([]);
      expect(Object.keys(result.params).length).toBeGreaterThan(0);
    }
  });
});

describe('Template + Extraction Merge', () => {
  it('should override template defaults with extraction values', () => {
    const template = getTemplateByType('substation');
    const templateBase = createTemplateBaseMergedResult(
      template.defaults,
      'substation',
      'Substation Battery System',
    );

    const extraction: ExtractionResult = {
      projectType: 'substation',
      confidence: 0.85,
      params: {
        systemVoltage: 250,
        backupDuration: 8,
        clientName: 'ACME Power Corp',
      },
      gaps: [],
      warnings: [],
    };

    const merged = mergeExtractionResults(
      templateBase,
      extraction,
      'project-spec.pdf',
      'upload-001',
    );

    // Extraction values override template
    expect(merged.params.systemVoltage).toBe(250);
    expect(merged.params.backupDuration).toBe(8);
    expect(merged.params.clientName).toBe('ACME Power Corp');
    // Template values preserved where no extraction override
    expect(merged.params.preferredChemistry).toBe('VRLA');
    expect(merged.params.designLifeYears).toBe(20);
  });

  it('should detect conflicts when extraction differs from template', () => {
    const template = getTemplateByType('substation');
    const templateBase = createTemplateBaseMergedResult(
      template.defaults,
      'substation',
      'Substation Battery System',
    );

    const extraction: ExtractionResult = {
      projectType: 'substation',
      confidence: 0.9,
      params: { systemVoltage: 250 },
      gaps: [],
      warnings: [],
    };

    const merged = mergeExtractionResults(
      templateBase,
      extraction,
      'spec.pdf',
      'upload-002',
    );

    // systemVoltage differs: template=125, extraction=250
    const voltageConflict = merged.conflicts.find((c) => c.field === 'systemVoltage');
    expect(voltageConflict).toBeDefined();
    expect(voltageConflict!.sources).toHaveLength(2);
  });

  it('should attribute overridden fields to extraction source', () => {
    const template = getTemplateByType('general');
    const templateBase = createTemplateBaseMergedResult(
      template.defaults,
      'general',
      'General Battery System',
    );

    const extraction: ExtractionResult = {
      projectType: 'general',
      confidence: 0.7,
      params: { ambientTemperature: 35 },
      gaps: [],
      warnings: [],
    };

    const merged = mergeExtractionResults(
      templateBase,
      extraction,
      'site-report.pdf',
      'upload-003',
    );

    expect(merged.sourceMap.ambientTemperature.source).toBe('site-report.pdf');
    expect(merged.sourceMap.ambientTemperature.uploadId).toBe('upload-003');
    // Non-overridden field still attributed to template
    expect(merged.sourceMap.systemVoltage.source).toBe('General Battery System');
  });

  it('should not create conflicts for null extraction values', () => {
    const template = getTemplateByType('renewable');
    const templateBase = createTemplateBaseMergedResult(
      template.defaults,
      'renewable',
      'Renewable Energy Storage',
    );

    const extraction: ExtractionResult = {
      projectType: 'renewable',
      confidence: 0.6,
      params: { systemVoltage: null as unknown as number },
      gaps: [],
      warnings: [],
    };

    const merged = mergeExtractionResults(
      templateBase,
      extraction,
      'incomplete.pdf',
      'upload-004',
    );

    // No conflict — null incoming is ignored
    expect(merged.conflicts).toHaveLength(0);
    // Template value preserved
    expect(merged.params.systemVoltage).toBe(48);
  });

  it('should merge array fields by concatenation (complianceStandards)', () => {
    const template = getTemplateByType('substation');
    const templateBase = createTemplateBaseMergedResult(
      template.defaults,
      'substation',
      'Substation Battery System',
    );

    const extraction: ExtractionResult = {
      projectType: 'substation',
      confidence: 0.8,
      params: {
        complianceStandards: ['EN 50272-2'],
      },
      gaps: [],
      warnings: [],
    };

    const merged = mergeExtractionResults(
      templateBase,
      extraction,
      'load-schedule.pdf',
      'upload-005',
    );

    const standards = merged.params.complianceStandards as string[];
    // Template had 3 standards (IEEE 485, IEEE 484, IEEE 1188), extraction adds 1
    expect(standards.length).toBe(4);
    expect(standards).toContain('EN 50272-2');
  });

  it('should recalculate gaps after template+extraction merge', () => {
    // Create a template base, then merge an extraction that fills remaining gaps
    const template = getTemplateByType('general');
    const templateBase = createTemplateBaseMergedResult(
      template.defaults,
      'general',
      'General Battery System',
    );

    // Template should already fill most gaps
    expect(templateBase.gaps).not.toContain('systemVoltage');

    const extraction: ExtractionResult = {
      projectType: 'general',
      confidence: 0.9,
      params: {
        altitude: 500,
        seismicZone: 'Zone 2',
      },
      gaps: [],
      warnings: [],
    };

    const merged = mergeExtractionResults(
      templateBase,
      extraction,
      'site.pdf',
      'upload-006',
    );

    // Gaps should not include altitude or seismicZone anymore
    expect(merged.gaps).not.toContain('altitude');
  });
});
