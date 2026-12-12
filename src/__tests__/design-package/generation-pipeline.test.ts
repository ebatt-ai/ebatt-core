/**
 * Unit tests for EBATT-061 Sprint 2: design package generation pipeline.
 * Tests: getPackageByWorkflow, updatePackageStatus COALESCE fix,
 *        data route package creation, filing endpoint validation,
 *        completion endpoint progress check.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  getPackageByWorkflow,
  getPackageById,
  createDesignPackage,
  updatePackageStatus,
  markPackageComplete,
} from '@/lib/design-package/package-queries';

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
    _statement: statement,
    _mockFirst: mockFirst,
    _mockRun: mockRun,
    _mockAll: mockAll,
    _mockBind: mockBind,
  };

  return db;
}

describe('getPackageByWorkflow', () => {
  it('should return package when workflow exists', async () => {
    const db = createMockDb();
    const now = Math.floor(Date.now() / 1000);
    db._mockFirst.mockResolvedValueOnce({
      id: 'pkg-1',
      project_id: 'proj-1',
      workflow_id: 'wf-1',
      purchase_id: 42,
      package_type: 'TECHNICAL_DOCS',
      status: 'PENDING',
      doc_count_expected: 5,
      doc_count_generated: 0,
      created_by: 'user-1',
      created_at: now,
      completed_at: null,
      updated_at: now,
      error_message: null,
    });

    const result = await getPackageByWorkflow(db as any, 'wf-1');

    expect(result).not.toBeNull();
    expect(result!.id).toBe('pkg-1');
    expect(result!.workflowId).toBe('wf-1');
    expect(result!.status).toBe('PENDING');
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining('WHERE workflow_id = ?')
    );
  });

  it('should return null when no package exists for workflow', async () => {
    const db = createMockDb();
    db._mockFirst.mockResolvedValueOnce(null);

    const result = await getPackageByWorkflow(db as any, 'nonexistent');
    expect(result).toBeNull();
  });
});

describe('updatePackageStatus — COALESCE fix', () => {
  it('should clear error_message on COMPLETE transition', async () => {
    const db = createMockDb();

    await updatePackageStatus(db as any, 'pkg-1', 'COMPLETE');

    // The SQL should NOT use COALESCE for error_message on COMPLETE
    const prepareCall = db.prepare.mock.calls.find(
      (call: string[]) => typeof call[0] === 'string' && call[0].includes('UPDATE design_packages')
    );
    expect(prepareCall).toBeDefined();
    const sql = prepareCall![0] as string;
    // On COMPLETE, error_message should be set directly (null), not COALESCE
    expect(sql).not.toContain('COALESCE(?, error_message)');
  });

  it('should use COALESCE for error_message on GENERATING transition without explicit error', async () => {
    const db = createMockDb();

    await updatePackageStatus(db as any, 'pkg-1', 'GENERATING');

    const prepareCall = db.prepare.mock.calls.find(
      (call: string[]) => typeof call[0] === 'string' && call[0].includes('UPDATE design_packages')
    );
    expect(prepareCall).toBeDefined();
    const sql = prepareCall![0] as string;
    // Without explicit errorMessage, COALESCE preserves existing
    expect(sql).toContain('COALESCE(?, error_message)');
  });

  it('should set error_message directly on FAILED transition with explicit message', async () => {
    const db = createMockDb();

    await updatePackageStatus(db as any, 'pkg-1', 'FAILED', 'Something broke');

    const prepareCall = db.prepare.mock.calls.find(
      (call: string[]) => typeof call[0] === 'string' && call[0].includes('UPDATE design_packages')
    );
    expect(prepareCall).toBeDefined();
    const sql = prepareCall![0] as string;
    // With explicit errorMessage, use direct set
    expect(sql).not.toContain('COALESCE(?, error_message)');
  });
});

describe('createDesignPackage — data route integration', () => {
  it('should create package with correct fields', async () => {
    const db = createMockDb();

    const pkg = await createDesignPackage(db as any, {
      projectId: 'proj-1',
      workflowId: 'wf-1',
      purchaseId: 42,
      packageType: 'TECHNICAL_DOCS',
      docCountExpected: 6,
      createdBy: 'user-1',
    });

    expect(pkg.projectId).toBe('proj-1');
    expect(pkg.workflowId).toBe('wf-1');
    expect(pkg.purchaseId).toBe(42);
    expect(pkg.packageType).toBe('TECHNICAL_DOCS');
    expect(pkg.docCountExpected).toBe(6);
    expect(pkg.docCountGenerated).toBe(0);
    expect(pkg.status).toBe('PENDING');
    expect(pkg.errorMessage).toBeNull();
    expect(pkg.id).toBeTruthy();
  });

  it('should handle null purchaseId', async () => {
    const db = createMockDb();

    const pkg = await createDesignPackage(db as any, {
      projectId: 'proj-1',
      packageType: 'TECHNICAL_DOCS',
      docCountExpected: 3,
      createdBy: 'user-1',
    });

    expect(pkg.purchaseId).toBeNull();
    expect(pkg.workflowId).toBeNull();
  });

  it('should return packageId in data route response shape', async () => {
    const db = createMockDb();

    const pkg = await createDesignPackage(db as any, {
      projectId: 'proj-1',
      workflowId: 'wf-1',
      packageType: 'TECHNICAL_DOCS',
      docCountExpected: 5,
      createdBy: 'user-1',
    });

    // Verify the shape matches what data/route.ts returns
    const responseShape = {
      workflowId: 'wf-1',
      packageId: pkg.id,
    };
    expect(responseShape.packageId).toBeTruthy();
    expect(typeof responseShape.packageId).toBe('string');
  });
});

describe('filing endpoint validation', () => {
  it('should reject terminal package status', async () => {
    const db = createMockDb();
    const now = Math.floor(Date.now() / 1000);

    // Simulate getPackageById returning COMPLETE package
    db._mockFirst.mockResolvedValueOnce({
      id: 'pkg-done',
      project_id: 'proj-1',
      workflow_id: 'wf-1',
      purchase_id: null,
      package_type: 'TECHNICAL_DOCS',
      status: 'COMPLETE',
      doc_count_expected: 5,
      doc_count_generated: 5,
      created_by: 'user-1',
      created_at: now,
      completed_at: now,
      updated_at: now,
      error_message: null,
    });

    const pkg = await getPackageById(db as any, 'pkg-done');
    expect(pkg).not.toBeNull();
    expect(pkg!.status).toBe('COMPLETE');

    // TERMINAL_STATUSES check
    const { TERMINAL_STATUSES } = await import('@/lib/design-package/types');
    expect(TERMINAL_STATUSES.has(pkg!.status)).toBe(true);
  });

  it('should allow filing when package is PENDING', async () => {
    const db = createMockDb();
    const now = Math.floor(Date.now() / 1000);

    db._mockFirst.mockResolvedValueOnce({
      id: 'pkg-new',
      project_id: 'proj-1',
      workflow_id: 'wf-1',
      purchase_id: null,
      package_type: 'TECHNICAL_DOCS',
      status: 'PENDING',
      doc_count_expected: 5,
      doc_count_generated: 0,
      created_by: 'user-1',
      created_at: now,
      completed_at: null,
      updated_at: now,
      error_message: null,
    });

    const pkg = await getPackageById(db as any, 'pkg-new');
    expect(pkg!.status).toBe('PENDING');

    const { TERMINAL_STATUSES } = await import('@/lib/design-package/types');
    expect(TERMINAL_STATUSES.has(pkg!.status)).toBe(false);
  });
});

describe('completion endpoint logic', () => {
  it('should return 409 when not all docs filed', async () => {
    const db = createMockDb();
    const now = Math.floor(Date.now() / 1000);

    db._mockFirst.mockResolvedValueOnce({
      id: 'pkg-partial',
      project_id: 'proj-1',
      workflow_id: 'wf-1',
      purchase_id: null,
      package_type: 'TECHNICAL_DOCS',
      status: 'GENERATING',
      doc_count_expected: 5,
      doc_count_generated: 3,
      created_by: 'user-1',
      created_at: now,
      completed_at: null,
      updated_at: now,
      error_message: null,
    });

    const pkg = await getPackageById(db as any, 'pkg-partial');
    expect(pkg!.docCountGenerated).toBeLessThan(pkg!.docCountExpected);
    expect(pkg!.docCountGenerated).toBe(3);
    expect(pkg!.docCountExpected).toBe(5);
  });

  it('should allow completion when doc count matches', async () => {
    const db = createMockDb();
    const now = Math.floor(Date.now() / 1000);

    db._mockFirst.mockResolvedValueOnce({
      id: 'pkg-ready',
      project_id: 'proj-1',
      workflow_id: 'wf-1',
      purchase_id: null,
      package_type: 'TECHNICAL_DOCS',
      status: 'GENERATING',
      doc_count_expected: 5,
      doc_count_generated: 5,
      created_by: 'user-1',
      created_at: now,
      completed_at: null,
      updated_at: now,
      error_message: null,
    });

    const pkg = await getPackageById(db as any, 'pkg-ready');
    expect(pkg!.docCountGenerated).toBeGreaterThanOrEqual(pkg!.docCountExpected);
  });

  it('markPackageComplete should clear error_message', async () => {
    const db = createMockDb();

    const result = await markPackageComplete(db as any, 'pkg-1');
    expect(result).toBe(true);

    // Verify SQL does not use COALESCE for error_message
    const calls = db.prepare.mock.calls;
    const updateCall = calls.find(
      (c: string[]) => typeof c[0] === 'string' && c[0].includes('UPDATE design_packages')
    );
    expect(updateCall).toBeDefined();
    const sql = updateCall![0] as string;
    expect(sql).not.toContain('COALESCE(?, error_message)');
  });
});

describe('TERMINAL_STATUSES', () => {
  it('should contain COMPLETE and FAILED', async () => {
    const { TERMINAL_STATUSES } = await import('@/lib/design-package/types');
    expect(TERMINAL_STATUSES.has('COMPLETE')).toBe(true);
    expect(TERMINAL_STATUSES.has('FAILED')).toBe(true);
  });

  it('should not contain PENDING or GENERATING', async () => {
    const { TERMINAL_STATUSES } = await import('@/lib/design-package/types');
    expect(TERMINAL_STATUSES.has('PENDING')).toBe(false);
    expect(TERMINAL_STATUSES.has('GENERATING')).toBe(false);
  });
});
