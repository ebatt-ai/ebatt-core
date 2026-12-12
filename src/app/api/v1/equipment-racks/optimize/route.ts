/**
 * POST /api/v1/equipment-racks/optimize
 * RU-slotting rack elevations: ranked 19″ equipment-rack layouts for a demand of
 * explicit RU panels plus rectifier modules derived from a kW figure (EBATT-582;
 * ADR-023).
 *
 * Anon-allowed and METERED (plan decision D3), unlike /api/v1/racks/optimize,
 * which is anon-allowed but free: an anonymous caller spends one unit of the
 * `equipmentrack` scope per call. Session and API-key callers spend no quota.
 * Mirrors src/app/api/v1/spatial/optimize/route.ts (EBATT-386).
 *
 * The module count derives from the caller's kW and is a design aid, not a
 * procurement figure. DCSC attribution attaches when the result is displayed
 * (DSC-P4).
 */
import { NextRequest, type NextResponse } from "next/server";
import type { z } from "zod";
import { authenticateRequestAllowAnon, requestTenant } from "@/lib/api/auth-middleware";
import { tenantCatalogScope } from "@/lib/api/tenant";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  ruSlottingBodySchema,
  ruSlottingComponentIds,
} from "@/lib/calculations/shared/ru-slotting-schemas";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import type { EquipmentRackProfile } from "@/lib/calculations/shared/ru-slotting-types";
import {
  checkRuSlottingInputs,
  type RuInputIssueCode,
} from "@/lib/calculations/server/engine-ru-demand";
import { optimizeRuSlotting } from "@/lib/calculations/server/engine-ru-slotting";
import { getComponentsByIds } from "@/lib/components/queries";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  consumeAnonCalcQuota,
  type AnonQuotaVerdict,
} from "@/lib/quota/anon-calc-quota";
import { scheduleBackground } from "@/lib/schedule-background";
import { recordUsageEvent, usageContextFromAuth } from "@/lib/usage/record";
import { isSyntheticRequest } from "@/lib/usage/synthetic";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const ISSUE_MESSAGES: Record<RuInputIssueCode, string> = {
  unknown_component: "Unknown component id(s) for this tenant",
  wrong_component_class: "Component used in the wrong role (modules and sub-racks go in demand.derived)",
  component_incomplete: "Component lacks data the engine needs",
};

/** Zod issues in the envelope shape the sibling routes return. */
function validationIssues(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
}

/** Requested profiles in HOUSE order: request order never changes the enumeration. */
function resolveProfiles(ids: readonly string[] | undefined): EquipmentRackProfile[] {
  return EQUIPMENT_RACK_PROFILES.filter((p) => ids?.includes(p.id) ?? true);
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    // Hard failures (CORS 403, bad API key 401, API-key 429) propagate unchanged.
    const auth = await authenticateRequestAllowAnon(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    const anonId = auth.anon ? auth.context.anonId : null;
    const anonCookieToSet = auth.anon ? auth.anonCookieToSet : undefined;
    let quota: AnonQuotaVerdict | null = null;

    /** Cookie + quota headers on EVERY post-auth response (see spatial/optimize). */
    const withAnonHeaders = (res: NextResponse): NextResponse => {
      if (anonCookieToSet) res.headers.append("Set-Cookie", anonCookieToSet);
      if (quota) {
        res.headers.set("X-Anon-Quota-Limit", String(quota.limit));
        res.headers.set("X-Anon-Quota-Remaining", String(quota.remaining));
      }
      return res;
    };

    // Consumed BEFORE body parse so a malformed body cannot probe the engine for free.
    if (anonId) {
      quota = await consumeAnonCalcQuota(env.DB, anonId, "equipmentrack");
      if (!quota.allowed) {
        return withAnonHeaders(apiError(
          "rate_limit_exceeded",
          // The verdict's limit, NOT a module constant: keeps the header and the copy true.
          `Free rack elevation limit reached (${quota.limit} runs). Sign in to continue.`,
          { status: 429, requestId },
        ));
      }
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return withAnonHeaders(apiError("validation_error", "Invalid JSON body", { requestId }));
    }

    const parsed = ruSlottingBodySchema.safeParse(body);
    if (!parsed.success) {
      return withAnonHeaders(apiError("validation_error", "Invalid rack elevation input", {
        requestId,
        details: { issues: validationIssues(parsed.error) },
      }));
    }

    const { profileIds, demand, rules, maxCandidates } = parsed.data;
    const tenant = requestTenant(auth);
    const components = await getComponentsByIds(
      env.DB, tenant.id, ruSlottingComponentIds(parsed.data), tenantCatalogScope(tenant), "site",
    );
    // Not returned = not visible on this site (scope rule or the site owner's overlay) OR dropped
    // as unmappable: a 400, never a 500.
    // Checked before the engine, which throws RangeError on any input issue.
    const issue = checkRuSlottingInputs(demand, components);
    if (issue) {
      return withAnonHeaders(apiError("validation_error", ISSUE_MESSAGES[issue.code], {
        requestId,
        details: { code: issue.code, componentIds: issue.componentIds },
      }));
    }

    const profiles = resolveProfiles(profileIds);
    // An all-pruned request is still a 200 with candidates: [].
    const result = optimizeRuSlotting({ profiles, components, demand, rules, maxCandidates });

    // One usage event after a real success; never awaited (EBATT-883 A1).
    scheduleBackground(
      recordUsageEvent(env.DB, {
        ...usageContextFromAuth(auth),
        kind: "calc.equipmentrack",
        synthetic: isSyntheticRequest(request.headers),
      }),
      "usage_event_schedule_failed",
    );

    return withAnonHeaders(apiSuccess(result, {
      standard: "ADR-023",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    }));
  } catch (error) {
    console.error(JSON.stringify({
      event: "equipment_rack_optimize_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
