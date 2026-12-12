/**
 * Package job CRUD for async assembly tracking (EBATT-029C Sprint 2).
 * Maps package_jobs D1 rows to typed PackageJob objects.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  PackageType,
  PackageJobStatus,
  PackageJobRow,
  PackageJob,
} from './types';

function mapJobRow(row: PackageJobRow): PackageJob {
  return {
    id: row.id,
    projectId: row.project_id,
    packageType: row.package_type as PackageType,
    status: row.status as PackageJobStatus,
    totalFiles: row.total_files,
    processedFiles: row.processed_files,
    r2Key: row.r2_key,
    errorMessage: row.error_message,
    createdBy: row.created_by,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

/** Create a new PENDING package job. Returns the mapped job. */
export async function createJob(
  db: D1Database,
  params: {
    projectId: string;
    packageType: PackageType;
    totalFiles: number;
    createdBy: string;
  },
): Promise<PackageJob> {
  const id = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO package_jobs (id, project_id, package_type, total_files, created_by)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(id, params.projectId, params.packageType, params.totalFiles, params.createdBy)
    .run();

  return {
    id,
    projectId: params.projectId,
    packageType: params.packageType,
    status: 'PENDING',
    totalFiles: params.totalFiles,
    processedFiles: 0,
    r2Key: null,
    errorMessage: null,
    createdBy: params.createdBy,
    createdAt: Math.floor(Date.now() / 1000),
    completedAt: null,
  };
}

/** Update job progress (increment processed_files count). Skips terminal jobs. */
export async function updateJobProgress(
  db: D1Database,
  jobId: string,
  processedFiles: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE package_jobs SET processed_files = ?, status = 'PROCESSING'
       WHERE id = ? AND status NOT IN ('COMPLETE', 'FAILED')`,
    )
    .bind(processedFiles, jobId)
    .run();
}

/** Mark job as COMPLETE with the R2 key of the assembled package. */
export async function completeJob(
  db: D1Database,
  jobId: string,
  r2Key: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE package_jobs SET status = 'COMPLETE', r2_key = ?, completed_at = unixepoch()
       WHERE id = ?`,
    )
    .bind(r2Key, jobId)
    .run();
}

/** Mark job as FAILED with an error message. */
export async function failJob(
  db: D1Database,
  jobId: string,
  errorMessage: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE package_jobs SET status = 'FAILED', error_message = ?, completed_at = unixepoch()
       WHERE id = ?`,
    )
    .bind(errorMessage, jobId)
    .run();
}

/** Get a package job by ID. Returns null if not found. */
export async function getJob(
  db: D1Database,
  jobId: string,
): Promise<PackageJob | null> {
  const row = await db
    .prepare('SELECT * FROM package_jobs WHERE id = ?')
    .bind(jobId)
    .first<PackageJobRow>();

  return row ? mapJobRow(row) : null;
}

/** List jobs for a project, ordered by creation time descending. */
export async function listJobsForProject(
  db: D1Database,
  projectId: string,
): Promise<PackageJob[]> {
  const { results } = await db
    .prepare('SELECT * FROM package_jobs WHERE project_id = ? ORDER BY created_at DESC')
    .bind(projectId)
    .all<PackageJobRow>();

  return (results ?? []).map(mapJobRow);
}
