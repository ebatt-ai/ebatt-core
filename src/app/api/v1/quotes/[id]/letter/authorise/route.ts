/**
 * POST /api/v1/quotes/:id/letter/authorise — the Letter of Intent authorise boundary
 * (EBATT-870 Sprint 5; EBATT-874 Sprint 2 adds R-3).
 *
 * The route owns HTTP only: it gates on the owner switch, authenticates, parses a JSON body,
 * loads the letter context, resolves the winning vendor's email (R-3), wraps the right accept core
 * in a callback and hands both to `authoriseLetter`. The core re-renders the displayed body, checks
 * the posted hash, calls the accept once (whose batch also stores the letter) and reads the row
 * back. After a successful accept it sends the vendor and buyer notices; a notification failure is
 * logged and never changes the response (EBATT-874 Sprint 6). SPEC amendment 2 keeps the body in
 * JSON, never the URL; the response mappers live in `letter-authorise-responses.ts` so this file
 * stays under the project's 300-line cap.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError } from "@/lib/api/response";
import { isLetterOfIntentEnabled } from "@/lib/quotes/letter-switch";
import { loadLetterContext } from "@/lib/quotes/letter-data";
import {
  alertVendorEmailMissing,
  sendAuthorisedLetterNotices,
} from "@/lib/quotes/letter-email";
import { sendLosingBidderNotices } from "@/lib/quotes/letter-bidder-notice";
import type { AcceptToken } from "@/lib/quotes/letter-store";
import { authoriseLetter, type LetterAccept } from "@/lib/quotes/letter-authorise";
import { acceptQuoteResponse } from "@/lib/quotes/acceptance-queries";
import { acceptGenericQuote } from "@/lib/ee-bridge/quotes";
import type { LetterContext } from "@/lib/quotes/letter-of-intent";
import type { D1Database, D1PreparedStatement, R2Bucket } from "@/lib/cloudflare-types";
import { resolveVendorForAccept, resolveVendorEmail } from "@/lib/quotes/letter-release";
import {
  acceptFailureResponse,
  loaderErrorResponse,
  refusalResponse,
  successResponse,
} from "@/lib/quotes/letter-authorise-responses";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS?: R2Bucket;
  RESEND_API_KEY?: string;
  RESEND_API_BASE?: string;
}

/** R-3's exact buyer sentence (SPEC amendment 8); it claims only what happened. */
const VENDOR_EMAIL_MISSING_MESSAGE =
  "This supplier has no email contact, so the letter cannot be sent. The quote has not been accepted.";

const bodySchema = z.object({
  responseId: z.string().min(1).optional(),
  bodySha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
  signatoryName: z.string().refine((value) => value.trim() !== "", "Enter the signatory name"),
  signatoryTitle: z
    .string()
    .refine((value) => value.trim() !== "", "Enter the signatory title"),
  authorityConfirmed: z.literal(true),
  endDate: z.string().optional(),
  order: z.array(z.number()).optional(),
  buyerAddress: z.string().optional(),
  buyerPhone: z.string().optional(),
});

type AuthSuccess = Extract<Awaited<ReturnType<typeof authenticateRequest>>, { success: true }>;

function getCloudflareEnv(): { env: Env } | undefined {
  return (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] as { env: Env } | undefined;
}

type Input = z.infer<typeof bodySchema>;
type Prepared =
  | { ok: true; id: string; auth: AuthSuccess; env: Env; input: Input }
  | { ok: false; response: Response };

/** Switch, env, auth, route id and body — the preconditions every refusal must precede. */
async function prepare(
  request: NextRequest,
  params: Promise<{ id: string }>,
  requestId: string,
): Promise<Prepared> {
  if (!isLetterOfIntentEnabled()) {
    return { ok: false, response: apiError("validation_error", "Not found", { status: 404, requestId }) };
  }
  const cf = getCloudflareEnv();
  if (!cf?.env?.DB) {
    return {
      ok: false,
      response: apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId }),
    };
  }
  const auth = await authenticateRequest(request, cf.env);
  if (!auth.success) {
    return {
      ok: false,
      response: apiError("authentication_error", auth.error, { status: auth.status, requestId }),
    };
  }
  const { id } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return {
      ok: false,
      response: apiError("validation_error", "Invalid JSON in request body", { requestId }),
    };
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      response: apiError("validation_error", parsed.error.issues[0].message, { requestId }),
    };
  }
  const input = parsed.data;
  if (!id.startsWith("q_") && input.responseId === undefined) {
    return {
      ok: false,
      response: apiError("validation_error", "responseId is required", { requestId }),
    };
  }
  return { ok: true, id, auth, env: cf.env, input };
}

