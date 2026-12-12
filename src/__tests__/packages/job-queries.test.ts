/**
 * Unit tests for package job queries (EBATT-029C Sprint 2 Phase 1).
 * Tests CRUD operations for the package_jobs D1 table.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createJob,
  updateJobProgress,
  completeJob,
  failJob,
  getJob,
  listJobsForProject,
} from '@/lib/packages/job-queries';
import type { PackageJobRow } from '@/lib/packages/types';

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

// --- Test data ---

const SAMPLE_JOB_ROW: PackageJobRow = {
  id: 'job-001',
  project_id: 'proj-001',
  package_type: 'FULL_PROJECT',
  status: 'PENDING',
  total_files: 10,
  processed_files: 0,
  r2_key: null,
  error_message: null,
  created_by: 'user-001',
  created_at: 1712400000,
  completed_at: null,
};

describe('job-queries', () => {
  let db: ReturnType<typeof createMockDb>['db'];
  let mockFirst: ReturnType<typeof createMockDb>['mockFirst'];
  let mockAll: ReturnType<typeof createMockDb>['mockAll'];
  let mockRun: ReturnType<typeof createMockDb>['mockRun'];
  let mockBind: ReturnType<typeof createMockDb>['mockBind'];

  beforeEach(() => {
    vi.restoreAllMocks();
    ({ db, mockFirst, mockAll, mockRun, mockBind } = createMockDb());
  });

  describe('createJob', () => {
    it('should insert a PENDING job and return mapped PackageJob', async () => {
      const result = await createJob(db as any, {
        projectId: 'proj-001',
        packageType: 'FULL_PROJECT',
        totalFiles: 10,
        createdBy: 'user-001',
      });

      expect(db.prepare).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO package_jobs'),
      );
      expect(mockBind).toHaveBeenCalledWith(
        expect.any(String), // UUID
        'proj-001',
        'FULL_PROJECT',
        10,
        'user-001',
      );
      expect(result.status).toBe('PENDING');
      expect(result.processedFiles).toBe(0);
      expect(result.r2Key).toBeNull();
      expect(result.packageType).toBe('FULL_PROJECT');
      expect(result.totalFiles).toBe(10);
    });

    it('should generate a unique UUID for the job id', async () => {
      const result = await createJob(db as any, {
        projectId: 'proj-001',
        packageType: 'SINGLE_DOC',
        totalFiles: 1,
        createdBy: 'user-001',
      });

      expect(result.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
    });
  });

  describe('updateJobProgress', () => {
    it('should update processed_files and set status to PROCESSING', async () => {
      await updateJobProgress(db as any, 'job-001', 5);

      expect(db.prepare).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE package_jobs'),
      );
      expect(db.prepare).toHaveBeenCalledWith(
        expect.stringContaining("status = 'PROCESSING'"),
      );
      expect(mockBind).toHaveBeenCalledWith(5, 'job-001');
    });

    it('should include terminal-status guard in WHERE clause', async () => {
      await updateJobProgress(db as any, 'job-001', 5);

      expect(db.prepare).toHaveBeenCalledWith(
        expect.stringContaining("status NOT IN ('COMPLETE', 'FAILED')"),
      );
    });

    it('should not update COMPLETE jobs (changes=0 from D1)', async () => {
      mockRun.mockResolvedValue({ meta: { changes: 0 } });

      await updateJobProgress(db as any, 'completed-job', 8);

      // Guard clause prevents update — no error thrown, but 0 rows changed
      expect(mockRun).toHaveBeenCalled();
      expect(db.prepare).toHaveBeenCalledWith(
        expect.stringContaining("status NOT IN ('COMPLETE', 'FAILED')"),
      );
    });
  });

  describe('completeJob', () => {
    it('should set COMPLETE status with r2_key and completed_at', async () => {
      await completeJob(db as any, 'job-001', 'packages/proj-001/closeout.zip');

      expect(db.prepare).toHaveBeenCalledWith(
        expect.stringContaining("status = 'COMPLETE'"),
      );
      expect(mockBind).toHaveBeenCalledWith(
        'packages/proj-001/closeout.zip',
        'job-001',
      );
    });
  });

  describe('failJob', () => {
    it('should set FAILED status with error_message and completed_at', async () => {
      await failJob(db as any, 'job-001', 'R2 object not found');

      expect(db.prepare).toHaveBeenCalledWith(
        expect.stringContaining("status = 'FAILED'"),
      );
      expect(mockBind).toHaveBeenCalledWith('R2 object not found', 'job-001');
    });
  });

  describe('getJob', () => {
    it('should return mapped PackageJob when found', async () => {
      mockFirst.mockResolvedValue(SAMPLE_JOB_ROW);

      const result = await getJob(db as any, 'job-001');

      expect(result).not.toBeNull();
      expect(result!.id).toBe('job-001');
      expect(result!.projectId).toBe('proj-001');
      expect(result!.packageType).toBe('FULL_PROJECT');
      expect(result!.status).toBe('PENDING');
      expect(result!.totalFiles).toBe(10);
      expect(result!.processedFiles).toBe(0);
      expect(result!.createdBy).toBe('user-001');
      expect(result!.createdAt).toBe(1712400000);
      expect(result!.completedAt).toBeNull();
    });

    it('should return null when job not found', async () => {
      mockFirst.mockResolvedValue(null);

      const result = await getJob(db as any, 'nonexistent');
      expect(result).toBeNull();
    });

    it('should map COMPLETE job with r2Key and completedAt', async () => {
      mockFirst.mockResolvedValue({
        ...SAMPLE_JOB_ROW,
        status: 'COMPLETE',
        r2_key: 'packages/proj-001/closeout.zip',
        processed_files: 10,
        completed_at: 1712403600,
      });

      const result = await getJob(db as any, 'job-001');

      expect(result!.status).toBe('COMPLETE');
      expect(result!.r2Key).toBe('packages/proj-001/closeout.zip');
      expect(result!.processedFiles).toBe(10);
      expect(result!.completedAt).toBe(1712403600);
    });
  });

  describe('listJobsForProject', () => {
    it('should return mapped jobs ordered by creation time', async () => {
      mockAll.mockResolvedValue({
        results: [
          { ...SAMPLE_JOB_ROW, id: 'job-002', created_at: 1712403600 },
          { ...SAMPLE_JOB_ROW, id: 'job-001', created_at: 1712400000 },
        ],
      });

      const results = await listJobsForProject(db as any, 'proj-001');

      expect(results).toHaveLength(2);
      expect(results[0].id).toBe('job-002');
      expect(results[1].id).toBe('job-001');
      expect(mockBind).toHaveBeenCalledWith('proj-001');
    });

    it('should return empty array when no jobs exist', async () => {
      mockAll.mockResolvedValue({ results: [] });

      const results = await listJobsForProject(db as any, 'proj-001');
      expect(results).toHaveLength(0);
    });

    it('should handle null results gracefully', async () => {
      mockAll.mockResolvedValue({ results: null });

      const results = await listJobsForProject(db as any, 'proj-001');
      expect(results).toHaveLength(0);
    });
  });
});
