/**
 * POST /api/v1/admin/testimonials/[id]/decision — the operator's approve / decline / take-down
 * (EBATT-967, SPEC §4.2.2). Order (C15): switch and home tenant before auth; then the
 * operator-organisation admin check; then the id, the JSON body and the conditional transition.
 * A decision never writes the words, the byline or the features; approve re-checks the stored hash.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { decideTestimonial, testimonialAdminGate } from "@/lib/testimonials/operator";

export const dynamic = "force-dynamic";

const MAX_ID_LENGTH = 64;
const bodySchema = z.object({
  action: z.enum(["approve", "decline", "take_down"]),
}).strict();

/** The decision body is validated before any write (SPEC §4.2.2). */
async function parseAction(
  request: NextRequest,
  requestId: string,
): Promise<{ action: "approve" | "decline" | "take_down" } | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("validation_error", "Invalid JSON body", { requestId });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "Invalid request body", {
      requestId,
      details: {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }
  return parsed.data;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const gate = await testimonialAdminGate(request);
  if (!gate.allowed) {
    return apiError(gate.status === 503 ? "internal_error" : "validation_error", gate.message, {
      status: gate.status,
      requestId,
    });
  }
  const auth = await authenticateRequest(request, { DB: gate.db });
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, {
      status: authorization.status,
      requestId,
    });
  }
  const { id } = await params;
  if (id.length < 1 || id.length > MAX_ID_LENGTH) {
    return apiError("validation_error", "Testimonial not found", { status: 404, requestId });
  }
  const parsed = await parseAction(request, requestId);
  if (parsed instanceof Response) return parsed;
  const outcome = await decideTestimonial(
    gate.db,
    auth.context.tenantId,
    id,
    parsed.action,
    auth.context.userId,
  );
  if (!outcome.ok) {
    if (outcome.reason === "not_found") {
      return apiError("validation_error", "Testimonial not found", { status: 404, requestId });
    }
    if (outcome.reason === "hash_mismatch") {
      return apiError(
        "validation_error",
        "These words changed after they were sent. Not approved.",
        { status: 409, requestId },
      );
    }
    return apiError("validation_error", "This testimonial is not awaiting that decision.", {
      status: 409,
      requestId,
    });
  }
  return apiSuccess(
    { testimonial: { id, status: outcome.status } },
    { standard: "EBATT-967", requestId },
  );
}
