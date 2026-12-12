/**
 * Route tests for GET /api/v1/project-documents/[id]/extraction-status
 * (EBATT-290 Sprint 5). Ported from tag ebatt-220-reference and re-keyed from
 * tenant/doc_id/version_id to user/upload_id scoping to match the shipped Sprint
 * 4 route. The route reads the cf-context global inside the handler, so a single
 * top-level `import { GET }` is safe (no per-test dynamic import). All six branch
 * cases (T1-T6) are kept — the file is under the 200-line cap, so the planned T6
 * fallback drop was not needed.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: vi.fn(),
}));

import { authenticateRequest } from '@/lib/api/auth-middleware';
import { GET } from '@/app/api/v1/project-documents/[id]/extraction-status/route';

const mockAuth = vi.mocked(authenticateRequest);

interface FakeRow {
  id: string;
  upload_id: string;
  status: 'pending' | 'extracting' | 'review' | 'error';
  project_type: string | null;
  extracted_params: string | null;
  extraction_confidence: number | null;
  routed_to: string | null;
  error_message: string | null;
  created_at: number;
  updated_at: number;
  __userId: string;
}

const dbState: { rows: FakeRow[] } = { rows: [] };

// Fake D1: the route binds (uploadId, userId) in that order, ORDER BY
// created_at DESC LIMIT 1. The user-scope filter (__userId === userId) is the
// route's access-control boundary — exercised by T4.
const mockDb = {
  prepare: vi.fn((_sql: string) => ({
    bind: (uploadId: string, userId: string) => ({
      first: vi.fn().mockImplementation(() =>
        Promise.resolve(
          dbState.rows
            .filter((r) => r.upload_id === uploadId && r.__userId === userId)
            .sort((a, b) => b.created_at - a.created_at)[0] ?? null,
        ),
      ),
    }),
  })),
};

function setupCfContext(): void {
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] =
    { env: { DB: mockDb } };
}

function clearCfContext(): void {
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ];
}

// The route only reads auth.context.userId, so a minimal context is enough.
function authSuccess(userId: string): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: { userId },
  } as unknown as Awaited<ReturnType<typeof authenticateRequest>>);
}

function authFailure(): void {
  mockAuth.mockResolvedValue({
    success: false,
    error: 'Authentication required',
    status: 401,
  } as unknown as Awaited<ReturnType<typeof authenticateRequest>>);
}

function makeRequest(uploadId: string): NextRequest {
  return new NextRequest(
    `https://ebatt.ai/api/v1/project-documents/${uploadId}/extraction-status`,
    { method: 'GET' },
  );
}

function row(
  over: Partial<FakeRow> & { upload_id: string; __userId: string },
): FakeRow {
  return {
    id: `extr-${over.upload_id}`, status: 'review', project_type: null,
    extracted_params: null, extraction_confidence: null, routed_to: null,
    error_message: null, created_at: 1000, updated_at: 2000, ...over,
  };
}

beforeEach(() => {
  setupCfContext();
  vi.clearAllMocks();
  dbState.rows = [];
});

afterEach(() => clearCfContext());

describe('GET /api/v1/project-documents/[id]/extraction-status', () => {
  it('T1 happy path: returns 200 with parsed result fields', async () => {
    authSuccess('user-T1');
    dbState.rows.push(row({
      upload_id: 'upload-1', __userId: 'user-T1', status: 'review',
      project_type: 'substation', extraction_confidence: 0.92,
      extracted_params: JSON.stringify({ systemVoltage: 125 }),
    }));

    const res = await GET(makeRequest('upload-1'), {
      params: Promise.resolve({ id: 'upload-1' }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.status).toBe('review');
    expect(body.result.projectType).toBe('substation');
    expect(body.result.confidence).toBe(0.92);
    expect(body.result.extractedParams).toEqual({ systemVoltage: 125 });
    expect(body.result.uploadId).toBe('upload-1');
  });

  it('T2 unauthenticated: returns 401', async () => {
    authFailure();
    const res = await GET(makeRequest('upload-1'), {
      params: Promise.resolve({ id: 'upload-1' }),
    });

    expect(res.status).toBe(401);
    expect((await res.json()).error.type).toBe('authentication_error');
  });

  it('T3 unknown uploadId: returns 404 with apiError envelope', async () => {
    authSuccess('user-T3');
    const res = await GET(makeRequest('upload-missing'), {
      params: Promise.resolve({ id: 'upload-missing' }),
    });

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe('validation_error');
  });

  it('T4 cross-user uploadId: returns 404', async () => {
    authSuccess('user-A');
    dbState.rows.push(row({
      upload_id: 'upload-of-B', __userId: 'user-B',
      project_type: 'general', extracted_params: '{}', extraction_confidence: 0.5,
    }));

    const res = await GET(makeRequest('upload-of-B'), {
      params: Promise.resolve({ id: 'upload-of-B' }),
    });

    expect(res.status).toBe(404);
  });

  it('T5 multiple extractions: returns the most recent', async () => {
    authSuccess('user-T5');
    dbState.rows.push(
      row({ upload_id: 'upload-2', __userId: 'user-T5', status: 'error',
        error_message: 'first attempt failed', created_at: 1000 }),
      row({ upload_id: 'upload-2', __userId: 'user-T5', status: 'review',
        project_type: 'data_center', extraction_confidence: 0.8,
        extracted_params: JSON.stringify({ rackKw: 12 }), created_at: 5000 }),
    );

    const res = await GET(makeRequest('upload-2'), {
      params: Promise.resolve({ id: 'upload-2' }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.status).toBe('review');
    expect(body.result.extractedParams).toEqual({ rackKw: 12 });
  });

  it('T6 extracted_params: stored JSON string returned as a parsed object', async () => {
    authSuccess('user-T6');
    const stored = JSON.stringify({ nested: { deep: 'value' }, list: [1, 2, 3] });
    dbState.rows.push(row({
      upload_id: 'upload-3', __userId: 'user-T6',
      project_type: 'general', extracted_params: stored, extraction_confidence: 0.7,
    }));

    const res = await GET(makeRequest('upload-3'), {
      params: Promise.resolve({ id: 'upload-3' }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(typeof body.result.extractedParams).toBe('object');
    expect(body.result.extractedParams).toEqual({
      nested: { deep: 'value' }, list: [1, 2, 3],
    });
  });
});
