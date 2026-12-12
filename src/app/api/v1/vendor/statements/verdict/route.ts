import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { isVendorStatementsEnabled } from "@/lib/statements/switch";
import { resolveStatementVendor } from "@/lib/statements/vendor-auth";
import { findOwnLine, upsertVerdict } from "@/lib/statements/verdicts";
import {
  STATEMENT_QUOTE_KINDS, STATEMENT_VERDICTS, STATEMENT_REASON_MAX_CHARS,
} from "@/lib/statements/types";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database }

function getEnv(): Env | undefined {
  return (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
}

const bodySchema = z.object({
  quoteKind: z.enum(STATEMENT_QUOTE_KINDS),
  quoteRef: z.string().min(1).max(128),
  verdict: z.enum(STATEMENT_VERDICTS),
  reason: z.string().max(STATEMENT_REASON_MAX_CHARS).optional(),
}).superRefine((value, ctx) => {
  if (value.verdict === "challenged" && (value.reason ?? "").trim() === "") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ["reason"], message: "a challenge requires a reason",
    });
  }
});

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  if (!isVendorStatementsEnabled()) {
    return apiError("validation_error", "Not found", { status: 404, requestId });
  }
  const env = getEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const auth = await resolveStatementVendor(request, env);
  if (!auth.ok) {
    return apiError(auth.status === 401 ? "authentication_error" : "validation_error", auth.error,
      { status: auth.status, requestId });
  }
  if (!auth.principal.canDecide) {
    return apiError("authorization_error", "Read-only vendor role", { status: 403, requestId });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return apiError("validation_error", "Invalid request body", { requestId });
  }
  const line = await findOwnLine(
    env.DB, auth.principal.vendor, parsed.data.quoteKind, parsed.data.quoteRef,
  );
  if (line === null) {
    return apiError("validation_error", "Not found", { status: 404, requestId });
  }
  const view = await upsertVerdict(
    env.DB, line, parsed.data.verdict, parsed.data.reason ?? null, auth.principal.actorRef,
  );
  if (view === null) {
    return apiError("validation_error", "Not found", { status: 404, requestId });
  }
  return apiSuccess(
    { quoteKind: line.quoteKind, quoteRef: line.quoteRef, ...view },
    { standard: "EBATT-884", requestId },
  );
}
