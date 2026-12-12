/**
 * EBATT-257 Sprint 1 — POST /api/v1/projects/[id]/drawings/prepare (§4.1).
 *
 * The side-effect-free first half of the two-round-trip "generate drawings"
 * flow. It composes the three Design Studio register documents (FLOOR /
 * ELEVATION_2D / FLOOR3D), peeks each doc number, stamps every sheet's title
 * block, derives the idempotency hash, and returns the sheet groups so the
 * BROWSER can render them to PDF (the server cannot — `@react-pdf/renderer`'s
 * `renderToBuffer` does not run on Workers, `.claude/rules/project-stack.md:53`).
 *
 * HARD CONSTRAINT — side-effect-free. This endpoint performs NO write of any
 * kind: no `saveGeneratedDocument`, no `patchProjectContext`, no R2 `put`, and
 * it does NOT import the renderer (`renderToBuffer` / `DrawingSheetPDF`). The
 * authoritative numbering, persistence, R2 input persist and `drawingSet` PATCH
 * all happen later in the save route (Sprint 2) after the client renders.
 *
 * Flow (mirrors the save route's first half for env/auth/scope — `route.ts`):
 *   1. readEnv() (DB only — no R2 binding needed; nothing is persisted).
 *   2. authenticateRequest → {tenantId, userId}.
 *   3. Tenant- AND owner-scoped project SELECT → 404 on miss (no cross-tenant
 *      or cross-user leak; mirrors the save route's EBATT-505 predicate, #990).
 *   4. Zod-parse the body REUSING the save route's exported `requestSchema`.
 *   5. composeDrawingSet(input) → {floor, elevation, floor3d};
 *      hashDrawingInputs(input) → inputsHash.
 *   6. For each ISSUED docType (`issuedDocOrder(composed)`: a group with no
 *      sheets is no document, EBATT-758): generateDocNumber (COUNT-based peek) →
 *      stamp every sheet's titleBlock.docNumber.
 *   7. apiSuccess({ sheetsByType, docNumbers, inputsHash, status: 'S0' }).
 */
import { NextRequest } from 'next/server';
import { apiError, apiSuccess } from '@/lib/api/response';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { generateDocNumber } from '@/lib/doc-register/doc-number';
import {
  composeDrawingSet,
  hashDrawingInputs,
  type ComposeDrawingSetInput,
} from '@/lib/drawings/sheet-composer';
import { getSelectedBatteryReviewStatus, storedBatteryId } from '@/lib/batteries/review-status-lookup';
import { requestSchema, issuedDocOrder, type DrawingDocType } from '../_shared';
import type { DrawingSheet } from '@/lib/drawings/sheet-model';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface RouteEnv {
  DB: D1Database;
}

function readEnv(): RouteEnv | undefined {
  return (globalThis as unknown as Record<symbol, { env: RouteEnv }>)[
    Symbol.for('__cloudflare-context__')
  ]?.env;
}

/** Stamp the resolved doc number into every sheet's title block (in place). */
function stampDocNumber(sheets: DrawingSheet[], docNumber: string): void {
  for (const sheet of sheets) {
    sheet.titleBlock.docNumber = docNumber;
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const env = readEnv();
  if (!env?.DB) {
    return apiError('internal_error', 'Service temporarily unavailable', { status: 503 });
  }

  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError('authentication_error', auth.error, { status: auth.status });
  }

  const { id } = await params;
  const { tenantId, userId } = auth.context;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON body', { status: 400 });
  }

  const parsedBody = requestSchema.safeParse(body);
  if (!parsedBody.success) {
    return apiError('validation_error', 'Invalid request body', {
      status: 400,
      details: { issues: parsedBody.error.issues },
    });
  }
  const input = parsedBody.data;

  try {
    // Tenant- AND owner-scoped existence check → one 404 for cross-tenant,
    // unowned and absent projects alike (no leak). #990: the user_id predicate
    // mirrors EBATT-505's save route; without it any authenticated caller in
    // the tenant could compose and peek doc numbers on another user's project.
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
      // Mirrors the save route (F1): revision history not yet derived from
      // doc_versions — issue at rev A. The save route is authoritative.
      revisions: [],
    };

    const composed = composeDrawingSet(composeInput);
    const inputsHash = await hashDrawingInputs(composeInput);

    const sheetsByType: Record<DrawingDocType, DrawingSheet[]> = {
      FLOOR: composed.floor,
      ELEVATION_2D: composed.elevation,
      FLOOR3D: composed.floor3d,
    };

    // Peek (NOT reserve) a number for each ISSUED document (EBATT-758: a group with no sheets is no document)
    // and stamp it into the title block, in deterministic order. generateDocNumber is a COUNT(*)+1 read — no write.
    // Under a concurrent same-type save the peeked number can later diverge from
    // the authoritative saved number; the save route (Sprint 2) reconciles that.
    const docNumbers: Partial<Record<DrawingDocType, string>> = {};
    for (const { docType } of issuedDocOrder(composed)) {
      const { docNumber } = await generateDocNumber({ db: env.DB, tenantId, projectId: id, docType });
      stampDocNumber(sheetsByType[docType], docNumber);
      docNumbers[docType] = docNumber;
    }

    return apiSuccess(
      { sheetsByType, docNumbers, inputsHash, status: 'S0' as const },
      { standard: 'EBATT-257' },
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'drawings_prepare_error',
        projectId: id,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError('internal_error', 'Failed to prepare drawings', { status: 500 });
  }
}
