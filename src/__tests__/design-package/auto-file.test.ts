/**
 * Unit tests for design package auto-filing + package queries (EBATT-061 Sprint 1).
 * Tests: registerGeneratedDocument, createDesignPackage, markPackageComplete,
 *        markPackageFailed, terminal status guard, idempotency.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { registerGeneratedDocument } from '@/lib/design-package/auto-file';
import {
  createDesignPackage,
  markPackageComplete,
  markPackageFailed,
  getPackageById,
  getPackageItems,
  incrementDocCount,
} from '@/lib/design-package/package-queries';
import type { RegisterDocumentInput } from '@/lib/design-package/types';

// --- Mock doc-register dependencies ---

const mockCreateDocInRegister = vi.fn();
const mockCreateDocVersion = vi.fn();
const mockUploadAndFinalize = vi.fn();

vi.mock('@/lib/doc-register/queries', () => ({
  createDocInRegister: (...args: unknown[]) => mockCreateDocInRegister(...args),
  createDocVersion: (...args: unknown[]) => mockCreateDocVersion(...args),
}));

vi.mock('@/lib/doc-register/storage', () => ({
  uploadAndFinalize: (...args: unknown[]) => mockUploadAndFinalize(...args),
}));

// Mock incrementDocCount to avoid circular import issues
vi.mock('@/lib/design-package/package-queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/design-package/package-queries')>();
  return {
    ...actual,
    incrementDocCount: vi.fn().mockResolvedValue(true),
  };
});

// --- D1 mock helper ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn().mockResolvedValue({ meta: { changes: 1 } });
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    all: mockAll,
    run: mockRun,
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

function createMockR2(): Record<string, ReturnType<typeof vi.fn>> {
  return {
    put: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(null),
    head: vi.fn().mockResolvedValue(null),
    delete: vi.fn().mockResolvedValue(undefined),
  };
}

// --- Test data ---

const SAMPLE_INPUT: RegisterDocumentInput = {
  tenantId: 'ebatt',
  projectId: 'proj-001',
  packageId: 'pkg-001',
  docType: 'CALCULATION',
  title: 'IEEE 485 Sizing Report',
  filename: 'ieee485-sizing.pdf',
  fileType: 'application/pdf',
  pdfBlob: new ArrayBuffer(1024),
  createdBy: 'user-001',
  idempotencyKey: 'pkg-001:CALCULATION:ieee485',
};

describe('registerGeneratedDocument', () => {
  let db: ReturnType<typeof createMockDb>['db'];
  let mockFirst: ReturnType<typeof createMockDb>['mockFirst'];
  let mockRun: ReturnType<typeof createMockDb>['mockRun'];
  let r2: ReturnType<typeof createMockR2>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ db, mockFirst, mockRun } = createMockDb());
    r2 = createMockR2();

    // Default: no existing idempotency match
    mockFirst.mockResolvedValue(null);

    // Default: uploadAndFinalize returns SHA-256 and R2 key
    mockUploadAndFinalize.mockResolvedValue({
      sha256: 'abc123hash',
      r2Key: 'objects/abc123hash',
      fileSizeBytes: 1024,
    });

    // Default: createDocInRegister returns doc entry
    mockCreateDocInRegister.mockResolvedValue({
      id: 'doc-001',
      projectId: 'proj-001',
      docNumber: 'DOC-001',
      title: 'IEEE 485 Sizing Report',
      docType: 'CALCULATION',
      originator: 'SYSTEM',
      currentRev: 1,
      currentStatus: 'S0',
      createdBy: 'user-001',
      createdAt: 1712400000,
      updatedAt: 1712400000,
    });

    // Default: createDocVersion succeeds
    mockCreateDocVersion.mockResolvedValue({
      success: true,
      version: {
        id: 'ver-001',
        docId: 'doc-001',
        revNumber: 1,
        status: 'S0',
        sha256: 'abc123hash',
        r2Key: 'objects/abc123hash',
        fileSizeBytes: 1024,
        filename: 'ieee485-sizing.pdf',
        fileType: 'application/pdf',
        changeReason: 'Initial generation',
        changeCategory: 'DESIGN_CHANGE',
        createdBy: 'user-001',
        approvedBy: null,
        approvedAt: null,
        uploadId: null,
        createdAt: 1712400000,
      },
    });
  });

  it('should create doc_register + doc_versions entries on success', async () => {
    const result = await registerGeneratedDocument(
      db as any,
      r2 as any,
      SAMPLE_INPUT
    );

    expect(result.success).toBe(true);
    expect(result.docId).toBe('doc-001');
    expect(result.versionId).toBe('ver-001');
    expect(result.sha256).toBe('abc123hash');
    expect(result.r2Key).toBe('objects/abc123hash');

    // Verify uploadAndFinalize was called with correct args
    expect(mockUploadAndFinalize).toHaveBeenCalledWith(
      r2,
      expect.any(String), // random UUID for staging
      SAMPLE_INPUT.pdfBlob,
      'application/pdf'
    );

    // Verify createDocInRegister called with SYSTEM originator
    expect(mockCreateDocInRegister).toHaveBeenCalledWith(db, {
      tenantId: 'ebatt',
      projectId: 'proj-001',
      title: 'IEEE 485 Sizing Report',
      docType: 'CALCULATION',
      originator: 'SYSTEM',
      createdBy: 'user-001',
    });

    // Verify createDocVersion called with SHA-256 reference
    expect(mockCreateDocVersion).toHaveBeenCalledWith(db, {
      tenantId: 'ebatt',
      docId: 'doc-001',
      projectId: 'proj-001',
      sha256: 'abc123hash',
      r2Key: 'objects/abc123hash',
      fileSizeBytes: 1024,
      filename: 'ieee485-sizing.pdf',
      fileType: 'application/pdf',
      changeReason: 'Initial generation',
      changeCategory: 'DESIGN_CHANGE',
      createdBy: 'user-001',
    });

    // Verify design_package_items INSERT
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO design_package_items')
    );
  });

  it('should return existing doc_id when idempotency key matches', async () => {
    // Simulate existing idempotency match
    mockFirst.mockResolvedValue({ doc_id: 'existing-doc-001' });

    const result = await registerGeneratedDocument(
      db as any,
      r2 as any,
      SAMPLE_INPUT
    );

    expect(result.success).toBe(true);
    expect(result.docId).toBe('existing-doc-001');

    // Should NOT call upload or doc creation
    expect(mockUploadAndFinalize).not.toHaveBeenCalled();
    expect(mockCreateDocInRegister).not.toHaveBeenCalled();
    expect(mockCreateDocVersion).not.toHaveBeenCalled();
  });

  it('should return error when createDocVersion fails', async () => {
    mockCreateDocVersion.mockResolvedValue({
      success: false,
      error: 'Document is in immutable status S3',
    });

    const result = await registerGeneratedDocument(
      db as any,
      r2 as any,
      SAMPLE_INPUT
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('immutable status');
  });
});

describe('createDesignPackage', () => {
  let db: ReturnType<typeof createMockDb>['db'];

  beforeEach(() => {
    vi.clearAllMocks();
    ({ db } = createMockDb());
  });

  it('should create a PENDING package and return mapped object', async () => {
    const result = await createDesignPackage(db as any, {
      projectId: 'proj-001',
      workflowId: 'wf-001',
      purchaseId: 42,
      packageType: 'TECHNICAL_DOCS',
      docCountExpected: 8,
      createdBy: 'user-001',
    });

    expect(result.status).toBe('PENDING');
    expect(result.projectId).toBe('proj-001');
    expect(result.workflowId).toBe('wf-001');
    expect(result.purchaseId).toBe(42);
    expect(result.packageType).toBe('TECHNICAL_DOCS');
    expect(result.docCountExpected).toBe(8);
    expect(result.docCountGenerated).toBe(0);
    expect(result.completedAt).toBeNull();
    expect(result.errorMessage).toBeNull();
    expect(result.id).toBeTruthy();

    // Verify INSERT was called
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO design_packages')
    );
  });

  it('should handle optional workflowId and purchaseId as null', async () => {
    const result = await createDesignPackage(db as any, {
      projectId: 'proj-002',
      packageType: 'WORKFLOW_OUTPUT',
      docCountExpected: 3,
      createdBy: 'user-001',
    });

    expect(result.workflowId).toBeNull();
    expect(result.purchaseId).toBeNull();
  });
});

describe('markPackageComplete', () => {
  let db: ReturnType<typeof createMockDb>['db'];
  let mockRun: ReturnType<typeof createMockDb>['mockRun'];

  beforeEach(() => {
    vi.clearAllMocks();
    ({ db, mockRun } = createMockDb());
  });

  it('should set COMPLETE status and completed_at timestamp', async () => {
    mockRun.mockResolvedValue({ meta: { changes: 1 } });

    const result = await markPackageComplete(db as any, 'pkg-001');
    expect(result).toBe(true);

    // Verify SQL includes terminal status guard
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("status NOT IN ('COMPLETE', 'FAILED')")
    );
  });

  it('should return false when package is already in terminal status', async () => {
    mockRun.mockResolvedValue({ meta: { changes: 0 } });

    const result = await markPackageComplete(db as any, 'pkg-already-done');
    expect(result).toBe(false);
  });
});

describe('markPackageFailed', () => {
  let db: ReturnType<typeof createMockDb>['db'];
  let mockRun: ReturnType<typeof createMockDb>['mockRun'];

  beforeEach(() => {
    vi.clearAllMocks();
    ({ db, mockRun } = createMockDb());
  });

  it('should set FAILED status with error message', async () => {
    mockRun.mockResolvedValue({ meta: { changes: 1 } });

    const result = await markPackageFailed(
      db as any,
      'pkg-001',
      'PDF generation timeout after 3 retries'
    );
    expect(result).toBe(true);
  });

  it('should be no-op on already-FAILED package (terminal guard)', async () => {
    mockRun.mockResolvedValue({ meta: { changes: 0 } });

    const result = await markPackageFailed(
      db as any,
      'pkg-already-failed',
      'Another error'
    );
    expect(result).toBe(false);
  });
});

describe('getPackageById', () => {
  let db: ReturnType<typeof createMockDb>['db'];
  let mockFirst: ReturnType<typeof createMockDb>['mockFirst'];

  beforeEach(() => {
    vi.clearAllMocks();
    ({ db, mockFirst } = createMockDb());
  });

  it('should return mapped DesignPackage when found', async () => {
    mockFirst.mockResolvedValue({
      id: 'pkg-001',
      project_id: 'proj-001',
      workflow_id: 'wf-001',
      purchase_id: 42,
      package_type: 'TECHNICAL_DOCS',
      status: 'GENERATING',
      doc_count_expected: 8,
      doc_count_generated: 3,
      created_by: 'user-001',
      created_at: 1712400000,
      completed_at: null,
      updated_at: 1712400100,
      error_message: null,
    });

    const result = await getPackageById(db as any, 'pkg-001');

    expect(result).not.toBeNull();
    expect(result!.id).toBe('pkg-001');
    expect(result!.packageType).toBe('TECHNICAL_DOCS');
    expect(result!.status).toBe('GENERATING');
    expect(result!.docCountGenerated).toBe(3);
  });

  it('should return null when package not found', async () => {
    mockFirst.mockResolvedValue(null);

    const result = await getPackageById(db as any, 'nonexistent');
    expect(result).toBeNull();
  });
});

describe('getPackageItems', () => {
  let db: ReturnType<typeof createMockDb>['db'];
  let mockAll: ReturnType<typeof createMockDb>['mockAll'];

  beforeEach(() => {
    vi.clearAllMocks();
    ({ db, mockAll } = createMockDb());
  });

  it('should return all items for a package', async () => {
    mockAll.mockResolvedValue({
      results: [
        {
          id: 'item-001',
          package_id: 'pkg-001',
          doc_id: 'doc-001',
          doc_type: 'CALCULATION',
          generation_status: 'complete',
          idempotency_key: 'pkg-001:CALCULATION:ieee485',
          created_at: 1712400000,
        },
        {
          id: 'item-002',
          package_id: 'pkg-001',
          doc_id: 'doc-002',
          doc_type: 'DRAWING',
          generation_status: 'complete',
          idempotency_key: 'pkg-001:DRAWING:floor-plan',
          created_at: 1712400100,
        },
      ],
    });

    const items = await getPackageItems(db as any, 'pkg-001');
    expect(items).toHaveLength(2);
    expect(items[0].doc_type).toBe('CALCULATION');
    expect(items[1].doc_type).toBe('DRAWING');
  });
});

describe('incrementDocCount', () => {
  it('should be exported and callable', () => {
    expect(typeof incrementDocCount).toBe('function');
  });
});
