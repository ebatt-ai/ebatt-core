/**
 * POST /api/v1/packages/closeout — Assemble full project closeout package.
 * GET  /api/v1/packages/closeout?jobId=X — Poll async job status.
 *
 * Auth-gated. Project ownership enforced via project_contexts
 * (the canonical project key; re-keyed from legacy project_workflows in EBATT-332 Sprint 1).
 * EBATT-029C Sprint 3.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { apiError, apiSuccess } from '@/lib/api/response';
import {
  getDocFilesForPackage,
  buildManifest,
  assemblePackageZip,
  buildRegisterCsvs,
  createJob,
  completeJob,
  failJob,
  getJob,
} from '@/lib/packages';
import type { ManifestChainParams } from '@/lib/packages';
import { verifyEventChainForUser, getLatestEventHash } from '@/lib/doc-register/event-ledger';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

const postSchema = z.object({
  projectId: z.string().uuid(),
});

const getSchema = z.object({
  jobId: z.string().uuid(),
});

/** Size thresholds for async path. */
const MAX_SYNC_SIZE_BYTES = 100 * 1024 * 1024; // 100MB
const MAX_SYNC_DOC_COUNT = 30;

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for('__cloudflare-context__')]
      ?.env as Env;
    if (!env?.DB) {
      return apiError('internal_error', 'Service temporarily unavailable', {
        status: 503,
        requestId,
      });
    }
    if (!env?.PROJECT_DOCS) {
      return apiError('internal_error', 'Storage not configured', {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const body = await request.json().catch(() => null);
    if (!body) {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const parsed = postSchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', 'Invalid projectId', { requestId });
    }

    const { projectId } = parsed.data;

    const ownsProject = await verifyProjectContextOwnership(
      env.DB, auth.context.tenantId, projectId, auth.context.userId,
    );
    if (!ownsProject) {
      return apiError('authorization_error', 'Project not found or access denied', {
        status: 403, requestId,
      });
    }

    // Gather all project documents
    const docs = await getDocFilesForPackage(env.DB, projectId);
    if (docs.length === 0) {
      return apiError('validation_error', 'No documents found in project register', {
        status: 400, requestId,
      });
    }

    // Verify event chain integrity — ownership-scoped at the query layer (EBATT-513).
    // Arguments mirror the verifyProjectContextOwnership call at :86-88.
    const chainResult = await verifyEventChainForUser(
      env.DB, auth.context.tenantId, projectId, auth.context.userId,
    );
    const latestHash = await getLatestEventHash(env.DB, projectId);
    const chainParams: ManifestChainParams = {
      eventChainValid: chainResult.valid,
      latestEventHash: latestHash,
    };

    // Build register CSVs
    const registerCsvs = await buildRegisterCsvs(env.DB, projectId);

    // Build manifest
    const manifest = buildManifest(
      projectId,
      'FULL_PROJECT',
      docs,
      Array.from(registerCsvs.keys()),
      chainParams,
    );

    // Check if async path needed (large project)
    const totalSize = docs.reduce((sum, d) => sum + d.fileSizeBytes, 0);
    const isLarge = totalSize > MAX_SYNC_SIZE_BYTES || docs.length > MAX_SYNC_DOC_COUNT;

    if (isLarge) {
      // Create job row for tracking, but still do sync assembly for MVP
      const job = await createJob(env.DB, {
        projectId,
        packageType: 'FULL_PROJECT',
        totalFiles: docs.length,
        createdBy: auth.context.userId,
      });

      try {
        const zip = await assemblePackageZip(env.PROJECT_DOCS, manifest, registerCsvs);

        await completeJob(env.DB, job.id, `closeout/${projectId}/${job.id}.zip`);

        return new Response(zip.buffer as ArrayBuffer, {
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': `attachment; filename="closeout-package.zip"`,
            'Content-Length': String(zip.byteLength),
            'Cache-Control': 'no-store',
            'X-Job-Id': job.id,
          },
        });
      } catch (assemblyError) {
        await failJob(
          env.DB, job.id,
          assemblyError instanceof Error ? assemblyError.message : 'Assembly failed',
        );
        throw assemblyError;
      }
    }

    // Sync assembly for normal-sized projects
    const zip = await assemblePackageZip(env.PROJECT_DOCS, manifest, registerCsvs);

    return new Response(zip.buffer as ArrayBuffer, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="closeout-package.zip"`,
        'Content-Length': String(zip.byteLength),
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'closeout_package_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for('__cloudflare-context__')]
      ?.env as Env;
    if (!env?.DB) {
      return apiError('internal_error', 'Service temporarily unavailable', {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const url = new URL(request.url);
    const jobId = url.searchParams.get('jobId');

    const parsed = getSchema.safeParse({ jobId });
    if (!parsed.success) {
      return apiError('validation_error', 'Missing or invalid jobId query parameter', {
        requestId,
      });
    }

    const job = await getJob(env.DB, parsed.data.jobId);
    if (!job) {
      return apiError('validation_error', 'Job not found', {
        status: 404, requestId,
      });
    }

    // Verify the requesting user owns the job's project
    const ownsProject = await verifyProjectContextOwnership(
      env.DB, auth.context.tenantId, job.projectId, auth.context.userId,
    );
    if (!ownsProject) {
      return apiError('authorization_error', 'Job not found or access denied', {
        status: 403, requestId,
      });
    }

    return apiSuccess(
      {
        job: {
          id: job.id,
          status: job.status,
          totalFiles: job.totalFiles,
          processedFiles: job.processedFiles,
          errorMessage: job.errorMessage,
          createdAt: job.createdAt,
          completedAt: job.completedAt,
        },
      },
      { standard: 'EBATT-029C', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'closeout_job_status_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
