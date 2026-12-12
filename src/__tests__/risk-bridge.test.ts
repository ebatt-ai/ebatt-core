/**
 * Tests for risk-bridge.ts — pure mapping functions for risk assessment.
 * EBATT-051 Sprint 5.
 */
import { describe, it, expect } from 'vitest';
import {
  mapWorkflowToRiskInput,
  formatRiskResultSummary,
} from '../lib/project-workflow/risk-bridge';
import type { ProjectWorkflow } from '../lib/project-workflow/schemas';

/** Helper to create a minimal ProjectWorkflow for testing. */
function makeWorkflow(overrides: Partial<ProjectWorkflow> = {}): ProjectWorkflow {
  return {
    id: 'wf-1',
    userId: 'u-1',
    projectType: null,
    requirements: null,
    selectedBatteryId: null,
    selectedBatterySource: null,
    workflowState: 'executing',
    steps: [],
    sizingResult: null,
    spatialResult: null,
    quoteRequestId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('mapWorkflowToRiskInput', () => {
  it('returns null when no requirements and no sizing result', () => {
    const wf = makeWorkflow();
    expect(mapWorkflowToRiskInput(wf)).toBeNull();
  });

  it('returns null when requirements have no usable fields', () => {
    const wf = makeWorkflow({ requirements: { notes: 'some text' } });
    expect(mapWorkflowToRiskInput(wf)).toBeNull();
  });

  it('extracts chemistry from requirements', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'VRLA' } });
    const result = mapWorkflowToRiskInput(wf);
    expect(result).not.toBeNull();
    expect(result!.chemistry).toBe('VRLA');
  });

  it('extracts systemVoltage as number', () => {
    const wf = makeWorkflow({ requirements: { systemVoltage: '125' } });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.systemVoltage).toBe(125);
  });

  it('extracts capacityAh as number', () => {
    const wf = makeWorkflow({ requirements: { capacityAh: 200 } });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.capacityAh).toBe(200);
  });

  it('extracts designMargin as number', () => {
    const wf = makeWorkflow({ requirements: { designMargin: 1.15, chemistry: 'VRLA' } });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.designMargin).toBe(1.15);
  });

  it('maps projectType to application enum', () => {
    const wf = makeWorkflow({ requirements: { projectType: 'Substation', chemistry: 'VLA' } });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.application).toBe('substation');
  });

  it('maps datacenter alias to data_center', () => {
    const wf = makeWorkflow({ requirements: { projectType: 'datacenter', chemistry: 'LiFePO4' } });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.application).toBe('data_center');
  });

  it('maps solar to renewable', () => {
    const wf = makeWorkflow({ requirements: { projectType: 'Solar', chemistry: 'LiFePO4' } });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.application).toBe('renewable');
  });

  it('maps backup to ups', () => {
    const wf = makeWorkflow({ requirements: { projectType: 'backup', chemistry: 'VRLA' } });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.application).toBe('ups');
  });

  it('returns undefined application for unknown projectType', () => {
    const wf = makeWorkflow({ requirements: { projectType: 'unknown_type', chemistry: 'VRLA' } });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.application).toBeUndefined();
  });

  it('extracts numberOfCells from sizing result', () => {
    const wf = makeWorkflow({
      requirements: { chemistry: 'VRLA' },
      sizingResult: { numberOfCells: 60 },
    });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.numberOfCells).toBe(60);
  });

  it('falls back to minimumCells when numberOfCells absent', () => {
    const wf = makeWorkflow({
      requirements: { chemistry: 'VRLA' },
      sizingResult: { minimumCells: 24 },
    });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.numberOfCells).toBe(24);
  });

  it('calculates roomVolume from roomDimensions', () => {
    const wf = makeWorkflow({
      requirements: {
        chemistry: 'VRLA',
        roomDimensions: { length: 6, width: 4, height: 3 },
      },
    });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.roomVolume).toBe(72);
  });

  it('skips roomVolume when dimensions produce zero volume', () => {
    const wf = makeWorkflow({
      requirements: {
        chemistry: 'VRLA',
        roomDimensions: { length: 0, width: 4, height: 3 },
      },
    });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.roomVolume).toBeUndefined();
  });

  it('builds ieee485Result from sizing result', () => {
    const wf = makeWorkflow({
      requirements: { chemistry: 'VRLA' },
      sizingResult: {
        recommendedCapacityAh: 250,
        minimumCells: 60,
        designMargin: 1.25,
      },
    });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.ieee485Result).toEqual({
      recommendedCapacityAh: 250,
      minimumCells: 60,
      designMargin: 1.25,
    });
  });

  it('omits ieee485Result when no sizing fields present', () => {
    const wf = makeWorkflow({
      requirements: { chemistry: 'VRLA' },
      sizingResult: { someOtherField: 'value' },
    });
    const result = mapWorkflowToRiskInput(wf);
    expect(result!.ieee485Result).toBeUndefined();
  });

  it('returns non-null when only sizing result present (no requirements)', () => {
    const wf = makeWorkflow({
      sizingResult: { recommendedCapacityAh: 100, minimumCells: 24 },
    });
    const result = mapWorkflowToRiskInput(wf);
    expect(result).not.toBeNull();
    expect(result!.ieee485Result).toBeDefined();
  });

  it('extracts all fields from full workflow data', () => {
    const wf = makeWorkflow({
      requirements: {
        chemistry: 'LiFePO4',
        systemVoltage: 48,
        capacityAh: 100,
        designMargin: 1.1,
        projectType: 'telecom',
        roomDimensions: { length: 3, width: 2, height: 2.5 },
      },
      sizingResult: {
        recommendedCapacityAh: 120,
        minimumCells: 15,
        numberOfCells: 16,
        designMargin: 1.2,
      },
    });
    const result = mapWorkflowToRiskInput(wf);
    expect(result).toEqual({
      chemistry: 'LiFePO4',
      systemVoltage: 48,
      capacityAh: 100,
      designMargin: 1.1,
      application: 'telecom',
      numberOfCells: 16,
      roomVolume: 15,
      ieee485Result: {
        recommendedCapacityAh: 120,
        minimumCells: 15,
        designMargin: 1.2,
      },
    });
  });
});

