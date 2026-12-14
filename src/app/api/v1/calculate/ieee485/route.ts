/**
 * POST /api/v1/calculate/ieee485
 * Battery sizing calculation endpoint: IEEE 485-2020 for lead-acid/VLA/NiCd,
 * eBatt LFP-1 (ADR-077) for a lithium result.
 */
import { NextRequest, type NextResponse } from "next/server";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { D1Database } from "@/lib/cloudflare-types";
import {
  consumeAnonCalcQuota,
  ANON_CALC_FREE_USES,
  type AnonQuotaVerdict,
} from "@/lib/quota/anon-calc-quota";
import { getBatteryById } from "@/lib/batteries/queries";
import { getBatteryCurrentMap } from "@/lib/batteries/current-map-read";
import { batteryVisibilityForTenantId } from "@/lib/batteries/visibility";
import type { LithiumCurrentMapInput } from "@/lib/calculations/shared/ieee485-lithium-result";
import {
  resolveConstructionClass,
  type ClassResolution,
} from "@/lib/calculations/shared/class-resolution";
import {
  deriveDatasheetCurve,
  type DatasheetCurve,
} from "@/lib/calculations/server/tables/kt-datasheet-derive";
import { resolveEndOfDischargeVoltage } from "@/lib/calculations/shared/voltage-window-inputs";
import { resolveDesignMargin } from "@/lib/calculations/shared/lithium-defaults";
import { lfpStandardLabel } from "@/lib/calculations/shared/constants-public";
import { LithiumSizingInputError, type LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";
import {
  NicadSizingInputError,
  type NicadPlateType,
} from "@/lib/calculations/shared/nicad-method";
import { resolveNicadPlateType } from "@/lib/calculations/server/nicad/plate-type";
import { scheduleBackground } from "@/lib/schedule-background";
import { recordUsageEvent, usageContextFromAuth } from "@/lib/usage/record";
import { isSyntheticRequest } from "@/lib/usage/synthetic";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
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

    // Authenticate (anon-allowed). Hard failures — CORS 403, bad API key 401,
    // API-key 429 — propagate unchanged (auth-middleware.ts:211-215).
    const auth = await authenticateRequestAllowAnon(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // Captured up front so the helper below does not depend on control-flow
    // narrowing surviving into a closure.
    const anonId = auth.anon ? auth.context.anonId : null;
    const anonCookieToSet = auth.anon ? auth.anonCookieToSet : undefined;
    let quota: AnonQuotaVerdict | null = null;

    /**
     * Attach the anon Set-Cookie and quota headers to EVERY post-auth response.
     * Spec §2.1: a response that omits the cookie makes the next request mint a
     * fresh anon id, so the quota silently never engages. That includes the
     * validation-error exits, not just the 200 and the 429. The pre-auth 503 and
     * the outer catch are deliberately not wrapped — `auth` is not in scope there.
     */
    const withAnonHeaders = (res: NextResponse): NextResponse => {
      if (anonCookieToSet) res.headers.append("Set-Cookie", anonCookieToSet);
      if (quota) {
        res.headers.set("X-Anon-Quota-Limit", String(quota.limit));
        res.headers.set("X-Anon-Quota-Remaining", String(quota.remaining));
      }
      return res;
    };

    // Anonymous callers spend a durable free-use quota. Session and API-key
    // callers are unmetered here (API keys have their own limiter). Consumed
    // BEFORE body parse so a malformed body cannot probe the engine for free.
    if (anonId) {
      quota = await consumeAnonCalcQuota(env.DB, anonId, "ieee485");
      if (!quota.allowed) {
        return withAnonHeaders(
          apiError(
            "rate_limit_exceeded",
            `Free calculator limit reached (${ANON_CALC_FREE_USES} calculations). Sign up to continue.`,
            { status: 429, requestId },
          ),
        );
      }
    }

    // Parse and validate input
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return withAnonHeaders(
        apiError("validation_error", "Invalid JSON in request body", {
          requestId,
        }),
      );
    }

    const validation = ieee485InputSchema.safeParse(body);
    if (!validation.success) {
      return withAnonHeaders(
        apiError("validation_error", "Input validation failed", {
          requestId,
          details: {
            issues: validation.error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
        }),
      );
    }

    const {
      loads,
      batteryType,
      temperature,
      designMargin,
      systemVoltage,
      agingFactor,
      endOfDischargeVoltage,
      equalizeVoltage,
      minOperatingVoltage,
      maxChargeVoltage,
      cableVoltageDrop,
      batteryId,
      lithium,
    } = validation.data;

    // ADR-077 (EBATT-912). The schema no longer defaults `designMargin`; the
    // per-chemistry resolver owns it. `designMarginSource` is "default" only
    // when the request omitted the field.
    const resolvedDesignMargin = resolveDesignMargin(batteryType, designMargin);

    // EBATT-454 (P23b3). Resolve the construction class HERE, at the layer that
    // has an error channel. `inferConstructionClass` throws by design (DP-37)
    // and the engine is a pure function with no error return, so an
    // uncatalogued family reaching the engine would surface as an HTTP 500 on a
    // paid calculator. `resolveConstructionClass` is the degrade wrapper
    // EBATT-452 shipped inert; this is the item that supplies it an identity.
    //
    // The read is server-side and keyed on an id (spec §4.4, NORMATIVE): the
    // client never sends a curve, a model name, or a class, because those rows
    // determine a number a customer procures against.
    let classResolution: ClassResolution = { cls: "unknown", basis: "no-model" };
    // EBATT-455 (P23c) Sprint 3. Declared OUTSIDE the block so the call site
    // below can read it; `undefined` is the no-model / refusal value and is
    // byte-identical to every release before this one.
    let datasheetCurve: DatasheetCurve | undefined;
    // EBATT-964 Sprint 5: the NiCd plate type resolved from the row this block
    // already loads. `undefined` for every non-NiCd chemistry and every path
    // without a loaded row, so the engine's `"unknown"` default applies.
    let nicadPlateType: NicadPlateType | undefined;
    // EBATT-977: the stored current map, read only for a visible lithium catalogue battery.
    let currentMap: LithiumCurrentMapInput | undefined;
    if (batteryId !== undefined) {
      // EBATT-BUGFIX-1531: the tenant's catalog_scope decides which rows it can read.
      const visibility = await batteryVisibilityForTenantId(auth.context.tenantId, env);
      const found = await getBatteryById(env.DB, visibility, batteryId);
      // A miss is NOT an error. An id this tenant cannot see must size exactly
      // like no id at all: same status, same body shape, no existence signal.
      // Never 404 a calculation on a catalogue lookup.
      classResolution = found
        ? resolveConstructionClass(found.battery.model_name)
        : { cls: "unknown", basis: "no-model" };

      // EBATT-455 (P23c) §4.5. The `discharge_rates` this read ALREADY returns
      // and currently discards — zero extra D1 round trips (SPEC §7.1).
      //
      // The EODV is the EFFECTIVE one, not the raw optional: passing
      // `endOfDischargeVoltage` alone would key the curve to a different voltage
      // than the engine runs at whenever the caller omits it, and a Kt curve is
      // keyed to ONE minimum cell voltage (ADR-016 (g)).
      if (found) {
        // EBATT-964 Sprint 5: exact-string plate-type map from the row the
        // visibility-scoped read already returned — no extra D1 read, and no
        // guess from the model name. `unknown` sizes on the most cautious curve.
        if (batteryType === "nicad") {
          nicadPlateType = resolveNicadPlateType(
            found.battery.manufacturer,
            found.battery.product_range,
          );
        }
        const derived = deriveDatasheetCurve(
          batteryType,
          found.discharge_rates,
          resolveEndOfDischargeVoltage(batteryType, endOfDischargeVoltage),
          // EBATT-946 S3: the printed 5-hour (C5) rated capacity, the Annex C C.1
          // denominator for NiCd. Ignored for every lead-acid chemistry.
          found.battery.nominal_capacity_ah,
        );
        // A refusal is NOT an error and is NOT surfaced: the fallback result is
        // the envelope-governed one the caller would have received anyway, and it
        // carries no false claim. Never 4xx a calculation on catalogue data
        // coverage (SPEC Journey C).
        if (derived.ok) datasheetCurve = derived.curve;
        if (batteryType === "lithium") {
          const cells = await getBatteryCurrentMap(env.DB, batteryId);
          if (cells.length > 0) currentMap = { cells, moduleAh: found.battery.nominal_capacity_ah };
        }
      }
    }
    const lithiumQuery: (LithiumSizingQuery & { currentMap?: LithiumCurrentMapInput }) | undefined =
      batteryType === "lithium"
        ? {
            ...(lithium ?? {}),
            designMarginSource: designMargin === undefined ? "default" : "entered",
            ...(currentMap === undefined ? {} : { currentMap }),
          }
        : undefined;
    // Run calculation
    const result = calculateIEEE485BatterySize(
      loads,
      batteryType,
      temperature,
      resolvedDesignMargin,
      systemVoltage,
      // #638: the public API was lossy in the same way the AI tool was — no
      // caller could override the chemistry aging factor. Optional, so an
      // existing client that omits it gets byte-identical behaviour.
      agingFactor,
      // EBATT-441 / ADR-019. Already admissibility-checked by the
      // `ieee485InputSchema` superRefine above, which is the engine's stated
      // precondition. A body carrying none of these sends four `undefined`s and
      // `cableVoltageDrop: 0`, which `hasAnyVoltageWindowInput` treats as
      // "omitted" — byte-identical behaviour for every existing client.
      {
        endOfDischargeVoltage,
        equalizeVoltage,
        minOperatingVoltage,
        maxChargeVoltage,
        cableVoltageDrop,
      },
      classResolution.cls, // 8th positional param (engine-ieee485.ts:479)
      // EBATT-454 Sprint 3: the basis, so the engine can disclose a degraded
      // resolution in its own note channel. Emitted by the engine, never
      // appended here — `generateComplianceNotes` is the single owner of
      // `complianceNotes` and a route-side append would be a claim with no
      // engine effect (.claude/rules/quality-gates.md, Claim ↔ Effect Parity).
      classResolution.basis,
      // EBATT-455 (P23c) Sprint 3: the 10th positional arg
      // (engine-ieee485.ts:645). `undefined` — the no-model path, a tenant
      // miss, and every derivation refusal — short-circuits `resolveKtAt`'s
      // TIER 1 on `curve !== undefined`, so no period can take the datasheet
      // tier and the result is byte-identical to `ccab3500`.
      datasheetCurve,
      // ADR-077 (EBATT-912): the 11th positional parameter
      // (engine-ieee485.ts:764). `undefined` for every non-lithium chemistry,
      // exactly as before this sprint.
      lithiumQuery,
      // EBATT-964 Sprint 5: the 12th positional parameter. `undefined` for every
      // non-NiCd chemistry, a tenant miss and no `batteryId` — the engine's
      // `"unknown"` default then sizes on the most cautious pocket curve.
      nicadPlateType,
    );

    if (!result) {
      return withAnonHeaders(
        apiError("validation_error", "Calculation returned no result. Check input data.", {
          requestId,
        }),
      );
    }

    const responseTimeMs = Math.round(performance.now() - startTime);

    // One usage event after a real success; never awaited (EBATT-883 A1).
    scheduleBackground(
      recordUsageEvent(env.DB, {
        ...usageContextFromAuth(auth),
        kind: "calc.ieee485",
        synthetic: isSyntheticRequest(request.headers),
      }),
      "usage_event_schedule_failed",
    );

    return withAnonHeaders(
      apiSuccess(result, {
        standard: result.lithiumSizing ? lfpStandardLabel(result.lithiumSizing.methodVersion) : "IEEE 485-2020",
        requestId,
        responseTimeMs,
      }),
    );
  } catch (error) {
    // ADR-077 amendment rule 5: an engine input refusal is a 400, not a 500.
    if (error instanceof LithiumSizingInputError) {
      return apiError("validation_error", error.message, { requestId });
    }
    // EBATT-964 Sprint 5: a NiCd refusal (below -20 °C, sintered below 20 °C,
    // or a non-finite section sum) is the same class of client input refusal.
    if (error instanceof NicadSizingInputError) {
      return apiError("validation_error", error.message, { requestId });
    }
    console.error(JSON.stringify({
      event: "ieee485_calculation_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
