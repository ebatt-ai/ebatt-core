/**
 * GET /api/v1/publisher/standard-systems
 *   [?status=live|all|<DC_SYSTEM_STATUSES>][&batteryVoltage=<int>][&systemCode=<code>]
 *
 * A C1 publisher member lists its own catalogue rows (EBATT-677 Sprint 2, spec
 * §4.4). Default `status=live` returns pending_review + published; `all`
 * returns every version of every code (history). The organisation always comes
 * from the capability guard — a query `orgId` is not read, and unknown query
 * keys are ignored rather than refused. Auth order is EBATT-671's A3 order,
 * shared through `@/lib/dc-systems/publisher-route-auth`.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiSuccess } from "@/lib/api/response";
import {
  listPublisherSystems,
  type PublisherListFilter,
} from "@/lib/dc-systems/publisher-console-queries";
import { publisherDcSystemRowSchema } from "@/lib/dc-systems/publisher-rows";
import {
  PUBLISHER_READ_ROLES,
  resolvePublisherCaller,
  resolvePublisherEnv,
} from "@/lib/dc-systems/publisher-route-auth";
import { DC_SYSTEM_STATUSES } from "@/lib/dc-systems/types";

export const dynamic = "force-dynamic";

/** Exactly the three keys the list reads; an absent key stays undefined so the
 *  schema's defaults apply. */
const listQuerySchema = z.object({
  status: z
    .union([z.literal("live"), z.literal("all"), z.enum(DC_SYSTEM_STATUSES)])
    .default("live"),
  batteryVoltage: z.coerce.number().int().positive().optional(),
  systemCode: publisherDcSystemRowSchema.shape.system_code.optional(),
});

const READ_KEYS = ["status", "batteryVoltage", "systemCode"] as const;

/** Build the parse input from exactly the three read keys (null → undefined). */
function readQuery(params: URLSearchParams): Record<string, string> {
  const input: Record<string, string> = {};
  for (const key of READ_KEYS) {
    const value = params.get(key);
    if (value !== null) input[key] = value;
  }
  return input;
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolvePublisherEnv(requestId);
    if ("refusal" in env) return env.refusal;
    const caller = await resolvePublisherCaller(request, env, requestId, PUBLISHER_READ_ROLES);
    if ("refusal" in caller) return caller.refusal;

    const params = new URL(request.url).searchParams;
    const parsed = listQuerySchema.safeParse(readQuery(params));
    if (!parsed.success) {
      return apiError("validation_error", "Invalid publisher catalogue query", {
        requestId,
        details: {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      });
    }

    const filter: PublisherListFilter = parsed.data;
    const { rows, truncated } = await listPublisherSystems(env.DB, caller.orgId, filter);
    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { orgId: caller.orgId, filter, rows, truncated },
      { standard: "EBATT-677", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "publisher_console_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