/** The callback the core calls exactly once; `build` supplies statements for the accept's batch. */
function makeAccept(
  db: D1Database,
  id: string,
  context: LetterContext,
  auth: AuthSuccess,
  env: Env,
): LetterAccept {
  if (id.startsWith("q_")) {
    return async (build: (token: AcceptToken) => D1PreparedStatement[]) => {
      const result = await acceptGenericQuote(
        db,
        id,
        auth.context.actor,
        { userId: auth.context.userId, tenantId: auth.context.tenantId },
        undefined,
        build,
      );
      return result.ok ? { ok: true } : { ok: false, error: result.error };
    };
  }
  return async (build: (token: AcceptToken) => D1PreparedStatement[]) => {
    const result = await acceptQuoteResponse(
      db,
      id,
      context.responseId ?? "",
      auth.context.userId,
      env.PROJECT_DOCS,
      auth.context.tenantId,
      build,
    );
    return result.error === null
      ? { ok: true, legacyAccept: result.result }
      : { ok: false, error: result.error };
  };
}

type VendorContact =
  | { ok: true; email: string }
  | { ok: false; response: Response };

/**
 * R-3: resolve the winning vendor and a contact who can receive email. A quote with no reachable
 * supplier is refused before the accept, so nothing is accepted, no letter and no release exist.
 * When no contact exists the operator alert is attempted; the 409 text claims only that the
 * letter cannot be sent and the quote is not accepted, never that the admin was told.
 */
async function resolveVendorContact(
  db: D1Database,
  id: string,
  responseId: string | null,
  requestId: string,
  env: Env,
): Promise<VendorContact> {
  const vendor = await resolveVendorForAccept(db, id, id.startsWith("q_") ? null : responseId);
  if (!vendor.ok) {
    return {
      ok: false,
      response: apiError("validation_error", "Supplier not found", { status: 404, requestId }),
    };
  }
  const email = await resolveVendorEmail(db, vendor.vendor);
  if (email !== null) return { ok: true, email };
  console.error(
    JSON.stringify({
      event: "letter_vendor_email_missing",
      requestId,
      quoteId: id,
      vendorKind: vendor.vendor.kind,
      vendorRef: vendor.vendor.ref,
    }),
  );
  try {
    await alertVendorEmailMissing(id, {
      RESEND_API_KEY: env.RESEND_API_KEY,
      apiBase: env.RESEND_API_BASE,
    });
  } catch {
    // The alert is best-effort; it never changes the 409.
  }
  return {
    ok: false,
    response: apiError("validation_error", VENDOR_EMAIL_MISSING_MESSAGE, {
      status: 409,
      requestId,
      details: { code: "vendor_email_missing" },
    }),
  };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  let quoteId = "";
  try {
    const prepared = await prepare(request, params, requestId);
    if (!prepared.ok) return prepared.response;
    const { id, auth, env, input } = prepared;
    quoteId = id;

    const loaded = await loadLetterContext(env.DB, id, input.responseId ?? null, {
      userId: auth.context.userId,
      email: auth.context.email,
      actor: auth.context.actor,
    });
    if (!loaded.ok) return loaderErrorResponse(loaded.error, requestId);

    const contact = await resolveVendorContact(
      env.DB,
      id,
      loaded.context.responseId,
      requestId,
      env,
    );
    if (!contact.ok) return contact.response;

    const accept = makeAccept(env.DB, id, loaded.context, auth, env);
    const result = await authoriseLetter(env.DB, loaded.context, input, accept);
    if (!result.ok) {
      return result.stage === "refused"
        ? refusalResponse(result.error, requestId)
        : acceptFailureResponse(id, result.error, requestId);
    }
    try {
      await sendAuthorisedLetterNotices(
        env.DB,
        id,
        contact.email,
        loaded.context.buyerEmail,
        { RESEND_API_KEY: env.RESEND_API_KEY, apiBase: env.RESEND_API_BASE },
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "letter_authorise_notify_failed",
          requestId,
          quoteId: id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    try {
      await sendLosingBidderNotices(env.DB, id, {
        RESEND_API_KEY: env.RESEND_API_KEY,
        apiBase: env.RESEND_API_BASE,
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "letter_losing_bidder_notice_failed",
          requestId,
          quoteId: id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    return successResponse(result.letter, requestId, startTime, result.legacyAccept);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "letter_authorise_error",
        requestId,
        quoteId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
