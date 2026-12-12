/**
 * POST /api/v1/hybrid/cost-analysis — Run cost analysis on a completed simulation
 * GET  /api/v1/hybrid/cost-analysis?simulationId=X — Same (convenience)
 *
 * PUBLIC, scope-scoped (EBATT-640, BF-3; EBATT-681). Auth is OPTIONAL: the
 * caller resolves to the session's scope (EBATT-681 org rule: the creator, or
 * a member of the acting org per `project_access`), or the shared 'anonymous'
 * id for a signed-out caller (the simulations/[id] GET pattern), and only a
 * simulation visible to that scope is loaded; any other id gets the same 404
 * as an unknown one. This keeps the signed-out results page working for
 * 'anonymous' simulations.
 * Loads simulation from D1 + output from R2, runs computeCosts(), returns
 * full cost breakdown. EBATT-107 Sprint 2.
 *
 * EBATT-227 Sprint 2 extends the response with the resolver's `attributions`,
 * `overallConfidence`, `resolvedCountry`, `resolvedRegion`, and the
 * `detectedFromProjectContext` flag. Country is resolved with priority:
 * explicit query param → `project_contexts.location_json.country` (joined
 * via `hybrid_simulations.project_context_id`) → null. Pre-existing fields
 * are preserved verbatim per FR-cost-10.
 */

import { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { projectScope, type ProjectScopeInput } from '@/lib/data/project-scope';
import { getOwnedSimulationRow } from '@/lib/hybrid-calculator/queries';
import { retrieveSimulationOutput } from '@/lib/hybrid-calculator/storage';
import {
  computeCosts,
  computeComponentCosts,
  computeAnnualOperatingCosts,
  getBatteryReplacementYears,
  resolveCostConfig,
  normaliseRegionCode,
  costAnalysisRequestSchema,
} from '@/lib/hybrid-calculator/cost-model';
import type { CostModelConfig } from '@/lib/hybrid-calculator/cost-model';
import type { SimulationInput } from '@/lib/hybrid-calculator/engine/types';
import { getCloudflareEnv, isLocalDev, DEV_MODE_MESSAGE } from '@/lib/cloudflare-env';
import { resolveTenant } from '@/lib/api/tenant';
import { siteVendorScope } from '@/lib/quotes/site-vendor-scope';
import type { D1Database, R2Bucket, KVNamespace } from '@/lib/cloudflare-types';
import type {
  VendorListingCategory,
  VendorPriceType,
} from '@/lib/vendor-listings/types';

export const dynamic = 'force-dynamic';

/**
 * EBATT-229a Sprint 2: anonymised supplier card projection appended to the
 * cost-analysis response. Joined to `manufacturers` for `manufacturerName`.
 * Contact info is deliberately omitted — vendors expose contact only through
 * the lead-unlock flow (POST /api/v1/vendor-leads/[id]/unlock).
 */
export interface VendorListingSummary {
  id: string;
  manufacturerId: number;
  manufacturerName: string;
  category: VendorListingCategory;
  productName: string;
  brand: string | null;
  priceAmount: number | null;
  priceCurrency: string;
  priceType: VendorPriceType;
  certifications: string[];
  leadTimeDays: number | null;
  warrantyYears: number | null;
}

interface LocalSupplierRow {
  id: string;
  manufacturer_id: number;
  manufacturer_name: string;
  category: VendorListingCategory;
  product_name: string;
  brand: string | null;
  price_amount: number | null;
  price_currency: string;
  price_type: VendorPriceType;
  certifications_json: string | null;
  lead_time_days: number | null;
  warranty_years: number | null;
}

async function fetchLocalSuppliers(
  db: D1Database,
  countryCode: string,
  regionCode: string | null,
  siteVendors: readonly number[] | null,
): Promise<VendorListingSummary[]> {
  // EBATT-896 (BS_S3): a siteVendorOnly site lists only its owner org's manufacturers.
  if (siteVendors !== null && siteVendors.length === 0) return [];
  const vendorClause =
    siteVendors === null ? "" : `AND vl.manufacturer_id IN (${siteVendors.map(() => "?").join(", ")})`;
  const result = await db
    .prepare(
      `SELECT vl.id,
              vl.manufacturer_id,
              m.name AS manufacturer_name,
              vl.category,
              vl.product_name,
              vl.brand,
              vl.price_amount,
              vl.price_currency,
              vl.price_type,
              vl.certifications_json,
              vl.lead_time_days,
              vl.warranty_years
         FROM vendor_listings vl
         JOIN manufacturers m ON m.id = vl.manufacturer_id
        WHERE vl.status = 'active'
          AND vl.available = 1
          AND vl.deleted_at IS NULL
          AND vl.country_code = ?
          AND (? IS NULL OR vl.region_code = ?)
          ${vendorClause}
        ORDER BY vl.updated_at DESC
        LIMIT 10`,
    )
    .bind(countryCode, regionCode, regionCode, ...(siteVendors ?? []))
    .all<LocalSupplierRow>();
  return (result.results ?? []).map((row) => ({
    id: row.id,
    manufacturerId: row.manufacturer_id,
    manufacturerName: row.manufacturer_name,
    category: row.category,
    productName: row.product_name,
    brand: row.brand,
    priceAmount: row.price_amount,
    priceCurrency: row.price_currency,
    priceType: row.price_type,
    certifications: row.certifications_json
      ? (JSON.parse(row.certifications_json) as string[])
      : [],
    leadTimeDays: row.lead_time_days,
    warrantyYears: row.warranty_years,
  }));
}

interface Env {
  DB: D1Database;
  WORKFLOW_OUTPUTS: R2Bucket;
  AI_CACHE?: KVNamespace;
}

/**
 * Resolve country/region from project context when no explicit query param
 * was supplied. Returns null country when the simulation has no linked
 * project context or the context's `location_json.country` is null.
 */
async function detectCountryFromProjectContext(
  db: D1Database,
  simulationId: string,
): Promise<{ country: string | null; region: string | null }> {
  const simRow = await db
    .prepare('SELECT project_context_id FROM hybrid_simulations WHERE id = ?')
    .bind(simulationId)
    .first<{ project_context_id: string | null }>();

  if (!simRow?.project_context_id) {
    return { country: null, region: null };
  }

  const ctxRow = await db
    .prepare('SELECT location_json FROM project_contexts WHERE id = ?')
    .bind(simRow.project_context_id)
    .first<{ location_json: string | null }>();

  if (!ctxRow?.location_json) {
    return { country: null, region: null };
  }

  let location: { country?: string | null; region?: string | null };
  try {
    location = JSON.parse(ctxRow.location_json) as typeof location;
  } catch {
    return { country: null, region: null };
  }

  const country = location.country ?? null;
  const region = country ? normaliseRegionCode(country, location.region ?? null) : null;
  return { country, region };
}

/**
 * Resolve the caller's scope the way simulations/[id]/route.ts does (#618): the
 * session's scope (EBATT-681 org rule: creator, or the acting org per
 * `project_access`), or the shared 'anonymous' id for a signed-out caller.
 */
async function resolveRequester(request: NextRequest, env: Env): Promise<ProjectScopeInput> {
  const auth = await authenticateRequest(request, env).catch(() => null);
  return auth && auth.success ? projectScope(auth.context) : 'anonymous';
}

/**
 * Core cost analysis logic shared by POST and GET handlers.
 */
async function runCostAnalysis(
  env: Env,
  simulationId: string,
  requester: ProjectScopeInput,
  regionId?: string,
  configOverrides?: Partial<CostModelConfig>,
  countryCodeOverride?: string | null,
  regionCodeOverride?: string | null,
  siteVendors: readonly number[] | null = null,
): Promise<Response> {
  // EBATT-640/681: load only a simulation visible to the requester's scope;
  // not-visible and unknown ids share this 404 (uniform denial).
  const simulation = await getOwnedSimulationRow(env.DB, simulationId, requester);
  if (!simulation) {
    return apiError('validation_error', 'Simulation not found', { status: 404 });
  }

  // Must be complete
  if (simulation.status !== 'completed') {
    return apiError('validation_error', 'Simulation has not completed — cost analysis requires a completed simulation', { status: 400 });
  }

  // Load r2_key from D1
  const row = await env.DB
    .prepare('SELECT r2_key, input_json FROM hybrid_simulations WHERE id = ?')
    .bind(simulationId)
    .first<{ r2_key: string | null; input_json: string | null }>();

  if (!row?.r2_key) {
    return apiError('internal_error', 'Simulation output not available in storage', { status: 500 });
  }

  // Load full output from R2
  const output = await retrieveSimulationOutput(env.WORKFLOW_OUTPUTS, row.r2_key);
  if (!output) {
    return apiError('internal_error', 'Failed to retrieve simulation output from storage', { status: 500 });
  }

  // Parse input_json
  let input: SimulationInput;
  try {
    input = JSON.parse(row.input_json ?? '{}') as SimulationInput;
  } catch {
    return apiError('internal_error', 'Failed to parse simulation input data', { status: 500 });
  }

  // Resolve country: explicit query param > project_context join > null.
  let resolvedCountry: string | null = countryCodeOverride ?? null;
  let resolvedRegion: string | null = regionCodeOverride ?? null;
  let detectedFromProjectContext = false;

  if (!resolvedCountry) {
    const detected = await detectCountryFromProjectContext(env.DB, simulationId);
    if (detected.country) {
      resolvedCountry = detected.country;
      resolvedRegion = detected.region;
      detectedFromProjectContext = true;
    }
  }

  // Run the layered resolver.
  const resolved = await resolveCostConfig(env.DB, env.AI_CACHE ?? null, {
    countryCode: resolvedCountry,
    regionCode: resolvedRegion,
    regionId: regionId ?? 'global',
  });

  const config: CostModelConfig = configOverrides
    ? { ...resolved.config, ...configOverrides }
    : resolved.config;

  // Run cost analysis
  const costResult = computeCosts(config, input, output.summary);
  const componentCosts = computeComponentCosts(input, config);
  const annualCosts = computeAnnualOperatingCosts(input, output.summary, config, componentCosts);
  const batteryReplacementYears = getBatteryReplacementYears(config);

  const warnings: string[] = [];
  if (output.summary.totalEnergyDemand <= 0) {
    warnings.push('Zero demand — LCOE is not meaningful for this simulation');
  }

  // EBATT-229a Sprint 2: anonymised supplier list for the resolved region.
  const localSuppliers: VendorListingSummary[] = resolvedCountry
    ? await fetchLocalSuppliers(env.DB, resolvedCountry, resolvedRegion, siteVendors)
    : [];

  return apiSuccess(
    {
      costResult,
      componentCosts,
      annualCosts,
      config,
      batteryReplacementYears,
      regionId: regionId ?? 'global',
      simulationId,
      attributions: resolved.attributions,
      overallConfidence: resolved.overallConfidence,
      resolvedCountry,
      resolvedRegion,
      detectedFromProjectContext,
      localSuppliers,
      ...(warnings.length > 0 ? { warnings } : {}),
    },
    { standard: 'EBATT-107' },
  );
}

// ── POST ────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest): Promise<Response> {
  const env = getCloudflareEnv<Env>();
  if (!env?.DB || !env?.WORKFLOW_OUTPUTS) {
    return apiError('internal_error', isLocalDev() ? DEV_MODE_MESSAGE : 'Service temporarily unavailable', { status: 503 });
  }

  // Validate body
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON body', { status: 400 });
  }

  const parsed = costAnalysisRequestSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('validation_error', 'Invalid cost analysis parameters', {
      status: 400,
      details: { issues: parsed.error.issues },
    });
  }

  const requester = await resolveRequester(request, env);

  try {
    const siteVendors = await siteVendorScope(env.DB, await resolveTenant(request, env));
    return await runCostAnalysis(
      env,
      parsed.data.simulationId,
      requester,
      parsed.data.regionId,
      parsed.data.configOverrides as Partial<CostModelConfig> | undefined,
      parsed.data.countryCode ?? null,
      parsed.data.regionCode ?? null,
      siteVendors,
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return apiError('internal_error', `Cost analysis failed: ${msg}`, { status: 500 });
  }
}

// ── GET ─────────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest): Promise<Response> {
  const env = getCloudflareEnv<Env>();
  if (!env?.DB || !env?.WORKFLOW_OUTPUTS) {
    return apiError('internal_error', isLocalDev() ? DEV_MODE_MESSAGE : 'Service temporarily unavailable', { status: 503 });
  }

  const url = new URL(request.url);
  const simulationId = url.searchParams.get('simulationId');
  if (!simulationId) {
    return apiError('validation_error', 'simulationId query parameter is required', { status: 400 });
  }

  const regionId = url.searchParams.get('regionId') ?? undefined;
  const countryCode = url.searchParams.get('countryCode');
  const regionCode = url.searchParams.get('regionCode');

  const requester = await resolveRequester(request, env);

  try {
    const siteVendors = await siteVendorScope(env.DB, await resolveTenant(request, env));
    return await runCostAnalysis(env, simulationId, requester, regionId, undefined, countryCode, regionCode, siteVendors);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return apiError('internal_error', `Cost analysis failed: ${msg}`, { status: 500 });
  }
}