describe('formatRiskResultSummary', () => {
  it('returns default message for empty result', () => {
    expect(formatRiskResultSummary({})).toBe('Risk assessment completed');
  });

  it('includes overall risk level', () => {
    const summary = formatRiskResultSummary({ overallRiskLevel: 'medium' });
    expect(summary).toContain('risk: medium');
  });

  it('includes risk score', () => {
    const summary = formatRiskResultSummary({ riskScore: 45 });
    expect(summary).toContain('score: 45/100');
  });

  it('counts critical and high risks', () => {
    const summary = formatRiskResultSummary({
      risks: [
        { severity: 'critical', title: 'a' },
        { severity: 'high', title: 'b' },
        { severity: 'high', title: 'c' },
        { severity: 'medium', title: 'd' },
      ],
    });
    expect(summary).toContain('1 critical');
    expect(summary).toContain('2 high');
    expect(summary).toContain('4 risks identified');
  });

  it('includes compliance check count', () => {
    const summary = formatRiskResultSummary({
      complianceChecks: [
        { status: 'compliant', standard: 'IEEE 485' },
        { status: 'non_compliant', standard: 'IEC 62485' },
        { status: 'compliant', standard: 'EN 50272' },
      ],
    });
    expect(summary).toContain('2/3 compliant');
  });

  it('formats full result summary', () => {
    const summary = formatRiskResultSummary({
      overallRiskLevel: 'high',
      riskScore: 72,
      risks: [
        { severity: 'critical', title: 'a' },
        { severity: 'medium', title: 'b' },
      ],
      complianceChecks: [
        { status: 'compliant', standard: 'IEEE 485' },
      ],
    });
    expect(summary).toBe(
      'risk: high, score: 72/100, 1 critical, 2 risks identified, 1/1 compliant',
    );
  });

  it('omits critical/high counts when zero', () => {
    const summary = formatRiskResultSummary({
      risks: [
        { severity: 'medium', title: 'a' },
        { severity: 'low', title: 'b' },
      ],
    });
    expect(summary).not.toContain('critical');
    expect(summary).not.toContain('high');
    expect(summary).toContain('2 risks identified');
  });
});
