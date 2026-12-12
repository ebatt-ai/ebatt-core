/**
 * Tests for multi-document extraction merge engine (EBATT-052 Sprint 2).
 */
import { describe, it, expect } from 'vitest';
import {
  mergeExtractionResults,
  createInitialMergedResult,
} from '@/lib/project-documents/merge-engine';
import type { ExtractionResult, MergedExtractionResult } from '@/lib/project-documents/types';

function makeExtraction(overrides: Partial<ExtractionResult> = {}): ExtractionResult {
  return {
    projectType: 'substation',
    confidence: 0.85,
    params: {},
    gaps: [],
    warnings: [],
    ...overrides,
  };
}

describe('merge-engine', () => {
  describe('createInitialMergedResult', () => {
    it('should create a merged result from a single extraction', () => {
      const extraction = makeExtraction({
        params: { systemVoltage: 125, backupDuration: 4 },
      });
      const result = createInitialMergedResult(extraction, 'spec.pdf', 'upload-1');

      expect(result.params.systemVoltage).toBe(125);
      expect(result.params.backupDuration).toBe(4);
      expect(result.sourceMap.systemVoltage.source).toBe('spec.pdf');
      expect(result.sourceMap.systemVoltage.uploadId).toBe('upload-1');
      expect(result.conflicts).toHaveLength(0);
      expect(result.projectTypes).toEqual(['substation']);
    });

    it('should skip projectType field from params', () => {
      const extraction = makeExtraction({
        params: { projectType: 'substation', systemVoltage: 48 },
      });
      const result = createInitialMergedResult(extraction, 'spec.pdf', 'upload-1');

      expect(result.params.projectType).toBeUndefined();
      expect(result.params.systemVoltage).toBe(48);
    });

    it('should skip null and undefined values', () => {
      const extraction = makeExtraction({
        params: { systemVoltage: 125, backupDuration: null, roomLength: undefined },
      });
      const result = createInitialMergedResult(extraction, 'spec.pdf', 'upload-1');

      expect(result.params.systemVoltage).toBe(125);
      expect(result.params.backupDuration).toBeUndefined();
      expect(result.params.roomLength).toBeUndefined();
      expect(result.sourceMap.backupDuration).toBeUndefined();
    });
  });

  describe('mergeExtractionResults', () => {
    it('should merge two non-overlapping extractions', () => {
      const first = createInitialMergedResult(
        makeExtraction({ params: { systemVoltage: 125 } }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({
        params: { backupDuration: 4, roomLength: 6 },
      });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.params.systemVoltage).toBe(125);
      expect(merged.params.backupDuration).toBe(4);
      expect(merged.params.roomLength).toBe(6);
      expect(merged.sourceMap.systemVoltage.source).toBe('spec.pdf');
      expect(merged.sourceMap.backupDuration.source).toBe('loads.pdf');
      expect(merged.conflicts).toHaveLength(0);
    });

    it('should detect conflicts when both documents provide different values', () => {
      const first = createInitialMergedResult(
        makeExtraction({ params: { systemVoltage: 125 } }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({
        params: { systemVoltage: 220 },
      });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.params.systemVoltage).toBe(220); // latest wins
      expect(merged.conflicts).toHaveLength(1);
      expect(merged.conflicts[0].field).toBe('systemVoltage');
      expect(merged.conflicts[0].sources).toHaveLength(2);
      expect(merged.conflicts[0].sources[0].value).toBe(125);
      expect(merged.conflicts[0].sources[1].value).toBe(220);
    });

    it('should not flag conflict when values are identical', () => {
      const first = createInitialMergedResult(
        makeExtraction({ params: { systemVoltage: 125 } }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({
        params: { systemVoltage: 125 },
      });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.params.systemVoltage).toBe(125);
      expect(merged.conflicts).toHaveLength(0);
    });

    it('should not flag conflict when existing value is null', () => {
      const first = createInitialMergedResult(
        makeExtraction({ params: { systemVoltage: 125 } }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({
        params: { backupDuration: 4 },
      });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');
      expect(merged.conflicts).toHaveLength(0);
    });

    it('should treat loadSummary as scalar (latest wins, not concatenated)', () => {
      const first = createInitialMergedResult(
        makeExtraction({
          params: {
            loadSummary: 'Relay, continuous, 5A',
          },
        }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({
        params: {
          loadSummary: 'Relay, continuous, 5A; Breaker, momentary, 100A',
        },
      });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.params.loadSummary).toBe('Relay, continuous, 5A; Breaker, momentary, 100A');
      expect(merged.conflicts).toHaveLength(1);
      expect(merged.conflicts[0].field).toBe('loadSummary');
    });

    it('should concatenate complianceStandards arrays', () => {
      const first = createInitialMergedResult(
        makeExtraction({
          params: { complianceStandards: ['IEEE 485'] },
        }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({
        params: { complianceStandards: ['EN 50272-2'] },
      });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      const standards = merged.params.complianceStandards as string[];
      expect(standards).toEqual(['IEEE 485', 'EN 50272-2']);
    });

    it('should track project types from multiple documents', () => {
      const first = createInitialMergedResult(
        makeExtraction({ projectType: 'substation' }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({ projectType: 'data_center' });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.projectTypes).toEqual(['substation', 'data_center']);
    });

    it('should not duplicate project types', () => {
      const first = createInitialMergedResult(
        makeExtraction({ projectType: 'substation' }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({ projectType: 'substation' });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.projectTypes).toEqual(['substation']);
    });

    it('should recalculate gaps after merge', () => {
      const first = createInitialMergedResult(
        makeExtraction({ params: { systemVoltage: 125 } }),
        'spec.pdf',
        'upload-1',
      );

      // After first doc: gaps should include backupDuration, totalContinuousLoad, etc.
      expect(first.gaps).toContain('backupDuration');

      const second = makeExtraction({
        params: { backupDuration: 4, totalContinuousLoad: 50 },
      });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      // After merge: fewer gaps
      expect(merged.gaps).not.toContain('backupDuration');
      expect(merged.gaps).not.toContain('totalContinuousLoad');
      expect(merged.gaps.length).toBeLessThan(first.gaps.length);
    });

    it('should handle empty incoming extraction', () => {
      const first = createInitialMergedResult(
        makeExtraction({ params: { systemVoltage: 125 } }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({ params: {} });

      const merged = mergeExtractionResults(first, second, 'empty.pdf', 'upload-2');

      expect(merged.params.systemVoltage).toBe(125);
      expect(merged.sourceMap.systemVoltage.source).toBe('spec.pdf');
    });

    it('should handle merging from null (first document)', () => {
      const extraction = makeExtraction({
        params: { systemVoltage: 125, preferredChemistry: 'VRLA' },
      });
      const result = mergeExtractionResults(null, extraction, 'spec.pdf', 'upload-1');

      expect(result.params.systemVoltage).toBe(125);
      expect(result.sourceMap.systemVoltage.source).toBe('spec.pdf');
      expect(result.conflicts).toHaveLength(0);
    });

    it('EBATT-778: should record a conflict for differing acceptable chemistries and keep the incoming list', () => {
      const first = createInitialMergedResult(
        makeExtraction({ params: { acceptableChemistries: ['VRLA', 'VLA'] } }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({ params: { acceptableChemistries: ['VRLA', 'NiCd'] } });

      const merged = mergeExtractionResults(first, second, 'addendum.pdf', 'upload-2');

      expect(merged.conflicts).toHaveLength(1);
      expect(merged.conflicts[0].field).toBe('acceptableChemistries');
      expect(merged.params.acceptableChemistries).toEqual(['VRLA', 'NiCd']);
    });
  });

  describe('EBATT-981 real conflict sources and unique standards', () => {
    const emptyContext = (params: Record<string, unknown>): MergedExtractionResult => ({
      params: { ...params },
      sourceMap: {},
      conflicts: [],
      gaps: [],
      projectTypes: ['substation'],
    });

    it('T-981-1 de-duplicates a standard named with and without its year', () => {
      const first = createInitialMergedResult(
        makeExtraction({ params: { complianceStandards: ['IEEE 485-2020'] } }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({ params: { complianceStandards: ['IEEE 485'] } });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.params.complianceStandards).toEqual(['IEEE 485-2020']);
      expect(merged.conflicts).toHaveLength(0);
    });

    it('T-981-2 keeps distinct standards and adds a repeated incoming item once', () => {
      const first = createInitialMergedResult(
        makeExtraction({ params: { complianceStandards: ['IEEE 485'] } }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({
        params: { complianceStandards: ['EN 50272-2', 'EN 50272-2'] },
      });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.params.complianceStandards).toEqual(['IEEE 485', 'EN 50272-2']);
    });

    it('T-981-3 attributes a source-map-less existing value to "previous extraction"', () => {
      const first = emptyContext({ systemVoltage: 108 });
      const second = makeExtraction({ params: { systemVoltage: 110 } });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.conflicts).toHaveLength(1);
      expect(merged.conflicts[0].field).toBe('systemVoltage');
      expect(merged.conflicts[0].sources).toEqual([
        { value: 108, source: 'previous extraction', uploadId: 'previous' },
        { value: 110, source: 'loads.pdf', uploadId: 'upload-2' },
      ]);
    });

    it('T-981-4 drops a carried conflict equal after normalising and keeps a real one', () => {
      const first: MergedExtractionResult = {
        params: { systemVoltage: 220, complianceStandards: ['IEEE 485-2020'] },
        sourceMap: {},
        conflicts: [
          {
            field: 'complianceStandards',
            sources: [
              { value: ['IEEE 485'], source: 'a.pdf', uploadId: 'upload-1' },
              { value: ['IEEE 485-2020'], source: 'b.pdf', uploadId: 'upload-2' },
            ],
          },
          {
            field: 'systemVoltage',
            sources: [
              { value: 125, source: 'a.pdf', uploadId: 'upload-1' },
              { value: 220, source: 'b.pdf', uploadId: 'upload-2' },
            ],
          },
        ],
        gaps: [],
        projectTypes: ['substation'],
      };
      const second = makeExtraction({ params: { backupDuration: 4 } });

      const merged = mergeExtractionResults(first, second, 'c.pdf', 'upload-3');

      expect(merged.conflicts).toHaveLength(1);
      expect(merged.conflicts[0].field).toBe('systemVoltage');
      expect(merged.conflicts[0].sources.map((source) => source.value)).toEqual([125, 220]);
    });

    it('T-981-15 de-duplicates an existing list that already holds both spellings', () => {
      const first = createInitialMergedResult(
        makeExtraction({ params: { complianceStandards: ['IEEE 485-2020', 'IEEE 485'] } }),
        'spec.pdf',
        'upload-1',
      );
      const second = makeExtraction({ params: { complianceStandards: ['IEEE 485'] } });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.params.complianceStandards).toEqual(['IEEE 485-2020']);
    });

    it('T-981-16a falls back to the existing value when the recorded value is empty', () => {
      const first: MergedExtractionResult = {
        params: { systemVoltage: 108 },
        sourceMap: {
          systemVoltage: { value: null, source: '', uploadId: '' },
        },
        conflicts: [],
        gaps: [],
        projectTypes: ['substation'],
      };
      const second = makeExtraction({ params: { systemVoltage: 110 } });

      const merged = mergeExtractionResults(first, second, 'loads.pdf', 'upload-2');

      expect(merged.conflicts[0].sources[0]).toEqual({
        value: 108,
        source: 'previous extraction',
        uploadId: 'previous',
      });
    });

    it('T-981-16b drops empty-valued sources without mutating the carried conflict', () => {
      const carried = {
        field: 'systemVoltage',
        sources: [
          { value: null, source: 'old.pdf', uploadId: 'upload-1' },
          { value: 125, source: 'a.pdf', uploadId: 'upload-1' },
          { value: 220, source: 'b.pdf', uploadId: 'upload-2' },
        ],
      };
      const first: MergedExtractionResult = {
        params: { systemVoltage: 220 },
        sourceMap: {},
        conflicts: [carried],
        gaps: [],
        projectTypes: ['substation'],
      };
      const second = makeExtraction({ params: { backupDuration: 4 } });

      const merged = mergeExtractionResults(first, second, 'c.pdf', 'upload-3');

      expect(merged.conflicts).toHaveLength(1);
      expect(merged.conflicts[0].sources.map((source) => source.value)).toEqual([125, 220]);
      expect(carried.sources).toHaveLength(3);
    });

    it('T-981-17 re-uploading identical parameters shows no conflicts', () => {
      const params = {
        circuitBreakerTripping: 50,
        loadSummary: 'Standing load, continuous, 2500W, 8h',
        complianceStandards: ['IEEE 485-2020'],
      };
      const first = emptyContext(params);
      const second = makeExtraction({ params: { ...params } });

      const merged = mergeExtractionResults(first, second, 'same.pdf', 'upload-1');

      expect(merged.conflicts).toEqual([]);
      expect(merged.params.complianceStandards).toEqual(['IEEE 485-2020']);
    });
  });
});
