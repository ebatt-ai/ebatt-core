/**
 * EBATT-257 Sprint 2 — POST /api/v1/projects/[id]/drawings (§4.2).
 *
 * The side-effecting second half of the two-round-trip "generate drawings"
 * flow. The BROWSER renders the three Design Studio register documents (FLOOR /
 * ELEVATION_2D / FLOOR3D) to PDF — the server cannot (`@react-pdf/renderer`'s
 * `renderToBuffer` does not run on Workers, `.claude/rules/project-stack.md:53`,
 * which was the production HTTP 500 root cause). This route INGESTS those
 * browser-rendered bytes over multipart `FormData` and performs every
 * server-authoritative step unchanged: persist each at status S0 (watermarked)
 * through the EBATT-214 save primitive, persist the compose input to R2
 * (EBATT-254), and PATCH the project's `drawingSet` reference.
 *
 * Wire change vs EBATT-252: the body is now multipart, not JSON. The doc
 * numbers are assigned authoritatively inside `saveGeneratedDocument`; this
 * route renders and peeks nothing; it composes the reconstructed input only to
 * learn which documents the set issues (EBATT-758). `expectedDocNumbers`
 * (the prepare-route peek) is compared to the saved number only to surface a
 * per-document `numberMismatch` so the client can re-render that one sheet and
 * re-save it as a pro-upgrade (re-save mode below).
 *
 * Flow (§4.2 / Sprint 2 plan):
 *   1. readEnv() (DB + PROJECT_DOCS R2) → 503 if either binding missing.
 *   2. authenticateRequest → {tenantId, userId} (401 on miss).
 *   3. Content-length pre-guard vs MAX_UPLOAD_BYTES → 413 (mirror
 *      doc-register/save/route.ts:108).
 *   4. request.formData() in try/catch → 400.
 *   5. Parse + validate `composeInput` (requestSchema) → 400; parse
 *      `expectedDocNumbers` (best-effort, default {}); read isProUpgrade /
 *      parentDocRegisterId.
 *   6. Tenant- AND owner-scoped project SELECT → 404 (one response for
 *      cross-tenant, unowned and absent projects; EBATT-505).
 *   7. Reconstruct the FULL ComposeDrawingSetInput from composeInput + the
 *      project row (projectName/projectCode, revisions:[]) IDENTICALLY to the
 *      prepare route, then hashDrawingInputs — so the save-side hash matches the
 *      prepare-side hash (the R2 key / drawingSet.inputsHash must not diverge),
 *      and composeDrawingSet → issuedDocOrder.
 *   8. Save loop over the ISSUED documents (full mode requires every issued pdf_*
 *      part; a part for a type the set does not issue is never read; re-save
 *      mode processes only present parts). SaveValidationError → 400.
 *   9. Full mode only: best-effort R2 persist of the compose input under
 *      drawingInputKey, then patchProjectContext({ drawingSet }) with EXACTLY
 *      the 5 strict DrawingSetRef keys.
 */
