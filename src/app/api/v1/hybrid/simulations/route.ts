/**
 * POST /api/v1/hybrid/simulations — Create and run a hybrid simulation
 * GET  /api/v1/hybrid/simulations — List user's simulations
 *
 * PUBLIC — no login required (2f0c278b). Auth is optional; unauthenticated
 * callers are recorded under userId 'anonymous' so results still persist to D1.
 * Abuse of POST is bounded by the per-userId in-memory rate limiter below;
 * GET is unmetered (it returns at most 50 rows, scoped by the caller's org rule
 * (EBATT-681; signed-out callers see only `'anonymous'` rows), and
 * listSimulations selects no contact_* columns).
 * Simulation runs synchronously (~50-200ms).
 * EBATT-101 Sprint 2.
 */

import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import {
  createSimulationSchema,
  simulationQuerySchema,
} from '@/lib/hybrid-calculator/schemas';
import {
  createSimulation,
  listSimulations,
  markSimulationRunning,
  updateSimulationResult,
  failSimulation,
} from '@/lib/hybrid-calculator/queries';
import { storeSimulationOutput } from '@/lib/hybrid-calculator/storage';
import { runSimulation } from '@/lib/hybrid-calculator/engine/chron-sim';
import { BatteryFitError } from '@/lib/hybrid-calculator/engine/sim-helpers';
import { getCloudflareEnv, isLocalDev, DEV_MODE_MESSAGE } from '@/lib/cloudflare-env';
import { projectScope, orgIdForInsert, type ProjectScopeInput } from '@/lib/data/project-scope';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

// ── Rate limiter (per-user, in-memory) ────────────────────────────────────

const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(userId);

  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(userId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }

  if (bucket.count >= RATE_LIMIT_MAX) {
    return false;
  }

  bucket.count++;
  return true;
}

// ── Env ────────────────────────────────────────────────────────────────────

interface Env {
  DB: D1Database;
  WORKFLOW_OUTPUTS: R2Bucket;
}

// ── POST ────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest): Promise<Response> {
  const startMs = Date.now();
  const env = getCloudflareEnv<Env>();
  if (!env?.DB || !env?.WORKFLOW_OUTPUTS) {
    return apiError('internal_error', isLocalDev() ? DEV_MODE_MESSAGE : 'Service temporarily unavailable', { status: 503 });
  }

  // Auth (optional — anonymous users get limited functionality)
  const auth = await authenticateRequest(request, env).catch(() => null);
  const userId = (auth && auth.success) ? auth.context.userId : 'anonymous';
  const who: ProjectScopeInput = auth && auth.success ? projectScope(auth.context) : 'anonymous';

  // Rate limit
  if (!checkRateLimit(userId)) {
    return apiError('rate_limit_exceeded', 'Simulation rate limit exceeded (10/hour). Please wait before running more simulations.', { status: 429 });
  }

  // Validate body
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON body', { status: 400 });
  }

  const parsed = createSimulationSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('validation_error', 'Invalid simulation parameters', {
      status: 400,
      details: { issues: parsed.error.issues },
    });
  }

  const data = parsed.data;
  const seed = data.seed ?? Math.floor(Math.random() * 2 ** 31);

  // Build engine input
  const simulationInput = {
    system: {
      topology: data.topology as 1 | 2 | 3 | 4,
      controlMode: data.controlMode as 1 | 2 | 3 | 4,
      latitude: data.latitude,
    },
    load: data.load,
    pv: data.pv,
    battery: data.battery,
    generator: data.generator,
    inverter: data.inverter,
    seed,
  };

  // Create D1 record
  let simId: string;
  try {
    simId = await createSimulation(env.DB, {
      userId,
      projectWorkflowId: data.projectWorkflowId,
      topology: simulationInput.system.topology,
      controlMode: simulationInput.system.controlMode,
      latitude: data.latitude,
      seed,
      inputJson: JSON.stringify(simulationInput),
    }, orgIdForInsert(who));
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return apiError('internal_error', `Failed to create simulation record: ${msg}`, { status: 500 });
  }

  // Run engine synchronously
  try {
    await markSimulationRunning(env.DB, simId);

    const output = runSimulation(simulationInput);

    // Store full output in R2
    const r2Key = await storeSimulationOutput(env.WORKFLOW_OUTPUTS, simId, output);

    // Update D1 with summary + r2Key
    await updateSimulationResult(env.DB, simId, output.summary, r2Key);

    return apiSuccess(
      {
        id: simId,
        status: 'completed',
        summary: output.summary,
      },
      {
        standard: 'EBATT-101',
        responseTimeMs: Date.now() - startMs,
      },
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Simulation engine error';
    await failSimulation(env.DB, simId, msg).catch(() => {
      /* best-effort D1 update */
    });
    if (err instanceof BatteryFitError) {
      return apiError('validation_error', msg, {
        status: 400,
        details: { issues: [{ code: 'custom', path: ['battery'], message: msg }] },
      });
    }
    return apiError('internal_error', `Simulation failed: ${msg}`, { status: 500 });
  }
}

// ── GET ─────────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest): Promise<Response> {
  const env = getCloudflareEnv<Env>();
  if (!env?.DB) {
    return apiError('internal_error', isLocalDev() ? DEV_MODE_MESSAGE : 'Service temporarily unavailable', { status: 503 });
  }

  // Auth (optional)
  const authGet = await authenticateRequest(request, env).catch(() => null);
  const whoGet: ProjectScopeInput = authGet && authGet.success
    ? projectScope(authGet.context)
    : 'anonymous';

  // Parse query params
  const url = new URL(request.url);
  const queryParsed = simulationQuerySchema.safeParse({
    projectWorkflowId: url.searchParams.get('projectWorkflowId') ?? undefined,
  });
  if (!queryParsed.success) {
    return apiError('validation_error', 'Invalid query parameters', { status: 400 });
  }

  try {
    const simulations = await listSimulations(
      env.DB,
      whoGet,
      queryParsed.data.projectWorkflowId,
    );

    return apiSuccess({ simulations }, { standard: 'EBATT-101' });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return apiError('internal_error', `Failed to list simulations: ${msg}`, { status: 500 });
  }
}
