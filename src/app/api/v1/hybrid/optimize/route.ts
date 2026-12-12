/**
 * POST /api/v1/hybrid/optimize — Run NSGA-II optimization on a completed simulation
 *
 * Auth-gated (EBATT-640, BF-3): a session or API key is required (the
 * authenticateRequest failure status, normally 401, is returned), and only a
 * simulation visible to the caller's scope (creator, or the acting org per
 * `project_access`) is loaded; any other id gets the same 404 as an unknown
 * one. The optimiser stores nothing, so this is a read and a `team` viewer may
 * run it (EBATT-681). Loads simulation input from D1, builds OptimizerConfig
 * from preset + cost overrides, calls runOptimization(), returns
 * OptimizationResult. EBATT-108 Sprint 1.
 */

import { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { getOwnedSimulationRow } from '@/lib/hybrid-calculator/queries';
import { getCloudflareEnv, isLocalDev, DEV_MODE_MESSAGE } from '@/lib/cloudflare-env';
import { projectScope } from '@/lib/data/project-scope';
import type { D1Database } from '@/lib/cloudflare-types';
import type { SimulationInput } from '@/lib/hybrid-calculator/engine/types';
import type { CostModelConfig } from '@/lib/hybrid-calculator/cost-model/types';
import { DEFAULT_COST_CONFIG } from '@/lib/hybrid-calculator/cost-model';
import { runOptimization } from '@/lib/hybrid-calculator/optimizer';
import {
  buildOptimizerConfig,
  DEFAULT_CONSTRAINTS,
} from '@/lib/hybrid-calculator/optimizer/presets';
import type {
  OptimizationPreset,
  ConstraintInputs,
} from '@/lib/hybrid-calculator/optimizer/presets';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

const VALID_PRESETS: OptimizationPreset[] = ['economy', 'reliability', 'balanced'];

export async function POST(request: NextRequest): Promise<Response> {
  const env = getCloudflareEnv<Env>();
  if (!env?.DB) {
    return apiError('internal_error', isLocalDev() ? DEV_MODE_MESSAGE : 'Service temporarily unavailable', { status: 503 });
  }

  // EBATT-640 (BF-3): a session or API key is required.
  const auth = await authenticateRequest(request, env).catch(() => null);
  if (!auth || !auth.success) {
    return apiError('authentication_error', auth?.error ?? 'Authentication required', {
      status: auth?.status ?? 401,
    });
  }

  // Parse body
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON body', { status: 400 });
  }

  if (!body || typeof body !== 'object') {
    return apiError('validation_error', 'Request body must be an object', { status: 400 });
  }

  const {
    simulationId,
    preset = 'balanced',
    costConfig: costOverrides,
    constraints: constraintOverrides,
  } = body as Record<string, unknown>;

  // Validate simulationId
  if (typeof simulationId !== 'string' || !simulationId) {
    return apiError('validation_error', 'simulationId is required', { status: 400 });
  }

  // Validate preset
  if (!VALID_PRESETS.includes(preset as OptimizationPreset)) {
    return apiError('validation_error', `preset must be one of: ${VALID_PRESETS.join(', ')}`, {
      status: 400,
    });
  }

  // Load a simulation the caller's scope can see; invisible and unknown ids share one 404.
  const row = await getOwnedSimulationRow(env.DB, simulationId, projectScope(auth.context));
  if (!row) {
    return apiError('validation_error', 'Simulation not found', { status: 404 });
  }

  if (row.status !== 'completed') {
    return apiError('validation_error', 'Simulation must be completed before optimization', {
      status: 400,
    });
  }

  // Parse input_json
  let baseInput: SimulationInput;
  try {
    baseInput = JSON.parse(row.input_json ?? '{}') as SimulationInput;
  } catch {
    return apiError('internal_error', 'Failed to parse simulation input data', { status: 500 });
  }

  // Build cost config with overrides
  const costConfig: CostModelConfig =
    costOverrides && typeof costOverrides === 'object'
      ? { ...DEFAULT_COST_CONFIG, ...(costOverrides as Partial<CostModelConfig>) }
      : DEFAULT_COST_CONFIG;

  // Build constraints
  const constraints: ConstraintInputs =
    constraintOverrides && typeof constraintOverrides === 'object'
      ? { ...DEFAULT_CONSTRAINTS, ...(constraintOverrides as Partial<ConstraintInputs>) }
      : DEFAULT_CONSTRAINTS;

  // Build optimizer config
  const config = buildOptimizerConfig(
    preset as OptimizationPreset,
    baseInput,
    costConfig,
    constraints,
  );

  // Run optimization (synchronous, CPU-intensive)
  try {
    const result = runOptimization(config, baseInput);

    return apiSuccess(
      {
        ...result,
        preset,
        simulationId,
      },
      { standard: 'EBATT-108' },
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return apiError('internal_error', `Optimization failed: ${msg}`, { status: 500 });
  }
}
