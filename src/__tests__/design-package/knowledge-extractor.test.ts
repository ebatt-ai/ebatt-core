/**
 * Unit tests for knowledge extractor + auto-file integration (EBATT-061 Sprint 4).
 * Tests: extractKnowledge per doc type, safe fallbacks, integration wiring.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { extractKnowledge } from '@/lib/design-package/knowledge-extractor';
import type { KnowledgeEntry } from '@/lib/design-package/knowledge-extractor';
import { indexDocumentText } from '@/lib/design-package/text-indexer';

const DOC_ID = 'doc-test-001';
const REV = 1;

describe('extractKnowledge', () => {
  describe('CALCULATION doc type', () => {
    it('should extract IEEE 485 sizing fields from payload', () => {
      const payload = {
        selectedBattery: 'EnerSys PowerSafe 12V-100Ah',
        requiredCapacity: 800,
        numberOfStrings: 2,
        designMargin: 12.3,
        tempCorrectionFactor: 1.11,
      };

      const entries = extractKnowledge('CALCULATION', payload, DOC_ID, REV);

      expect(entries).toHaveLength(5);
      expect(entries).toContainEqual(
        expect.objectContaining({
          key: 'sizing.battery_model',
          valueText: 'EnerSys PowerSafe 12V-100Ah',
          valueNum: null,
        })
      );
      expect(entries).toContainEqual(
        expect.objectContaining({
          key: 'sizing.required_capacity_ah',
          valueNum: 800,
          unit: 'Ah',
        })
      );
      expect(entries).toContainEqual(
        expect.objectContaining({
          key: 'sizing.design_margin',
          valueNum: 12.3,
          unit: '%',
        })
      );
    });

    it('should extract ventilation fields from payload', () => {
      const payload = {
        requiredFlow: 14.2,
        fanCount: 3,
        ventilationCompliance: 'PASS',
      };

      const entries = extractKnowledge('CALCULATION', payload, DOC_ID, REV);

      expect(entries).toHaveLength(3);
      expect(entries).toContainEqual(
        expect.objectContaining({
          key: 'ventilation.required_flow',
          valueNum: 14.2,
          unit: 'm³/h',
        })
      );
      expect(entries).toContainEqual(
        expect.objectContaining({
          key: 'ventilation.compliance',
          valueText: 'PASS',
        })
      );
    });

    it('should skip missing keys without error', () => {
      const payload = { requiredCapacity: 500 };

      const entries = extractKnowledge('CALCULATION', payload, DOC_ID, REV);

      expect(entries).toHaveLength(1);
      expect(entries[0].key).toBe('sizing.required_capacity_ah');
      expect(entries[0].valueNum).toBe(500);
    });
  });

  describe('DRAWING doc type', () => {
    it('should extract clearances scoped to room', () => {
      const payload = {
        clearances: { north: 900, south: 600, east: 450 },
        roomUtilization: 72.5,
        roomId: 'BatteryRoom',
      };

      const entries = extractKnowledge('DRAWING', payload, DOC_ID, REV);

      expect(entries).toHaveLength(4); // 3 clearances + 1 utilization
      expect(entries).toContainEqual(
        expect.objectContaining({
          key: 'spatial.clearance_north',
          scope: 'room:BatteryRoom',
          valueNum: 900,
          unit: 'mm',
        })
      );
      expect(entries).toContainEqual(
        expect.objectContaining({
          key: 'spatial.room_utilization',
          scope: 'room:BatteryRoom',
          valueNum: 72.5,
          unit: '%',
        })
      );
    });

    it('should default to global scope when no roomId', () => {
      const payload = { clearances: { front: 300 } };

      const entries = extractKnowledge('DRAWING', payload, DOC_ID, REV);

      expect(entries[0].scope).toBe('global');
    });
  });

  describe('COMPLIANCE doc type', () => {
    it('should extract standard verdict with sanitized key', () => {
      const payload = {
        standard: 'IEEE 485-2020',
        verdict: 'PASS',
      };

      const entries = extractKnowledge('COMPLIANCE', payload, DOC_ID, REV);

      expect(entries).toHaveLength(1);
      expect(entries[0]).toEqual(
        expect.objectContaining({
          key: 'compliance.ieee_485_2020',
          valueText: 'PASS',
          scope: 'global',
        })
      );
    });

    it('should return empty array when standard or verdict is missing', () => {
      expect(extractKnowledge('COMPLIANCE', { standard: 'IEEE 485' }, DOC_ID, REV)).toHaveLength(0);
      expect(extractKnowledge('COMPLIANCE', { verdict: 'PASS' }, DOC_ID, REV)).toHaveLength(0);
    });
  });

  describe('EVALUATION doc type', () => {
    it('should extract risk rating and severity', () => {
      const payload = {
        overallRating: 'MEDIUM',
        highestSeverity: 'HIGH',
      };

      const entries = extractKnowledge('EVALUATION', payload, DOC_ID, REV);

      expect(entries).toHaveLength(2);
      expect(entries).toContainEqual(
        expect.objectContaining({ key: 'risk.overall_rating', valueText: 'MEDIUM' })
      );
      expect(entries).toContainEqual(
        expect.objectContaining({ key: 'risk.highest_severity', valueText: 'HIGH' })
      );
    });
  });

  describe('SHIPPING doc type', () => {
    it('should extract logistics data', () => {
      const payload = {
        totalWeightKg: 2450,
        containerType: '20ft Standard',
      };

      const entries = extractKnowledge('SHIPPING', payload, DOC_ID, REV);

      expect(entries).toHaveLength(2);
      expect(entries).toContainEqual(
        expect.objectContaining({
          key: 'logistics.total_weight_kg',
          valueNum: 2450,
          unit: 'kg',
        })
      );
      expect(entries).toContainEqual(
        expect.objectContaining({
          key: 'logistics.container_type',
          valueText: '20ft Standard',
        })
      );
    });
  });

  describe('safe fallbacks', () => {
    it('should return empty array for unknown doc type', () => {
      const entries = extractKnowledge('DATASHEET', { someKey: 'value' }, DOC_ID, REV);
      expect(entries).toEqual([]);
    });

    it('should return empty array for null payload', () => {
      const entries = extractKnowledge('CALCULATION', null, DOC_ID, REV);
      expect(entries).toEqual([]);
    });

    it('should return empty array for undefined payload', () => {
      const entries = extractKnowledge('CALCULATION', undefined, DOC_ID, REV);
      expect(entries).toEqual([]);
    });

    it('should return empty array for empty object payload', () => {
      const entries = extractKnowledge('CALCULATION', {}, DOC_ID, REV);
      expect(entries).toEqual([]);
    });

    it('should skip non-numeric values for numeric fields', () => {
      const payload = {
        requiredCapacity: 'not a number',
        numberOfStrings: NaN,
        designMargin: Infinity,
      };

      const entries = extractKnowledge('CALCULATION', payload, DOC_ID, REV);
      expect(entries).toEqual([]);
    });
  });

  describe('entry metadata', () => {
    it('should include source, sourceDocId, and revNumber in all entries', () => {
      const payload = { requiredCapacity: 100 };
      const entries = extractKnowledge('CALCULATION', payload, DOC_ID, REV);

      expect(entries[0]).toEqual(
        expect.objectContaining({
          source: `doc:${DOC_ID}`,
          sourceDocId: DOC_ID,
          revNumber: REV,
        })
      );
    });
  });
});

describe('indexDocumentText', () => {
  it('should return without error (no-op stub)', async () => {
    const mockDb = {} as Parameters<typeof indexDocumentText>[0];
    await expect(
      indexDocumentText(mockDb, 'doc-1', 'proj-1', 'Test Title', 'Test content', 'CALCULATION')
    ).resolves.toBeUndefined();
  });
});

// Hoisted mock for saveProjectKnowledge — must be hoisted for vi.mock factory access
const { mockSaveProjectKnowledge } = vi.hoisted(() => ({
  mockSaveProjectKnowledge: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/design-package/package-queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/design-package/package-queries')>();
  return {
    ...actual,
    incrementDocCount: vi.fn().mockResolvedValue(true),
    saveProjectKnowledge: (...args: unknown[]) => mockSaveProjectKnowledge(...args),
  };
});

vi.mock('@/lib/doc-register/queries', () => ({
  createDocInRegister: vi.fn().mockResolvedValue({
    id: 'doc-integration-001',
    projectId: 'proj-001',
    docNumber: 'DOC-001',
    title: 'Test Doc',
    docType: 'CALCULATION',
    originator: 'SYSTEM',
    currentRev: 1,
    currentStatus: 'S0',
    createdBy: 'user-001',
    createdAt: 1712400000,
    updatedAt: 1712400000,
  }),
  createDocVersion: vi.fn().mockResolvedValue({
    success: true,
    version: { id: 'ver-001', revNumber: 1 },
  }),
}));

vi.mock('@/lib/doc-register/storage', () => ({
  uploadAndFinalize: vi.fn().mockResolvedValue({
    sha256: 'abc123',
    r2Key: 'objects/abc123',
    fileSizeBytes: 1024,
  }),
}));

vi.mock('@/lib/design-package/text-indexer', () => ({
  indexDocumentText: vi.fn().mockResolvedValue(undefined),
}));

describe('auto-file knowledge extraction integration', () => {
  // These tests verify the wiring in auto-file.ts via mocks
  // All vi.mock calls are hoisted to module scope above.

  let registerGeneratedDocument: typeof import('@/lib/design-package/auto-file').registerGeneratedDocument;

  beforeEach(async () => {
    vi.clearAllMocks();
    const mod = await import('@/lib/design-package/auto-file');
    registerGeneratedDocument = mod.registerGeneratedDocument;
  });

  function createMockDb() {
    const mockFirst = vi.fn().mockResolvedValue(null); // No idempotency match
    const mockRun = vi.fn().mockResolvedValue({ meta: { changes: 1 } });
    const mockBind = vi.fn();
    const statement = { bind: mockBind, first: mockFirst, all: vi.fn(), run: mockRun };
    mockBind.mockReturnValue(statement);
    return {
      prepare: vi.fn().mockReturnValue(statement),
      dump: vi.fn(),
      batch: vi.fn().mockResolvedValue([]),
      exec: vi.fn(),
    };
  }

  it('should call saveProjectKnowledge when knowledgePayload is present', async () => {
    const db = createMockDb();
    const r2 = { put: vi.fn(), get: vi.fn(), head: vi.fn(), delete: vi.fn() };

    const result = await registerGeneratedDocument(db as any, r2 as any, {
      tenantId: 'ebatt',
      projectId: 'proj-001',
      packageId: 'pkg-001',
      docType: 'CALCULATION',
      title: 'IEEE 485 Sizing',
      filename: 'sizing.pdf',
      fileType: 'application/pdf',
      pdfBlob: new ArrayBuffer(64),
      createdBy: 'user-001',
      idempotencyKey: 'pkg-001:CALCULATION:sizing',
      knowledgePayload: { requiredCapacity: 800, selectedBattery: 'TestBattery' },
    });

    expect(result.success).toBe(true);
    expect(mockSaveProjectKnowledge).toHaveBeenCalledTimes(1);
    expect(mockSaveProjectKnowledge).toHaveBeenCalledWith(
      expect.anything(), // db
      'proj-001',
      expect.arrayContaining([
        expect.objectContaining({ key: 'sizing.required_capacity_ah', valueNum: 800 }),
        expect.objectContaining({ key: 'sizing.battery_model', valueText: 'TestBattery' }),
      ])
    );
  });

  it('should skip saveProjectKnowledge when knowledgePayload is absent', async () => {
    const db = createMockDb();
    const r2 = { put: vi.fn(), get: vi.fn(), head: vi.fn(), delete: vi.fn() };

    const result = await registerGeneratedDocument(db as any, r2 as any, {
      tenantId: 'ebatt',
      projectId: 'proj-001',
      packageId: 'pkg-001',
      docType: 'CALCULATION',
      title: 'IEEE 485 Sizing',
      filename: 'sizing.pdf',
      fileType: 'application/pdf',
      pdfBlob: new ArrayBuffer(64),
      createdBy: 'user-001',
      idempotencyKey: 'pkg-001:CALCULATION:sizing-no-payload',
    });

    expect(result.success).toBe(true);
    expect(mockSaveProjectKnowledge).not.toHaveBeenCalled();
  });
});