import { NextRequest } from 'next/server';
import { apiError, apiSuccess } from '@/lib/api/response';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { saveGeneratedDocument, SaveValidationError } from '@/lib/doc-register/save';
import { patchProjectContext } from '@/lib/project-context/queries';
import { drawingInputKey } from '@/lib/packages/drawing-source';
import { MAX_UPLOAD_BYTES } from '@/lib/doc-register/storage';
import { composeDrawingSet, hashDrawingInputs, type ComposeDrawingSetInput } from '@/lib/drawings/sheet-composer';
import { getSelectedBatteryReviewStatus, storedBatteryId } from '@/lib/batteries/review-status-lookup';
import { requestSchema, issuedDocOrder, type DrawingDocType } from './_shared';
import type { DrawingSetRef } from '@/lib/project-context/types';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface RouteEnv {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

function readEnv(): RouteEnv | undefined {
  return (globalThis as unknown as Record<symbol, { env: RouteEnv }>)[
    Symbol.for('__cloudflare-context__')
  ]?.env;
}

interface SavedDrawing {
  docType: DrawingDocType;
  docRegisterId: string;
  docNumber: string;
  revisionLetter: string;
  numberMismatch: boolean;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const env = readEnv();
  if (!env?.DB || !env?.PROJECT_DOCS) {
    return apiError('internal_error', 'Service temporarily unavailable', { status: 503 });
  }

  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError('authentication_error', auth.error, { status: auth.status });
  }

  const { id } = await params;
  const { tenantId, userId } = auth.context;

  // Pre-parse size guard (formData() would read the whole body otherwise).
  // In tests the header is usually absent → '0' → no-op (safe).
  const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > MAX_UPLOAD_BYTES) {
    return apiError(
      'validation_error',
      `File too large. Maximum is ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB`,
      { status: 413 },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return apiError('validation_error', 'Invalid multipart form data', { status: 400 });
  }

  // composeInput: the prepare request body, re-validated. Never trusted for
  // tenant/project — only for re-deriving the inputs hash + R2 persist.
  let composeJson: unknown;
  try {
    composeJson = JSON.parse(String(form.get('composeInput') ?? ''));
  } catch {
    return apiError('validation_error', 'Invalid composeInput JSON', { status: 400 });
  }
  const parsedBody = requestSchema.safeParse(composeJson);
  if (!parsedBody.success) {
    return apiError('validation_error', 'Invalid request body', {
      status: 400,
      details: { issues: parsedBody.error.issues },
    });
  }
  const input = parsedBody.data;

  // expectedDocNumbers: the prepare-route peek. Best-effort — compared to the
  // saved number to flag a stale title block; a malformed value just yields {}.
  let expected: Partial<Record<DrawingDocType, string>> = {};
  try {
    const raw = form.get('expectedDocNumbers');
    if (raw) expected = JSON.parse(String(raw));
  } catch {
    expected = {};
  }

  const isProUpgrade = form.get('isProUpgrade') === 'true';
  const parentDocRegisterId = form.get('parentDocRegisterId');
  const parentId = typeof parentDocRegisterId === 'string' ? parentDocRegisterId : undefined;

  try {
    // Tenant- AND owner-scoped existence check → one 404 for cross-tenant,
    // unowned and absent projects alike (no leak). EBATT-505: the user_id
    // predicate is new; without it any authenticated caller in the tenant
    // reached saveGeneratedDocument with another user's project id.
    // project_code feeds the title block + doc numbers.
    const project = await env.DB.prepare(
      `SELECT id, name, project_code, selected_battery_json FROM project_contexts
        WHERE id = ? AND tenant_id = ? AND user_id = ?`,
    )
      .bind(id, tenantId, userId)
      .first<{
        id: string;
        name: string;
        project_code: string | null;
        selected_battery_json: string | null;
      }>();
    if (!project) {
      return apiError('validation_error', 'Project not found', { status: 404 });
    }

    // EBATT-719 (A2): read the selected catalogue battery's status now, under the caller's tenant.
    // requestSchema has already stripped any client-sent value, so this is the only writer of the key.
    // null = the project names no catalogue battery → the key is OMITTED, never null (hash invariant §4.6).
    const batteryReviewStatus = await getSelectedBatteryReviewStatus(
      env,
      tenantId,
      storedBatteryId(project.selected_battery_json),
    );

    // Reconstruct the FULL compose input IDENTICALLY to the prepare route
    // (prepare/route.ts:125-139) before hashing — so the save-side inputsHash
    // matches prepare's. Do NOT hash the raw client JSON.
    const composeInput: ComposeDrawingSetInput = {
      systemData: input.systemData,
      room: input.room,
      electrical: input.electrical,
      issueDate: input.issueDate,
      ...(input.rack !== undefined ? { rack: input.rack } : {}),
      ...(input.equipment !== undefined ? { equipment: input.equipment } : {}),
      ...(input.distribution !== undefined ? { distribution: input.distribution } : {}),
      ...(batteryReviewStatus ? { batteryReviewStatus } : {}),
      projectName: project.name,
      projectCode: project.project_code,
      revisions: [],
    };

    const inputsHash = await hashDrawingInputs(composeInput);

    const drawings: SavedDrawing[] = [];
    const docIdByType: Partial<Record<DrawingDocType, string>> = {};

    // EBATT-758 (DL-7): file exactly the documents the composed set issues. A FLOOR3D part from a client that
    // still renders it is never read when the set issues no FLOOR3D, so no empty 3D document is filed.
    const issued = issuedDocOrder(composeDrawingSet(composeInput));
    // Sequential (not Promise.all): ordered writes + doc-number determinism.
    for (const { docType, titleLabel } of issued) {
      const file = form.get(`pdf_${docType}`);

      if (!(file instanceof File)) {
        // Full mode requires every issued part. Re-save mode processes only the
        // present part(s), so a missing one is skipped (not an error).
        if (isProUpgrade) continue;
        return apiError('validation_error', `Missing pdf_${docType}`, { status: 400 });
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        return apiError(
          'validation_error',
          `File too large. Maximum is ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB`,
          { status: 413 },
        );
      }

      try {
        const saved = await saveGeneratedDocument({
          db: env.DB,
          r2: env.PROJECT_DOCS,
          tenantId,
          userId,
          projectId: id,
          docType,
          pdfBytes: await file.arrayBuffer(),
          status: 'S0',
          isPro: false,
          title: `${titleLabel} — ${project.name}`,
          ...(isProUpgrade ? { isProUpgrade: true, parentDocRegisterId: parentId } : {}),
        });

        drawings.push({
          docType,
          docRegisterId: saved.docRegisterId,
          docNumber: saved.docNumber,
          revisionLetter: saved.revisionLetter,
          numberMismatch: saved.docNumber !== expected[docType],
        });
        docIdByType[docType] = saved.docRegisterId;
      } catch (err) {
        if (err instanceof SaveValidationError) {
          return apiError('validation_error', err.message, { status: 400 });
        }
        throw err;
      }
    }

    // Full mode only: the R2 input persist + drawingSet PATCH. A re-save
    // (isProUpgrade) reuses the parent docRegisterId — drawingSet is unchanged
    // and the input hash is identical — so re-persisting would be a redundant
    // idempotent write; skip it.
    if (!isProUpgrade) {
      // EBATT-254: persist the exact compose input so the package-upgrade bundle
      // can re-render later. Best-effort — a failed write must never break the
      // save (the loader degrades to null).
      try {
        await env.PROJECT_DOCS.put(drawingInputKey(id, inputsHash), JSON.stringify(composeInput));
      } catch (err) {
        console.error('[drawings] failed to persist compose input to R2', err);
      }

      // Persist the drawing set — EXACTLY the 5 strict keys of DrawingSetRef.
      // generatedAt is the explicit issue timestamp (never Date.now).
      const drawingSet: DrawingSetRef = {
        floorDocId: docIdByType.FLOOR ?? null,
        elevationDocId: docIdByType.ELEVATION_2D ?? null,
        floor3dDocId: docIdByType.FLOOR3D ?? null,
        generatedAt: input.issueDate,
        inputsHash,
      };
      await patchProjectContext(env.DB, id, userId, { drawingSet });
    }

    return apiSuccess(
      { drawings, inputsHash, generatedAt: input.issueDate },
      { standard: 'EBATT-257' },
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'drawings_compile_error',
        projectId: id,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError('internal_error', 'Failed to compile drawings', { status: 500 });
  }
}
